import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import { LsofPid, lsofList, lsofOne, lsofRecords, PartialOutput, runLsof } from '../lsof';

/** One running process, as `ps` lists it. */
export interface ProcessRow {
  readonly pid: number;
  readonly ppid: number;
  /** The process group; a group outlives its leader, so an orphan keeps the group it was started in. */
  readonly pgid: number;
  /** `ps`'s start time, the same text `recovery/processes.ts` stores beside a pid. */
  readonly startedAt: string;
  /** The program's name as `ps` shows it (its path, or `-zsh` for a login shell); absent when not read. */
  readonly comm?: string;
}

/** Reads every process of this machine. */
export type ProcessTable = () => Promise<readonly ProcessRow[]>;

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');

/** A start time read in UTC, written as `ps` writes it in the Mac's own zone. */
function inOwnZone(utc: string): string {
  const at = new Date(`${utc} UTC`);
  const two = (part: number): string => String(part).padStart(2, '0');
  const day = String(at.getDate()).padStart(2, ' ');
  const time = [at.getHours(), at.getMinutes(), at.getSeconds()].map(two).join(':');
  return `${String(DAYS[at.getDay()])} ${String(MONTHS[at.getMonth()])} ${day} ${time} ${String(at.getFullYear())}`;
}

/**
 * Whether `stored`, a start time kept beside a pid, names the start `read` in UTC does. A record on
 * disk may hold it in the Mac's own zone instead, as `ps` prints it when given none.
 */
export function sameStart(stored: string, read: string): boolean {
  return stored === read || stored === inOwnZone(read);
}

const run = promisify(execFile);

/**
 * How long a reading may take before it is killed and fails: `lsof` can block on a network mount nothing
 * answers, and a caller waiting on it would never give anything back.
 */
const READ_TIMEOUT_MS = 15_000;

const ROW = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S.*?)\s*$/;
// `lstart` is five words (`Thu Oct 30 12:00:00 2026`), so a program name that follows it can hold spaces.
const START_THEN_COMM = /^(\S+\s+\S+\s+\d+\s+\d+:\d+:\d+\s+\d{4})(?:\s+(\S.*))?$/;

/** Parses `ps -axo pid=,ppid=,pgid=,lstart=,comm=`; a line that does not fit is left out. */
export function parseProcessTable(output: string): ProcessRow[] {
  const rows: ProcessRow[] = [];
  for (const line of output.split('\n')) {
    const match = ROW.exec(line);
    if (match === null) continue;
    const [, pid, ppid, pgid, startedAt] = match;
    if (pid === undefined || ppid === undefined || pgid === undefined || startedAt === undefined) {
      continue;
    }
    const split = START_THEN_COMM.exec(startedAt);
    const comm = split?.[2];
    rows.push({
      pid: Number(pid),
      ppid: Number(ppid),
      pgid: Number(pgid),
      startedAt: split?.[1] ?? startedAt,
      ...(comm === undefined ? {} : { comm }),
    });
  }
  return rows;
}

/** The system's process table. Throws when `ps` cannot run, so a caller never mistakes that for an empty machine. */
export const systemProcessTable: ProcessTable = async () => {
  const { stdout } = await run('/bin/ps', ['-axo', 'pid=,ppid=,pgid=,lstart=,comm='], {
    env: { LC_ALL: 'C', TZ: 'UTC' },
    maxBuffer: 64 * 1024 * 1024,
    timeout: READ_TIMEOUT_MS,
    killSignal: 'SIGKILL',
  });
  return parseProcessTable(stdout);
};

const COMMAND_LINE = /^\s*(\d+) (.*)$/;

/**
 * The whole command line of each pid, as `ps` prints it (a newline in it is `\012`); a pid that is gone is left out.
 * Throws when `ps` cannot run, or finds none of them.
 */
export async function systemCommandLines(
  pids: readonly number[],
): Promise<ReadonlyMap<number, string>> {
  if (pids.length === 0) return new Map();
  const { stdout } = await run('/bin/ps', ['-ww', '-o', 'pid=,args=', '-p', pids.join(',')], {
    env: { LC_ALL: 'C' },
    maxBuffer: 16 * 1024 * 1024,
    timeout: READ_TIMEOUT_MS,
    killSignal: 'SIGKILL',
  });
  return new Map(
    stdout.split('\n').flatMap((line) => {
      const [, pid, args] = COMMAND_LINE.exec(line) ?? [];
      return pid === undefined || args === undefined ? [] : [[Number(pid), args] as const];
    }),
  );
}

/**
 * Reads the paths each pid has open: its working directory, its program and every file it holds
 * (its stdout among them). A pid it cannot read (gone, another user's) is left out.
 */
export type OpenPathReader = (pids: readonly number[]) => Promise<ReadonlyMap<number, string[]>>;

/** A process of `lsof -Fn`: its pid and an `n` name for each file it has open. */
const OpenFiles = z.object({ p: lsofOne(LsofPid), n: lsofList(z.string()) });

/**
 * Parses `lsof -Fn` output: a `p<pid>` line, then an `n<path>` line for each file it has open. A name that is not
 * an absolute path (a socket) is left out, and so is a process with no path. Throws LsofUnreadableError otherwise.
 */
export function parseOpenPaths(output: string): Map<number, string[]> {
  const paths = new Map<number, string[]>();
  for (const record of lsofRecords(output, OpenFiles)) {
    const absolute = record.n.filter((name) => name.startsWith('/'));
    if (absolute.length === 0) continue;
    const list = paths.get(record.p);
    if (list === undefined) paths.set(record.p, absolute);
    else list.push(...absolute);
  }
  return paths;
}

/** Open paths by `lsof`. Throws when `lsof` cannot run or prints what cannot be read; a pid it could not list is left out. */
export const systemOpenPaths: OpenPathReader = async (pids) => {
  if (pids.length === 0) return new Map();
  // `-b` keeps it from calling into the kernel where that could block on an unreachable mount.
  const args = ['-w', '-b', '-n', '-P', '-Fn', '-p', pids.join(',')];
  // lsof exits 1 when a pid is gone or can't be listed; what it did list still counts.
  const stdout = await runLsof(args, {
    timeoutMs: READ_TIMEOUT_MS,
    maxBuffer: 16 * 1024 * 1024,
    partial: PartialOutput.Accept,
  });
  return parseOpenPaths(stdout);
};

/**
 * Shares one reading among callers within `ttlMs`, so many lane sessions sampling together cost one
 * `ps`. A reading in flight is joined, never repeated.
 */
export function cachedProcessTable(
  table: ProcessTable,
  ttlMs: number,
  now: () => number = Date.now,
): ProcessTable {
  let cached: { readonly at: number; readonly rows: Promise<readonly ProcessRow[]> } | null = null;
  return () => {
    if (cached !== null && now() - cached.at < ttlMs) return cached.rows;
    const rows = table();
    const entry = { at: now(), rows };
    cached = entry;
    // A failed reading is not kept: the next caller tries again.
    rows.catch(() => {
      if (cached === entry) cached = null;
    });
    return rows;
  };
}
