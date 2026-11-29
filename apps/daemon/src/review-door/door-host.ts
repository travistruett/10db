import type { ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmod, lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import type { Logger } from '../log';
import { resolveReviewDoor } from '../paths';
import { systemProcessTable } from '../sandbox';
import { DoorOutLine, lineOf, parseLine, SOCKET_FILE } from './lines';
import { TABLE_FILE, type DoorTable } from './table';

/** The daemon's side of the review door. */
export interface DoorHost {
  readonly socketPath: string;
  start(key: Buffer): Promise<void>; // the key goes to the door's stdin
  /** Writes the table by rename, tells the door, and resolves once the door reports that version. */
  setTable(table: DoorTable): Promise<void>;
  onMail(listener: () => void): () => void;
  /** The door went away without `stop`. */
  onExit(listener: () => void): () => void;
  stop(): Promise<void>;
}
/** Starts the door's entry in its own process group; `dispose` removes what the launch made. */
export type DoorLaunch = (run: { entry: string; dir: string }) => Promise<{
  child: ChildProcess;
  dispose(): Promise<void>;
}>;

/** The door could not be started, or did not answer. */
export class DoorHostError extends Error {
  override readonly name = 'DoorHostError';
}

/** macOS holds a socket path to 104 bytes; this leaves room and is the same on every platform. */
const MAX_SOCKET_BYTES = 100;
const TABLE_TIMEOUT_MS = 5_000;
const KILL_AFTER_MS = 3_000;
const POLL_MS = 50;
const LEDGER_FILE = 'review-door.json';

/** The door's process group as started: its leader's pid and `ps`'s start time for it. */
const LedgerRecord = z.strictObject({
  pgid: z.number().int().min(2),
  startedAt: z.string().min(1),
});
type LedgerRecord = z.infer<typeof LedgerRecord>;

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** True while any process is in the group. */
function groupAlive(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (error) {
    // EPERM: a process is there, if not one this user may signal.
    return error instanceof Error && 'code' in error && error.code === 'EPERM';
  }
}

function signalGroup(pgid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pgid, signal);
  } catch {
    // The group is gone.
  }
}

/** Waits until `done` holds, polling, for at most `ms`; says whether it held. */
async function until(done: () => boolean, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (!done()) {
    if (Date.now() >= deadline) return false;
    await delay(POLL_MS);
  }
  return true;
}

/** SIGTERM to the group, SIGKILL to what is left after 3 s. */
async function endGroup(pgid: number, gone: () => boolean): Promise<void> {
  signalGroup(pgid, 'SIGTERM');
  if (await until(gone, KILL_AFTER_MS)) return;
  signalGroup(pgid, 'SIGKILL');
  await until(gone, KILL_AFTER_MS);
}

/** True when a process accepts a connection on the socket. */
function socketAnswers(path: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(path);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => {
      resolve(false);
    });
  });
}

interface Waiter {
  readonly version: number;
  resolve(): void;
  reject(error: Error): void;
}

interface Running {
  readonly child: ChildProcess;
  readonly pgid: number;
  readonly dispose: () => Promise<void>;
  exited: boolean;
  stopping: boolean;
}

/**
 * Runs the review door: makes its folder, starts it through `launch` in its own process group,
 * hands it the key on stdin, and writes its table. A group a dead daemon left running is ended
 * before a start. The door's own exit is reported to `onExit`; restarting it is the caller's.
 */
