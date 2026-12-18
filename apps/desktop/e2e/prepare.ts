import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { build } from 'esbuild';
import { daemonEnv } from './daemon-env';
import {
  DAEMON_BUNDLE_DIR,
  DAEMON_ENTRY,
  DEFAULT_BOOK,
  DESKTOP_DIR,
  E2E_DIR,
  E2E_WORKERS,
  SEED_BUNDLE_DIR,
  SEED_SCRIPTS_DIR,
  TEMPLATE_DATA_DIR,
  TEMPLATE_DATA_DIR_TMP,
  TEMPLATE_REPO_DIR,
  TEMPLATE_REPO_DIR_TMP,
  UI_BUILD_DIR,
  workerDir,
} from './paths';
import { e2eWorkerPorts } from './ports';

/**
 * Runs one build and resolves when it succeeds. Its output is held and printed whole when it ends, so two
 * builds side by side do not interleave; a build that fails rejects after its output is printed.
 */
function runBuild(
  label: string,
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('pnpm', args, { cwd: DESKTOP_DIR, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.on('error', reject);
    child.on('close', (code, signal) => {
      process.stdout.write(`\n--- ${label} ---\n${Buffer.concat(chunks).toString()}`);
      if (code === 0) resolve();
      else reject(new Error(`${label} failed (${signal ?? `exit ${String(code)}`})`));
    });
  });
}

// The temp folder is cleared before either build starts: the UI build writes into it.
rmSync(E2E_DIR, { recursive: true, force: true });
mkdirSync(E2E_DIR, { recursive: true });

// The phone app the share listener serves (`/app/`), which the phone flow in inbox.spec.ts opens.
const appBuild = runBuild('build:app', ['--filter', '@10db/desktop', 'build:app']);

// The UI every worker serves, built once: in Vite's development mode, because only a development-mode build
// asks its server where the daemon is (resolveConnection reads import.meta.env.MODE), and with
// VITE_DAEMON_FACTORY so it does; no address or token is baked in. NODE_ENV is production, set here so it
// does not depend on Vite's default: the bundle holds React's production build, as the shipped app does,
// so StrictMode's double render and double effect run never happen in e2e (MODE is development, DEV false).
const uiBuild = runBuild(
  'ui build',
  ['vite', 'build', '--mode', 'development', '--outDir', UI_BUILD_DIR, '--emptyOutDir'],
  { ...process.env, NODE_ENV: 'production', VITE_DAEMON_FACTORY: '1' },
);

// The same isolation as tests/git-isolation.setup.ts. An inherited GIT_DIR or GIT_WORK_TREE (git
// exports them to hooks) would aim these commands at another repository, so no GIT_* variable is
// passed on; and the builder's system and global config (signing, hooksPath) stay out of the repo.
const globalConfig = join(E2E_DIR, 'gitconfig');
writeFileSync(globalConfig, '');
const gitEnv = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: globalConfig,
};

class PrepareError extends Error {
  override readonly name = 'PrepareError';
}

/** Resolves once `check` holds; rejects at the deadline, or as soon as `check` throws. */
async function waitUntil(
  label: string,
  deadlineMs: number,
  check: () => Promise<boolean>,
): Promise<void> {
  const deadline = Date.now() + deadlineMs;
  while (!(await check())) {
    if (Date.now() >= deadline) {
      throw new PrepareError(`${label} did not happen within ${String(deadlineMs / 1000)} s`);
    }
    await new Promise((done) => setTimeout(done, 100));
  }
}

const DAEMON_HEALTH_DEADLINE_MS = 60_000;
// Shorter than the daemon's own shutdown deadline (STOP_DEADLINE_MS, 60 s): this daemon has run nothing, so
// it has nothing to wait for, and one that takes this long is stuck.
const DAEMON_EXIT_DEADLINE_MS = 20_000;

/**
 * Starts the built daemon once on an empty data folder, so its migrations run here and not in every
 * worker's daemon, and stops it again. The folder is written under a `.tmp` name and renamed into place
 * only after the daemon has exited cleanly, so a folder under the final name is whole: a daemon that
 * was killed leaves its lock and runtime files in it.
 */
