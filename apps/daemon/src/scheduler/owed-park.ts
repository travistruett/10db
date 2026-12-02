import { WorkstreamState, type WorkstreamId } from '@10db/contracts';
import {
  activeClaims,
  dependencyWaits,
  getWorkstreamRow,
  workstreamsHoldingClaims,
  type DbReader,
  type WorkstreamRow,
} from '@10db/db';
import { laneBranchOf, type KeptWorkGate } from '../delivery';
import type { Logger } from '../log';
import { parkedClaims, queuedBehind } from '../mcp';
import { parkLane, ParkReason, type NeededClaim, type OwedPark, type ParkContext } from '../runner';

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
  if (row.state !== WorkstreamState.Queued && row.state !== WorkstreamState.PausedLimit)
    return null;
  // A run about to be verified keeps its files: the verification reads them.
  if (row.nextAction.kind === 'verify') return null;
  if (row.state === WorkstreamState.Queued) {
    if (dependencyWaits(db, row.taskId).length > 0)
      return { reason: ParkReason.Prerequisite, takenBy };
    if (parkedClaims(db, row.id).length > 0) return { reason: ParkReason.ClaimWait, takenBy };
    if (queuedBehind(db, row.id) !== null) return { reason: ParkReason.Yield, takenBy };
  }
  return takenBy.length > 0 ? { reason: ParkReason.Taken, takenBy } : null;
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
  /** Aborts the parks waiting for their turn; the next start owes them again. */
  stop(): void;
}

/** The scheduler's park sweep: nothing about what is owed is held in memory but the parks in flight. */
export function createParkSweep(opts: ParkSweepOptions): ParkSweep {
  let latest: ReadonlyMap<WorkstreamId, readonly NeededClaim[]> = new Map();
  /** When each run's park last kept its claims. */
  const heldAt = new Map<WorkstreamId, number>();
  let abort = new AbortController();
  return {
    run(needed) {
      latest = needed;
      const started: Promise<void>[] = [];
      for (const id of workstreamsHoldingClaims(opts.db)) {
        const row = getWorkstreamRow(opts.db, id);
        if (owedPark(opts.db, row, opts.isRunning, latest) === null) continue;
        const held = heldAt.get(id);
        if (held !== undefined && opts.now() - held < PARK_RETRY_MS) continue;
        const release = opts.gate.parking(row);
        if (release === null) continue;
        started.push(
          parkLane(
            opts.ctx,
            id,
            (current) => owedPark(opts.db, current, opts.isRunning, latest),
            abort.signal,
          )
            .then((outcome) => {
              // A park that no longer applied left the claims as they were: it waits out the retry too.
              if (outcome.kind === 'held' || outcome.kind === 'not_owed')
                heldAt.set(id, opts.now());
              else heldAt.delete(id);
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
      return Promise.all(started).then(() => undefined);
    },
    stop() {
      abort.abort();
      abort = new AbortController();
    },
  };
}
