import type { TaskId, WorkstreamId } from '@10db/contracts';
import { landedRunsDueHourly, recentlyLandedRuns } from '../acceptance';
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

/**
 * Recovers missed landings: at startup every run in the landed window, hourly only the ones that can still change
 * (`landedRunsDueHourly`). Each run is settled in its own turn of the event loop, since a window holds a thousand
 * runs and settling them together held every request for seconds. The hourly pass also closes review cards that
 * aged out.
 */
export function startLandingSweep(deps: LandingSweepDeps) {
  const { state, clock, log, runner, onQueued } = deps;
  const stop = new AbortController();
  let settling: Promise<void> = Promise.resolve();
  let reading: Promise<unknown> | null = null;

  async function settleRecent(nowMs: number, hourly: boolean): Promise<void> {
    const ids = recentlyLandedRuns(state.db, nowMs);
    for (const id of hourly ? landedRunsDueHourly(state.db, ids, nowMs) : ids) {
      deps.settle([id]);
      await new Promise((resolve) => setImmediate(resolve));
      if (stop.signal.aborted) return;
    }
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

  function sweepLanded(nowMs: number, hourly: boolean): void {
    settling = settleRecent(nowMs, hourly).catch((error: unknown) => {
      log.warn({ err: error }, 'could not settle the landed runs');
    });
  }

  sweepLanded(clock.now().getTime(), false);
  let timer = clock.setTimeout(function sweepReviewCards() {
    try {
      const nowMs = clock.now().getTime();
      resolveShippedReviewCards(state.db, deps.inbox, nowMs);
      sweepLanded(nowMs, true);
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
      await settling;
      await reading;
    },
  };
}
