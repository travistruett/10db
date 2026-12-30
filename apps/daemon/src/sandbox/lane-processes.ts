import { randomBytes } from 'node:crypto';
import {
  closeSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import {
  sameStart,
  type OpenPathReader,
  type ProcessRow,
  type ProcessTable,
} from './process-table';
import { isEqualOrUnder } from './protected-reads';
import { daemonMarkName, processAlive } from './stale-files';
import { SandboxTempDirError } from './temp-dir';

/**
 * Stops what a lane's commands start when its session ends, however it ends, and after a daemon
 * that died without stopping them.
 *
 * Claude Code runs a lane's commands as its own children, and a command can leave processes
 * running (`(while :; do :; done) &`). When the session ends, those lose their parent and go to
 * launchd, so a walk down from the session's pid finds nothing. So the watch samples the tree while
 * the session runs and remembers every process it saw, by pid and start time. It also remembers
 * their process groups: a group outlives its leader, so a process forked after the last sample into
 * a group the watch knows is found too. The daemon's own group is never one of them: Claude Code is
 * spawned into it, and it is the group the daemon was started in (a terminal's job, the app's), so
 * a session's process in it is signalled by pid alone. A command that returns at once
 * (`pnpm dev &`) hands its job to launchd before any sample sees its shell, so a child of launchd
 * started since the session began is the session's too when it holds a path in the session's own
 * temp dir: its working directory or an open file, such as the output file Claude Code gives each
 * command there, which a job with no redirection of its own inherits. Its open paths are read
 * (`lsof`) once. Working in the checkout alone never makes a process the session's: in Your folder
 * mode, for local delivery and in a batch worktree, other lanes and the builder run their own jobs
 * there. The memory is a ledger file in the files root, named for the daemon that keeps it and naming
 * that daemon's group, which neither a lane's commands nor its file tools may write, so a daemon
 * that restarts finds and stops what a dead one left, sparing the dead one's group as it did, even
 * while another daemon shares the root. A ledger whose processes could not be stopped is swept
 * again while the daemon runs. The process environment is never read, and nothing is signalled
 * unless its pid and start time still match.
 */

/**
 * What keeps a ledger: a lane or gate session, a preview's app, or a lane browser. Only a session's
 * names processes a lane may have started.
 */
export const LedgerKind = { Session: 'session', Preview: 'preview', Browser: 'browser' } as const;
export type LedgerKind = (typeof LedgerKind)[keyof typeof LedgerKind];

/** What the watch remembers about one process. */
export interface ProcessMember {
  readonly pid: number;
  /** `ps`'s start time: a recycled pid has another one, and is left alone. */
  readonly startedAt: string;
  /** The process group when last seen; 0 when not yet known. */
  readonly pgid: number;
}

type Signaller = (target: number, signal: NodeJS.Signals) => boolean;

type Timers = NonNullable<LaneProcessWatchDeps['timers']>;

/** What a watch could not do, told to `onError` each time it fails. */
export const LaneProcessFailure = {
  /** Write its ledger: a daemon that dies then leaves running what the ledger lacks. */
  Ledger: 'ledger',
  /** Read the process table: nothing new is seen until a reading succeeds. */
  Table: 'table',
  /** Read what processes have open or listen on: a job a command handed off at once may go unnamed. */
  OpenPaths: 'open_paths',
} as const;
export type LaneProcessFailure = (typeof LaneProcessFailure)[keyof typeof LaneProcessFailure];

export interface LaneProcessDeps {
  /** A fresh reading of the machine's processes. */
  readonly table: ProcessTable;
  /** The reading the periodic samples use; may be shared among sessions. Defaults to `table`. */
  readonly sampleTable?: ProcessTable;
  /** Sends a signal; negative targets are process groups. False when nothing was there to signal. */
  readonly signal?: Signaller;
  readonly sleep?: (ms: number) => Promise<void>;
  /** The daemon's own pid, which is never signalled, nor is its process group. */
  readonly ownPid?: number;
  /** How long a process gets to exit after SIGTERM before SIGKILL. */
  readonly graceMs?: number;
  readonly pollMs?: number;
}

export interface LaneProcessWatchDeps extends LaneProcessDeps {
  /** Where the watch writes what it has seen; null keeps it in memory only. */
  readonly ledger: string | null;
  /** What keeps the ledger, written into it; a session's when absent. */
  readonly ledgerKind?: LedgerKind;
  /**
   * True for a session whose own process may return and leave its work running (a started app): what
   * stays in the root's process group, started since the root, is the session's after the root is gone.
   */
  readonly keepRootGroup?: boolean;
  /** Reads processes' open paths; without it, launchd's children are never named. */
  readonly openPaths?: OpenPathReader;
  /**
   * The session's own temp dir, spelled as given and as `lsof` reports it (links resolved): a child
   * of launchd started since the session began that works in it or holds a file open in it is the
   * session's. Never a checkout, which other lanes and the builder share.
   */
  readonly places?: readonly string[];
  /** How often the tree is sampled while the session runs. */
  readonly intervalMs?: number;
  readonly timers?: {
    setTimeout(fn: () => void, ms: number): { cancel(): void };
  };
  /** Told what the watch could not do, each time; a sample runs every second. */
  readonly onError?: (failure: LaneProcessFailure, error: unknown) => void;
}

/** How a session's processes are read, sampled and signalled: the watch's deps without its ledger. */
export type LaneProcessSetup = Omit<
  LaneProcessWatchDeps,
  'ledger' | 'ledgerKind' | 'onError' | 'places'
>;

export interface LaneProcessWatch {
  /**
   * Starts watching under the session's own process, sampling now and then on an interval. With no
   * start time (`ps` failed as the session started) the watch reads the process itself: each sample
   * reads the table fresh until one lists the pid. Resolves true once the session's own process is
   * known, false while no reading has listed it. Never rejects.
   */
  track(root: { readonly pid: number; readonly startedAt: string | null }): Promise<boolean>;
  /** Reads the processes now rather than at the next sample, for a caller about to ask who the session's are. */
  look(): Promise<void>;
  /**
   * Remembers the pids `prove` names of a fresh reading: processes the caller can show are the session's though
   * nothing here ties them to it, such as a server that left its tree and groups before any sample. `since` is when
   * the session's own process started, in ms; nothing is asked while that is unknown. They are then followed and
   * stopped as the rest are, by pid and start time. A reading or a proof that fails adds nothing. Never rejects.
   */
  adopt(
    prove: (rows: readonly ProcessRow[], since: number) => Promise<ReadonlySet<number>>,
  ): Promise<void>;
  /**
   * Stops sampling and stops every process the session started that still runs. Rejects when the
   * machine's processes cannot be read, or no reading ever listed the session's own process, having
   * stopped nothing it could not identify.
   */
  end(): Promise<void>;
  /** True while it remembers processes it has not stopped: tracked, and not ended successfully. */
  pending(): boolean;
  /**
   * Remembers what the session runs now (the agent and the servers it started), so `endJobs` leaves
   * those alone. Run it at the session's first command; a later call keeps the first mark.
   */
  markOwn(): void;
  /**
   * Stops the jobs the session's commands started since `markOwn` (a dev server left running with
   * `&`), and leaves the session running: the agent, its servers and anything it started outside a
   * shell stay. A job is a process started after the mark that runs under a shell, or that lost its
   * parent. Without `comm` in the table, everything started after the mark is a job. Resolves once
   * they are stopped (SIGTERM, then SIGKILL after the grace, at most `MAX_ROUNDS` rounds). Rejects
   * when the machine's processes cannot be read, having stopped nothing.
   */
  endJobs(): Promise<void>;
  /** The processes it remembers now, the session's own among them, by pid and start time. */
  members(): readonly ProcessMember[];
}

const SHELLS: ReadonlySet<string> = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'tcsh']);

