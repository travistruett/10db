import { describe, expect, it } from 'vitest';
import { chargeSetupClock, SETUP_CLOCK_START, type SetupClock } from './setup-clock';

// Value: protects=a setup session's budget counts only the minutes its lane runs;
// fails_when=a wait in the queue for another lane's claim, after a handoff, is charged to the setup;
// why_new=escaped bug (an Ampsio pass's setup failed as out of time after 10 of its 20 minutes queued);
// no_claim=the watch loop looks often enough, or the lane's states are read correctly.

/** Plays looks at the lane, each `[minute, running]`, and returns the minutes charged. */
function minutesCharged(looks: readonly (readonly [number, boolean])[]): number {
  let clock: SetupClock = SETUP_CLOCK_START;
  for (const [minute, running] of looks) clock = chargeSetupClock(clock, minute * 60_000, running);
  return clock.usedMs / 60_000;
}

describe('chargeSetupClock', () => {
  it('charges a run, not the queue before it, nor a wait for a claim after a handoff', () => {
    expect(
      minutesCharged([
        [0, false], // queued for a free lane
        [3, true], // the lane starts
        [13, false], // handed off: back in the queue for a claim
        [23, false],
        [25, true], // the claim is granted
        [27, true],
      ]),
    ).toBe(12);
  });
});
