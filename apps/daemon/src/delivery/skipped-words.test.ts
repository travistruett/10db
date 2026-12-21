import { describe, expect, it } from 'vitest';
import { skippedBrief, skippedTitle } from './skipped-words';

// Value: protects=the skipped-calls card counts every call it lists and asks only about the ones a follow-up
// can run; fails_when=a card says "0 calls", counts only the runnable calls in its sentence, or asks to run
// calls it cannot; why_new=escaped bug found in review: the count was the runnable calls only (core: the trust
// line's skipped calls); no_claim=the wording of other cards.
describe('the skipped-calls card counts', () => {
  it('every call skipped in its sentence, the runnable ones in its question, and asks only while it asks', () => {
    // Three skipped, one that can be run.
    expect(skippedTitle(false, 3, 1, true)).toBe('Run the call skipped while you were away?');
    expect(
      skippedBrief({ settingsOnly: false, skipped: 3, listsConfig: false, asks: true }).happened,
    ).toBe(
      'The task needed 3 calls that none of your rules covers, and nobody was there to say yes.',
    );
    // Two skipped, none that can be run: no question, and never "0 calls".
    expect(skippedTitle(false, 2, 0, true)).toBe('2 calls were skipped while you were away');
    expect(
      skippedBrief({ settingsOnly: false, skipped: 2, listsConfig: true, asks: true }).happened,
    ).toContain('The task needed 2 calls');
    // A status with one call is singular and does not ask.
    expect(skippedTitle(false, 1, 1, false)).toBe('A call was skipped while you were away');
    expect(
      skippedBrief({ settingsOnly: false, skipped: 1, listsConfig: false, asks: false }).happened,
    ).toContain('1 call the task needed was skipped');
  });
});
