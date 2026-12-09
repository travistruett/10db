import type { ConversationItemDto } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { cardsAfterTheirTurns } from './card-place';

type Stored = 'card' | 'asked' | 'typed' | 'other';

/** Stored items by what the placement reads of them, and the entry each draws, in `seq` order. */
function placed(stored: readonly (readonly [string, Stored])[], streaming: readonly string[] = []) {
  const items = stored.map(([id, what]) => {
    const item =
      what === 'card'
        ? { id, kind: 'second_opinion' }
        : what === 'other'
          ? { id, kind: 'agent_message' }
          : { id, kind: 'message', purpose: what === 'asked' ? 'carry_on' : null };
    // The placement reads only the id, the kind and a message's purpose.
    return item as unknown as ConversationItemDto;
  });
  const entries = [...stored.map(([id]) => id), ...streaming].map((id) => ({ id }));
  return cardsAfterTheirTurns(entries, items).map((entry) => entry.id);
}

describe('where a second opinion’s card is drawn', () => {
  it('is under the turn that drafted its brief, before the next message', () => {
    // The button: the card is stored first, then 10db's ask, then the drafting turn.
    const button = [
      ['card', 'card'],
      ['ask', 'asked'],
      ['call', 'other'],
      ['reply', 'other'],
    ] as const;
    expect(placed(button)).toEqual(['ask', 'call', 'reply', 'card']);
    expect(placed(button.slice(0, 2), ['live'])).toEqual(['ask', 'live', 'card']);
    expect(placed([...button, ['weigh', 'asked'], ['view', 'other']])).toEqual([
      'ask',
      'call',
      'reply',
      'card',
      'weigh',
      'view',
    ]);
    // The agent's own call: the card is stored inside the turn that made it.
    expect(
      placed([
        ['you', 'typed'],
        ['card', 'card'],
        ['reply', 'other'],
        ['next', 'typed'],
      ]),
    ).toEqual(['you', 'reply', 'card', 'next']);
    // A second ask with nothing typed between: each card follows its own turn.
    expect(
      placed([
        ['one', 'card'],
        ['ask1', 'asked'],
        ['reply1', 'other'],
        ['two', 'card'],
        ['ask2', 'asked'],
        ['reply2', 'other'],
      ]),
    ).toEqual(['ask1', 'reply1', 'one', 'ask2', 'reply2', 'two']);
  });
});
