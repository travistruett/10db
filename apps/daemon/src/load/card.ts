import { StatusKind } from '@10db/contracts';
import type { StatusHold } from '../status';
import { isProgramScanner } from './culprits';
import type { Culprit, Owner, OverloadNote, OverloadReport } from './guard';

export const OVERLOAD_FOLD_KEY = 'machine-overloaded';
export const DISK_FOLD_KEY = 'machine-disk-low';
export const MEMORY_FOLD_KEY = 'machine-memory-short';

export interface OverloadCard {
  readonly title: string;
  readonly body: string;
  readonly foldKey: string;
}

function whose(owner: Owner): string {
  switch (owner.kind) {
    case 'lane':
      return `the task ${owner.label}`;
    case 'gate':
      return owner.label;
    case 'ended-lane':
      return 'left behind by a task session that has ended (10db’s)';
    case 'daemon':
      return '10db itself, not a task or a check';
    case 'other':
      return 'not 10db’s';
  }
}

/** Spotlight's indexers, which read every file a worktree's installs and test runs write. */
const SPOTLIGHT = /(?:^|\/)(?:mds_stores|mdworker)/;
/** The macOS service that tells every app which files changed. It runs with Spotlight off too. */
const FILE_CHANGES = /(?:^|\/)fseventsd/;

/** The macOS per-program security scan found busy in a sample: the CPU it used and whether its Inbox card is open. */
export interface ProgramScan {
  /** ps's percentage of the scanners together: 100 is one core. */
  readonly cpu: number;
  /** Whether the card that offers letting 10db's work skip the scan is open now. */
  readonly offered: boolean;
}

/** What the builder can do about it, from who owns the busy processes. */
function advice(culprits: readonly Culprit[], scan: ProgramScan | null): string {
  const left = culprits.filter((c) => c.owner.kind === 'ended-lane');
  const other = culprits.filter((c) => c.owner.kind === 'other');
  const parts: string[] = [];
  if (culprits.some((c) => FILE_CHANGES.test(c.command)))
    parts.push(
      'macOS’s file-change service (fseventsd) tells apps about every file that worktrees’ installs and test runs touch. It is not Spotlight, and it runs with Spotlight off. If it is stuck, an Inbox card says how to restart it.',
    );
  if (culprits.some((c) => SPOTLIGHT.test(c.command)))
    parts.push(
      'Spotlight indexes every file that worktrees’ installs and test runs touch. Two Inbox cards cut that: one for an older folder of hand-made worktrees Spotlight indexes (make them in a folder named *-worktrees.noindex, which it skips), and Remove Merged Worktrees, for the ones whose pull request merged. 10db’s own worktrees are already kept out of Spotlight and removed when their work ships.',
    );
  if (scan !== null)
    parts.push(
      `macOS’s per-program security scan (Gatekeeper) is using ${String(Math.round(scan.cpu))}% of a core: it checks every program a worktree’s installs and test runs start.${scan.offered ? ' A notice in Activity says how to let 10db’s work skip it, and what that costs.' : ''}`,
    );
  if (left.length > 0)
    parts.push(
      `Stop what an ended task session left behind (${left.map((c) => `kill ${String(c.pid)}`).join(', ')}); 10db starts work again once the load falls.`,
    );
  if (culprits.length > 0 && other.length === culprits.length)
    parts.push('Nothing here is 10db’s, so only you can stop it; 10db waits.');
  else if (other.length > 0)
    parts.push(
      `The processes that are not 10db’s are yours to stop (${other.map((c) => `pid ${String(c.pid)}`).join(', ')}).`,
    );
  return parts.join(' ');
}

/** What a busy macOS service or app is called to someone who does not know its process name. */
function friendlyName(culprit: Culprit): string {
  if (culprit.owner.kind !== 'other') return '10db’s own work';
  const name = culprit.name;
  if (isProgramScanner(name)) return 'macOS’s program security scan';
  switch (name) {
    case 'fseventsd':
      return 'macOS’s file-change service';
    case 'mds':
    case 'mds_stores':
      return 'Spotlight';
    default:
      return name;
  }
}

/** The busiest things in plain words, most CPU first, each once, at most `limit`. */
export function busiestNames(culprits: readonly Culprit[], limit: number): string[] {
  const names = new Set(culprits.map(friendlyName));
  return [...names].slice(0, limit);
}

