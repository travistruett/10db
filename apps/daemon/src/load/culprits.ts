import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import { LsofPid, lsofList, lsofOne, lsofRecords, PartialOutput, runLsof } from '../lsof';
import { isLaneTempDirName } from '../sandbox';
import type { Culprit, Owner } from './guard';

const run = promisify(execFile);

/** One line of `ps`. */
export interface ProcessRow {
  readonly pid: number;
  readonly ppid: number;
  readonly pgid: number;
  /** 100 is one core. */
  readonly cpu: number;
  /** Resident memory, in bytes. */
  readonly rssBytes: number;
  readonly command: string;
}

/** The machine's processes, and the files a few of them have open. */
export interface ProcessSnapshot {
  rows(): Promise<readonly ProcessRow[]>;
  /** The paths each process has open, its working directory included. */
  files(pids: readonly number[]): Promise<ReadonlyMap<number, readonly string[]>>;
}

/** What 10db knows about its own processes now. */
export interface KnownProcesses {
  readonly daemonPid: number;
  /** Where lane temp dirs are made; null when lanes aren't sandboxed. */
  readonly tempRoot: string | null;
  /** The process of each lane session that is running. */
  readonly sessions: readonly { pid: number; workstreamId: string; label: string }[];
  /** The leader of each running gate's process group. */
  readonly gates: readonly { pid: number; label: string }[];
  /** The temp dir of each lane session that is running. */
  readonly tempDirs: readonly { dir: string; workstreamId: string; label: string }[];
  /** The worktree of each batch a lane works in. */
  readonly worktrees: readonly { path: string; workstreamId: string; label: string }[];
}

export interface FindOptions {
  /** How many to list. */
  readonly top?: number;
  /** Processes using less than this percentage of one core are left out. */
  readonly minCpu?: number;
}

const DEFAULT_TOP = 5;
const DEFAULT_MIN_CPU = 20;
const MAX_COMMAND = 120;

const PS_LINE = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+(?:\.\d+)?)\s+(\d+)\s+(.+?)\s*$/;

/** Reads `ps -Ao pid=,ppid=,pgid=,pcpu=,rss=,command=`; a line it can't read is left out. */
export function parsePs(output: string): ProcessRow[] {
  const rows: ProcessRow[] = [];
  for (const line of output.split('\n')) {
    const match = PS_LINE.exec(line);
    if (!match) continue;
    const [, pid, ppid, pgid, cpu, rss, command] = match;
    if (pid === undefined || ppid === undefined || pgid === undefined) continue;
    rows.push({
      pid: Number(pid),
      ppid: Number(ppid),
      pgid: Number(pgid),
      cpu: Number(cpu),
      rssBytes: Number(rss) * 1024,
      command: command ?? '',
    });
  }
  return rows;
}

/** A process of `lsof -Fn`: its pid and an `n` name for each open file. */
const OpenFiles = z.object({ p: lsofOne(LsofPid), n: lsofList(z.string()) });

/** Reads `lsof -Fn`: a `p<pid>` line, then an `n<path>` line for each open file. Throws LsofUnreadableError otherwise. */
export function parseLsof(output: string): Map<number, string[]> {
  return new Map(lsofRecords(output, OpenFiles).map((record) => [record.p, record.n]));
}

/** How long `ps` or `lsof` may run. Together they stay under the guard's `CULPRITS_WAIT_MS`. */
const SNAPSHOT_TIMEOUT_MS = 8_000;

/** `ps` and `lsof`, run for the same user and nothing else; both are read-only. */
export function systemProcessSnapshot(): ProcessSnapshot {
  const env = { LC_ALL: 'C', PATH: '/usr/bin:/bin:/usr/sbin:/sbin' };
  const maxBuffer = 32 * 1024 * 1024;
  // Both are asked while the Mac is overloaded, when either can stall; a stalled one is killed, not awaited.
  const bounds = { timeout: SNAPSHOT_TIMEOUT_MS, killSignal: 'SIGKILL' } as const;
  return {
    async rows() {
      const { stdout } = await run('/bin/ps', ['-Ao', 'pid=,ppid=,pgid=,pcpu=,rss=,command='], {
        env,
        maxBuffer,
        ...bounds,
      });
      return parsePs(stdout);
    },
    async files(pids) {
      if (pids.length === 0) return new Map();
      // lsof exits 1 when a listed process ended before it looked, and still prints the others. This runs
      // while the Mac is overloaded, so it asks for the names alone: `-b` forks no helper and makes no call
      // that can block on a mount, `-n` and `-P` look up no host or port name, `-w` prints no warning.
      const stdout = await runLsof(['-w', '-b', '-n', '-P', '-p', pids.join(','), '-Fn'], {
        timeoutMs: SNAPSHOT_TIMEOUT_MS,
        maxBuffer,
        partial: PartialOutput.Accept,
      });
      return parseLsof(stdout);
    },
  };
}

