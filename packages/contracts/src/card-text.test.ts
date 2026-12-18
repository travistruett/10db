import { describe, expect, it } from 'vitest';
import {
  CARD_BODY_CUT_NOTE,
  CARD_BODY_MAX,
  CARD_TITLE_MAX,
  capCardBody,
  cardTitleFor,
} from './entities.js';

describe('cardTitleFor', () => {
  it('is the topic and the first sentence, cut to the title limit', () => {
    expect(cardTitleFor('Auth', 'Which login do we keep? The old one is slow.')).toBe(
      'Auth: Which login do we keep?',
    );
    const long = cardTitleFor('Auth', `${'word '.repeat(100)}end. More.`);
    expect(long.length).toBeLessThanOrEqual(CARD_TITLE_MAX);
    expect(long.startsWith('Auth: word')).toBe(true);
  });
});

describe('capCardBody', () => {
  it('leaves a short body and cuts a long one at a line, ending in the note', () => {
    expect(capCardBody('short')).toBe('short');
    const long = Array.from({ length: 200 }, (_, i) => `line ${String(i)} of the body`).join('\n');
    const capped = capCardBody(long);
    expect(capped.length).toBeLessThanOrEqual(CARD_BODY_MAX);
    expect(capped.endsWith(CARD_BODY_CUT_NOTE)).toBe(true);
    expect(capped).not.toMatch(/line \d+ of th…/);
  });
});