/** Whether `ps`'s program name is a shell (`/bin/zsh`, `-bash` for a login shell). */
function isShell(comm: string | undefined): boolean {
  if (comm === undefined) return false;
  const name = comm.slice(comm.lastIndexOf('/') + 1).replace(/^-/, '');
  return SHELLS.has(name);
}

const DEFAULT_INTERVAL_MS = 1_000;
const DEFAULT_GRACE_MS = 1_500;
const DEFAULT_POLL_MS = 100;
/** How many times the tree is read and signalled again: a stopped process can have forked just before. */
const MAX_ROUNDS = 4;

/** What a session's processes could not be watched for. */
class LaneProcessWatchError extends Error {
  override readonly name = 'LaneProcessWatchError';
}

function defaultSignal(target: number, signal: NodeJS.Signals): boolean {
  try {
    process.kill(target, signal);
    return true;
  } catch {
    return false;
  }
}

const defaultTimers: Timers = {
  setTimeout(fn, ms) {
    const handle = setTimeout(fn, ms);
    handle.unref();
    return {
      cancel: () => {
        clearTimeout(handle);
      },
    };
  },
};

/**
 * Process groups never followed or signalled beside launchd's and the daemon's own: the group of the
 * daemon that kept a ledger, which it was started in (a terminal's job, the app's) and Claude Code
 * was spawned into. Null when that group is not known, and then no group is: each process is
 * signalled by its pid alone.
 */
