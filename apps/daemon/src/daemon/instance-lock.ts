import { execFile } from 'node:child_process';
import { readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import Database from 'better-sqlite3';
import { z } from 'zod';
import { systemClock, type Clock } from '../clock';
import { outboundFetch } from '../outbound';
import { readRuntimeInfo } from '../runtime-files';

const run = promisify(execFile);

/** How long a holder that runs but does not answer /health keeps the lock. */
const HOLDER_SILENCE_MS = 10_000;
/** The wait between two /health probes of the holder. */
const HEALTH_POLL_MS = 1_000;
/** How long one /health probe may take. */
const HEALTH_TIMEOUT_MS = 2_000;
/** How long a killed holder gets to leave the process table. */
const KILL_WAIT_MS = 5_000;
const KILL_POLL_MS = 100;
/**
 * How much later than the lock was written its holder must have started to count as a stranger. ps
 * reports whole seconds, and a clock stepped back between a daemon's start and its write of the lock
 * would make the daemon look younger than its own lock.
 */
const STRANGER_MARGIN_MS = 60_000;
const LOCK_FILE = 'daemon.lock';
const EXCLUSION_FILE = 'daemon.lock.sqlite';
const HEALTH_PATH = '/health';

export class AlreadyRunningError extends Error {
  override readonly name = 'AlreadyRunningError';
  readonly pid: number;
  constructor(pid: number) {
    super(`Another 10db daemon is running (pid ${String(pid)})`);
    this.pid = pid;
  }
}

export interface InstanceLockOptions {
  /** How long the holder may stay silent on /health before it is killed and replaced. */
  readonly silenceMs?: number;
  readonly clock?: Clock;
  readonly nativeBinding?: string;
}

interface LockIdentity {
  readonly pid: number;
  readonly device: number;
  readonly inode: number;
  readonly modifiedAt: number;
}

function lockIdentity(path: string): LockIdentity | null {
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return null;
    throw error;
  }
  const pid = Number(raw);
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    const stat = statSync(path);
    return { pid, device: stat.dev, inode: stat.ino, modifiedAt: stat.mtimeMs };
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return null;
    throw error;
  }
}

function sameIdentity(left: LockIdentity | null, right: LockIdentity): boolean {
  return (
    left !== null &&
    left.pid === right.pid &&
    left.device === right.device &&
    left.inode === right.inode &&
    left.modifiedAt === right.modifiedAt
  );
}

/** Runs one short lock-file decision under exclusion owned by SQLite and released on process death. */
function withLockExclusion<T>(
  dataDir: string,
  nativeBinding: string | undefined,
  decide: () => T,
): T {
  const db = new Database(
    join(dataDir, EXCLUSION_FILE),
    nativeBinding === undefined ? {} : { nativeBinding },
  );
  db.pragma('busy_timeout = 5000');
  try {
    db.exec('BEGIN EXCLUSIVE');
    try {
      const result = decide();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  } finally {
    db.close();
  }
}

function hasCode(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return hasCode(error, 'EPERM');
  }
}

/** How long one read of the holder's state may take. */
const PS_TIMEOUT_MS = 5_000;

const HolderState = z.object({ stat: z.string().min(1), lstart: z.string().min(1) });
type HolderState = z.infer<typeof HolderState>;

/**
 * The holder's process state and OS start time, or null when they can't be read: ps could not run
 * (it is setuid, and a sandbox refuses it), found no such pid, or printed something else. Null
 * means unknown, never dead.
 */
