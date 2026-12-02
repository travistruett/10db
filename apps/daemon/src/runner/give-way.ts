/** How long a session told to hand off to give way in a claim deadlock has to end its turn. */
export const YIELD_HANDOFF_MS = 5 * 60_000;

/** The brief's note for a run stopped because it did not hand off in time. */
export const YIELD_STOP_NOTE =
  'You were stopped to give way in a claim deadlock: another task needs claims you hold, and you did not hand off in time. Commit what you have, call write_handoff, and end your turn when asked to.';