type SparedGroups = readonly number[] | null;

/**
 * Which processes may never be signalled: launchd, the daemon, the group it leads or is in, and the
 * `spared` groups.
 */
function protection(rows: readonly ProcessRow[], ownPid: number, spared: SparedGroups) {
  const own = rows.find((r) => r.pid === ownPid);
  return {
    pid: (pid: number): boolean => pid <= 1 || pid === ownPid,
    group: (pgid: number): boolean =>
      spared === null ||
      pgid <= 1 ||
      pgid === ownPid ||
      pgid === own?.pgid ||
      spared.includes(pgid),
  };
}

/**
 * The processes in `rows` that belong to the session: the known ones that still run (same pid and
 * start time), everything below them, and everything in the groups they are in but protected ones.
 */
function findMembers(
  rows: readonly ProcessRow[],
  known: readonly ProcessMember[],
  ownPid: number,
  spared: SparedGroups,
): ProcessMember[] {
  const guard = protection(rows, ownPid, spared);
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  const children = new Map<number, ProcessRow[]>();
  const groups = new Map<number, ProcessRow[]>();
  for (const row of rows) {
    children.set(row.ppid, [...(children.get(row.ppid) ?? []), row]);
    groups.set(row.pgid, [...(groups.get(row.pgid) ?? []), row]);
  }
  const found = new Map<number, ProcessRow>();
  const queue: ProcessRow[] = [];
  const take = (row: ProcessRow): void => {
    if (guard.pid(row.pid) || found.has(row.pid)) return;
    found.set(row.pid, row);
    queue.push(row);
  };
  for (const member of known) {
    const row = byPid.get(member.pid);
    if (row !== undefined && sameStart(member.startedAt, row.startedAt)) take(row);
  }
  const seenGroups = new Set<number>();
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    for (const child of children.get(next.pid) ?? []) take(child);
    if (!guard.group(next.pgid) && !seenGroups.has(next.pgid)) {
      seenGroups.add(next.pgid);
      for (const mate of groups.get(next.pgid) ?? []) take(mate);
    }
  }
  return [...found.values()].map((r) => ({ pid: r.pid, startedAt: r.startedAt, pgid: r.pgid }));
}

/** Signals the group of each member (never a protected one) and each member, SIGTERM or SIGKILL. */
function signalAll(
  members: readonly ProcessMember[],
  signal: NodeJS.Signals,
  send: Signaller,
  rows: readonly ProcessRow[],
  ownPid: number,
  spared: SparedGroups,
): void {
  const guard = protection(rows, ownPid, spared);
  for (const pgid of new Set(members.map((m) => m.pgid))) {
    if (!guard.group(pgid)) send(-pgid, signal);
  }
  for (const member of members) {
    if (!guard.pid(member.pid)) send(member.pid, signal);
  }
}

/**
 * Stops every process in `known` that still runs, and what it started, SIGTERM first and SIGKILL to
 * what is left after the grace, following and signalling no `spared` group. Returns how many
 * distinct processes it signalled. Throws when the process table cannot be read.
 */
async function terminateMembers(
  known: readonly ProcessMember[],
  deps: LaneProcessDeps,
  spared: SparedGroups,
): Promise<number> {
  const send = deps.signal ?? defaultSignal;
  const sleep = deps.sleep ?? delay;
  const ownPid = deps.ownPid ?? process.pid;
  const grace = deps.graceMs ?? DEFAULT_GRACE_MS;
  const poll = deps.pollMs ?? DEFAULT_POLL_MS;
  const stopped = new Set<number>();
  let remembered = [...known];
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const rows = await deps.table();
    const alive = findMembers(rows, remembered, ownPid, spared);
    if (alive.length === 0) break;
    remembered = alive;
    for (const member of alive) stopped.add(member.pid);
    signalAll(alive, 'SIGTERM', send, rows, ownPid, spared);
    let waited = 0;
    let left = alive;
    while (waited < grace) {
      await sleep(poll);
      waited += poll;
      left = findMembers(await deps.table(), alive, ownPid, spared);
      if (left.length === 0) break;
    }
    if (left.length > 0) {
      const latest = await deps.table();
      for (const member of left) stopped.add(member.pid);
      signalAll(left, 'SIGKILL', send, latest, ownPid, spared);
      remembered = left;
    }
  }
  return stopped.size;
}

/** A ledger's next content goes to a file of its own beside it: `<ledger>.<12 hex>.tmp`. */
const STAGING_SUFFIX = '.tmp';

/**
 * Replaces a ledger's content in one step, so a daemon killed while it writes leaves the last whole
 * ledger: the text goes to a new file of its own, which is then renamed over the ledger.
 */
