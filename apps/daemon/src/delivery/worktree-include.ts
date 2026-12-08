import { constants } from 'node:fs';
import { lstat, mkdir, open, rm, type FileHandle } from 'node:fs/promises';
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

const COPY_CHUNK_BYTES = 1024 * 1024;

/**
 * Refuses links as the source is opened. macOS's `O_NOFOLLOW_ANY`, which Node does not name, fails the
 * open when any part of the path is a link, checked by the kernel as it walks the path, so nothing
 * can be swapped in between; it may not be given with `O_NOFOLLOW`. Elsewhere only the last part is
 * refused.
 */
const NO_LINKS = process.platform === 'darwin' ? 0x2000_0000 : constants.O_NOFOLLOW;

/**
 * Copies the checkout's `.worktreeinclude` files (`Git.worktreeIncludeFiles`, relative paths) from
 * `from` into the copy at `to`. Only regular files are copied; a link is never followed on either
 * side, a path the copy already holds is kept, and a parent folder is made only where every folder
 * above it in the copy is a real folder inside it.
 *
 * A lane that worked in the checkout may have written there, and may still be writing, so the source
 * is held to the checkout too: every folder above the file is a real folder inside it, and the file has
 * one name only, since a hard link could be to a file outside it. The file is opened once and what is
 * checked and copied is that open file, never the path again. On macOS the open itself refuses a link
 * anywhere in the path. Elsewhere only the last part is refused by the open, and the folders are
 * checked before it and the path again after it, so a folder swapped for a link and back between
 * those looks could still be followed.
 */
export async function copyIncludedFiles(input: {
  readonly from: string;
  readonly to: string;
  readonly files: readonly string[];
  readonly signal: AbortSignal;
}): Promise<IncludeResult> {
  const from = realPathOf(input.from);
  const realFrom = foldPathCase(from);
  const realTo = foldPathCase(realPathOf(input.to));
  let copied = 0;
  const skipped: string[] = [];
  for (const file of input.files) {
    input.signal.throwIfAborted();
    const target = join(input.to, file);
    const source = (await exists(target)) ? null : await openOwnFile(from, file, realFrom);
    if (source === null) {
      skipped.push(file);
      continue;
    }
    try {
      if (
        !(await makeParents(input.to, file, realTo)) ||
        !(await writeNew(source, target, input.signal))
      ) {
        skipped.push(file);
        continue;
      }
      copied += 1;
    } finally {
      await source.close();
    }
  }
  return { copied, skipped };
}

/**
 * Opens `file` in `from` (a real path) when it is a regular file with one name, under folders that
 * are each a real folder (not a link) whose real path lies inside `realFrom`; null otherwise.
 */
async function openOwnFile(
  from: string,
  file: string,
  realFrom: string,
): Promise<FileHandle | null> {
  const source = join(from, file);
  if (!(await isUnderRealFolders(from, file, realFrom))) return null;
  let handle: FileHandle;
  try {
    handle = await open(source, constants.O_RDONLY | NO_LINKS);
  } catch {
    return null;
  }
  try {
    const opened = await handle.stat();
    // The path is looked at again: what was opened is still the file the checkout holds there.
    const there = await lstat(source);
    if (
      opened.isFile() &&
      opened.nlink === 1 &&
      there.isFile() &&
      there.ino === opened.ino &&
      there.dev === opened.dev &&
      (await isUnderRealFolders(from, file, realFrom))
    )
      return handle;
  } catch {
    // Gone or unreadable since the open: left out.
  }
  await handle.close();
  return null;
}

async function isUnderRealFolders(from: string, file: string, realFrom: string): Promise<boolean> {
  let at = from;
  for (const part of file.split('/').slice(0, -1)) {
    at = join(at, part);
    if (!(await isDirectoryInside(at, realFrom))) return false;
  }
  return isDirectoryInside(dirname(join(from, file)), realFrom);
}

/** Writes the open `source` to `target`, which must not exist; false when something is there already. */
async function writeNew(source: FileHandle, target: string, signal: AbortSignal): Promise<boolean> {
  let made: FileHandle;
  try {
    made = await open(
      target,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      (await source.stat()).mode & 0o777,
    );
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') return false;
    throw error;
  }
  try {
    const chunk = Buffer.allocUnsafe(COPY_CHUNK_BYTES);
    for (let at = 0; ;) {
      signal.throwIfAborted();
      const { bytesRead } = await source.read(chunk, 0, chunk.length, at);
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
