import { lstatSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Splits changed `paths` by when they were last written, against the moment a run's last session
 * ended. A session cannot write after it ended, so a path whose modification time is later is
 * another writer's. A path that is gone, or that lstat can't read, is counted as the run's own: with
 * no time to compare there is no telling, and it is charged as it always was. lstat never opens the
 * file or follows a link, so a pipe an agent left behind can't stall it. Only the modification time
 * is read: the change time moves with extended attributes the system writes.
 */
export function splitWrittenAfter(
  checkout: string,
  paths: readonly string[],
  endedAtMs: number,
): { own: string[]; after: { path: string; writtenMs: number }[] } {
  const own: string[] = [];
  const after: { path: string; writtenMs: number }[] = [];
  for (const path of paths) {
    let writtenMs: number | null;
    try {
      writtenMs = lstatSync(join(checkout, path), { throwIfNoEntry: false })?.mtimeMs ?? null;
    } catch {
      writtenMs = null;
    }
    if (writtenMs !== null && writtenMs > endedAtMs) after.push({ path, writtenMs });
    else own.push(path);
  }
  return { own, after };
}