function writeLedger(file: string, text: string): void {
  const staging = `${file}.${randomBytes(6).toString('hex')}${STAGING_SUFFIX}`;
  // `wx` never follows a link or reuses a file someone else left at the name.
  const fd = openSync(staging, 'wx', 0o600);
  try {
    try {
      writeFileSync(fd, text);
    } finally {
      closeSync(fd);
    }
    renameSync(staging, file);
  } catch (error) {
    try {
      rmSync(staging, { force: true });
    } catch {
      // A sweep or the next start removes it once the session is gone; it is never read.
    }
    throw error;
  }
}

/** Watches one lane session's processes; see the module comment. */
export function createLaneProcessWatch(deps: LaneProcessWatchDeps): LaneProcessWatch {
  const timers = deps.timers ?? defaultTimers;
  const interval = deps.intervalMs ?? DEFAULT_INTERVAL_MS;
  const ownPid = deps.ownPid ?? process.pid;
  const sampleTable = deps.sampleTable ?? deps.table;
  let known: ProcessMember[] = [];
  /** The pid of the session's own process while no reading has given its start time. */
  let unread: number | null = null;
  /** Set once a reading showed that a started app's command ended, unread, and left nothing in its group. */
  let rootGone = false;
  let saved = '';
  /** Whether the session is being watched; `end` clears it while a sample may be in flight. */
  const watching = { on: false };
  const isWatching = (): boolean => watching.on;
  let timer: { cancel(): void } | null = null;
  /**
   * The daemon's own process group, from the first reading that lists the daemon: a later daemon
   * that reaps the ledger spares it, as this one does.
   */
  let daemonGroup: number | null = null;
  const report = (failure: LaneProcessFailure, error: unknown): void => {
    deps.onError?.(failure, error);
  };

  function persist(): void {
    if (deps.ledger === null) return;
    const text = JSON.stringify({
      version: 1,
      kind: deps.ledgerKind ?? LedgerKind.Session,
      daemonGroup,
      members: known,
    });
    if (text === saved) return;
    try {
      writeLedger(deps.ledger, text);
      saved = text;
    } catch (error) {
      report(LaneProcessFailure.Ledger, error);
    }
  }

  function noteDaemonGroup(rows: readonly ProcessRow[]): void {
    daemonGroup ??= rows.find((r) => r.pid === ownPid)?.pgid ?? null;
  }

  const places = deps.places ?? [];
  /** The session's own process's start, in ms; NaN when unknown, and then the time doesn't narrow. */
  let since = Number.NaN;
  /** The root's process group and start, kept past the root's exit when `keepRootGroup` is set. */
  let rootGroup: { readonly pgid: number; readonly since: number } | null = null;
  /**
   * What runs in the root's group, started since the root. A group id can't be reused while the group has a
   * member, so the first reading that finds the group empty forgets it: a later group with that id is
   * another process's.
   */
  function rootGroupMembers(rows: readonly ProcessRow[]): ProcessMember[] {
    if (rootGroup === null) return [];
    const { pgid, since: from } = rootGroup;
    if (!rows.some((r) => r.pgid === pgid)) {
      rootGroup = null;
      return [];
    }
    return rows
      .filter((r) => {
        const started = Date.parse(r.startedAt);
        return r.pgid === pgid && (Number.isNaN(started) || Number.isNaN(from) || started >= from);
      })
      .map((r) => ({ pid: r.pid, startedAt: r.startedAt, pgid: r.pgid }));
  }
  /** What `adopt` was shown to be the session's, kept apart so that a reading begun before it forgets none. */
  let adopted: ProcessMember[] = [];
  /** Children of launchd whose open paths were read and found not to be the session's. */
  let judged = new Set<string>();
  const rowKeyOf = (row: { readonly pid: number; readonly startedAt: string }): string =>
    `${String(row.pid)}@${row.startedAt}`;
  const rowKey = rowKeyOf;

  /**
   * Children of launchd that started since the session began and hold a path in its temp dir (their
   * working dir or an open file): jobs a command left when it returned before any sample saw its
   * shell. Each is read once; one found not to be the session's is not read again.
   */
  async function orphansIn(
    rows: readonly ProcessRow[],
    members: readonly ProcessMember[],
  ): Promise<ProcessMember[]> {
    if (deps.openPaths === undefined || places.length === 0) return [];
    const guard = protection(rows, ownPid, []);
    const mine = new Set(members.map((m) => m.pid));
    const present = new Set(rows.map(rowKey));
    // Forget what is gone, so the set stays the size of the machine.
    judged = new Set([...judged].filter((key) => present.has(key)));
    const candidates = rows.filter((row) => {
      if (row.ppid !== 1 || guard.pid(row.pid) || mine.has(row.pid)) return false;
      if (judged.has(rowKey(row))) return false;
      const started = Date.parse(row.startedAt);
      return Number.isNaN(since) || Number.isNaN(started) || started >= since;
    });
    if (candidates.length === 0) return [];
    const open = await deps.openPaths(candidates.map((row) => row.pid));
    const found: ProcessMember[] = [];
    for (const row of candidates) {
      const paths = open.get(row.pid) ?? [];
      if (paths.some((path) => places.some((place) => isEqualOrUnder(path, place)))) {
        found.push({ pid: row.pid, startedAt: row.startedAt, pgid: row.pgid });
      } else {
        judged.add(rowKey(row));
      }
    }
    return found;
  }

  /**
   * Takes the session's own process from `rows` when its start time was not known; false while
   * `rows` don't list it. The session's process is the daemon's child and runs until the session
   * ends, and nothing is read for it after `end`, so its pid in a reading is its own.
   *
   * A started app's command (`keepRootGroup`) may return before the first reading is made, which a busy
   * machine makes late. What is in the group it led is then the app: no process gets an id that a group
   * still has. The oldest of them stands for the command's start, which was no later. A reading with
   * neither the command nor its group is the last one looked at: its id is anyone's from then on.
   */
  function findRoot(rows: readonly ProcessRow[]): boolean {
    if (unread === null) return true;
    if (rootGone) return false;
    const pid = unread;
    const row = rows.find((r) => r.pid === pid);
    if (row === undefined) {
      if (deps.keepRootGroup !== true) return false;
      const left = rows.filter((r) => r.pgid === pid);
      rootGone = left.length === 0;
      if (rootGone) return false;
      unread = null;
      since = Math.min(...left.map((r) => Date.parse(r.startedAt)));
      rootGroup = { pgid: pid, since };
      return true;
    }
    unread = null;
    since = Date.parse(row.startedAt);
    known = [{ pid: row.pid, startedAt: row.startedAt, pgid: row.pgid }];
    if (deps.keepRootGroup === true && row.pid === row.pgid) rootGroup = { pgid: row.pgid, since };
    return true;
  }

  /**
   * `orphansIn`, or none when the open paths can't be read: what the tree and groups give still
   * counts, and the orphans are looked at again on the next reading.
   */
  async function orphansOrNone(
    rows: readonly ProcessRow[],
    members: readonly ProcessMember[],
  ): Promise<ProcessMember[]> {
    try {
      return await orphansIn(rows, members);
    } catch (error) {
      report(LaneProcessFailure.OpenPaths, error);
      return [];
    }
  }

  /** Who the session's processes are in `rows`: the known ones and theirs, and launchd's orphans. */
  async function membersIn(rows: readonly ProcessRow[]): Promise<ProcessMember[]> {
    // The daemon's own group is protected by its row; no other is spared while the session runs.
    const members = findMembers(
      rows,
      [...known, ...adopted, ...rootGroupMembers(rows)],
      ownPid,
      [],
    );
    const orphans = await orphansOrNone(rows, members);
    return orphans.length === 0 ? members : findMembers(rows, [...members, ...orphans], ownPid, []);
  }

  async function sample(table: ProcessTable): Promise<void> {
    const sought = unread;
    let rows: readonly ProcessRow[];
    try {
      rows = await table();
    } catch (error) {
      report(LaneProcessFailure.Table, error);
      return;
    }
    // A reading begun before the process now looked for was tracked says nothing of it.
    if (unread !== null && unread !== sought) return;
    if (!watching.on || !findRoot(rows)) return;
    noteDaemonGroup(rows);
    // What is gone is forgotten; what is new is remembered.
    const members = await membersIn(rows);
    // `end` may have run while the open paths were read.
    if (!isWatching()) return;
    known = members;
    persist();
  }

  /** Arms the next sample, unless the session is no longer watched. */
  function schedule(): void {
    if (!watching.on) return;
    timer?.cancel();
    timer = timers.setTimeout(() => {
      if (!watching.on) return;
      // A shared reading may predate the session's process, so while it is unread each is fresh.
      void sample(unread === null ? sampleTable : deps.table).then(() => {
        schedule();
      });
    }, interval);
  }

  /** The session's own process. */
  let rootPid = -1;

  /** Who the session ran when it was marked, by `rowKey`; null before `markOwn`. */
  let marked: ReadonlySet<string> | null = null;

  /** Whether `row` is, or runs under, a shell that was not there at the mark. */
  function underNewShell(
    row: ProcessRow,
    byPid: ReadonlyMap<number, ProcessRow>,
    before: ReadonlySet<string>,
  ): boolean {
    let at: ProcessRow | undefined = row;
    for (let step = 0; at !== undefined && at.pid > 1 && step < 64; step += 1) {
      // The session's own process and what it ran at the mark bound the walk: a shell above it, such as the one
      // `pnpm dev` started the daemon from, is not a job's shell.
      if (at.pid === rootPid || before.has(rowKey(at))) return false;
      if (isShell(at.comm) && !before.has(rowKey(at))) return true;
      at = byPid.get(at.ppid);
    }
    return false;
  }

  return {
    markOwn() {
      marked ??= new Set(known.map(rowKeyOf));
    },
    async endJobs() {
      const before = marked;
      if (before === null || unread !== null) return;
      let rows: readonly ProcessRow[];
      try {
        rows = await deps.table();
      } catch (error) {
        report(LaneProcessFailure.Table, error);
        throw error;
      }
      const byPid = new Map(rows.map((r) => [r.pid, r]));
      const readable = rows.some((r) => r.comm !== undefined);
      const fresh = (await membersIn(rows)).filter((m) => !before.has(rowKeyOf(m)));
      const jobs = fresh.filter((m) => {
        const row = byPid.get(m.pid);
        if (row === undefined) return false;
        return !readable || row.ppid === 1 || underNewShell(row, byPid, before);
      });
      if (jobs.length === 0) return;
      // The agent's own group is never signalled: a job that shares it is stopped by pid.
      const spared = rows.filter((r) => before.has(rowKey(r)) && r.pgid > 1).map((r) => r.pgid);
      await terminateMembers(jobs, deps, spared);
      const stopped = new Set(jobs.map(rowKeyOf));
      known = known.filter((m) => !stopped.has(rowKeyOf(m)));
      persist();
    },
    async track(root) {
      watching.on = true;
      rootPid = root.pid;
      if (root.startedAt === null) {
        unread = root.pid;
        rootGone = false;
        known = [];
      } else {
        since = Date.parse(root.startedAt);
        known = [{ pid: root.pid, startedAt: root.startedAt, pgid: 0 }];
      }
      // A fresh reading: a shared one may predate the session's process, and would forget it.
      await sample(deps.table);
      schedule();
      return unread === null;
    },
    look: () => sample(deps.table),
    async adopt(prove) {
      if (!isWatching() || Number.isNaN(since)) return;
      let rows: readonly ProcessRow[];
      try {
        rows = await deps.table();
      } catch (error) {
        report(LaneProcessFailure.Table, error);
        return;
      }
      let proven: ReadonlySet<number>;
      try {
        proven = await prove(rows, since);
      } catch (error) {
        report(LaneProcessFailure.OpenPaths, error);
        return;
      }
      if (!isWatching()) return;
      const had = new Set([...known, ...adopted].map(rowKeyOf));
      const found = rows
        .filter((row) => proven.has(row.pid) && !had.has(rowKeyOf(row)))
        .map((row) => ({ pid: row.pid, startedAt: row.startedAt, pgid: row.pgid }));
      if (found.length === 0) return;
      adopted = [...adopted, ...found];
      known = [...known, ...found];
      persist();
    },
    async end() {
      watching.on = false;
      timer?.cancel();
      timer = null;
      if (unread !== null) {
        // The session's process is gone by now, so a pid listed now is never taken for it.
        throw new LaneProcessWatchError(
          'the session’s own process was never read, so what its commands left running could not be found',
        );
      }
      if (known.length === 0 && adopted.length === 0) return;
      // What a command left since the last sample. A table that can't be read rejects below.
      let rows: readonly ProcessRow[] | null = null;
      try {
        rows = await deps.table();
      } catch (error) {
        report(LaneProcessFailure.Table, error);
      }
      if (rows !== null) {
        noteDaemonGroup(rows);
        const mine = findMembers(
          rows,
          [...known, ...adopted, ...rootGroupMembers(rows)],
          ownPid,
          [],
        );
        const orphans = await orphansOrNone(rows, mine);
        const found = [...mine, ...orphans].filter((m) => !known.some((k) => k.pid === m.pid));
        if (found.length > 0) {
          known = [...known, ...found];
          persist();
        }
      }
      await terminateMembers(known, deps, []);
      known = [];
      persist();
    },
    pending: () => known.length > 0,
    members: () => known.map((member) => ({ ...member })),
  };
}

