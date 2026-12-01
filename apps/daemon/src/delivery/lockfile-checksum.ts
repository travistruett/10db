import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNPM_LOCKFILE } from './install-health';

/** Where the lockfile as committed waits while an install runs on one without its checksum line. */
const BACKUP = join('node_modules', '.10db-lockfile');

const withoutChecksum = (text: string): string =>
  text
    .split('\n')
    .filter((line) => !line.startsWith('pnpmfileChecksum:'))
    .join('\n');

/** A lockfile that is a plain file; a link is never read or written, since it could name anything. */
function isPlainFile(path: string): boolean {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * Puts back a lockfile an install left without its `pnpmfileChecksum` line when the daemon died or was
 * killed mid-install. It acts only when the lockfile is exactly the backup minus that line, so a lockfile
 * a lane or the builder changed since is never overwritten.
 */
export function repairLockfile(dir: string): void {
  const backup = join(dir, BACKUP);
  const lockfile = join(dir, PNPM_LOCKFILE);
  if (!existsSync(backup)) return;
  try {
    if (isPlainFile(backup) && isPlainFile(lockfile)) {
      const saved = readFileSync(backup);
      if (readFileSync(lockfile, 'utf8') === withoutChecksum(saved.toString('utf8')))
        writeFileSync(lockfile, saved);
    }
    rmSync(backup, { force: true });
  } catch {
    // A lockfile that can't be repaired is the next base update's to refuse, as before.
  }
}

/**
 * Runs `run` while the lockfile in `dir` lacks its `pnpmfileChecksum` line, and puts the committed bytes
 * back whatever `run` does, a stop or a timeout included. pnpm compares that line with the pnpmfile an
 * install is told to ignore and fails on the difference; the lockfile's tree already holds what the hook
 * did. A lockfile that is a link, or has no checksum line, is left alone.
 */
export async function withoutPnpmfileChecksum<T>(dir: string, run: () => Promise<T>): Promise<T> {
  const lockfile = join(dir, PNPM_LOCKFILE);
  if (!isPlainFile(lockfile)) return run();
  const original = readFileSync(lockfile);
  const stripped = withoutChecksum(original.toString('utf8'));
  if (stripped === original.toString('utf8')) return run();
  mkdirSync(join(dir, 'node_modules'), { recursive: true });
  writeFileSync(join(dir, BACKUP), original);
  writeFileSync(lockfile, stripped);
  try {
    return await run();
  } finally {
    writeFileSync(lockfile, original);
    rmSync(join(dir, BACKUP), { force: true });
  }
}
