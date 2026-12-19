import type { Clock, Timer } from '../clock';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import { endDueWaits } from './card-waits';
import { escalateDueStatusCards } from './status-escalation';

/** How often open status cards are looked at for a deadline that has passed. */
const STATUS_SWEEP_MS = 60_000;

export interface StatusSweep {
  start(): void;
  stop(): void;
}

/**
 * Turns each status card whose deadline passed into the builder's ask, and ends the wait of each failure card whose
 * time has come, once a minute on the injected clock.
 */
export function createStatusSweep(deps: {
  readonly state: StateStore;
  readonly clock: Clock;
  readonly logger: Logger;
}): StatusSweep {
  let timer: Timer | null = null;
  let started = false;

  /** One half of the sweep: a throw is logged, and the other half still runs. */
  function half(run: () => void): void {
    try {
      run();
    } catch (error) {
      deps.logger.error(
        { err: error instanceof Error ? error.message : String(error) },
        'status sweep failed',
      );
    }
  }

  function loop(): void {
    half(() => {
      const turned = deps.state.write((ctx) => escalateDueStatusCards(ctx));
      if (turned > 0) deps.logger.info({ turned }, 'status cards became asks');
    });
    half(() => {
      const ended = endDueWaits(deps.state, (error, card) => {
        deps.logger.error(
          { err: error instanceof Error ? error.message : String(error), card },
          'ending a failure card’s wait failed',
        );
      });
      if (ended > 0) deps.logger.info({ ended }, 'failure cards became the builder’s');
    });
    if (started) timer = deps.clock.setTimeout(loop, STATUS_SWEEP_MS);
  }

  return {
    start() {
      started = true;
      timer ??= deps.clock.setTimeout(loop, STATUS_SWEEP_MS);
    },
    stop() {
      started = false;
      timer?.cancel();
      timer = null;
    },
  };
}
