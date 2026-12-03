import { listProjects, projectGateVerdicts, type WriteContext } from '@10db/db';
import type { Clock, Timer } from '../clock';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import { closeGateCrashCause, crashOpenedAt, openGateCrashCause } from './gate-crash-cause';

/** How often open gate-crash cards are looked at for one that has ended. */
const SWEEP_MS = 60_000;
/** Passing gates of the project after a crash cause opened, before it closes. */
export const PASSES_TO_CLOSE = 2;

/**
 * Closes each project's gate-crash card once two gates of the project have passed since it opened, the held
 * runs' timed reruns included, in the caller's write. Answers how many it closed.
 */
export function closeEndedGateCrashes(ctx: WriteContext): number {
  let closed = 0;
  for (const project of listProjects(ctx.tx)) {
    const card = openGateCrashCause(ctx.tx, project.id);
    if (card === undefined) continue;
    const passed = projectGateVerdicts(ctx.tx, project.id, {
      since: crashOpenedAt(card),
    }).filter((v) => v.exitCode === 0);
    if (passed.length < PASSES_TO_CLOSE) continue;
    closeGateCrashCause(ctx, project.id, 'Two checks of the project passed since the crashes');
    closed += 1;
  }
  return closed;
}

interface GateCrashSweep {
  start(): void;
  stop(): void;
}

/** Closes gate-crash cards that ended, once a minute on the injected clock. */
export function createGateCrashSweep(deps: {
  readonly state: StateStore;
  readonly clock: Clock;
  readonly logger: Logger;
}): GateCrashSweep {
  let timer: Timer | null = null;
  let started = false;

  function loop(): void {
    try {
      const closed = deps.state.write((ctx) => closeEndedGateCrashes(ctx));
      if (closed > 0) deps.logger.info({ closed }, 'gate-crash cards closed');
    } catch (error) {
      deps.logger.error(
        { err: error instanceof Error ? error.message : String(error) },
        'gate-crash sweep failed',
      );
    }
    if (started) timer = deps.clock.setTimeout(loop, SWEEP_MS);
  }

  return {
    start() {
      started = true;
      timer ??= deps.clock.setTimeout(loop, SWEEP_MS);
    },
    stop() {
      started = false;
      timer?.cancel();
      timer = null;
    },
  };
}
