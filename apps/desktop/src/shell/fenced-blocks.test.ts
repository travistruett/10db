import { describe, expect, it } from 'vitest';
import { fencedBlocks } from './fenced-blocks';

describe('fencedBlocks', () => {
  it.each([
    [
      'a fence between two paragraphs, its blank lines and fences dropped',
      'Stopped:\n\n```\ngit push\n```\n\nIts reason: no.',
      [
        { block: false, text: 'Stopped:' },
        { block: true, text: 'git push' },
        { block: false, text: 'Its reason: no.' },
      ],
    ],
    [
      'a longer fence, closed only by a run at least as long',
      '````\n```\ninner\n```\n````',
      [{ block: true, text: '```\ninner\n```' }],
    ],
    ['an info string after the opening run', '```diff\n+a\n```', [{ block: true, text: '+a' }]],
    [
      'a fence nothing closes, left as typed',
      'cut:\n```\ngit push',
      [{ block: false, text: 'cut:\n```\ngit push' }],
    ],
    [
      'backticks inside a line, which open no block',
      'run ```pnpm test``` now',
      [{ block: false, text: 'run ```pnpm test``` now' }],
    ],
  ])('reads %s', (_name, text, pieces) => {
    expect(fencedBlocks(text)).toEqual(pieces);
  });
});
