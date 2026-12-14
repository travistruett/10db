import { describe, expect, it } from 'vitest';
import { parsePrinciples } from './principles-file';

const FILE = `# Principles

How work is done here.

1. **Name the evidence.** Keep the date with the
   figure. *Mechanism:* A local assertion. *Knowledge:* \`topic.first\`.
2. **Compare like
   with like.** *Knowledge:*
   \`topic.second\`.

A closing note.
`;

describe('principles.md', () => {
  it('reads each numbered principle without its mechanism or key', () => {
    expect(parsePrinciples(FILE)).toEqual([
      {
        topicKey: 'topic.first',
        title: 'Name the evidence.',
        statement: 'Name the evidence. Keep the date with the figure.',
      },
      {
        topicKey: 'topic.second',
        title: 'Compare like with like.',
        statement: 'Compare like with like.',
      },
    ]);
  });

  it.each([
    ['no principle', '# Principles\n\nNothing yet.\n'],
    ['an entry with no key', '1. **One.** Words.\n2. **Two.** *Knowledge:* `topic.two`.\n'],
    ['two keys', '1. **One.** *Knowledge:* `topic.one`. *Knowledge:* `topic.two`.\n'],
    ['words after the key', '1. **One.** *Knowledge:* `topic.one`. And more.\n'],
    ['words cut off by a blank line', '1. **One.** Words\n\n   and *Knowledge:* `topic.one`.\n'],
  ])('reads none from a file with %s, so no partial words reach a record', (_case, text) => {
    expect(parsePrinciples(text)).toBeNull();
  });
});