/**
 * What a ledger file is called: `10db-proc-<owner pid>-<12 hex>.json` in the files root,
 * named for the daemon whose session keeps it, as its mark (`10db-daemon-<pid>`) is.
 */
const LEDGER_PREFIX = '10db-proc-';
const LEDGER_SUFFIX = '.json';
const LEDGER_NAME = /^10db-proc-([1-9][0-9]*)-[0-9a-f]{12}\.json$/;
/** A ledger's next content while it is written (`writeLedger`): the ledger's name, then its own. */
const STAGING_NAME = /^(10db-proc-([1-9][0-9]*)-[0-9a-f]{12}\.json)\.[0-9a-f]{12}\.tmp$/;

const Ledger = z.object({
  version: z.literal(1),
  /** Absent in a file an older daemon wrote: those were all sessions'. */
  kind: z
    .enum([LedgerKind.Session, LedgerKind.Preview, LedgerKind.Browser])
    .default(LedgerKind.Session),
  /** The process group of the daemon that kept it; null (or absent) when no reading listed it. */
  daemonGroup: z.number().int().min(1).nullable().default(null),
  members: z.array(
    z.object({
      pid: z.number().int().min(2),
      startedAt: z.string().min(1),
      pgid: z.number().int().min(0),
    }),
  ),
});

