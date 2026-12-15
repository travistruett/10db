import type { TaskId, WorkstreamId } from '@10db/contracts';
import { recentlyLandedRuns } from '../acceptance';
import type { Clock } from '../clock';
import { resolveShippedReviewCards } from '../delivery';
import type { StateStore } from '../events';
import type { InboxService } from '../inbox';
import { rereadLoopRuns } from '../linear';
import type { Logger } from '../log';
import type { Runner } from '../runner';

const HOUR_MS = 60 * 60_000;

interface LandingSweepDeps {
  readonly clock: Clock;
  readonly state: StateStore;
  readonly inbox: Pick<InboxService, 'resolve'>;
  readonly log: Pick<Logger, 'warn'>;
  readonly runner: Pick<Runner, 'rereadAcceptance'>;
  readonly settle: (ids: readonly WorkstreamId[]) => void;
  readonly onQueued: (holder: TaskId) => void;
}

/** Recover missed landings at startup. Hourly retries also close review cards that aged out. */
export function startLandingSweep(deps: LandingSweepDeps) {
  const { state, clock, log, runner, onQueued } = deps;
  const stop = new AbortController();
  let reading: Promise<unknown> | null = null;

  function settleRecent(nowMs: number): void {
    const ids = recentlyLandedRuns(state.db, nowMs);
    deps.settle(ids);
    // The judge may still be reading last hour's runs. Settlement itself never waits for it.
    if (reading !== null || stop.signal.aborted) return;
    reading = rereadLoopRuns({ state, log, runner, onQueued, nowMs, ids, signal: stop.signal })
      .catch((error: unknown) => {
        log.warn({ err: error }, 'could not read the landed loop runs again');
      })
      .finally(() => {
        reading = null;
      });
  }

  settleRecent(clock.now().getTime());
  let timer = clock.setTimeout(function sweepReviewCards() {
    try {
      const nowMs = clock.now().getTime();
      resolveShippedReviewCards(state.db, deps.inbox, nowMs);
      settleRecent(nowMs);
    } catch (error) {
      log.warn({ err: error }, 'review cards of shipped batches not swept');
    } finally {
      if (!stop.signal.aborted) timer = clock.setTimeout(sweepReviewCards, HOUR_MS);
    }
  }, HOUR_MS);

  return {
    stop() {
      timer.cancel();
      stop.abort();
    },
    async idle() {
      await reading;
    },
  };
}
