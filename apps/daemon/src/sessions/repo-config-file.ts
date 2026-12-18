import {
  close,
  closeSync,
  constants,
  fstat,
  fstatSync,
  lstatSync,
  openSync,
  read,
  readSync,
  realpathSync,
  type Stats,
} from 'node:fs';
import { join, normalize, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { foldPathCase } from '../guard';
import { LinkInPathError, openInRoot } from './open-in-root';

/** A committed config file larger than this is not a config; it is refused unread. */
export const REPO_CONFIG_MAX_BYTES = 256 * 1024;

/** A repo config file that 10db will not read. The message says why, without the file's content. */
export class RepoConfigFileError extends Error {
  override readonly name = 'RepoConfigFileError';
}

/** The `code` of a Node file-system error, or undefined for anything else. */
function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  return typeof error.code === 'string' ? error.code : undefined;
}

/** A checkout file read whole, with the descriptor's mode and identity. */
export interface RepoFileBytes {
  readonly bytes: Buffer;
  readonly mode: number;
  /** The opened file's device and inode, for a caller that checks the path still names it. */
  readonly dev: number;
  readonly ino: number;
  /** How many names the file has: more than one means a hard link names it somewhere else too. */
  readonly nlink: number;
}

function kib(bytes: number): string {
  return `it is larger than ${String(bytes / 1024)} KiB`;
}

/**
 * Reads a file a checkout holds, or returns null when there is none. Only a regular file of at most
 * `maxBytes` is read: a FIFO or a device (`/dev/stdin`) would block the daemon, and `/dev/zero` would exhaust
 * its memory. A symlink is refused even when it points at a regular file, because its target can sit outside
 * the repo and change after the check. The file is opened without following a link and without blocking,
 * and checked on the open descriptor, so a file swapped between the check and the read changes nothing.
 */
export function readRepoFileBytes(path: string, maxBytes: number): RepoFileBytes | null {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    const code = errorCode(error);
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    if (code === 'ELOOP') throw new RepoConfigFileError('it must be a regular file, not a link');
    throw new RepoConfigFileError(code ?? 'error');
  }
  return readOpened(fd, maxBytes);
}

/**
 * `readRepoFileBytes` for `relative` under a checkout's real path, opened by `openInRoot`: a link
 * anywhere on the way is refused at the open itself, so a folder a lane swaps for a link and back
 * between checks by path is never read through. `realRoot` is the real path of the copy's own root,
 * never of a folder below it, which a lane could have swapped for a link before it was resolved.
 */
export function readRepoFileBytesIn(
  realRoot: string,
  relative: string,
  maxBytes: number,
): RepoFileBytes | null {
  const fd = openIn(realRoot, relative);
  return fd === null ? null : readOpened(fd, maxBytes);
}

/**
 * `readRepoFileBytesIn` for a caller that must not hold the event loop while a file is read: `root` is
 * resolved to its real path, the open is the same `openInRoot` call (it never blocks), and only the read
 * of the opened descriptor waits.
 */
export async function readRepoBytesIn(
  root: string,
  relative: string,
  maxBytes: number,
): Promise<RepoFileBytes | null> {
  const realRoot = realRootOf(root);
  if (realRoot === null) return null;
  const fd = openIn(realRoot, relative);
  return fd === null ? null : readOpenedAsync(fd, maxBytes);
}

/** Opens `relative` under `realRoot` by `openInRoot`, or null when there is no such file. */
function openIn(realRoot: string, relative: string): number | null {
  try {
    return openInRoot(realRoot, relative);
  } catch (error) {
    if (error instanceof LinkInPathError)
      throw new RepoConfigFileError(linkMessage(realRoot, relative, error.message));
    const code = errorCode(error);
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw new RepoConfigFileError(code ?? 'error');
  }
}

/** A checkout's real path, or null when it is gone. */
function realRootOf(root: string): string | null {
  try {
    return realpathSync.native(root);
  } catch (error) {
    const code = errorCode(error);
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw new RepoConfigFileError(code ?? 'error');
  }
}

/**
 * Why the open refused, naming the part of the path that is a link so the builder knows what to replace. Only
 * the wording turns on this check by path; the open refused either way.
 */
function linkMessage(realRoot: string, relative: string, refused: string): string {
  const parts = normalize(relative).split(sep);
  for (let end = 1; end <= parts.length; end += 1) {
    const part = parts.slice(0, end).join('/');
    if (!isLink(join(realRoot, part))) continue;
    return end === parts.length
      ? 'it must be a regular file, not a link'
      : `${refused}: ${part} is a link`;
  }
  return refused;
}

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/** Refuses an opened file that is not a regular file of at most `maxBytes`. */
function checkOpened(stat: Stats, maxBytes: number): void {
  if (!stat.isFile())
    throw new RepoConfigFileError('it must be a regular file, not a directory, FIFO or device');
  if (stat.size > maxBytes) throw new RepoConfigFileError(kib(maxBytes));
}

/** A buffer the size the file was opened at, and one byte over, which shows a file that grew while it was read. */
function bufferFor(stat: Stats, maxBytes: number): Buffer {
  return Buffer.alloc(Math.min(stat.size, maxBytes) + 1);
}

