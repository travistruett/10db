import {
  ClaimKind,
  endedOnBranch,
  WorkstreamState,
  type ProjectId,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  activeClaims,
  dependencyWaits,
  getTask,
  getWorkstreamRow,
  listProjects,
  workstreamsHoldingClaims,
  type DbReader,
  type WorkstreamRow,
} from '@10db/db';
import { laneBranchOf, type KeptWorkGate } from '../delivery';
import { keepOffBaseRuns, projectsWithOffBaseCard } from '../inbox';
import type { Logger } from '../log';
import { parkedClaims, queuedBehind } from '../mcp';
import {
  parkLane,
  ParkReason,
  sweepStrandedLanes,
  yieldFolderWhileWaiting,
  unclaimedIdleLanes,
  type NeededClaim,
  type OwedPark,
  type ParkContext,
} from '../runner';

/**
 * What a lane run that is not running owes now, or null. A lane run's claims cover its files in Your
 * folder, so a run that stops holding them for any reason owes a park first: its work goes to its lane
 * branch and its files go back, and only then are the claims released. Read from the database alone
 * (the park asks again inside its release write); `needed` is each holder's claims that waiting runs
 * need, which `taken` releases it for. Its entry for the run goes with every reason, so a failed holder's
 * waiters are recorded too.
 */
export function owedPark(
  db: DbReader,
  row: WorkstreamRow,
  isRunning: (id: WorkstreamId) => boolean,
  needed: ReadonlyMap<WorkstreamId, readonly NeededClaim[]>,
): OwedPark | null {
  if (laneBranchOf(row) === null || isRunning(row.id) || activeClaims(db, row.id).length === 0)
    return null;
  const takenBy = needed.get(row.id) ?? [];
  if (row.state === WorkstreamState.Failed) return { reason: ParkReason.Failed, takenBy };
  if (row.state === WorkstreamState.Cancelled) return { reason: ParkReason.Cancelled, takenBy };
  // A run waiting on a person, with no session, gives up Your folder when another folder task needs it;
  // a waiter that needs only one of its areas changes nothing for it. A run waiting for the builder's
  // check is never parked: approving it would mark it done with its work still on its lane branch.
  if (row.state === WorkstreamState.WaitingHuman)
    return row.currentSessionId === null &&
      row.leaseOwner === null &&
      row.nextAction.kind !== 'builder_review' &&
      takenBy.some((need) => need.kind === ClaimKind.Folder)
      ? { reason: ParkReason.Taken, takenBy }
      : null;
  const held = row.state === WorkstreamState.Held;
  if (row.state !== WorkstreamState.Queued && row.state !== WorkstreamState.PausedLimit && !held)
    return null;
  // A run about to be verified keeps its files: the verification reads them.
  if (row.nextAction.kind === 'verify') return null;
  if (row.state === WorkstreamState.Queued) {
    if (dependencyWaits(db, row.taskId).length > 0)
      return { reason: ParkReason.Prerequisite, takenBy };
    if (parkedClaims(db, row.id).length > 0) return { reason: ParkReason.ClaimWait, takenBy };
    if (queuedBehind(db, row.id) !== null) return { reason: ParkReason.Yield, takenBy };
  }
  // A run that ended holding only its branch owes a park when a waiter needs Your folder, except one
  // waiting for the builder's check: approving it would mark it done with its work still on its lane branch.
  if (held && endedOnBranch(row))
    return row.nextAction.kind !== 'builder_review' &&
      row.leaseOwner === null &&
      takenBy.some((need) => need.kind === ClaimKind.Folder)
      ? { reason: ParkReason.Held, takenBy }
      : null;
  // A held run does not launch: it owes the folder, and only the folder, to a waiter.
  if (held)
    return takenBy.some((need) => need.kind === ClaimKind.Folder)
      ? { reason: ParkReason.Taken, takenBy }
      : null;
  // A queued run is between two of its own steps, or waits for a lane or an account, and its steps run
  // inside its turn: it owes nothing for the folder, only for the claims that own paths. A parked task
  // never launches, so it gives the folder up too.
  const wanted =
    row.state === WorkstreamState.Queued && getTask(db, row.taskId).boardColumnId === null
      ? takenBy.filter((need) => need.kind !== ClaimKind.Folder)
      : takenBy;
  return wanted.length > 0 ? { reason: ParkReason.Taken, takenBy: wanted } : null;
}

/** How long a park that kept its claims waits before the sweep tries it again. */
export const PARK_RETRY_MS = 5 * 60_000;

export interface ParkSweepOptions {
  readonly db: DbReader;
  readonly ctx: ParkContext;
  readonly gate: Pick<KeptWorkGate, 'parking' | 'isParking'>;
  readonly isRunning: (id: WorkstreamId) => boolean;
  readonly now: () => number;
  readonly logger: Pick<Logger, 'warn'>;
}

export interface ParkSweep {
  /**
   * Starts the parks the database says are owed and are not yet in flight or recently held, in the
   * background. `needed` is what this tick's waiters need from each holder. Resolves once the parks it
   * started have ended.
   */
  run(needed: ReadonlyMap<WorkstreamId, readonly NeededClaim[]>): Promise<void>;
  /** Why the run's park last kept its claims, until a park of it settles; null when none is held. */
  held(id: WorkstreamId): string | null;
  /** Aborts the parks waiting for their turn; the next start owes them again. */
  stop(): void;
}

