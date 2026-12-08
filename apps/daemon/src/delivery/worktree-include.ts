import { constants } from 'node:fs';
import { copyFile, lstat, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { foldPathCase, realPathOf } from '../guard';
import { isDirectoryInside } from './worktree-seed';

export interface IncludeResult {
  readonly copied: number;
  /**
   * Paths left out: already in the copy, under a link on either side, or in the checkout not a regular
   * file or one with a second hard link.
   */
  readonly skipped: readonly string[];
}

/**
 * Copies the checkout's `.worktreeinclude` files (`Git.worktreeIncludeFiles`, relative paths) from
 * `from` into the copy at `to`. Only regular files are copied, cloned where the volume can; a link is
 * never followed on either side, a path the copy already holds is kept, and a parent folder is made
 * only where every folder above it in the copy is a real folder inside it.
 *
 * A lane that worked in the checkout may have written there, so the source is held to the checkout
 * too: every folder above the file is a real folder inside it, and the file has one name only, since a
 * hard link could be to a file outside it.
 */
export async function copyIncludedFiles(input: {
  readonly from: string;
  readonly to: string;
  readonly files: readonly string[];
  readonly signal: AbortSignal;
}): Promise<IncludeResult> {
  const realFrom = foldPathCase(realPathOf(input.from));
  const realTo = foldPathCase(realPathOf(input.to));
  let copied = 0;
  const skipped: string[] = [];
  for (const file of input.files) {
    input.signal.throwIfAborted();
    const source = join(input.from, file);
    const target = join(input.to, file);
    if (!(await isOwnFile(input.from, file, realFrom)) || (await exists(target))) {
      skipped.push(file);
      continue;
    }
    if (!(await makeParents(input.to, file, realTo))) {
      skipped.push(file);
      continue;
    }
    await copyFile(source, target, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL);
    copied += 1;
  }
  return { copied, skipped };
}

/**
 * True when `file` in `from` is a regular file with one name, under folders that are each a real
 * folder (not a link) whose real path lies inside `realFrom`.
 */
async function isOwnFile(from: string, file: string, realFrom: string): Promise<boolean> {
  let at = from;
  for (const part of file.split('/').slice(0, -1)) {
    at = join(at, part);
    if (!(await isDirectoryInside(at, realFrom))) return false;
  }
  const source = join(from, file);
  if (!(await isDirectoryInside(dirname(source), realFrom))) return false;
  try {
    const entry = await lstat(source);
    return entry.isFile() && entry.nlink === 1;
  } catch {
    return false;
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

/** Makes each missing folder above `file` in `to`, one at a time; false when one is a link or not a folder. */
async function makeParents(to: string, file: string, realTo: string): Promise<boolean> {
  const parts = file.split('/').slice(0, -1);
  let at = to;
  for (const part of parts) {
    at = join(at, part);
    if (!(await exists(at))) await mkdir(at);
    if (!(await isDirectoryInside(at, realTo))) return false;
  }
  return isDirectoryInside(dirname(join(to, file)), realTo);
}
