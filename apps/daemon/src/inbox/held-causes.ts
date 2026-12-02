import type { ProjectId } from '@10db/contracts';
import type { Clock, Timer } from '../clock';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import { SymptomKind } from './cause-detail';
import { attachToProjectCause, type ProjectSymptom } from './project-cause';

/** How long a hold on others' files stands before it opens the project's folder cause, and how often it touches it after. */
export const HOLD_OPENS_MS = 15 * 60_000;

/** What a held run tells the project's causes. */
export interface HeldCauses {
  /**
   * A run's gate was held on files other tasks own. With the folder cause open it joins it now; otherwise the
   * hold opens it once it has stood for 15 minutes, with the hold on it, and touches it every 15 minutes while it
   * stands. Answers the call that ends the hold: it ends the timer.
   */
  holdStarted(input: {
    readonly projectId: ProjectId;
    /** The run (or batch) held: a repeat for the same one updates its line. */
    readonly key: string;
    readonly line: string;
  }): () => void;
  /**
   * A run's gate crashed the same way as another's within the hour: it joins the project's gate-crash cause,
   * which it opens at once.
   */
  gateCrashed(input: {
    readonly projectId: ProjectId;
    readonly key: string;
    readonly line: string;
    readonly label: string;
  }): void;
}

/** The fold key a held run is known by on the folder cause. */
export const heldFoldKey = (key: string): string => `gate-held:${key}`;
/** The fold key a crashed run is known by on the gate-crash cause. */
export const crashedFoldKey = (key: string): string => `gate-crash:${key}`;

/** The causes a daemon's runs tell about their holds and crashes, on its clock and in its own writes. */
export function createHeldCauses(deps: {
  readonly state: StateStore;
  readonly clock: Clock;
  readonly logger: Logger;
}): HeldCauses {
  function attach(
    projectId: ProjectId,
    symptom: ProjectSymptom,
    options: { readonly open: boolean; readonly crashLabel?: string },
  ): void {
    try {
      deps.state.write((ctx) => attachToProjectCause(ctx, projectId, symptom, options));
    } catch (error) {
      deps.logger.error(
        { err: error instanceof Error ? error.message : String(error), key: symptom.foldKey },
        'a held run was not told to its cause',
      );
    }
  }

  return {
    holdStarted(input) {
      const symptom: ProjectSymptom = {
        kind: SymptomKind.GateHold,
        foldKey: heldFoldKey(input.key),
        line: input.line,
      };
      attach(input.projectId, symptom, { open: false });
      let stopped = false;
      let timer: Timer | null = null;
      const tick = (): void => {
        if (stopped) return;
        attach(input.projectId, symptom, { open: true });
        timer = deps.clock.setTimeout(tick, HOLD_OPENS_MS);
      };
      timer = deps.clock.setTimeout(tick, HOLD_OPENS_MS);
      return () => {
        stopped = true;
        timer?.cancel();
      };
    },
    gateCrashed(input) {
      attach(
        input.projectId,
        { kind: SymptomKind.GateCrash, foldKey: crashedFoldKey(input.key), line: input.line },
        { open: true, crashLabel: input.label },
      );
    },
  };
}