function isUnder(path: string, dir: string): boolean {
  return path === dir || path.startsWith(`${dir}/`);
}

/**
 * The macOS services that assess each program the first time it runs: Gatekeeper (`syspolicyd`), code
 * signing (`amfid`) and Xprotect's scanners. Matched on the whole command, before it is shortened.
 */
const PROGRAM_SCANNERS = /(?:^|\/)(?:syspolicyd|amfid|xprotect\w*)(?:\s|$)/i;

/** Whether `command` is one of the services that scan each program the first time it runs. */
export function isProgramScanner(command: string): boolean {
  return PROGRAM_SCANNERS.test(command);
}

/** The CPU the program scanners use together, as ps's percentage (100 is one core). */
export function programScanCpu(rows: readonly ProcessRow[]): number {
  return rows.filter((r) => isProgramScanner(r.command)).reduce((sum, r) => sum + r.cpu, 0);
}

/** The program's own name from a command line: `/Applications/Foo.app/Contents/MacOS/Foo --x` is `Foo`. */
export function shortName(command: string): string {
  const app = /([^/]+)\.app\//.exec(command);
  if (app?.[1]) return app[1];
  const first = command.trim().split(/\s+/)[0] ?? command;
  return first.split('/').pop() ?? first;
}

function shortened(command: string): string {
  return command.length <= MAX_COMMAND ? command : `${command.slice(0, MAX_COMMAND - 1)}…`;
}

/** The lane temp dir a path is in, whether or not a lane owns it now; null for any other path. */
function laneTempDirOf(path: string, tempRoot: string): string | null {
  if (!isUnder(path, tempRoot) || path === tempRoot) return null;
  const first = path.slice(tempRoot.length + 1).split('/')[0];
  return first !== undefined && isLaneTempDirName(first) ? `${tempRoot}/${first}` : null;
}

function ownerOf(
  proc: ProcessRow,
  byPid: ReadonlyMap<number, ProcessRow>,
  known: KnownProcesses,
  files: readonly string[],
): Owner {
  const gates = new Map(known.gates.map((g) => [g.pid, g]));
  const sessions = new Map(known.sessions.map((s) => [s.pid, s]));
  // A gate's children keep its process group after the leader exits, and a tool's children keep their
  // session as an ancestor, so each is walked up; a loop in the table ends the walk.
  const chain: ProcessRow[] = [];
  const seen = new Set<number>();
  for (let at: ProcessRow | undefined = proc; at && !seen.has(at.pid); at = byPid.get(at.ppid)) {
    seen.add(at.pid);
    chain.push(at);
  }
  for (const p of chain) {
    const gate = gates.get(p.pid) ?? gates.get(p.pgid);
    if (gate) return { kind: 'gate', label: gate.label };
  }
  for (const p of chain) {
    const session = sessions.get(p.pid);
    if (session) return { kind: 'lane', workstreamId: session.workstreamId, label: session.label };
  }
  for (const path of files) {
    const own = known.tempDirs.find((t) => isUnder(path, t.dir));
    if (own) return { kind: 'lane', workstreamId: own.workstreamId, label: own.label };
    const tree = known.worktrees.find((w) => isUnder(path, w.path));
    if (tree) return { kind: 'lane', workstreamId: tree.workstreamId, label: tree.label };
  }
  if (chain.some((p) => p.pid === known.daemonPid)) return { kind: 'daemon' };
  if (
    known.tempRoot !== null &&
    files.some((path) => laneTempDirOf(path, known.tempRoot ?? '') !== null)
  )
    return { kind: 'ended-lane' };
  return { kind: 'other' };
}

/**
 * The processes using the most CPU, each with what it belongs to. Open files are read only for the
 * few listed, and a failure to read them just leaves those processes unattributed by file.
 */
export async function findCulprits(
  source: ProcessSnapshot,
  known: () => KnownProcesses,
  options: FindOptions = {},
): Promise<Culprit[]> {
  const rows = await source.rows();
  const top = [...rows]
    .filter((r) => r.cpu >= (options.minCpu ?? DEFAULT_MIN_CPU))
    .sort((a, b) => b.cpu - a.cpu)
    .slice(0, options.top ?? DEFAULT_TOP);
  if (top.length === 0) return [];
  const files = await source.files(top.map((r) => r.pid)).catch(() => new Map<number, string[]>());
  const byPid = new Map(rows.map((r) => [r.pid, r] as const));
  const facts = known();
  return top.map((proc) => ({
    pid: proc.pid,
    cpu: proc.cpu,
    command: shortened(proc.command),
    name: shortName(proc.command),
    owner: ownerOf(proc, byPid, facts, files.get(proc.pid) ?? []),
  }));
}
