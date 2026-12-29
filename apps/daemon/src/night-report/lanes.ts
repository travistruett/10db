import { QueueWaitKind, WorkstreamState, type ProjectId } from '@10db/contracts';
import type { NightReportRunRows } from '@10db/db';
import type { ReportWindow } from './window';

// A minute-by-minute replay of lane use against queued work over the window: for each minute a project had queued
// runs, why it was not running more of them. The states and waits are the ones the run's events recorded, one wait
// at a time, so a run waiting on two things shows only the one the scheduler named last.

const MINUTE_MS = 60_000;

const ACTIVE: ReadonlySet<string> = new Set([
  WorkstreamState.Starting,
  WorkstreamState.Running,
  WorkstreamState.Verifying,
  // Replayed events from before the upgrade still name this state, which a run now holds as a flag on RUNNING.
  'HANDING_OFF',
]);

/** Waits no free lane could fix: something else has to happen first. Each is named as the report says it. */
export const BLOCKED_NAMES: Record<string, string> = {
  [QueueWaitKind.Claim]: 'area and hazard claims held by other runs',
  [QueueWaitKind.Dependency]: 'prerequisites (tasks waiting on unfinished tasks)',
  [QueueWaitKind.Copy]: "a batch's copy that was not ready",
  [QueueWaitKind.Folder]: "the builder's folder, held by a chat or 10db's own git work",
  [QueueWaitKind.KeptWork]: "a task's saved work being put back first",
  [QueueWaitKind.Account]: 'the account (signing in, paused or at its limit)',
  [QueueWaitKind.Pass]: 'pages open in the UI Workbench',
  [QueueWaitKind.Ceiling]: "the project's daily ceiling, which the builder sets",
  [QueueWaitKind.Update]: 'a waiting app update',
  [QueueWaitKind.Checkout]: "a task's checkout or worktree",
  [QueueWaitKind.Parked]: 'tasks the builder parked',
  [QueueWaitKind.Turn]: 'another task going first',
  [QueueWaitKind.Before]: 'a before picture being taken before a first session',
};
const BLOCKED: ReadonlySet<string> = new Set(Object.keys(BLOCKED_NAMES));
const NO_WAIT = 'none';

export interface LaneProject {
  readonly id: ProjectId;
  readonly maxLanes: number;
}

export interface LaneFigures {
  readonly laneCap: number;
  readonly averageActiveLanes: number;
  readonly noQueuedWork: number;
  readonly atProjectCap: number;
  readonly machineLanesFull: number;
  /** Minutes with a free lane and queued work that all waited on something else, by the dominant wait. */
  readonly blockedByKind: ReadonlyMap<string, number>;
  /** Minutes with a free lane and queued work that looked startable, by the dominant wait. */
  readonly eligibleByKind: ReadonlyMap<string, number>;
  /** Queued run-minutes while a lane was free, by wait. */
  readonly waitMinutes: ReadonlyMap<string, number>;
  readonly oldestReadyMinutes: number | null;
}

interface Timeline {
  readonly start: number;
  readonly state: string;
}

function timelineOf(run: NightReportRunRows): Timeline[] {
  return [
    { start: Date.parse(run.createdAt), state: WorkstreamState.Queued },
    ...run.transitions.map((t) => ({ start: Date.parse(t.at), state: t.to })),
  ];
}

/** The wait a queued run showed at `at`: the last wait event at or before it. */
function waitAt(waits: readonly { t: number; kind: string | null }[], at: number): string {
  let kind: string | null = null;
  for (const w of waits) {
    if (w.t > at) break;
    kind = w.kind;
  }
  return kind ?? NO_WAIT;
}