async function makeTemplateData(): Promise<void> {
  rmSync(TEMPLATE_DATA_DIR_TMP, { recursive: true, force: true });
  mkdirSync(TEMPLATE_DATA_DIR_TMP, { recursive: true });
  // A fresh env object: the port probe writes the ports back into what it is given.
  const [ports] = await e2eWorkerPorts({}, 1);
  if (ports === undefined) throw new PrepareError('No port was chosen for the template daemon');
  const runDir = join(E2E_DIR, 'template-run');
  const child = spawn('node', [DAEMON_ENTRY], {
    env: {
      ...process.env,
      ...daemonEnv(
        runDir,
        TEMPLATE_DATA_DIR_TMP,
        ports.daemon,
        `http://localhost:${String(ports.ui)}`,
        DEFAULT_BOOK,
      ),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const output: Buffer[] = [];
  child.stdout.on('data', (chunk: Buffer) => output.push(chunk));
  child.stderr.on('data', (chunk: Buffer) => output.push(chunk));
  // How the daemon ended, unset while it runs. An object, so the checks below read what the listeners
  // wrote and not a narrowed initial value.
  const state: { ended?: string } = {};
  child.once('exit', (code, signal) => {
    state.ended = signal ?? `exit ${String(code)}`;
  });
  // A daemon that can't be spawned emits no exit.
  child.once('error', (error) => {
    state.ended = error.message;
  });

  try {
    await waitUntil(
      'the template daemon answering /health',
      DAEMON_HEALTH_DEADLINE_MS,
      async () => {
        if (state.ended !== undefined) {
          throw new PrepareError(
            `the template daemon ended before /health answered: ${state.ended}`,
          );
        }
        try {
          const response = await fetch(`http://127.0.0.1:${String(ports.daemon)}/health`, {
            signal: AbortSignal.timeout(2_000),
          });
          return response.ok;
        } catch {
          return false;
        }
      },
    );
    child.kill('SIGTERM');
    await waitUntil('the template daemon exiting after SIGTERM', DAEMON_EXIT_DEADLINE_MS, () =>
      Promise.resolve(state.ended !== undefined),
    );
    if (state.ended !== 'exit 0') {
      throw new PrepareError(`the template daemon did not stop cleanly: ${String(state.ended)}`);
    }
  } catch (error) {
    if (state.ended === undefined) child.kill('SIGKILL');
    const reason = error instanceof Error ? error.message : String(error);
    throw new PrepareError(`${reason}\n${Buffer.concat(output).toString()}`, { cause: error });
  }
  renameSync(TEMPLATE_DATA_DIR_TMP, TEMPLATE_DATA_DIR);
}

/** The disposable repository every worker's own is copied from, built once. */
function makeTemplateRepo(): void {
  const repo = TEMPLATE_REPO_DIR_TMP;
  rmSync(repo, { recursive: true, force: true });
  mkdirSync(join(repo, 'src', 'greeting'), { recursive: true });
  mkdirSync(join(repo, 'evals'), { recursive: true });
  const git = (...args: string[]): void => {
    execFileSync('git', args, { cwd: repo, env: gitEnv, stdio: 'ignore' });
  };

  writeFileSync(join(repo, 'src', 'greeting', '.gitkeep'), '');
  // A file a covered glob can hold: `**` does not match a dot file.
  writeFileSync(join(repo, 'src', 'greeting', 'README.md'), 'Greetings.\n');
  git('init', '-b', 'main');
  // Every test repository sets these two keys (.claude/rules/testing.md); daemon test code is not
  // importable from here. Without them git leaves a detached `git maintenance run --auto` writing
  // under `.git` after a commit returns, which races the next run's removal of this directory.
  git('config', 'maintenance.auto', 'false');
  git('config', 'gc.auto', '0');
  git('config', 'user.email', 'e2e@10db.invalid');
  git('config', 'user.name', '10db e2e');
  git('config', 'commit.gpgsign', 'false');
  // An eval definition the loop's run lowers the bar of (loop.spec.ts).
  writeFileSync(join(repo, 'evals', 'gate.py'), 'GATE = dict(minimum_rate=0.9)\n');
  git('add', 'src/greeting/.gitkeep', 'src/greeting/README.md', 'evals/gate.py');
  git('commit', '-m', 'Initial commit');
  renameSync(repo, TEMPLATE_REPO_DIR);
}

/**
 * Bundles every seed script (`apps/daemon/scripts/seed-*.ts`) into SEED_BUNDLE_DIR/bin, so a spec starts one
 * with plain node and no tsx compile. The bundle is made on every run, in the folder cleared at the top.
 * The SQLite addon sits in SEED_BUNDLE_DIR/prebuilds, where better-sqlite3's own lookup (`../prebuilds/` from
 * the module's `__dirname`) finds it for a seed that opens a database with no addon path.
 */
async function bundleSeeds(): Promise<void> {
  const entryPoints = readdirSync(SEED_SCRIPTS_DIR)
    .filter((name) => name.startsWith('seed-') && name.endsWith('.ts'))
    .map((name) => join(SEED_SCRIPTS_DIR, name));
  await build({
    entryPoints,
    outdir: join(SEED_BUNDLE_DIR, 'bin'),
    outExtension: { '.js': '.mjs' },
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: `node${process.versions.node.split('.')[0] ?? '24'}`,
    // The same `require` alias as the daemon bundle (apps/daemon/scripts/build.ts); `__dirname` is what the
    // CommonJS better-sqlite3 binding reads to find its addon.
    banner: {
      js: "import { createRequire as tendbCreateRequire } from 'node:module'; const require = tendbCreateRequire(import.meta.url); const __dirname = import.meta.dirname;",
    },
    logLevel: 'warning',
  });
  const dbRequire = createRequire(join(DESKTOP_DIR, '../../packages/db/package.json'));
  cpSync(
    join(dirname(dbRequire.resolve('better-sqlite3/package.json')), 'prebuilds'),
    join(SEED_BUNDLE_DIR, 'prebuilds'),
    { recursive: true },
  );
}

// The seeds import the daemon's source and need no other build.
const seeds = bundleSeeds();

// The daemon bundle carries the served app, so it is built after dist-app; the template data comes from it.
const bundled = appBuild
  .then(() => runBuild('daemon build', ['--filter', '@10db/daemon', 'build', DAEMON_BUNDLE_DIR]))
  .then(makeTemplateData);

// The template repository depends on neither build, so it is made while they run.
let repoError: unknown;
try {
  makeTemplateRepo();
} catch (error) {
  repoError = error;
}

const failures = (await Promise.allSettled([uiBuild, bundled, seeds])).flatMap((result) =>
  result.status === 'rejected' ? [result.reason as unknown] : [],
);
if (repoError !== undefined) failures.push(repoError);
for (const failure of failures) console.error(failure);
if (failures.length > 0) process.exit(1);

// A copy of each template per worker, so every run starts from the same nothing.
for (let index = 0; index < E2E_WORKERS; index++) {
  const dir = workerDir(index);
  const repo = join(dir, 'repo');
  const data = join(dir, 'data');
  mkdirSync(dir, { recursive: true });
  cpSync(TEMPLATE_REPO_DIR, repo, { recursive: true });
  cpSync(TEMPLATE_DATA_DIR, data, { recursive: true });
  console.log(`e2e repo: ${repo}`);
  console.log(`e2e data: ${data}`);
}
