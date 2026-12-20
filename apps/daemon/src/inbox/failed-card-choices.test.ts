import { CARD_BRIEF } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { CAUSE_SYMPTOMS } from './cause-detail';
import { failedCardChoices } from './failed-card-choices';

const AGAIN = { label: 'Spend More Attempts', description: 'Runs it again.' };
const CANCEL = { label: 'Drop It', description: 'Stops it.' };
const brief = { happened: 'It failed.', yours: 'Yours.', did: ['It failed.'], ifLeft: 'Stays.' };
const waiting = (n: number) => ({
  [CAUSE_SYMPTOMS]: {
    keys: Array.from({ length: n }, (_, i) => `k${String(i)}`),
    lines: Array.from({ length: n }, (_, i) => ({
      key: `k${String(i)}`,
      line: `"T${String(i)}"`,
      at: 'x',
    })),
  },
  [CARD_BRIEF]: brief,
});

// Value: protects=the line on a failed card's rerun answer counts the tasks that wait now, once, and is gone
// when none wait; fails_when=attaching a task again repeats the sentence, or it stays after the waits end;
// why_new=escaped bug found in review: the line grew on every attach (core: recovery of failed runs);
// no_claim=the words of the card's other lines.
describe("a failed card's answers while tasks wait on it", () => {
  it('say how many wait now, once, and say nothing when none do', () => {
    let card = failedCardChoices([AGAIN, CANCEL], waiting(1));
    card = failedCardChoices(card.options, { ...card.detail, ...waiting(3) });
    card = failedCardChoices(card.options, { ...card.detail, ...waiting(3) });
    const again = card.options.find((o) => o.label === AGAIN.label);
    expect(again?.description).toBe('Runs it again. The 3 waiting tasks start once it passes.');
    // The task's own answers come first, then the answers about the waiting tasks.
    expect(card.options.map((o) => o.label)).toEqual([
      'Spend More Attempts',
      'Drop It',
      'Drop Dependency',
      'Cancel Waiting Tasks',
    ]);
    expect(card.detail[CARD_BRIEF]).toMatchObject({
      happened: '3 tasks are waiting on it. It failed.',
    });

    const { [CAUSE_SYMPTOMS]: _gone, ...none } = card.detail;
    card = failedCardChoices(card.options, none);
    expect(card.options.find((o) => o.label === AGAIN.label)?.description).toBe('Runs it again.');
    expect(card.detail[CARD_BRIEF]).toMatchObject({ happened: 'It failed.' });
  });
});
