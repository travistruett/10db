import type { Clock } from '../clock';

// A tool that finishes a one-shot session is called from inside its turn. The turn's result, still to come, is
// what carries the session's tokens and cost, and retiring the conversation first interrupts the turn and drops
// them.

/** How long a finished session may take to end its turn before it is retired anyway. */
const TURN_END_GRACE_MS = 2 * 60_000;

export interface WindDown {
  /** The turn is over, or has to be now: `retire` runs, once. */
  turnOver(): void;
  /** `retire` never runs: whoever owns the conversation is closing. */
  cancel(): void;
}

/** Holds a finished session's `retire` until its turn ends, or the grace passes for one that never does. */
export function windDown(clock: Clock, retire: () => void): WindDown {
  let over = false;
  const turnOver = (): void => {
    if (over) return;
    over = true;
    grace.cancel();
    retire();
  };
  const grace = clock.setTimeout(turnOver, TURN_END_GRACE_MS);
  return {
    turnOver,
    cancel() {
      over = true;
      grace.cancel();
    },
  };
}
