import { WorkstreamFailure } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { CARD_SENTENCE_LIMIT, CARD_TITLE_LIMIT, fitSentence } from './card-words';
import { failedTitle } from './failure-words';

/** Text no card's own words may carry: a task's title, a deep path, a hidden character, a cut-off end. */
const LONG_TASK = `Replace the legacy webhook retry queue ${'and move the nightly invoice export '.repeat(8)}`;
const DEEP_PATH =
  '/Users/someone/Notes/Work/2026/Q4/planning/vendor-contracts/acme-renewal-notes.md';

/** A card's title and sentence obey the words' rules whatever its writer was given. */
function expectPlain(card: { readonly title: string; readonly happened?: string | null }): void {
  expect(card.title.length).toBeLessThanOrEqual(CARD_TITLE_LIMIT);
  expect(card.title).not.toMatch(/[\n\u202E]/);
  expect(card.title).not.toContain(LONG_TASK.slice(0, 30));
  expect(card.title).not.toContain(DEEP_PATH);
  if (card.happened == null) return;
  expect(card.happened.length).toBeLessThanOrEqual(CARD_SENTENCE_LIMIT);
  expect(card.happened).not.toMatch(/…$/);
  expect(card.happened).not.toContain(LONG_TASK.slice(0, 30));
}

// Value: protects=the title of every card a writer in this module words stays one short line that names no task
// and no deep path, and its sentence is never cut; fails_when=a writer puts the task's title, a path or an error in
// its title or sentence, or runs past the limits; why_new=pure rule table of the cards' words; no_claim=that each
// card reads well.
describe('the words of cards', () => {
  it('the failed card says what failed, and asks only when an answer is yes to it', () => {
    for (const kind of [...Object.values(WorkstreamFailure), undefined])
      // A run again with a note is offered only to a task that made no changes.
      for (const ask of kind === WorkstreamFailure.NothingBuilt
        ? (['change', null] as const)
        : (['retry', 'more', null] as const)) {
        const title = failedTitle({ kind, timedOutOnly: false, ask });
        expectPlain({ title });
        expect(title.endsWith('?')).toBe(ask !== null);
      }
  });

  it('a sentence too long for a card ends at a clause or a whole word, never in an ellipsis', () => {
    for (const sentence of [
      `A review found a blocker: ${LONG_TASK}`,
      `The agent wants to read ${DEEP_PATH}${'/deeper'.repeat(20)}, outside its folder.`,
      `It said: ${'it cannot go on without the staging key '.repeat(6)}`,
      'x'.repeat(300),
    ])
      expectPlain({ title: 'A title', happened: fitSentence(sentence) });
    expect(fitSentence(`A review found a blocker: ${LONG_TASK}`)).toBe('A review found a blocker.');
  });

  // Each module's writers are added below as their own `it`, given LONG_TASK and DEEP_PATH as inputs.
});