/** What a held park says for the wait line of a run that needs its claims. */
function heldWhy(outcome: {
  readonly cause: 'off_base' | 'changed' | 'git';
  readonly detail: string;
}): string {
  switch (outcome.cause) {
    case 'off_base':
      return `Your folder is on ${outcome.detail}`;
    case 'changed':
      return `files changed while 10db moved them: ${outcome.detail}`;
    case 'git':
      return outcome.detail;
  }
}

/** The scheduler's park sweep: nothing about what is owed is held in memory but the parks in flight. */
export function createParkSweep(opts: ParkSweepOptions): ParkSweep {
  let latest: ReadonlyMap<WorkstreamId, readonly NeededClaim[]> = new Map();
  /** When each run's park last kept its claims, and why. */
  const heldAt = new Map<
    WorkstreamId,
    { readonly at: number; readonly why: string | null; readonly offBase: boolean }
  >();
  let abort = new AbortController();
  /** When each project's folder was last read for idle, unclaimed runs' files. */
  const strandedAt = new Map<ProjectId, number>();
  /**
   * Reads each project's folder for files of idle runs that hold no claim, at most once per retry
   * wait: no park is owed for them, since a park is owed only by a run that holds claims.
   */
  function sweepStranded(signal: AbortSignal): Promise<void>[] {
    const started: Promise<void>[] = [];
    for (const project of listProjects(opts.db)) {
      const last = strandedAt.get(project.id);
      if (last !== undefined && opts.now() - last < PARK_RETRY_MS) continue;
      // The wait covers the database read too: it visits every failed run the project has had.
      strandedAt.set(project.id, opts.now());
      if (unclaimedIdleLanes(opts.db, project.id, opts.isRunning).length === 0) continue;
      started.push(
        sweepStrandedLanes(
          opts.ctx,
          project.id,
          opts.isRunning,
          (row) => opts.gate.parking(row),
          signal,
        )
          .then(() => undefined)
          .catch((error: unknown) => {
            opts.logger.warn(
              {
                projectId: project.id,
                err: error instanceof Error ? error.message : String(error),
              },
              'idle runs’ files were not taken out of Your folder',
            );
          }),
      );
    }
    return started;
  }
  /**
   * The off-base card names the runs held off their base; a run that stops owing its park without one
   * settling (started again, moved out of Failed, claims taken) comes off it here.
   */
  function reconcileOffBaseCards(held: ReadonlySet<TaskId>): void {
    for (const projectId of projectsWithOffBaseCard(opts.db))
      opts.ctx.state.write((w) => {
        keepOffBaseRuns(w, projectId, held);
      });
  }
  return {
    run(needed) {
      latest = needed;
      const started: Promise<void>[] = [];
      /** Tasks whose run still owes a park and was last held, or not yet tried, for Your folder's branch. */
      const offBase = new Set<TaskId>();
      // A waiting run with no lane branch cannot be parked; it lets the folder go when its checkout is clean.
      for (const [id, needs] of latest)
        if (needs.some((need) => need.kind === ClaimKind.Folder))
          started.push(
            yieldFolderWhileWaiting(opts.ctx, id).then(
              () => undefined,
              (error: unknown) => {
                opts.logger.warn(
                  { workstreamId: id, err: error instanceof Error ? error.message : String(error) },
                  'could not let go of the folder of a task waiting on the builder',
                );
              },
            ),
          );
      for (const id of workstreamsHoldingClaims(opts.db)) {
        const row = getWorkstreamRow(opts.db, id);
        if (owedPark(opts.db, row, opts.isRunning, latest) === null) {
          heldAt.delete(id);
          continue;
        }
        const held = heldAt.get(id);
        if (held === undefined || held.offBase) offBase.add(row.taskId);
        if (held !== undefined && opts.now() - held.at < PARK_RETRY_MS) continue;
        const release = opts.gate.parking(row);
        if (release === null) continue;
        const signal = abort.signal;
        started.push(
          parkLane(
            opts.ctx,
            id,
            (current) => owedPark(opts.db, current, opts.isRunning, latest),
            signal,
          )
            .then((outcome) => {
              if (outcome.kind === 'held')
                heldAt.set(id, {
                  at: opts.now(),
                  why: heldWhy(outcome),
                  offBase: outcome.cause === 'off_base',
                });
              // A park that no longer applied left the claims as they were: it waits out the retry too,
              // with no reason to show on a wait line. One cut short by a stop owes again at once.
              else if (outcome.kind === 'not_owed') {
                if (!signal.aborted) heldAt.set(id, { at: opts.now(), why: null, offBase: false });
              } else heldAt.delete(id);
            })
            .catch((error: unknown) => {
              opts.logger.warn(
                { workstreamId: id, err: error instanceof Error ? error.message : String(error) },
                'a lane park failed',
              );
            })
            .finally(release),
        );
      }
      reconcileOffBaseCards(offBase);
      started.push(...sweepStranded(abort.signal));
      return Promise.all(started).then(() => undefined);
    },
    held: (id) => heldAt.get(id)?.why ?? null,
    stop() {
      abort.abort();
      abort = new AbortController();
    },
  };
}