/**
 * Creates an empty ledger in `root`, the files root, outside every lane temp dir, owned by the daemon
 * `owner`, and returns its path.
 */
export function createProcessLedger(
  root: string,
  owner: number = process.pid,
  kind: LedgerKind = LedgerKind.Session,
): string {
  const name = `${LEDGER_PREFIX}${String(owner)}-${randomBytes(6).toString('hex')}${LEDGER_SUFFIX}`;
  const file = join(root, name);
  try {
    // `wx` never follows a link or reuses a file someone else left at the name.
    writeFileSync(file, JSON.stringify({ version: 1, kind, daemonGroup: null, members: [] }), {
      flag: 'wx',
      mode: 0o600,
    });
  } catch {
    throw new SandboxTempDirError('Could not create the lane process ledger');
  }
  return file;
}

/** Removes a ledger made by `createProcessLedger`; refuses any other path. */
export function removeProcessLedger(file: string, root: string): void {
  if (dirname(file) !== root || !LEDGER_NAME.test(basename(file))) {
    throw new SandboxTempDirError('Not a lane process ledger');
  }
  try {
    rmSync(file, { force: true });
  } catch {
    throw new SandboxTempDirError('Could not remove the lane process ledger');
  }
}

export interface ReapReport {
  /** Ledgers found, readable or not. */
  readonly ledgers: number;
  /** Processes signalled. */
  readonly stopped: number;
}

