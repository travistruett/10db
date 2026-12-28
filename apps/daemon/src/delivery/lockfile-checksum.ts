import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { readRepoFileBytesIn } from '../sessions';
import { MAX_LOCKFILE_BYTES, PNPM_LOCKFILE } from './install-health';

const withoutChecksum = (text: string): string =>
  text
    .split('\n')
    .filter((line) => !line.startsWith('pnpmfileChecksum:'))
    .join('\n');

/**
 * Where the lockfile as committed waits while an install runs on one without its checksum line: the
 * daemon's own folder, never the worktree, which the sandboxed install and a lane can write.
 */
export function lockfileBackupPath(dataDir: string, packageDir: string): string {
  return join(
    dataDir,
    'lockfile-backups',
    createHash('sha256').update(packageDir).digest('hex').slice(0, 32),
  );
}

/**
 * The bytes of the lockfile of the pnpm package at `packageDir` in the copy at `root`, opened by
 * `openInRoot` under the copy's root so neither it nor a folder on its way, the package's own
 * included, is followed if it is a link, and a FIFO never blocks; null when it is not a plain file
 * within the cap.
 */
function readPlain(root: string, packageDir: string): Buffer | null {
  try {
    return (
      readRepoFileBytesIn(
        realpathSync.native(root),
        join(packageDir, PNPM_LOCKFILE),
        MAX_LOCKFILE_BYTES,
      )?.bytes ?? null
    );
  } catch {
    return null;
  }
}

/**
 * Puts `bytes` at `path` through a new file beside it (never a link, never an existing name) renamed over
 * it, so a link planted at `path` is replaced and never written through. A folder at `path` is left alone.
 */
function replaceFile(path: string, bytes: Buffer): boolean {
  try {
    if (lstatSync(path).isDirectory()) return false;
  } catch {
    // Gone is fine: the rename makes it.
  }
  const temp = join(dirname(path), `.10db-${randomBytes(6).toString('hex')}.tmp`);
  const fd = openSync(
    temp,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
    0o644,
  );
  try {
    try {
      // Writes every byte: one `writeSync` may write only some.
      writeFileSync(fd, bytes);
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    try {
      rmSync(temp, { force: true });
    } catch {
      // The first error is the one to report.
    }
    throw error;
  }
  try {
    renameSync(temp, path);
    return true;
  } catch {
    rmSync(temp, { force: true });
    return false;
  }
}

/**
 * Puts back a lockfile an install left without its `pnpmfileChecksum` line when the daemon died or was
 * killed mid-install. It acts only when the lockfile is exactly the backup minus that line, so a lockfile
 * a lane or the builder changed since is never overwritten. The lockfile is that of the pnpm package
 * at `packageDir` in the copy at `root`.
 */
export function repairLockfile(root: string, packageDir: string, backup: string): void {
  const saved = ((): Buffer | null => {
    try {
      return readFileSync(backup);
    } catch {
      return null;
    }
  })();
  if (saved === null) return;
  try {
    const now = readPlain(root, packageDir);
    if (now !== null && now.toString('utf8') === withoutChecksum(saved.toString('utf8')))
      replaceFile(join(root, packageDir, PNPM_LOCKFILE), saved);
  } catch {
    // A lockfile that can't be repaired is the next base update's to refuse, as before.
  }
  rmSync(backup, { force: true });
}

/**
 * Runs `run` while the lockfile of the pnpm package at `packageDir` in the copy at `root` lacks its
 * `pnpmfileChecksum` line, and puts the committed bytes back whatever `run` does, a stop or a timeout
 * included. pnpm compares that line with the pnpmfile an install is told to ignore and fails on the
 * difference; the lockfile's tree already holds what the hook did. A lockfile that is a link or behind
 * one, or has no checksum line, is left alone. Every write replaces the lockfile by rename, so a link
 * the install planted at its name is replaced, never followed.
 */
export async function withoutPnpmfileChecksum<T>(
  root: string,
  packageDir: string,
  backup: string,
  run: () => Promise<T>,
): Promise<T> {
  const lockfile = join(root, packageDir, PNPM_LOCKFILE);
  const original = readPlain(root, packageDir);
  if (original === null) return run();
  const stripped = withoutChecksum(original.toString('utf8'));
  if (stripped === original.toString('utf8')) return run();
  mkdirSync(dirname(backup), { recursive: true });
  writeFileSync(backup, original);
  if (!replaceFile(lockfile, Buffer.from(stripped))) return run();
  try {
    return await run();
  } finally {
    if (replaceFile(lockfile, original)) rmSync(backup, { force: true });
  }
}