export function replayLanes(
  runs: readonly NightReportRunRows[],
  projects: readonly LaneProject[],
  machineLaneCap: number,
  window: ReportWindow,
): Map<ProjectId, LaneFigures> {
  const t0 = window.since.getTime();
  const minutes = Math.max(1, Math.floor((window.until.getTime() - t0) / MINUTE_MS));
  const activeAll = new Uint16Array(minutes);
  const active = new Map<ProjectId, Uint16Array>();
  const queued = new Map<ProjectId, Map<string, Uint16Array>>();
  const oldestReady = new Map<ProjectId, number>();
  for (const p of projects) {
    active.set(p.id, new Uint16Array(minutes));
    queued.set(p.id, new Map());
  }

  for (const run of runs) {
    const mine = active.get(run.projectId);
    const queue = queued.get(run.projectId);
    if (mine === undefined || queue === undefined) continue;
    const timeline = timelineOf(run);
    const waits = run.waits.map((w) => ({ t: Date.parse(w.at), kind: w.kind }));
    for (const [i, span] of timeline.entries()) {
      const end = timeline[i + 1]?.start ?? window.until.getTime();
      const a = Math.max(Math.floor((span.start - t0) / MINUTE_MS), 0);
      const b = Math.min(Math.floor((end - t0) / MINUTE_MS), minutes);
      if (b <= a) continue;
      if (ACTIVE.has(span.state)) {
        for (let m = a; m < b; m += 1) {
          mine[m] = (mine[m] ?? 0) + 1;
          activeAll[m] = (activeAll[m] ?? 0) + 1;
        }
      } else if (span.state === WorkstreamState.Queued) {
        for (let m = a; m < b; m += 1) {
          const kind = waitAt(waits, t0 + m * MINUTE_MS);
          let counts = queue.get(kind);
          if (counts === undefined) {
            counts = new Uint16Array(minutes);
            queue.set(kind, counts);
          }
          counts[m] = (counts[m] ?? 0) + 1;
        }
      }
    }
    const last = timeline.filter((s) => s.start <= window.until.getTime()).at(-1);
    if (
      last?.state === WorkstreamState.Queued &&
      !BLOCKED.has(waitAt(waits, window.until.getTime()))
    ) {
      const waited = Math.floor((window.until.getTime() - last.start) / MINUTE_MS);
      oldestReady.set(run.projectId, Math.max(oldestReady.get(run.projectId) ?? 0, waited));
    }
  }

  const figures = new Map<ProjectId, LaneFigures>();
  for (const p of projects) {
    const mine = active.get(p.id);
    const queue = queued.get(p.id);
    if (mine === undefined || queue === undefined) continue;
    let noQueuedWork = 0;
    let atProjectCap = 0;
    let machineLanesFull = 0;
    const blockedByKind = new Map<string, number>();
    const eligibleByKind = new Map<string, number>();
    const waitMinutes = new Map<string, number>();
    let activeSum = 0;
    const bump = (map: Map<string, number>, key: string, by = 1): void => {
      map.set(key, (map.get(key) ?? 0) + by);
    };
    for (let m = 0; m < minutes; m += 1) {
      const busy = mine[m] ?? 0;
      activeSum += busy;
      let total = 0;
      let dominant = NO_WAIT;
      let most = 0;
      let allBlocked = true;
      for (const [kind, counts] of queue) {
        const n = counts[m] ?? 0;
        if (n === 0) continue;
        total += n;
        if (!BLOCKED.has(kind)) allBlocked = false;
        if (n > most) {
          most = n;
          dominant = kind;
        }
      }
      if (total === 0) noQueuedWork += 1;
      // The Mac's limit is asked first: it binds even when the project is also at its own.
      else if ((activeAll[m] ?? 0) >= machineLaneCap) machineLanesFull += 1;
      else if (busy >= p.maxLanes) atProjectCap += 1;
      else {
        bump(allBlocked ? blockedByKind : eligibleByKind, dominant);
        for (const [kind, counts] of queue) bump(waitMinutes, kind, counts[m] ?? 0);
      }
    }
    figures.set(p.id, {
      laneCap: p.maxLanes,
      averageActiveLanes: activeSum / minutes,
      noQueuedWork,
      atProjectCap,
      machineLanesFull,
      blockedByKind,
      eligibleByKind,
      waitMinutes,
      oldestReadyMinutes: oldestReady.get(p.id) ?? null,
    });
  }
  return figures;
}
