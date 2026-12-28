import { createHash } from 'node:crypto';
import { createReadStream, fstatSync, lstatSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';
import { LinkInPathError, openInRoot } from '../sessions';

export interface LeftOnDisk {
  /** What lies at the path, as a value two looks can compare; null for nothing. */
  readonly left: string | null;
  /** Whether a line of the file closes a conflict that merging the commit wrote. */
  readonly marked: boolean;
}

const unmarked = (left: string | null): LeftOnDisk => ({ left, marked: false });

/**
 * What a merge of the commit `from`, or the session after it, left at `path` under the worktree's real path. Read as
 * a stream, so a lockfile of any size is judged by the same rule as a small file. A link is read as the link itself,
 * and one a session puts on the way is refused at the open.
 */
export async function leftOnDisk(root: string, path: string, from: string): Promise<LeftOnDisk> {
  const at = join(root, path);
  const entry = lstatSync(at, { throwIfNoEntry: false });
  if (entry === undefined) return unmarked(null);
  if (entry.isSymbolicLink()) return unmarked(`link ${readlinkSync(at)}`);
  if (!entry.isFile()) return unmarked('folder');
  let fd: number;
  try {
    fd = openInRoot(root, path);
  } catch (error) {
    if (error instanceof LinkInPathError) return unmarked('behind a link');
    throw error;
  }
  // The stream closes the descriptor, on an error too.
  const file = createReadStream(at, { fd });
  const opened = fstatSync(fd);
  if (!opened.isFile()) {
    file.destroy();
    return unmarked('folder');
  }
  // Git names the commit on the line that closes each conflict, so a file's own example of one is never taken for it.
  const closes = Buffer.from(`>>>>>>> ${from}`);
  const hash = createHash('sha256');
  let marked = false;
  let tail = Buffer.alloc(0);
  for await (const chunk of file as AsyncIterable<Buffer>) {
    hash.update(chunk);
    if (marked) continue;
    const seen = Buffer.concat([tail, chunk]);
    marked = seen.includes(closes);
    tail = seen.subarray(Math.max(0, seen.length - closes.length + 1));
  }
  const runs = (opened.mode & 0o111) === 0 ? 'file' : 'program';
  return { left: `${runs} ${hash.digest('hex')}`, marked };
}