/** Refuses a file that grew while it was read: past the cap, or past the size it was opened at. */
function checkGrowth(length: number, stat: Stats, maxBytes: number): void {
  if (length > maxBytes) throw new RepoConfigFileError(kib(maxBytes));
  if (length > stat.size) throw new RepoConfigFileError('it changed while it was read');
}

/** Reads a descriptor whole, if it is a regular file of at most `maxBytes`, and closes it. */
function readOpened(fd: number, maxBytes: number): RepoFileBytes {
  try {
    const stat = fstatSync(fd);
    checkOpened(stat, maxBytes);
    const buffer = bufferFor(stat, maxBytes);
    let length = 0;
    for (;;) {
      const read = readSync(fd, buffer, length, buffer.length - length, null);
      if (read === 0) break;
      length += read;
      checkGrowth(length, stat, maxBytes);
    }
    return {
      bytes: buffer.subarray(0, length),
      mode: stat.mode,
      dev: stat.dev,
      ino: stat.ino,
      nlink: stat.nlink,
    };
  } catch (error) {
    if (error instanceof RepoConfigFileError) throw error;
    throw new RepoConfigFileError(errorCode(error) ?? 'error');
  } finally {
    closeSync(fd);
  }
}

const fstatAsync = promisify(fstat);
const readAsync = promisify(read);
const closeAsync = promisify(close);

/** `readOpened` without holding the event loop while the descriptor is read. */
async function readOpenedAsync(fd: number, maxBytes: number): Promise<RepoFileBytes> {
  try {
    const stat = await fstatAsync(fd);
    checkOpened(stat, maxBytes);
    const buffer = bufferFor(stat, maxBytes);
    let length = 0;
    for (;;) {
      const { bytesRead } = await readAsync(fd, buffer, length, buffer.length - length, null);
      if (bytesRead === 0) break;
      length += bytesRead;
      checkGrowth(length, stat, maxBytes);
    }
    return {
      bytes: buffer.subarray(0, length),
      mode: stat.mode,
      dev: stat.dev,
      ino: stat.ino,
      nlink: stat.nlink,
    };
  } catch (error) {
    if (error instanceof RepoConfigFileError) throw error;
    throw new RepoConfigFileError(errorCode(error) ?? 'error');
  } finally {
    await closeAsync(fd);
  }
}

/** A config file the repo commits, as UTF-8, through `readRepoFileBytes` at `REPO_CONFIG_MAX_BYTES`. */
export function readRepoConfigFile(path: string): string | null {
  return readRepoFileBytes(path, REPO_CONFIG_MAX_BYTES)?.bytes.toString('utf8') ?? null;
}

/**
 * A config file the repo commits, at `relative` under the checkout `root`, as UTF-8, opened by `openInRoot`
 * at `maxBytes`: a link anywhere below the root is refused at the open. The root is resolved to
 * its real path first and trusted: it is the checkout a session runs in, or a package or plugin folder 10db
 * chose. A daemon read of a project's registered path uses `readRegisteredConfigFileIn`. `root` is the
 * copy's own root, never a folder below it: a lane can swap such a folder for a link, which resolving the
 * root would follow. Every part of the path a lane can write goes in `relative`.
 */
export function readRepoConfigFileIn(
  root: string,
  relative: string,
  maxBytes: number = REPO_CONFIG_MAX_BYTES,
): string | null {
  const realRoot = realRootOf(root);
  if (realRoot === null) return null;
  return readRepoFileBytesIn(realRoot, relative, maxBytes)?.bytes.toString('utf8') ?? null;
}

/** How a config file under a checkout is read: from a trusted root, or from a project's registered path. */
export type RepoConfigReader = typeof readRepoConfigFileIn;

/**
 * `readRepoConfigFileIn` for a project's registered path, refused when that path leads somewhere else now. A
 * project nested inside another registered checkout has folders above it that checkout's lanes can write, so
 * one could be swapped for a link to a folder the lane filled. Projects are registered by real path, so a
 * root that resolves elsewhere was moved, or its project's row holds a link. The root is resolved once:
 * `openInRoot` refuses a link anywhere in it, so a swap after the check is refused too. The message holds
 * nothing that changes between reads: `repoMcpHash` hashes it.
 */
export function readRegisteredConfigFileIn(
  repoPath: string,
  relative: string,
  maxBytes: number = REPO_CONFIG_MAX_BYTES,
): string | null {
  const realRoot = realRootOf(repoPath);
  if (realRoot === null) return null;
  if (foldPathCase(realRoot) !== foldPathCase(resolve(repoPath)))
    throw new RepoConfigFileError(
      `the project is registered at ${repoPath}, which now leads to ${realRoot}. Put its folder back at ` +
        `${repoPath}, or, if you made that link, remove the link and choose ${realRoot} in the notice on ` +
        "the project's board",
    );
  return readRepoFileBytesIn(realRoot, relative, maxBytes)?.bytes.toString('utf8') ?? null;
}
