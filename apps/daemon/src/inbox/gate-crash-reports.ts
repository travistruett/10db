import type { ProjectId } from '@10db/contracts';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import { attachToGateCrashCause, crashedFoldKey } from './gate-crash-cause';

/** What a run whose gate crashed tells the project's gate-crash card. */
export interface GateCrashes {
  /**
   * A run's (or batch's) gate failed the same way as another's within the hour and is held to rerun: it joins
   * the project's card, which opens at once with this crash line on it.
   */
  crashed(input: {
    readonly projectId: ProjectId;
    /** The run or batch held: a repeat for the same one updates its line. */
    readonly key: string;
    readonly line: string;
    readonly label: string;
  }): void;
}

/** The reports a daemon's runs make about crashed gates, in its own writes. */
export function createGateCrashes(deps: {
  readonly state: StateStore;
  readonly logger: Logger;
}): GateCrashes {
  return {
    crashed(input) {
      try {
        deps.state.write((ctx) =>
          attachToGateCrashCause(
            ctx,
            input.projectId,
            { foldKey: crashedFoldKey(input.key), line: input.line },
            { open: true, crashLabel: input.label },
          ),
        );
      } catch (error) {
        deps.logger.error(
          { err: error instanceof Error ? error.message : String(error), key: input.key },
          'a crashed gate was not told to its cause card',
        );
      }
    },
  };
}