function readLedger(file: string): z.infer<typeof Ledger> | null {
  try {
    const parsed = Ledger.safeParse(JSON.parse(readFileSync(file, 'utf8')));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * Every process any lane's ledger in `root` names, a session's or a lane browser's (never a preview's, which is the builder's app), as `${pid}:${startedAt}`: this daemon's
 * sessions and any other daemon's alike, read from the files, so a caller needs no registry of sessions.
 */
export function ledgerMemberKeys(root: string): Set<string> {
  const uid = process.getuid?.();
  const keys = new Set<string>();
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return keys;
  }
  for (const name of names) {
    const file = join(root, name);
    if (!LEDGER_NAME.test(name) || !ownFile(file, uid)) continue;
    const ledger = readLedger(file);
    if (ledger === null || ledger.kind === LedgerKind.Preview) continue;
    for (const member of ledger.members) {
      keys.add(`${String(member.pid)}:${member.startedAt}`);
    }
  }
  return keys;
}

/**
 * The processes one ledger file names, of any kind, as `${pid}:${startedAt}`; empty when it is not a plain
 * ledger file of this user's or cannot be read.
 */
export function ledgerFileMemberKeys(file: string): Set<string> {
  const keys = new Set<string>();
  if (!LEDGER_NAME.test(basename(file))) return keys;
  if (!ownFile(file, process.getuid?.())) return keys;
  for (const member of readLedger(file)?.members ?? []) {
    keys.add(`${String(member.pid)}:${member.startedAt}`);
  }
  return keys;
}

/** Whether `file` is a plain file of this user's (`uid`), never following a link. */
function ownFile(file: string, uid: number | undefined): boolean {
  try {
    const stat = lstatSync(file);
    return stat.isFile() && (uid === undefined || stat.uid === uid);
  } catch {
    return false;
  }
}

/**
 * Stops what lane sessions left running when their daemon died, from the ledgers in the files root,
 * and removes each ledger once its processes are gone. Run it at start, before any session, and
 * again while the daemon runs (`createLedgerSweep`). A ledger in `held` is a running session's of
 * this daemon, and one whose owner is another daemon that still runs (its pid is alive and its mark
 * is in the root) is that daemon's live session's: both are left alone. Every other one is a dead
 * daemon's, or one an ended session of this daemon kept, this daemon's own pid included. The group
 * of the daemon that kept a ledger is never followed or signalled; with none recorded, no group is.
 * Reads the process table only when a ledger names a process. A ledger it could not act on (the
 * table was unreadable) stays, and the error is thrown after the other ledgers were handled. The
 * next content of a ledger a dead daemon was writing is never read, and is removed.
 */
export async function reapLaneProcessLedgers(
  root: string,
  deps: LaneProcessDeps,
  held: ReadonlySet<string> = new Set(),
): Promise<ReapReport> {
  const uid = process.getuid?.();
  const ownPid = deps.ownPid ?? process.pid;
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return { ledgers: 0, stopped: 0 };
  }
  const listed = new Set(names);
  const ownerRuns = (owner: number): boolean =>
    owner !== ownPid && listed.has(daemonMarkName(owner)) && processAlive(owner);
  let ledgers = 0;
  let stopped = 0;
  let failure: unknown = null;
  for (const name of names) {
    const file = join(root, name);
    const staged = STAGING_NAME.exec(name);
    if (staged !== null) {
      const [, ledgerName = '', owner = ''] = staged;
      if (ownerRuns(Number(owner)) || held.has(join(root, ledgerName)) || !ownFile(file, uid)) {
        continue;
      }
      try {
        rmSync(file, { force: true });
      } catch {
        // Left for a later sweep; it is never read.
      }
      continue;
    }
    const owner = Number(LEDGER_NAME.exec(name)?.[1]);
    if (!Number.isInteger(owner) || ownerRuns(owner) || held.has(file) || !ownFile(file, uid)) {
      continue;
    }
    ledgers += 1;
    const ledger = readLedger(file);
    try {
      if (ledger !== null && ledger.members.length > 0) {
        const spared = ledger.daemonGroup === null ? null : [ledger.daemonGroup];
        stopped += await terminateMembers(ledger.members, deps, spared);
      }
      rmSync(file, { force: true });
    } catch (error) {
      failure ??= error;
    }
  }
  if (failure !== null) {
    throw failure instanceof Error
      ? failure
      : new Error('could not stop a lane session’s processes');
  }
  return { ledgers, stopped };
}

