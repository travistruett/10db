import { closeSync, constants, fstatSync, read, realpathSync } from 'node:fs';
import { lstat, mkdir, open, rm, type FileHandle } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { foldPathCase, realPathOf } from '../guard';
import { LinkInPathError, openInRoot } from '../sessions';
import { isDirectoryInside } from './worktree-seed';

export interface IncludeResult {
  readonly copied: number;
  /**
   * Paths left out: already in the copy, under a link on either side, or in the checkout not a regular
   * file or one with a second hard link.
   */
  readonly skipped: readonly string[];
  /** Files that could not be copied (a read or write error), each with why; the others were still copied. */
  readonly failed: readonly { readonly file: string; readonly reason: string }[];
}

const COPY_CHUNK_BYTES = 1024 * 1024;

const readFrom = promisify(read);

/**
 * Copies the checkout's `.worktreeinclude` files (`Git.worktreeIncludeFiles`, relative paths) from
 * `from` into the copy at `to`. Only regular files are copied; a link is never followed on either
 * side, a path the copy already holds is kept, and a parent folder is made only where every folder
 * above it in the copy is a real folder inside it.
 *
 * A lane that worked in the checkout may have written there, and may still be writing, so the source
 * is opened once by `openInRoot`, which refuses a link anywhere on the way at the open itself: a
 * folder swapped for a link between two looks at the path is never read through. What is checked and
 * copied is that open file, never the path again, and it must have one name only, since a hard link
 * could be to a file outside the checkout.
 */
export async function copyIncludedFiles(input: {
  readonly from: string;
  readonly to: string;
  readonly files: readonly string[];
  readonly signal: AbortSignal;
}): Promise<IncludeResult> {
  const realFrom = realpathSync.native(input.from);
  const realTo = foldPathCase(realPathOf(input.to));
  let copied = 0;
  const skipped: string[] = [];
  const failed: { file: string; reason: string }[] = [];
  for (const file of input.files) {
    input.signal.throwIfAborted();
    try {
      if (await copyOne(input, file, realFrom, realTo)) copied += 1;
      else skipped.push(file);
    } catch (error) {
      // A stop is the caller's to see; any other error costs only this optional file.
      if (input.signal.aborted) throw error;
      failed.push({ file, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return { copied, skipped, failed };
}

/** Copies one file; false when it is left out (see `IncludeResult.skipped`). */
async function copyOne(
  input: { readonly to: string; readonly signal: AbortSignal },
  file: string,
  realFrom: string,
  realTo: string,
): Promise<boolean> {
  const target = join(input.to, file);
  const source = (await exists(target)) ? null : openOwnFile(realFrom, file);
  if (source === null) return false;
  try {
    return (
      (await makeParents(input.to, file, realTo)) && (await writeNew(source, target, input.signal))
    );
  } finally {
    closeSync(source.fd);
  }
}

/** A checkout file held open, with the permission bits it had when it was opened. */
interface OwnFile {
  readonly fd: number;
  readonly mode: number;
}

/**
 * Opens `file` under `realFrom` (a real path) when it is a regular file with one name and no link on
 * the way to it; null otherwise, and when it is gone. Throws for one that can't be read.
 */
function openOwnFile(realFrom: string, file: string): OwnFile | null {
  let fd: number;
  try {
    fd = openInRoot(realFrom, file);
  } catch (error) {
    if (error instanceof LinkInPathError) return null;
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
    throw error;
  }
  const opened = fstatSync(fd);
  if (opened.isFile() && opened.nlink === 1) return { fd, mode: opened.mode & 0o777 };
  closeSync(fd);
  return null;
}

/** Writes the open `source` to `target`, which must not exist; false when something is there already. */
async function writeNew(source: OwnFile, target: string, signal: AbortSignal): Promise<boolean> {
  let made: FileHandle;
  try {
    made = await open(
      target,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      source.mode,
    );
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') return false;
    throw error;
  }
  try {
    const chunk = Buffer.allocUnsafe(COPY_CHUNK_BYTES);
    for (let at = 0; ;) {
      signal.throwIfAborted();
      const { bytesRead } = await readFrom(source.fd, chunk, 0, chunk.length, at);
      if (bytesRead === 0) break;
      await made.write(chunk, 0, bytesRead, at);
      at += bytesRead;
    }
  } catch (error) {
    await made.close();
    await rm(target, { force: true });
    throw error;
  }
  await made.close();
  return true;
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
