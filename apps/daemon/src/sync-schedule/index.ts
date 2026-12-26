import type { Clock, Timer } from '../clock';
import type { Logger } from '../log';

/** The wait before the retry after one failure; each further failure in a row doubles it, up to the cap. */
const RETRY_BASE_MS = 15 * 60 * 1000;
const RETRY_CAP_MS = 6 * 60 * 60 * 1000;

export interface SyncSchedule<T> {
  /** One run; one already running is joined, not repeated. */
  readonly sync: () => Promise<T>;
  syncing(): boolean;
  /**
   * Schedules the next run for how the last one went: the interval after a good one, and the backoff after a
   * failure. It replaces the pending run, and schedules nothing unless started.
   */
  rearm(failed: boolean): void;
  /** Runs now when `waitMs` is zero or less, else after it. */
  start(waitMs: number): void;
  /** Cancels the pending run; one already running finishes without scheduling another. */
  readonly stop: () => void;
}

/** The timer of a fetch repeated every `intervalMs`, one run at a time. `run` calls `rearm` as it ends. */
export function createSyncSchedule<T>(opts: {
  readonly clock: Clock;
  readonly logger: Logger;
  readonly intervalMs: number;
  readonly run: () => Promise<T>;
}): SyncSchedule<T> {
  let running: Promise<T> | null = null;
  let timer: Timer | null = null;
  let active = false;
  /** Failures in a row; the next wait grows with it and a good run resets it. */
  let failures = 0;

  const sync = (): Promise<T> => {
    running ??= opts.run().finally(() => {
      running = null;
    });
    return running;
  };
  /** `run` never rejects; the catch is a last guard so a daemon-wide unhandled rejection can't happen. */
  const syncQuietly = (): Promise<void> =>
    sync().then(
      () => undefined,
      (error: unknown) => {
        opts.logger.error({ err: error instanceof Error ? error.name : 'error' }, 'sync failed');
      },
    );
  const schedule = (ms: number): void => {
    if (!active) return;
    timer = opts.clock.setTimeout(() => {
      void syncQuietly();
    }, ms);
  };

  return {
    sync,
    syncing: () => running !== null,
    rearm(failed) {
      failures = failed ? failures + 1 : 0;
      timer?.cancel();
      timer = null;
      schedule(
        failures === 0
          ? opts.intervalMs
          : Math.min(RETRY_BASE_MS * 2 ** (failures - 1), RETRY_CAP_MS),
      );
    },
    start(waitMs) {
      active = true;
      if (waitMs <= 0) void syncQuietly();
      else schedule(waitMs);
    },
    stop() {
      active = false;
      timer?.cancel();
      timer = null;
    },
  };
}
