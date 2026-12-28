import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  unlinkSync,
  realpathSync,
  type Stats,
  statSync,
  writeSync,
} from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { realPathOrNull } from '../guard';
import { readAccess, type FileAccessContext } from '../sandbox';
import { LinkInPathError, openInRoot } from '../sessions';
import type { LaneBrowserSession, UploadFile } from '../lane-browser';
import { errorCode } from '../error-code';

type UploadSession = Pick<LaneBrowserSession, 'copy' | 'tempDir'> & {
  readonly fileAccess: FileAccessContext;
  /** A chat's session, so a refusal names the chat's copy. */
  readonly chat?: boolean;
};

const whose = (session: UploadSession): 'chat' | 'lane' => (session.chat ? 'chat' : 'lane');

/** All files of one `browser_upload` call together. */
export const UPLOAD_MAX_BYTES = 50 * 1024 * 1024;

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.csv': 'text/csv',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.json': 'application/json',
  '.html': 'text/html',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.zip': 'application/zip',
  '.xml': 'application/xml',
};

const isAtOrUnder = (path: string, root: string): boolean => {
  const rel = relative(root, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
};

/**
 * Whether the open file is the one `realPath` names now: the same device and inode. A mismatch means a part
 * of the path was swapped between the open and the check.
 */
export function openedFileIs(
  opened: { readonly dev: number | bigint; readonly ino: number | bigint },
  realPath: string,
): boolean {
  try {
    const named = statSync(realPath, { bigint: true });
    return BigInt(opened.dev) === named.dev && BigInt(opened.ino) === named.ino;
  } catch {
    return false;
  }
}

/** Why a path may not be uploaded, or null when it may; `realPath` is a fresh `readAccess`'s answer. */
function accessRefusal(
  spelled: string,
  resolved: string,
  session: UploadSession,
): { readonly realPath: string } | { readonly refused: string } {
  const { access, realPath } = readAccess(resolved, session.fileAccess, false, session.copy);
  if (access === 'protected' || access === 'contains-protected')
    return { refused: `${spelled}: a secret or a file of 10db's own is never uploaded` };
  if (access === 'outside-copy')
    return {
      refused: `${spelled}: in the worktrees folder but outside this ${whose(session)}'s copy`,
    };
  if (access === 'ask')
    return { refused: `${spelled}: outside the ${whose(session)}'s copy and temp dir` };
  const roots = [session.copy, session.tempDir, ...(session.fileAccess.setupReads ?? [])];
  if (!roots.some((root) => isAtOrUnder(realPath, root)))
    return {
      refused: `${spelled}: only files in the ${whose(session)}'s copy or temp dir are uploaded`,
    };
  return { realPath };
}

/** The file's folder lies in none of the roots a lane uploads from. */
class OutsideUploadRoots extends Error {
  override readonly name = 'OutsideUploadRoots';
}

/**
 * Opens `resolved` for an upload by `openInRoot`, under the real path of the root its folder's real path
 * lies in: the lane's copy, its temp dir or a setup folder it reads. The open refuses a link at the file
 * (`LinkInPathError`), and a folder swapped for a link after its real path was taken.
 */
function openUpload(resolved: string, session: UploadSession): number {
  const folder = realpathSync.native(dirname(resolved));
  const roots = [session.copy, session.tempDir, ...(session.fileAccess.setupReads ?? [])];
  for (const root of roots) {
    const real = realPathOrNull(root);
    if (real === null || !isAtOrUnder(folder, real)) continue;
    return openInRoot(real, join(relative(real, folder), basename(resolved)));
  }
  throw new OutsideUploadRoots();
}

/**
 * Opens each path itself (`openUpload`), checks the open file is the one a fresh `realpath` and `readAccess`
 * name (same dev and inode, a regular file) and reads it; refuses the whole call otherwise, naming the path.
 * A relative path is read from the lane's copy.
 */
export function readUploads(
  paths: readonly string[],
  session: UploadSession,
): { readonly files: readonly UploadFile[] } | { readonly refused: string } {
  const files: UploadFile[] = [];
  let total = 0;
  for (const spelled of paths) {
    const resolved = resolve(session.copy, spelled);
    let fd: number;
    try {
      fd = openUpload(resolved, session);
    } catch (error) {
      if (error instanceof OutsideUploadRoots) {
        const checked = accessRefusal(spelled, resolved, session);
        return 'refused' in checked
          ? checked
          : {
              refused: `${spelled}: only files in the ${whose(session)}'s copy or temp dir are uploaded`,
            };
      }
      const code = errorCode(error);
      return {
        refused: `${spelled}: ${error instanceof LinkInPathError ? 'a link is never uploaded' : code === 'ENOENT' ? 'no such file' : 'cannot be opened'}`,
      };
    }
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile()) return { refused: `${spelled}: not a regular file` };
      // A hard link names a file the lane may not read under a path inside its copy.
      if (stat.nlink > 1)
        return { refused: `${spelled}: a file with more than one hard link is never uploaded` };
      total += stat.size;
      if (total > UPLOAD_MAX_BYTES)
        return {
          refused: `${spelled}: the files together are over ${String(UPLOAD_MAX_BYTES / (1024 * 1024))} MB (${String(total)} bytes so far)`,
        };
      const checked = accessRefusal(spelled, resolved, session);
      if ('refused' in checked) return checked;
      if (!openedFileIs(stat, checked.realPath))
        return { refused: `${spelled}: the file changed while it was checked` };
      const bytes = readExactly(fd, stat.size);
      if (bytes === null) return { refused: `${spelled}: the file changed size while it was read` };
      files.push({
        name: basename(resolved),
        mimeType: MIME_TYPES[extname(resolved).toLowerCase()] ?? 'application/octet-stream',
        buffer: bytes,
      });
    } finally {
      closeSync(fd);
    }
  }
  return { files };
}

