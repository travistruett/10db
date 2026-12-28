import type { ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmod, lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import type { ReviewLabel } from '@10db/contracts';
import type { Logger } from '../log';
import { resolveReviewDoor } from '../paths';
import { sameStart, systemProcessTable } from '../sandbox';
import { readCappedLines } from './capped-lines';
import { DoorOutLine, lineOf, parseLine, SOCKET_FILE } from './lines';
import { rateLimitedWarn } from './rate-limited-warn';
import { PICKER_FILE, TABLE_FILE, type DoorTable } from './table';

/** The daemon's side of the review door. */
export interface DoorHost {
  readonly socketPath: string;
  start(key: Buffer): Promise<void>; // the key goes to the door's stdin
  /** Writes the table by rename, tells the door, and resolves once the door reports that version. */
  setTable(table: DoorTable): Promise<void>;
  onMail(listener: () => void): () => void;
  /**
   * A label's answer bytes since its `quotaFrom`, as the door counts them in this run. A label that
   * left the table and came back restarts from zero, so a listener adds a count a table ended.
   */
  onUsed(
    listener: (used: { label: ReviewLabel; quotaFrom: string; bytes: number }) => void,
  ): () => void;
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
/** The longest line read from the door's stdout or stderr; a longer one is dropped unread. */
const MAX_LINE_BYTES = 4096;

/** The door's process group as started: its leader's pid and `ps`'s start time for it. */
const LedgerRecord = z.strictObject({
  pgid: z.number().int().min(2),
  startedAt: z.string().min(1),
});
type LedgerRecord = z.infer<typeof LedgerRecord>;

/** Puts `content` at `path` through the new file `next` beside it, which a failure removes. */
async function replaceWith(next: string, path: string, content: string): Promise<void> {
  try {
    await writeFile(next, content, { mode: 0o600 });
    await rename(next, path);
  } catch (error) {
    // The first error is the one to report.
    await rm(next, { force: true }).catch(() => undefined);
    throw error;
  }
}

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

/** One start of the door, with what its own stdout has reported. */
interface Running {
  readonly child: ChildProcess;
  readonly pgid: number;
  readonly dispose: () => Promise<void>;
  exited: boolean;
  /** Its stdout and stderr have ended, so every line it wrote was read. */
  closed: boolean;
  stopping: boolean;
  /** The last table version written to this run; each `setTable` must name a higher one. */
  requested: number;
  /** The highest table version this run's stdout reported. */
  reported: number;
  waiters: Waiter[];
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
  /** The picker's built file, copied into the door's folder as `picker.js` at each start; null when none. */
  pickerFile: string | null;
}): DoorHost {
  const socketPath = join(deps.dir, SOCKET_FILE);
  const ledger = join(deps.ledgerDir, LEDGER_FILE);
  const mailListeners = new Set<() => void>();
  const usedListeners = new Set<
    (used: { label: ReviewLabel; quotaFrom: string; bytes: number }) => void
  >();
  const exitListeners = new Set<() => void>();
  let running: Running | null = null;
  let starting = false;
  let dropped = 0;
  const warnDropped = rateLimitedWarn(
    deps.logger,
    'dropped an unreadable line from the review door',
  );
  const warnSays = rateLimitedWarn(deps.logger, 'the review door says');

  const settle = (run: Running, error: Error | null): void => {
    const done =
      error === null ? run.waiters.filter((w) => w.version <= run.reported) : run.waiters;
    run.waiters = run.waiters.filter((w) => !done.includes(w));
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
    await replaceWith(next, ledger, JSON.stringify(record));
  }

  /** The door reads only its folder: the picker's file goes in by rename, or a stale one is removed. */
  async function placePicker(): Promise<void> {
    const target = join(deps.dir, PICKER_FILE);
    // A failed removal never stops the door from starting; at worst a stale file is served.
    const remove = (path: string): Promise<void> =>
      rm(path, { force: true }).catch(() => undefined);
    if (deps.pickerFile === null) {
      await remove(target);
      return;
    }
    const next = `${target}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      await writeFile(next, await readFile(deps.pickerFile), { mode: 0o600 });
      await rename(next, target);
    } catch {
      deps.logger.warn({}, 'the picker file could not be copied into the review door folder');
      await remove(next);
      await remove(target);
    }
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
          : leader.pgid === record.pgid && sameStart(record.startedAt, leader.startedAt);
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

  const drop = (): void => {
    dropped += 1;
    warnDropped({ dropped });
  };

  /** A line from one run's stdout; a run that is no longer the running one is not listened to. */
  function onStdout(run: Running, text: string): void {
    // A run being stopped still reports its last counts; nothing else of it is listened to.
    if (running !== run && !run.stopping) return;
    const line = parseLine(DoorOutLine, text);
    if (running !== run && line?.kind !== 'used') return;
    if (line === null) {
      drop();
      return;
    }
    switch (line.kind) {
      case 'table':
        run.reported = Math.max(run.reported, line.version);
        settle(run, null);
        return;
      case 'mail':
        for (const listener of mailListeners) listener();
        return;
      case 'used': {
        const { label, quotaFrom, bytes } = line;
        for (const listener of usedListeners) listener({ label, quotaFrom, bytes });
        return;
      }
    }
  }

  function watch(run: Running): void {
    const { child } = run;
    if (child.stdout !== null)
      readCappedLines(
        child.stdout,
        MAX_LINE_BYTES,
        (line) => {
          onStdout(run, line);
        },
        drop,
      );
    if (child.stderr !== null)
      readCappedLines(
        child.stderr,
        MAX_LINE_BYTES,
        (line) => {
          warnSays({ line: line.slice(0, 500) });
        },
        () => {
          warnSays({ line: '(a line too long to read)' });
        },
      );
    // A write after the door went away is reported by its exit, not here.
    child.stdin?.on('error', () => undefined);
    child.once('close', () => {
      run.closed = true;
    });
    child.once('exit', (code, signal) => {
      run.exited = true;
      if (run.stopping) return;
      running = null;
      deps.logger.warn({ code, signal }, 'the review door exited');
      settle(run, new DoorHostError('the review door exited before it served the table'));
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
    settle(run, new DoorHostError('the review door was stopped'));
    run.child.stdin?.end();
    await endGroup(run.pgid, () => run.exited && !groupAlive(run.pgid));
    // Its last `used` lines are read before the stop returns.
    await until(() => run.closed, KILL_AFTER_MS);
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
        await placePicker();
        await endRecorded();
        await clearSocket();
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
          closed: false,
          stopping: false,
          requested: -1,
          reported: -1,
          waiters: [],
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
      const { version } = table;
      // A version the run already has would be taken as reported before the door read it.
      if (version <= run.requested)
        throw new DoorHostError(
          `table ${String(version)} is not newer than table ${String(run.requested)}, which the door already has`,
        );
      run.requested = version;
      const next = join(deps.dir, `${TABLE_FILE}.${randomBytes(6).toString('hex')}.tmp`);
      await replaceWith(next, join(deps.dir, TABLE_FILE), JSON.stringify(table));
      const reportedNow = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          run.waiters = run.waiters.filter((w) => w !== waiter);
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
        run.waiters.push(waiter);
      });
      run.child.stdin?.write(lineOf({ kind: 'reload', version }));
      return reportedNow;
    },
    onMail(listener) {
      mailListeners.add(listener);
      return () => mailListeners.delete(listener);
    },
    onUsed(listener) {
      usedListeners.add(listener);
      return () => usedListeners.delete(listener);
    },
    onExit(listener) {
      exitListeners.add(listener);
      return () => exitListeners.delete(listener);
    },
    stop,
  };
}
