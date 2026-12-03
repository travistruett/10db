import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { LsofPid, lsofList, lsofOne, lsofRecords, LsofUnreadableError } from './index';

const Process = z.object({ p: lsofOne(LsofPid), n: lsofList(z.string()) });

describe('lsofRecords', () => {
  it('groups lines at each p line, keeps repeated ids in order and drops ids the schema does not ask for', () => {
    const output = 'p10\nfcwd\nn/a\nf3\nn/b\np20\nfcwd\n';
    expect(lsofRecords(output, Process)).toEqual([
      { p: 10, n: ['/a', '/b'] },
      { p: 20, n: [] },
    ]);
    expect(lsofRecords('', Process)).toEqual([]);
  });

  it.each<[string, string]>([
    ['text before any process', 'n/a\np1\n'],
    ['a pid that is not a number', 'pabc\nn/a\n'],
    ['pid zero', 'p0\n'],
  ])('throws LsofUnreadableError on %s, never repeating the value', (_name, output) => {
    const attempt = (): unknown => lsofRecords(output, Process);
    expect(attempt).toThrow(LsofUnreadableError);
    expect(attempt).not.toThrow(/abc|\/a/);
  });

  it('throws when a required field is missing', () => {
    const Named = z.object({ p: lsofOne(LsofPid), c: lsofOne(z.string().min(1)) });
    expect(() => lsofRecords('p12\nf3\n', Named)).toThrow(LsofUnreadableError);
  });
});