/** Reads exactly `size` bytes; null when the file holds more or fewer, so its size changed. */
function readExactly(fd: number, size: number): Buffer | null {
  const buffer = Buffer.alloc(size);
  let read = 0;
  while (read < size) {
    const n = readSync(fd, buffer, read, size - read, read);
    if (n === 0) return null;
    read += n;
  }
  return readSync(fd, Buffer.alloc(1), 0, 1, size) === 0 ? buffer : null;
}

const SCREENS_DIR = '10db-screens';

function lstatSyncOrNull(path: string): Stats | null {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}

/**
 * Writes `<tempDir>/10db-screens/<screenId>.png` without following a link; null with why when it can't.
 * The directory is a real one directly under the temp dir's real path, held by descriptor; the file is new
 * (`O_EXCL`). A swap of the directory between its check and the file's creation is detected and undone; the
 * file still lands wherever the path led for that instant, which the lane could read anyway.
 */
export function writeScreenCopy(
  tempDir: string,
  /** The picture's id: a lane screen's, or a chat's conversation file's. */
  screenId: string,
  png: Uint8Array,
): { readonly path: string } | { readonly path: null; readonly why: string } {
  try {
    const realTemp = realpathSync(tempDir);
    const dir = join(tempDir, SCREENS_DIR);
    try {
      mkdirSync(dir, { mode: 0o700 });
    } catch (error) {
      if (errorCode(error) !== 'EEXIST') throw error;
    }
    if (!lstatSync(dir).isDirectory())
      return { path: null, why: `${dir} is not a plain directory` };
    if (realpathSync(dir) !== join(realTemp, SCREENS_DIR))
      return { path: null, why: `${dir} does not lie directly in the temp dir` };
    // The directory is held by descriptor: a swap of it after the check changes its dev or inode.
    const dirFd = openSync(dir, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    try {
      const held = fstatSync(dirFd);
      const path = join(dir, `${screenId}.png`);
      const fd = openSync(
        path,
        constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
        0o600,
      );
      try {
        // The file was opened by path, which follows a directory the lane swapped for a link. Before a
        // byte is written, the path must name this very file in the directory held by descriptor: a swap
        // and swap back leaves the path without it. At worst an empty file stays where the link led.
        const now = lstatSync(dir);
        const made = fstatSync(fd);
        const named = lstatSyncOrNull(path);
        const intact =
          now.dev === held.dev &&
          now.ino === held.ino &&
          named !== null &&
          named.isFile() &&
          named.dev === made.dev &&
          named.ino === made.ino &&
          named.nlink === 1;
        if (!intact) {
          if (named !== null && named.ino === made.ino && named.dev === made.dev) unlinkSync(path);
          return { path: null, why: `${dir} changed while the copy was written` };
        }
        writeSync(fd, png);
      } finally {
        // Closed here only: a number closed twice can by then be another open file's.
        closeSync(fd);
      }
      return { path };
    } finally {
      closeSync(dirFd);
    }
  } catch (error) {
    return { path: null, why: error instanceof Error ? error.message : 'the copy was not written' };
  }
}
