import { randomUUID } from 'node:crypto';
import { existsSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

// The one content-addressed store a task's files share: a pasted picture and an attached file alike are
// kept as `<dir>/<sha256><ext>`, written under a temporary name and renamed, so a crash leaves no half
// file under its real name and a file kept twice is kept once.

/** Where a file with this hash and extension is kept in `dir`. */
export const keptPath = (dir: string, sha256: string, ext: string): string =>
  join(dir, `${sha256}${ext}`);

/** A temporary name in `dir` for a file being written, which `settleKept` renames or removes. */
export const partPath = (dir: string): string => join(dir, `.${randomUUID()}.part`);

export interface KeptFile {
  readonly storedPath: string;
  readonly sha256: string;
  /** False when a file with this hash was kept before, and this call kept nothing new. */
  readonly written: boolean;
}

/**
 * Moves the written temporary file in `dir` to its place under its hash, or removes it when that place
 * is taken already. Either way the temporary file is gone afterwards.
 */
export function settleKept(dir: string, tempPath: string, sha256: string, ext: string): KeptFile {
  const storedPath = keptPath(dir, sha256, ext);
  try {
    if (existsSync(storedPath)) return { storedPath, sha256, written: false };
    renameSync(tempPath, storedPath);
    return { storedPath, sha256, written: true };
  } finally {
    rmSync(tempPath, { force: true });
  }
}
