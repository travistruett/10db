import type { ConversationItemDto } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import {
  sentHistory,
  type HistorySource,
  walkAbandoned,
  walkBack,
  walkForward,
} from './composer-history';

describe('composer history', () => {
  const item = (
    kind: ConversationItemDto['kind'],
    text: string,
    purpose?: string,
  ): HistorySource => ({
    kind,
    text,
    purpose,
  });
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
