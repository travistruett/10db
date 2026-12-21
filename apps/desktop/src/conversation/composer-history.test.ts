import type { ConversationItemDto } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { sentHistory, walkAbandoned, walkBack, walkForward } from './composer-history';

describe('composer history', () => {
  // The items' other fields are not read; the cast is a fixture of the fields that are.
  const item = (kind: string, text: string, purpose?: string): ConversationItemDto =>
    ({ kind, text, purpose }) as unknown as ConversationItemDto;
  const history = sentHistory([
    item('message', 'first'),
    item('agent_message', 'reply'),
    item('message', 'brief', 'brief'),
    item('message', 'second'),
    item('message', 'second'),
  ]);

  it('lists the builder’s own messages newest first without repeats', () => {
    expect(history).toEqual(['second', 'first']);
  });

  it('walks back, stops at the oldest, and forward ends on the draft typed before', () => {
    const one = walkBack(null, history, 'half typed');
    expect(one?.text).toBe('second');
    const two = walkBack(one?.walk ?? null, history, 'second');
    expect(two?.text).toBe('first');
    expect(walkBack(two?.walk ?? null, history, 'first')).toBeNull();
    const back = walkForward(two?.walk ?? null, history);
    expect(back?.text).toBe('second');
    const end = walkForward(back?.walk ?? null, history);
    expect(end).toEqual({ walk: null, text: 'half typed' });
    expect(walkAbandoned(two?.walk ?? null)?.text).toBe('half typed');
    expect(walkForward(null, history)).toBeNull();
    expect(walkBack(null, [], '')).toBeNull();
  });
});
