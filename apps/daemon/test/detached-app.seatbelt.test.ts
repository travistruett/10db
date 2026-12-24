import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  AppTargetKind,
  HoldFor,
  VerifyThrough,
  WorkstreamState,
  type AppTarget,
} from '@10db/contracts';
import { listWorkstreams, patchTask } from '@10db/db';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { systemListeners } from '../src/daemon/listening-ports';
import { createGit } from '../src/git';
import { silentLogger } from '../src/log';
import { resolveSandboxRuntime } from '../src/paths';
import { appAnswers, openPreviewLedger } from '../src/preview';
import {
  createGateSandbox,
  createLedgerSweep,
  ensurePrivateRoot,
  laneTempRoot,
  systemProcessTable,
} from '../src/sandbox';
import { createGateRunner } from '../src/verify';
import { copyAppRuntime } from './copy-app-runtime';
import { createDeliveryHarness, type DeliveryHarness } from './delivery-harness';

/**
 * An app whose start command leaves its server in a session of its own, under the real sandbox, process table,
 * `lsof` and signals. Skipped where Seatbelt is missing or can't nest, as the gate's own test is.
 */
const SEATBELT = process.platform === 'darwin' && process.env['TENDB_SANDBOX'] !== '1';

let h: DeliveryHarness;
let root: string;
/** The servers' own pids, as they answer them, so a test that fails leaves none running. */
const servers = new Set<number>();

beforeEach(() => {
  root = realpathSync(mkdtempSync('/tmp/dta-'));
  mkdirSync(join(root, 'files'), { mode: 0o700 });
  h = createDeliveryHarness(
    {
      delivery: 'local',
      localCopies: true,
      appStartCommand: `'${process.execPath}' start.mjs`,
      copiesRunApp: true,
      sandboxLoopback: true,
      devLoginCommand: null,
      defaultRigor: 'standard',
    },
    { trigger: false },
  );
  h.commit(
    'serve.mjs',
    [
      "import { createServer } from 'node:http';",
      'createServer((_, res) => res.end(String(process.pid)))',
      "  .listen(Number(process.env.PORT), '127.0.0.1');",
      '',
    ].join('\n'),
  );
  h.commit(
    'start.mjs',
    [
      "import { spawn } from 'node:child_process';",
      "spawn(process.execPath, ['serve.mjs'], { detached: true, stdio: 'ignore' }).unref();",
      '',
    ].join('\n'),
  );
});

afterEach(() => {
  for (const pid of servers) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Already gone, as it should be.
    }
  }
  servers.clear();
  h.close();
  rmSync(root, { recursive: true, force: true });
});

function sandboxedRuntime() {
  const files = join(root, 'files');
  const git = createGit();
  const gate = createGateRunner({
    sandbox: createGateSandbox({
      home: homedir(),
      dataDir: join(homedir(), 'Library', 'Application Support', '10db'),
      loginConfigDir: null,
      gitDirs: (path) => git.gitDirs(path),
      tmpRoot: ensurePrivateRoot(laneTempRoot()),
      filesRoot: files,
      codexLaneTempRoot: join(root, 'l'),
      log: silentLogger,
      pnpmLockDir: join(root, 'pnpm-locks'),
      runtime: resolveSandboxRuntime(),
    }),
    logger: silentLogger,
  });
  const processes = { table: systemProcessTable };
  const sweep = createLedgerSweep(files, processes);
  return copyAppRuntime(h, () => Promise.reject(new Error('no sign-in here')), {
    wrapGate: () => gate,
    answers: appAnswers,
    listeners: systemListeners,
    openLedger: () =>
      openPreviewLedger({ sweep, root: files, processes }, (_, error) => {
        throw error;
      }),
  });
}

/** Starts the target's app and answers where it is and the pid of the server that answers there. */
async function started(runtime: ReturnType<typeof sandboxedRuntime>, target: AppTarget) {
  const held = await runtime.hold(
    target,
    { through: VerifyThrough.App, holdFor: HoldFor.Work, forRun: null },
    new AbortController().signal,
  );
  if (!held.ok) throw new Error(`${held.problem}\n${held.output}`);
  const { appUrl, copy } = held.lease;
  const pid = Number(await (await fetch(appUrl)).text());
  servers.add(pid);
  held.lease.release();
  return { appUrl, pid, folder: copy.folder };
}

const runs = async (pid: number): Promise<boolean> =>
  (await systemProcessTable()).some((row) => row.pid === pid);

// Value: protects=Stop ends a server its start command detached, in a copy 10db cut, and never signals one in a
// copy lanes share; fails_when=the server keeps running unsaid after a stop, or a shared copy's is signalled;
// why_new=escaped bug and core: which processes 10db ends; no_claim=a server that leaves the copy's folder is found.
it.skipIf(!SEATBELT)(
  "ends a made copy's detached server, and leaves a standing copy's running and says so",
  async () => {
    const runtime = sandboxedRuntime();
    const scratch = { kind: AppTargetKind.Scratch, projectId: h.project.id } as const;
    const made = await started(runtime, scratch);
    expect(await runs(made.pid)).toBe(true);
    expect(await runtime.stop(scratch)).toBeNull();
    expect(await runs(made.pid)).toBe(false);
    servers.delete(made.pid);
    expect(await runtime.left(scratch)).toBeNull();
    await runtime.retire(scratch);

    const task = h.addTask('Try me');
    h.store.write((w) => patchTask(w, task.id, { workspaceMode: 'worktree' }));
    const batch = h.starter.startTask(task.id);
    await h.jobs.idle();
    const [run] = listWorkstreams(h.store.db, { batchId: batch.id });
    if (run === undefined) throw new Error('no workstream');
    h.settle(run.id, WorkstreamState.Done);
    const target = { kind: AppTargetKind.Task, taskId: task.id } as const;
    const standing = await started(runtime, target);
    expect(await runtime.stop(target)).toBeNull();
    expect(await runs(standing.pid)).toBe(true);
    expect(await runtime.left(target)).toEqual({
      url: standing.appUrl,
      by: `node (pid ${String(standing.pid)})`,
    });
    // Once it has gone there is nothing to say.
    process.kill(standing.pid, 'SIGKILL');
    servers.delete(standing.pid);
    await expect.poll(() => runtime.left(target), { timeout: 20_000 }).toBeNull();
  },
  120_000,
);
