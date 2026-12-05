import { existsSync } from 'node:fs';

/** How often a daemon run from source looks for the folders it runs on. */
const LOOK_EVERY_MS = 30_000;

/**
 * Calls `stop` once, when one of `folders` no longer exists. A daemon run from source (`pnpm dev`, an e2e) whose
 * checkout or data directory was removed serves nobody, yet it would keep sampling the machine and running its
 * sweeps until someone killed it: a worktree removed under a running `pnpm dev` left one for eight hours. The
 * look is one `stat` per folder and never keeps the process alive. Returns what ends the watch.
 */
export function stopWhenGone(
  folders: readonly string[],
  stop: (gone: string) => void,
  everyMs: number = LOOK_EVERY_MS,
): () => void {
  const timer = setInterval(() => {
    const gone = folders.find((folder) => !existsSync(folder));
    if (gone === undefined) return;
    clearInterval(timer);
    stop(gone);
  }, everyMs);
  timer.unref();
  return () => {
    clearInterval(timer);
  };
}
