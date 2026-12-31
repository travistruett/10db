import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { buildAgentSkill } from '@10db/agent-skill';
import { DB_MIGRATIONS_DIR } from '@10db/db';
import { HARNESS_PLUGIN_DIR } from '@10db/harness';
import { build } from 'esbuild';
import { z } from 'zod';

const root = resolve(import.meta.dirname, '..');
const restoreGuide = 'restoring-10db-from-a-backup.md';
const outDir = resolve(process.argv[2] ?? resolve(root, 'dist'));
// Only the bundle's own outputs are removed: the directory is a CLI argument and may hold other files.
for (const name of [
  'daemon.mjs',
  'daemon.mjs.map',
  'srt.mjs',
  'review-door.mjs',
  'builder-mcp.mjs',
  'builder-mcp.mjs.map',
  'extract-worker.mjs',
  'watchdog-worker.mjs',
  'line-worker.mjs',
  'vendor',
  'drizzle',
  'harness',
  'agent-skill',
  'app',
  'better_sqlite3.node',
  'build-info.json',
  'router-build.json',
  'release',
  'catalogue-snapshot.json',
  restoreGuide,
  'node_modules',
]) {
  rmSync(resolve(outDir, name), { recursive: true, force: true });
}
mkdirSync(outDir, { recursive: true });

const bundle = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node26',
  // CommonJS dependencies inside an ESM bundle call require(). The import is aliased because a
  // dependency's own top-level `import { createRequire }` (fflate's) lands in the same scope.
  banner: {
    js: "import { createRequire as tendbCreateRequire } from 'node:module'; const require = tendbCreateRequire(import.meta.url);",
  },
} as const;
await build({
  ...bundle,
  entryPoints: [resolve(root, 'src/main.ts')],
  outfile: resolve(outDir, 'daemon.mjs'),
  sourcemap: true,
  // Playwright reads its own package.json and browsers.json beside its modules, so it is copied
  // whole below and loaded from there, only when a picture is taken.
  external: ['playwright-core'],
});
// The builder's MCP bridge, which a client runs with the app's node. It needs no database: it
// runs the skill's commands against the running daemon's API.
await build({
  ...bundle,
  entryPoints: [resolve(root, 'src/builder-mcp.ts')],
  outfile: resolve(outDir, 'builder-mcp.mjs'),
  sourcemap: true,
});
// The thread PDF and office-document text is extracted in: killed at a deadline, loaded by the daemon
// from beside itself.
// It gets no `require` banner: PDF.js declares its own.
await build({
  ...bundle,
  banner: {},
  entryPoints: [resolve(root, 'src/conversation/extract-worker.ts')],
  outfile: resolve(outDir, 'extract-worker.mjs'),
});
// The thread that watches the daemon's main thread and kills a stalled process, loaded by the daemon
// from beside itself.
await build({
  ...bundle,
  entryPoints: [resolve(root, 'src/watchdog/worker.ts')],
  outfile: resolve(outDir, 'watchdog-worker.mjs'),
});
// The watchpoint line patterns run in a worker thread under a deadline: a pattern can backtrack for as long as it likes.
await build({
  ...bundle,
  banner: {},
  entryPoints: [resolve(root, 'src/watchpoints/line-worker.ts')],
  outfile: resolve(outDir, 'line-worker.mjs'),
});
// srt's command line, which runs every gate under the sandbox: the app carries its own copy.
await build({
  ...bundle,
  entryPoints: [
    createRequire(import.meta.url).resolve('@anthropic-ai/sandbox-runtime/dist/cli.js'),
  ],
  outfile: resolve(outDir, 'srt.mjs'),
});
// The review door, a process of its own that the daemon starts under the gate's sandbox
// (src/review-door): it carries zod, the contracts it parses with, and ws.
await build({
  ...bundle,
  entryPoints: [resolve(root, 'src/review-door/main.ts')],
  outfile: resolve(outDir, 'review-door.mjs'),
});
// srt looks for its Java proxy agent beside its own module first. Without it srt runs `npm root -g`,
// outside the sandbox and from the gate's checkout, to find a global copy.
cpSync(
  resolve(
    dirname(createRequire(import.meta.url).resolve('@anthropic-ai/sandbox-runtime/package.json')),
    'vendor',
    'java-proxy-agent',
    'srt-proxy-agent.jar',
  ),
  resolve(outDir, 'vendor', 'java-proxy-agent', 'srt-proxy-agent.jar'),
);
// The catalogue snapshot a release build fetched (scripts/release/build-macos.sh), if this is one. Any other
// build carries none, so a snapshot from an earlier release build never ships in a later one. Its own name: the
// runtime's TENDB_CATALOGUE_SNAPSHOT, set in a developer's shell, must not reach a bundle.
const snapshot = z
  .union([z.literal('').transform(() => undefined), z.string().startsWith('/')])
  .optional()
  .parse(process.env['TENDB_RELEASE_CATALOGUE_SNAPSHOT']);
