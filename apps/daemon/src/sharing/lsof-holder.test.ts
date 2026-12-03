import { describe, expect, it } from 'vitest';
import { lsofFailureMessage, LsofUnreadableError } from '../lsof';
import { holderFromLsof } from './lsof-holder';

describe('lsofFailureMessage', () => {
  it.each<[string, { killed?: boolean; code?: unknown }, string]>([
    ['a timeout', { killed: true, code: null }, 'lsof timed out'],
    [
      'an overflowed output buffer',
      { killed: true, code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' },
      'lsof output was too large',
    ],
    ['a missing binary', { killed: false, code: 'ENOENT' }, 'lsof could not run (ENOENT)'],
  ])('%s', (_name, error, expected) => {
    expect(lsofFailureMessage(error)).toBe(expected);
  });
});

describe('holderFromLsof', () => {
  it.each<[string, string, string | null]>([
    ['one listener', 'p4242\ncnode\nf23\n', 'node (pid 4242)'],
    ['the first of two processes', 'p1\ncnode\nf3\np2\ncpython\nf4\n', 'node (pid 1)'],
    ['nothing listening', '', null],
  ])('%s', (_name, output, expected) => {
    expect(holderFromLsof(output)).toBe(expected);
  });

  it.each<[string, string]>([
    ['no pid', 'cnode\n'],
    ['a pid that is not a number', 'pabc\ncnode\n'],
    ['pid zero', 'p0\ncnode\n'],
    ['no command', 'p12\nf3\n'],
    ['garbage', 'garbage'],
  ])('throws on %s', (_name, output) => {
    expect(() => holderFromLsof(output)).toThrow(LsofUnreadableError);
  });
});
