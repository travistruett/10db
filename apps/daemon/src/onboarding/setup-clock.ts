/**
 * The time a setup session has used of its budget: only while its lane runs. A wait in the queue, for a free
 * lane or for a claim another lane holds after a handoff, is not the session's own time and is not charged.
 */
export interface SetupClock {
  readonly usedMs: number;
  /** When the lane was last seen running; null while it waits in the queue. */
  readonly runningSince: number | null;
}

export const SETUP_CLOCK_START: SetupClock = { usedMs: 0, runningSince: null };

/** The clock after one look at the lane at `now`, charging the time since the last look it ran through. */
export function chargeSetupClock(clock: SetupClock, now: number, running: boolean): SetupClock {
  const usedMs = clock.usedMs + (clock.runningSince === null ? 0 : now - clock.runningSince);
  return { usedMs, runningSince: running ? now : null };
}