if (snapshot !== undefined) cpSync(snapshot, resolve(outDir, 'catalogue-snapshot.json'));
cpSync(DB_MIGRATIONS_DIR, resolve(outDir, 'drizzle'), { recursive: true });
cpSync(resolve(root, '../../docs', restoreGuide), resolve(outDir, restoreGuide));
cpSync(HARNESS_PLUGIN_DIR, resolve(outDir, 'harness'), { recursive: true });
// The served app the share listener serves at /app/ (apps/desktop, `vite build --mode app`). A build without it
// serves none: the daemon answers 404 there.
const servedApp = resolve(root, '../desktop/dist-app');
if (existsSync(resolve(servedApp, 'app.html'))) {
  cpSync(servedApp, resolve(outDir, 'app'), { recursive: true });
}
// The 10db-task skill the app installs for the builder's agents, with the version it is judged by.
await buildAgentSkill(resolve(outDir, 'agent-skill', '10db-task'));
// The scripts the app installs a newer build with (src/self-update), laid out as in the repository
// because they find each other relative to it.
for (const name of ['install-app.sh', 'installed-app.sh']) {
  cpSync(
    resolve(root, '../../scripts/release', name),
    resolve(outDir, 'release', 'scripts', 'release', name),
  );
}
const commit = builtCommit();
if (commit) {
  // The repository is fixed here, from GitHub's own runner, and is the only one the app updates
  // from. A build with none (a local one) shows its commit and never updates itself.
  const repository = builtRepository();
  // release.yml names the build it publishes a release's, which then updates from the releases. Any
  // other build carries no channel and updates from main.
  const channel = z
    .enum(['main', 'release'])
    .default('main')
    .parse(process.env['TENDB_BUILD_CHANNEL']);
  const info = {
    commit,
    ...(repository ? { repository } : {}),
    ...(channel === 'release' ? { channel } : {}),
  };
  writeFileSync(resolve(outDir, 'build-info.json'), `${JSON.stringify(info)}\n`);
} else {
  console.warn('No commit found for this build: the app will show none and never update itself.');
}
// The review router a deploy of this checkout would send, which the daemon compares with the deployed one
// (src/review-links/shipped-router.ts).
writeFileSync(
  resolve(outDir, 'router-build.json'),
  execFileSync(process.execPath, [resolve(root, '../router/scripts/print-router-build.ts')]),
);
cpSync(sqliteAddonPath(), resolve(outDir, 'better_sqlite3.node'));
// The daemon's pinned playwright-core, where node resolves it from daemon.mjs; pnpm's own
// node_modules inside the package (its .bin links) is left out.
const playwrightDir = dirname(
  createRequire(import.meta.url).resolve('playwright-core/package.json'),
);
cpSync(playwrightDir, resolve(outDir, 'node_modules', 'playwright-core'), {
  recursive: true,
  dereference: true,
  filter: (source) => source !== resolve(playwrightDir, 'node_modules'),
});
console.log(`Built ${outDir}/daemon.mjs, builder-mcp.mjs, review-door.mjs and srt.mjs`);

/** The `owner/name` repository GitHub's runner built this for (`GITHUB_REPOSITORY`), else null. */
function builtRepository(): string | null {
  const repository = process.env['GITHUB_REPOSITORY'];
  return repository && /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9._-]+$/.test(repository)
    ? repository
    : null;
}

/**
 * The commit this bundle is built from: the one GitHub's runner checked out (`GITHUB_SHA`), else the
 * checkout's own head. Null when neither names a full SHA, as in a source tree with no git.
 */
function builtCommit(): string | null {
  const full = /^[0-9a-f]{40}$/;
  const fromGitHub = process.env['GITHUB_SHA'];
  if (fromGitHub && full.test(fromGitHub)) return fromGitHub;
  try {
    const head = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return full.test(head) ? head : null;
  } catch {
    return null;
  }
}

/** better-sqlite3 ships one prebuilt addon per platform; @10db/db owns the dependency. */
function sqliteAddonPath(): string {
  const dbRequire = createRequire(resolve(dirname(DB_MIGRATIONS_DIR), 'package.json'));
  const packageDir = dirname(dbRequire.resolve('better-sqlite3/package.json'));
  // process.report's header is untyped; glibcVersionRuntime is absent on musl Linux.
  const header = (process.report.getReport() as { header?: { glibcVersionRuntime?: string } })
    .header;
  const musl = process.platform === 'linux' && !header?.glibcVersionRuntime;
  return resolve(
    packageDir,
    'prebuilds',
    `${musl ? 'linuxmusl' : process.platform}-${process.arch}.node`,
  );
}
