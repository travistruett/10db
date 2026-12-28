import { createHash } from 'node:crypto';
import { createReadStream, lstatSync, readlinkSync } from 'node:fs';

export interface LeftOnDisk {
  /** What lies at the path, as a value two looks can compare; null for nothing. */
  readonly left: string | null;
  /** Whether a line of the file closes a conflict that merging the commit wrote. */
  readonly marked: boolean;
}

/**
 * What a merge of the commit `from`, or the session after it, left at `path`. Read as a stream, so a lockfile of any
 * size is judged by the same rule as a small file. A link is read as the link itself.
 */
export async function leftOnDisk(path: string, from: string): Promise<LeftOnDisk> {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat === undefined) return { left: null, marked: false };
  if (stat.isSymbolicLink()) return { left: `link ${readlinkSync(path)}`, marked: false };
  if (!stat.isFile()) return { left: 'folder', marked: false };
  // Git names the commit on the line that closes each conflict, so a file's own example of one is never taken for it.
  const closes = Buffer.from(`>>>>>>> ${from}`);
  const hash = createHash('sha256');
  let marked = false;
  let tail = Buffer.alloc(0);
  for await (const chunk of createReadStream(path) as AsyncIterable<Buffer>) {
    hash.update(chunk);
    if (marked) continue;
    const seen = Buffer.concat([tail, chunk]);
    marked = seen.includes(closes);
    tail = seen.subarray(Math.max(0, seen.length - closes.length + 1));
  }
  const runs = (stat.mode & 0o111) === 0 ? 'file' : 'program';
  return { left: `${runs} ${hash.digest('hex')}`, marked };
}
