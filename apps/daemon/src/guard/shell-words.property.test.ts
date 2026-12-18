import * as fc from 'fast-check';
import { expect, it } from 'vitest';
import { shellQuote } from './judge';
import { parseShell } from './shell-words';

/** Characters the shell reads specially, so a quoted word has to hold them as plain text. */
const SPECIAL = ["'", '"', '\\', '$', '`', ' ', '\t', '\n', ';', '|', '&', '(', ')', '<', '>'];
const MORE_SPECIAL = ['{', '}', ',', '.', '#', '!', '*', '?', '[', '~', '='];

const word = fc.string({
  unit: fc.oneof(
    { weight: 3, arbitrary: fc.constantFrom(...SPECIAL, ...MORE_SPECIAL) },
    { weight: 2, arbitrary: fc.constantFrom('a', 'b', 'git', '-C', '0', '/') },
    { weight: 1, arbitrary: fc.string({ unit: 'binary', minLength: 1, maxLength: 1 }) },
  ),
  minLength: 0,
  maxLength: 12,
});

it('reads back the words that shellQuote joined, whatever characters they hold', async () => {
  await fc.assert(
    fc.property(fc.array(word, { minLength: 1, maxLength: 5 }), (words) => {
      const parsed = parseShell(words.map(shellQuote).join(' '));
      expect(parsed.certain).toBe(true);
      expect(parsed.segments.flatMap((segment) => segment.words)).toEqual(words);
    }),
    { numRuns: 200 },
  );
});
