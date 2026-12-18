import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { z } from 'zod';

export const DESKTOP_DIR = resolve(import.meta.dirname, '..');
/**
 * Recreated by prepare.ts on every run, in the temp dir and named for this checkout, so checkouts
 * running their gates at once each have their own. Never inside the checkout: a sandboxed gate can't
 * write a repository's `.git/config` or `.git/hooks` there.
 */
export const E2E_DIR = join(
  tmpdir(),
  `10db-e2e-${createHash('sha256').update(DESKTOP_DIR).digest('hex').slice(0, 12)}`,
);

/** The UI build prepare.ts makes once, which every worker's preview server serves. */
export const UI_BUILD_DIR = join(E2E_DIR, 'ui');

/** The daemon bundle prepare.ts builds once (`pnpm --filter @10db/daemon build`), which every worker runs. */
export const DAEMON_BUNDLE_DIR = join(E2E_DIR, 'daemon');
export const DAEMON_ENTRY = join(DAEMON_BUNDLE_DIR, 'daemon.mjs');

/** The seed scripts the e2e specs run (`seed-*.ts`), which prepare.ts bundles once. */
export const SEED_SCRIPTS_DIR = resolve(DESKTOP_DIR, '../daemon/scripts');
/** The bundled seed scripts, in `bin/`, and the SQLite addon they load, in `prebuilds/` (see prepare.ts). */
export const SEED_BUNDLE_DIR = join(E2E_DIR, 'seeds');

/**
 * The migrated data folder and the repository every worker's own are copied from. Each is written under its
 * `.tmp` name and renamed into place, so a folder under its final name is whole.
 */
export const TEMPLATE_DATA_DIR = join(E2E_DIR, 'template-data');
export const TEMPLATE_DATA_DIR_TMP = `${TEMPLATE_DATA_DIR}.tmp`;
export const TEMPLATE_REPO_DIR = join(E2E_DIR, 'template-repo');
export const TEMPLATE_REPO_DIR_TMP = `${TEMPLATE_REPO_DIR}.tmp`;

const WorkerEnv = z.object({
  E2E_WORKERS: z.coerce.number().int().min(1).max(8).default(2),
  // Playwright sets it in each worker process; the runner has none, which reads as the first worker.
  TEST_PARALLEL_INDEX: z.coerce.number().int().min(0).default(0),
});
const workerEnv = WorkerEnv.parse(
  Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== '')),
);
/** How many workers a run has; each one has its own daemon, UI server, data dir and repo. */
export const E2E_WORKERS = workerEnv.E2E_WORKERS;
/** The slot of the worker this process is, which names its daemon, ports and folders. */
export const WORKER_INDEX = workerEnv.TEST_PARALLEL_INDEX;

/** A worker's own folder: its daemon's data and worktrees, and the repository its specs share. */
export function workerDir(index: number): string {
  return join(E2E_DIR, `worker-${String(index)}`);
}
export const E2E_REPO = resolve(workerDir(WORKER_INDEX), 'repo');
export const E2E_DATA = resolve(workerDir(WORKER_INDEX), 'data');
/** A fixed UI token so the Vite app and the daemon agree; dev and E2E only. */
export const E2E_TOKEN = 'e2e-ui-token-0123456789abcdefghijklmnopqrst';
export const DEFAULT_BOOK = resolve(import.meta.dirname, 'script-book.json');
