import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { daemonEnv } from './daemon-env';
import {
  DAEMON_ENTRY,
  DEFAULT_BOOK,
  E2E_WORKERS,
  TEMPLATE_DATA_DIR,
  TEMPLATE_REPO_DIR,
  WORKER_INDEX,
  workerDir,
} from './paths';
import { e2eWorkerPorts } from './ports';

const HEALTH_DEADLINE_MS = 60_000;
const EXIT_DEADLINE_MS = 30_000;
const POLL_MS = 100;
/** The tail of the daemon's output kept for a failure message; a full pipe would stop the daemon. */
const OUTPUT_KEPT_BYTES = 64 * 1024;

class FileDaemonError extends Error {
  override readonly name = 'FileDaemonError';
}

interface FileDaemon {
  stop(): Promise<void>;
}

/** The folders and files of a worker slot that a daemon fills, so a new daemon starts from the templates. */
function resetSlot(dir: string): void {
  for (const name of [
    'data',
    'worktrees',
    'repo',
    'agent-os',
    'fake-tailscale-serve.json',
    'fake-gh.json',
    'gitconfig',
  ]) {
    rmSync(resolve(dir, name), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
  mkdirSync(dir, { recursive: true });
  cpSync(TEMPLATE_DATA_DIR, resolve(dir, 'data'), { recursive: true });
  cpSync(TEMPLATE_REPO_DIR, resolve(dir, 'repo'), { recursive: true });
}

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

/**
 * Starts this worker slot's daemon on a copy of the template data and repository, and resolves once it
 * answers `/health`. The slot's folders and ports are the ones the config and `paths.ts` name, so specs
 * reach it as they always have. One call per spec file: the worker belongs to one project, which is one file.
 */
export async function startFileDaemon(): Promise<FileDaemon> {
  const dir = workerDir(WORKER_INDEX);
  // The config published the ports into the environment this worker inherited, so these are the same ones.
  const ports = (await e2eWorkerPorts(process.env, E2E_WORKERS))[WORKER_INDEX];
  if (ports === undefined) throw new FileDaemonError(`No ports for worker ${String(WORKER_INDEX)}`);
  resetSlot(dir);

  const child = spawn('node', [DAEMON_ENTRY], {
    env: {
      ...process.env,
      ...daemonEnv(
        dir,
        resolve(dir, 'data'),
        ports.daemon,
        `http://localhost:${String(ports.ui)}`,
        process.env['E2E_BOOK'] ?? DEFAULT_BOOK,
      ),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = Buffer.alloc(0);
  const keep = (chunk: Buffer): void => {
    output = Buffer.concat([output, chunk]).subarray(-OUTPUT_KEPT_BYTES);
  };
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  // How the daemon ended, unset while it runs. Read through `ended()`, so a check sees what the listeners wrote.
  const state: { how?: string; code?: number | null } = {};
  const ended = (): string | undefined => state.how;
  child.once('exit', (code, signal) => {
    state.code = code;
    state.how = signal ?? `exit ${String(code)}`;
  });
  // A daemon that can't be spawned emits no exit.
  child.once('error', (error) => {
    state.how = error.message;
  });

  const fail = (reason: string): FileDaemonError =>
    new FileDaemonError(`${reason}\n${output.toString()}`);

  const deadline = Date.now() + HEALTH_DEADLINE_MS;
  const healthUrl = `http://127.0.0.1:${String(ports.daemon)}/health`;
  for (;;) {
    // An exit first, such as a port still held by a daemon an earlier worker left, ends the wait at once.
    const early = ended();
    if (early !== undefined) throw fail(`the daemon ended before /health answered: ${early}`);
    try {
      const response = await fetch(healthUrl, { signal: AbortSignal.timeout(2_000) });
      if (response.ok) break;
    } catch {
      // Not listening yet.
    }
    if (Date.now() >= deadline) {
      child.kill('SIGKILL');
      throw fail(`the daemon did not answer /health within ${String(HEALTH_DEADLINE_MS / 1000)} s`);
    }
    await sleep(POLL_MS);
  }

  return {
    async stop() {
      if (ended() === undefined) {
        // SIGTERM lets the daemon run its shutdown, which stops a gate's process group.
        child.kill('SIGTERM');
        const exitDeadline = Date.now() + EXIT_DEADLINE_MS;
        while (ended() === undefined) {
          if (Date.now() >= exitDeadline) {
            child.kill('SIGKILL');
            throw fail(
              `the daemon did not exit within ${String(EXIT_DEADLINE_MS / 1000)} s of SIGTERM`,
            );
          }
          await sleep(POLL_MS);
        }
      }
      // A signal exit after SIGTERM is clean (its code is null); a non-zero code is not.
      if (state.code !== undefined && state.code !== null && state.code !== 0) {
        throw fail(`the daemon did not stop cleanly: exit ${String(state.code)}`);
      }
    },
  };
}