export function createDoorHost(deps: {
  dir: string;
  launch: DoorLaunch;
  ledgerDir: string;
  logger: Logger;
}): DoorHost {
  const socketPath = join(deps.dir, SOCKET_FILE);
  const ledger = join(deps.ledgerDir, LEDGER_FILE);
  const mailListeners = new Set<() => void>();
  const exitListeners = new Set<() => void>();
  let waiters: Waiter[] = [];
  let running: Running | null = null;
  let starting = false;
  let reported = -1;
  let dropped = 0;

  const settle = (error: Error | null): void => {
    const done = error === null ? waiters.filter((w) => w.version <= reported) : waiters;
    waiters = waiters.filter((w) => !done.includes(w));
    for (const waiter of done) {
      if (error === null) waiter.resolve();
      else waiter.reject(error);
    }
  };

  async function readLedger(): Promise<LedgerRecord | null> {
    let text: string;
    try {
      text = await readFile(ledger, 'utf8');
    } catch {
      return null;
    }
    return parseLine(LedgerRecord, text);
  }

  async function writeLedger(record: LedgerRecord): Promise<void> {
    await mkdir(deps.ledgerDir, { recursive: true, mode: 0o700 });
    const next = `${ledger}.${randomBytes(6).toString('hex')}.tmp`;
    await writeFile(next, JSON.stringify(record), { mode: 0o600 });
    await rename(next, ledger);
  }

  /**
   * Ends the group a ledger names when it is still the one started: its leader runs with the start
   * time recorded, or the leader is gone and the group lives on (a pid is not reused as a group's id
   * while the group exists). A leader with another start time is a process that took the pid.
   */
  async function endRecorded(): Promise<void> {
    const record = await readLedger();
    if (record !== null && record.pgid !== process.pid) {
      const rows = await systemProcessTable();
      const leader = rows.find((row) => row.pid === record.pgid);
      const ours =
        leader === undefined
          ? rows.some((row) => row.pgid === record.pgid)
          : leader.pgid === record.pgid && leader.startedAt === record.startedAt;
      if (ours) {
        deps.logger.warn({ pgid: record.pgid }, 'ending a review door left by an earlier start');
        await endGroup(record.pgid, () => !groupAlive(record.pgid));
      }
    }
    await rm(ledger, { force: true });
  }

  /** Removes a socket a dead door left; a live one is another door, and an error. */
  async function clearSocket(): Promise<void> {
    let isSocket: boolean;
    try {
      isSocket = (await lstat(socketPath)).isSocket();
    } catch {
      return;
    }
    if (!isSocket)
      throw new DoorHostError(`${socketPath} is not a socket; remove it and start again`);
    if (await socketAnswers(socketPath))
      throw new DoorHostError(`another review door is listening on ${socketPath}; stop it first`);
    await rm(socketPath, { force: true });
  }

  function onStdout(text: string): void {
    const line = parseLine(DoorOutLine, text);
    if (line === null) {
      dropped += 1;
      deps.logger.warn({ dropped }, 'dropped an unreadable line from the review door');
      return;
    }
    switch (line.kind) {
      case 'table':
        reported = Math.max(reported, line.version);
        settle(null);
        return;
      case 'mail':
        for (const listener of mailListeners) listener();
        return;
    }
  }

  function watch(run: Running): void {
    const { child } = run;
    if (child.stdout !== null) createInterface({ input: child.stdout }).on('line', onStdout);
    if (child.stderr !== null)
      createInterface({ input: child.stderr }).on('line', (line) => {
        deps.logger.warn({ line: line.slice(0, 500) }, 'the review door says');
      });
    // A write after the door went away is reported by its exit, not here.
    child.stdin?.on('error', () => undefined);
    child.once('exit', (code, signal) => {
      run.exited = true;
      if (run.stopping) return;
      running = null;
      deps.logger.warn({ code, signal }, 'the review door exited');
      settle(new DoorHostError('the review door exited before it served the table'));
      // srt's host is gone; nothing it started is left to hold the socket.
      signalGroup(run.pgid, 'SIGKILL');
      void run
        .dispose()
        .catch((error: unknown) => {
          deps.logger.warn({ err: error }, "the review door's sandbox files were not removed");
        })
        .then(() => rm(ledger, { force: true }));
      for (const listener of exitListeners) listener();
    });
  }

  async function stop(): Promise<void> {
    const run = running;
    if (run === null) return;
    running = null;
    run.stopping = true;
    settle(new DoorHostError('the review door was stopped'));
    run.child.stdin?.end();
    await endGroup(run.pgid, () => run.exited && !groupAlive(run.pgid));
    await run.dispose();
    await rm(ledger, { force: true });
  }

  return {
    socketPath,
    async start(key) {
      if (running !== null || starting) throw new DoorHostError('the review door is running');
      if (Buffer.byteLength(socketPath) > MAX_SOCKET_BYTES)
        throw new DoorHostError(
          `the review door's socket path is over ${String(MAX_SOCKET_BYTES)} bytes: ${socketPath}`,
        );
      starting = true;
      try {
        await mkdir(deps.dir, { recursive: true, mode: 0o700 });
        await chmod(deps.dir, 0o700);
        await endRecorded();
        await clearSocket();
        reported = -1;
        const launched = await deps.launch({ entry: resolveReviewDoor(), dir: deps.dir });
        const { child } = launched;
        const pgid = child.pid;
        if (pgid === undefined) {
          await launched.dispose();
          throw new DoorHostError('the review door did not start');
        }
        const run: Running = {
          child,
          pgid,
          dispose: () => launched.dispose(),
          exited: false,
          stopping: false,
        };
        running = run;
        watch(run);
        try {
          const row = (await systemProcessTable()).find((r) => r.pid === pgid);
          if (row !== undefined) await writeLedger({ pgid, startedAt: row.startedAt });
        } catch (error) {
          // A door with no record could outlive this daemon's next start unseen.
          await stop();
          throw error;
        }
        child.stdin?.write(lineOf({ kind: 'key', key: key.toString('base64') }));
      } finally {
        starting = false;
      }
    },
    async setTable(table) {
      const run = running;
      if (run === null) throw new DoorHostError('the review door is not running');
      const next = join(deps.dir, `${TABLE_FILE}.${randomBytes(6).toString('hex')}.tmp`);
      await writeFile(next, JSON.stringify(table), { mode: 0o600 });
      await rename(next, join(deps.dir, TABLE_FILE));
      const { version } = table;
      const reportedNow = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters = waiters.filter((w) => w !== waiter);
          reject(new DoorHostError(`the review door did not report table ${String(version)}`));
        }, TABLE_TIMEOUT_MS);
        const waiter: Waiter = {
          version,
          resolve: () => {
            clearTimeout(timer);
            resolve();
          },
          reject: (error) => {
            clearTimeout(timer);
            reject(error);
          },
        };
        waiters.push(waiter);
      });
      run.child.stdin?.write(lineOf({ kind: 'reload', version }));
      settle(null);
      return reportedNow;
    },
    onMail(listener) {
      mailListeners.add(listener);
      return () => mailListeners.delete(listener);
    },
    onExit(listener) {
      exitListeners.add(listener);
      return () => exitListeners.delete(listener);
    },
    stop,
  };
}
