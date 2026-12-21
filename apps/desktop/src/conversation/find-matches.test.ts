import { describe, expect, it } from 'vitest';
import type { ConversationEntry } from './entry';
import { findMatches } from './find-matches';

const entries: readonly ConversationEntry[] = [
  { kind: 'builder', id: 'b1', text: 'Why does Login fail?', extra: null },
  {
    kind: 'reply',
    id: 'r1',
    text: 'login retries once; the second login is skipped.',
    partial: false,
  },
  { kind: 'reasoning', id: 'x1', text: 'login login', durationMs: null },
  { kind: 'notice', id: 'n1', text: 'You said no to', call: 'Remove login task', tone: 'info' },
];

describe('findMatches', () => {
  it('finds every case-insensitive occurrence in what the builder reads, in order', () => {
    expect(findMatches(entries, 'LOGIN')).toEqual([
      { entryId: 'b1', occurrence: 0 },
      { entryId: 'r1', occurrence: 0 },
      { entryId: 'r1', occurrence: 1 },
      { entryId: 'n1', occurrence: 0 },
    ]);
  });

  it('finds nothing for an empty query', () => {
    expect(findMatches(entries, '')).toEqual([]);
  });
});
