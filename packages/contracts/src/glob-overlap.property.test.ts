import * as fc from 'fast-check';
import { expect, it } from 'vitest';
import { globsOverlap } from './glob-overlap';

/** Pieces of one folder or file name, each a well-formed part of an area glob. */
const PIECES = [
  'a',
  'b',
  'src',
  'App',
  'x.ts',
  '*',
  '?',
  '[ab]',
  '[a-c]',
  '[!a]',
  '[[]',
  '{a,b}',
  '{src,lib}',
  '@(a|b)',
  '\u00e9',
  'e\u0301',
];
const name = fc
  .array(fc.constantFrom(...PIECES), { minLength: 1, maxLength: 3 })
  .map((pieces) => pieces.join(''));
const glob = fc
  .array(fc.oneof({ weight: 4, arbitrary: name }, { weight: 1, arbitrary: fc.constant('**') }), {
    minLength: 1,
    maxLength: 4,
  })
  .map((segments) => segments.join('/'));

it('says two globs overlap whichever is written first, and a glob overlaps itself', async () => {
  await fc.assert(
    fc.property(glob, glob, (a, b) => {
      expect(globsOverlap(a, a), `${a} overlaps itself`).toBe(true);
      expect(globsOverlap(a, b), `${a} and ${b}`).toBe(globsOverlap(b, a));
    }),
    { numRuns: 300 },
  );
});