async function holderState(pid: number): Promise<HolderState | null> {
  try {
    // ps prints the start time as local time with no zone, and the caller parses it with `Date`, so
    // ps must print in the zone this process parses in: its `TZ` when set, the system's otherwise.
    const zone = process.env['TZ'];
    const { stdout } = await run('/bin/ps', ['-o', 'stat=', '-o', 'lstart=', '-p', String(pid)], {
      env: zone === undefined ? { LC_ALL: 'C' } : { LC_ALL: 'C', TZ: zone },
      // A ps that stalls would hang the start before the daemon listens, where nothing watches it; a killed one
      // reads as unknown.
      timeout: PS_TIMEOUT_MS,
    });
    const row = stdout.trim();
    const split = row.search(/\s/);
    if (split < 0) return null;
    const parsed = HolderState.safeParse({
      stat: row.slice(0, split),
      lstart: row.slice(split).trim(),
    });
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** A zombie (`Z`) or a process that is exiting (`E`) holds nothing any more. */
function statMeansGone(stat: string): boolean {
  return stat.startsWith('Z') || stat.includes('E');
}

/** True only on proof: no such pid, or a state read from ps that says zombie or exiting. */
async function gone(pid: number): Promise<boolean> {
  if (!alive(pid)) return true;
  const state = await holderState(pid);
  return state !== null && statMeansGone(state.stat);
}

function runtimeInfo(dataDir: string): ReturnType<typeof readRuntimeInfo> | null {
  try {
    return readRuntimeInfo(dataDir);
  } catch {
    return null;
  }
}

/**
 * True only on proof that the holder started after the lock was written, so it is not the daemon that
 * wrote it but a process that got its pid later. An unreadable start time or lock proves nothing.
 */
async function startedAfterLock(holder: number, lockPath: string): Promise<boolean> {
  const state = await holderState(holder);
  if (state === null) return false;
  const startedMs = new Date(state.lstart).getTime();
  if (Number.isNaN(startedMs)) return false;
  try {
    return startedMs > statSync(lockPath).mtimeMs + STRANGER_MARGIN_MS;
  } catch {
    return false;
  }
}

async function healthAnswers(port: number): Promise<boolean> {
  try {
    const response = await outboundFetch(`http://127.0.0.1:${String(port)}${HEALTH_PATH}`, {
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
    return response.ok;
  } catch {
    return false;
  }
}

function sleep(clock: Clock, ms: number): Promise<void> {
  return new Promise((resolve) => {
    clock.setTimeout(resolve, ms);
  });
}

/**
 * Decides whether the process holding the lock still counts. Returns when the lock may be taken
 * over; throws `AlreadyRunningError` when the holder keeps it.
 *
 * A holder is killed only when all of this holds: `daemon.json` names its pid, its /health stayed
 * silent for `silenceMs`, and ps shows it started no later than `daemon.json` says the daemon did,
 * so it is that daemon and not a stranger that reused the pid. Anything unreadable leaves it alone.
 *
 * A holder `daemon.json` does not name keeps the lock, unless ps shows it started after the lock was
 * written: then it is a stranger, and the lock is taken over without signalling it.
 */
async function settleHolder(
  dataDir: string,
  lockPath: string,
  holder: number,
  silenceMs: number,
  clock: Clock,
  signalIfOwned: () => boolean,
): Promise<void> {
  if (holder === process.pid) throw new AlreadyRunningError(holder);
  if (await gone(holder)) return;
  // daemon.json is written once the holder's server listens and removed on a clean shutdown, so a
  // crash leaves it behind. Without one naming the holder there is no port to probe.
  const info = runtimeInfo(dataDir);
  if (info?.pid !== holder) {
    // A daemon that died before it listened left only its lock. Once its pid is another process's,
    // which a restart of the Mac makes likely, that process would keep the lock for as long as it runs.
    if (await startedAfterLock(holder, lockPath)) return;
    throw new AlreadyRunningError(holder);
  }

  const deadline = clock.now().getTime() + silenceMs;
  for (;;) {
    if (await healthAnswers(info.port)) throw new AlreadyRunningError(holder);
    if (clock.now().getTime() >= deadline) break;
    await sleep(clock, HEALTH_POLL_MS);
  }

  if (!alive(holder)) return;
  const state = await holderState(holder);
  if (state === null) throw new AlreadyRunningError(holder);
  if (statMeansGone(state.stat)) return;
  const startedMs = new Date(state.lstart).getTime();
  if (Number.isNaN(startedMs)) throw new AlreadyRunningError(holder);
  // ps reports whole seconds. A process that started after the daemon wrote daemon.json is not it.
  const daemonStartedMs = Math.floor(new Date(info.startedAt).getTime() / 1000) * 1000;
  if (startedMs > daemonStartedMs) return;

  try {
    if (!signalIfOwned()) return;
  } catch (error) {
    if (hasCode(error, 'ESRCH')) return;
    throw new AlreadyRunningError(holder);
  }
  const killDeadline = clock.now().getTime() + KILL_WAIT_MS;
  while (clock.now().getTime() < killDeadline) {
    if (await gone(holder)) return;
    await sleep(clock, KILL_POLL_MS);
  }
  throw new AlreadyRunningError(holder);
}

/**
 * One daemon per data directory. The lock of a holder that is dead, a zombie or exiting is taken
 * over, and a holder that runs but no longer answers /health is killed first.
 */
export async function acquireInstanceLock(
  dataDir: string,
  options: InstanceLockOptions = {},
): Promise<{ release(): void }> {
  const silenceMs = options.silenceMs ?? HOLDER_SILENCE_MS;
  const clock = options.clock ?? systemClock;
  const path = join(dataDir, LOCK_FILE);
  const claim = (): LockIdentity => {
    rmSync(path, { force: true });
    writeFileSync(path, String(process.pid), { flag: 'wx' });
    const identity = lockIdentity(path);
    if (identity === null) throw new Error(`Could not read the daemon lock at ${path}`);
    return identity;
  };
  const owned = (identity: LockIdentity): { release(): void } => {
    let released = false;
    return {
      release() {
        if (released) return;
        released = true;
        withLockExclusion(dataDir, options.nativeBinding, () => {
          if (sameIdentity(lockIdentity(path), identity)) rmSync(path, { force: true });
        });
      },
    };
  };
  for (;;) {
    const found = withLockExclusion(dataDir, options.nativeBinding, () => {
      const existing = lockIdentity(path);
      if (existing !== null) return { identity: existing, claimed: false };
      return { identity: claim(), claimed: true };
    });
    if (found.claimed) return owned(found.identity);
    if (found.identity.pid === process.pid) throw new AlreadyRunningError(found.identity.pid);
    const signalIfOwned = () =>
      withLockExclusion(dataDir, options.nativeBinding, () => {
        if (!sameIdentity(lockIdentity(path), found.identity)) return false;
        process.kill(found.identity.pid, 'SIGKILL');
        return true;
      });
    await settleHolder(dataDir, path, found.identity.pid, silenceMs, clock, signalIfOwned);
    const claimed = withLockExclusion(dataDir, options.nativeBinding, () => {
      if (!sameIdentity(lockIdentity(path), found.identity)) return null;
      return claim();
    });
    if (claimed !== null) return owned(claimed);
  }
}