/** What the status line says while the Mac is overloaded, rewritten at each sample. */
export function overloadStatus(report: OverloadReport, scan: ProgramScan | null): StatusHold {
  const load = `load ${String(Math.round(report.load))} on ${String(report.cores)} cores`;
  const what =
    report.culprits.length === 0 && scan === null
      ? '10db could not read which processes are using the CPU.'
      : advice(report.culprits, scan);
  return {
    kind: StatusKind.AdmissionHold,
    label: 'Mac overloaded',
    line: `Holding new tasks: the Mac is overloaded (${load})`,
    details:
      `The load average is ${String(Math.round(report.load))} on ${String(report.cores)} cores and has stayed above twice that for several minutes. 10db starts no new task session or check until it falls, and starts them again by itself then. Tasks and checks already running carry on.\n\n${what}`.trimEnd(),
    busiest: busiestNames(report.culprits, 3),
    culprits: report.culprits.map((c) => ({
      name: c.name,
      cpuPct: Math.round(c.cpu),
      owner: whose(c.owner),
    })),
  };
}

/** Whole gigabytes, rounded down so a reading just under the floor never reads as the floor. */
export function gigabytes(bytes: number): string {
  return String(Math.floor(bytes / 1_000_000_000));
}

/**
 * The free space, with the floor only while it is below it: the hold lasts until the floor is cleared by
 * a margin.
 */
export function diskFree(
  reading: { readonly freeBytes: number; readonly floorBytes: number },
  where = '',
): string {
  const free = `${gigabytes(reading.freeBytes)} GB free${where}`;
  return reading.freeBytes < reading.floorBytes
    ? `${free}, below the ${gigabytes(reading.floorBytes)} GB floor`
    : free;
}

/** The one card the builder gets while free disk is low. */
export function diskCard(reading: {
  readonly freeBytes: number;
  readonly floorBytes: number;
  readonly clearBytes: number;
}): OverloadCard {
  return {
    title: 'Free disk is low, so new tasks are waiting',
    body: `${diskFree(reading, ' on the volume 10db makes worktrees on')}. 10db starts no new task until more than ${gigabytes(reading.clearBytes)} GB is free, and starts them again by itself then. Tasks, checks and ships already running carry on, and each piece of work that ships removes its copy.`,
    foldKey: DISK_FOLD_KEY,
  };
}

/** What is short, in a clause: the sentence of the admission line and the card both say it. */
export function memoryShortage(
  reading: {
    readonly pressure: number | null;
    readonly engineFreeBytes: number | null;
    readonly engineTotalBytes: number | null;
    readonly floorBytes: number;
  },
  clearBytes: number,
): string {
  const parts: string[] = [];
  // An engine whose whole memory is at or under the floor never holds, so it is never the shortage.
  const engineCounts =
    reading.floorBytes > 0 &&
    (reading.engineTotalBytes === null || reading.engineTotalBytes > reading.floorBytes);
  if (reading.pressure === 4) parts.push('macOS reports critical memory pressure');
  else if (reading.pressure === 2) parts.push('macOS reports memory pressure while tasks run');
  if (
    engineCounts &&
    reading.engineFreeBytes !== null &&
    reading.engineFreeBytes < reading.floorBytes
  )
    parts.push(
      `the container engine has ${gigabytes(reading.engineFreeBytes)} GB free, below the ${gigabytes(reading.floorBytes)} GB floor`,
    );
  else if (engineCounts && reading.engineFreeBytes !== null && reading.engineFreeBytes < clearBytes)
    parts.push(
      `the container engine has ${gigabytes(reading.engineFreeBytes)} GB free; new tasks start again at ${gigabytes(clearBytes)} GB`,
    );
  return parts.length === 0 ? 'memory is easing' : parts.join('; ');
}

/** The one card the builder gets when memory has held new tasks for ten minutes with nothing of 10db's running. */
export function memoryCard(
  reading: {
    readonly pressure: number | null;
    readonly engineFreeBytes: number | null;
    readonly engineTotalBytes: number | null;
    readonly floorBytes: number;
  },
  clearBytes: number,
): OverloadCard {
  return {
    title: 'Memory is short, so new tasks are waiting',
    body: `${memoryShortage(reading, clearBytes)}, and nothing of 10db's is running, so quitting apps or stopping containers is what frees it. 10db starts new tasks again by itself when it eases. The Memory Floor in Capacity sets the container engine's limit; 0 turns it off.`,
    foldKey: MEMORY_FOLD_KEY,
  };
}

/** A line for a not-shipped card whose checks ran while the Mac was overloaded. */
export function gateNote(note: OverloadNote): string {
  return `The Mac was overloaded while these checks ran (the load average reached ${String(Math.round(note.peakLoad))} on ${String(note.cores)} cores), so timeouts and slow tests may be the machine's rather than the work's. Check what is using the CPU before treating this as the work's failure.`;
}