/** How long a sweep waits before a round, and between rounds that could not read the machine. */
const SWEEP_PAUSE_MS = 30_000;

/**
 * Sweeps the ledgers while the daemon runs, for what no session is left to stop: an ended session's
 * whose end could not read the machine, or a dead daemon's the start could not. A round reaps every
 * ledger but the held ones (running sessions') and another running daemon's.
 */
export interface LedgerSweep {
  /** A running session's ledger: no round touches it until it is released. */
  hold(file: string): void;
  /** The session is gone: whatever its ledger still names is a later round's. */
  release(file: string): void;
  /** Runs a round after a pause, and another after each round that could not read the machine. */
  later(): void;
  /** Runs no more rounds; what is kept stays for the next start. */
  stop(): void;
}

export interface LedgerSweepEvents {
  /** A round that read the machine, with what it stopped. */
  readonly onSwept?: (report: ReapReport) => void;
  /** A round that could not; another follows after the pause. */
  readonly onFailed?: (error: unknown) => void;
}

/** See `LedgerSweep`. Its rounds run one at a time, on `setup`'s timers. */
export function createLedgerSweep(
  root: string,
  setup: LaneProcessSetup,
  events: LedgerSweepEvents = {},
): LedgerSweep {
  const timers = setup.timers ?? defaultTimers;
  const held = new Set<string>();
  let timer: { cancel(): void } | null = null;
  /** Whether a round runs, and whether another was asked for while it did. */
  let running = false;
  let again = false;
  let stopped = false;

  function round(): void {
    timer = null;
    if (stopped) return;
    running = true;
    void reapLaneProcessLedgers(root, setup, held)
      .then(
        (report) => {
          running = false;
          // A ledger kept while this round ran may have been listed before it was.
          if (again) later();
          events.onSwept?.(report);
        },
        (error: unknown) => {
          running = false;
          later();
          events.onFailed?.(error);
        },
      )
      .catch(() => {
        // A report that could not be told takes nothing from the sweep.
      });
  }

  function later(): void {
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    again = false;
    timer ??= timers.setTimeout(round, SWEEP_PAUSE_MS);
  }

  return {
    hold(file) {
      held.add(file);
    },
    release(file) {
      held.delete(file);
    },
    later,
    stop() {
      stopped = true;
      timer?.cancel();
      timer = null;
    },
  };
}
