import { WatchpointChange } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { classifyContract } from './contract-change';

const modified = (hunk: string[]) => ({
  status: 'M',
  path: 'packages/contracts/src/tasks.ts',
  clipped: false,
  patch: `diff --git a/packages/contracts/src/tasks.ts b/packages/contracts/src/tasks.ts\n--- a/packages/contracts/src/tasks.ts\n+++ b/packages/contracts/src/tasks.ts\n@@ -10,6 +10,6 @@ export const Task = z.object({\n${hunk.join('\n')}\n`,
});

const { Risky, Additive, Unknown } = WatchpointChange;

describe('classifyContract', () => {
  it.each([
    [
      'a new export',
      [' ', '+export const TaskLabel = z.object({', '+  name: z.string(),', '+});', ' '],
      Additive,
    ],
    [
      'a new optional field',
      ['   id: TaskId,', '+  due: z.iso.datetime().optional(),', '   title: z.string(),'],
      Additive,
    ],
    [
      'an optional made required',
      ['-  due: z.iso.datetime().optional(),', '+  due: z.iso.datetime(),'],
      Risky,
    ],
    [
      'a field made optional',
      ['-  due: z.iso.datetime(),', '+  due: z.iso.datetime().optional(),'],
      Additive,
    ],
    ['a removed field', ['   id: TaskId,', '-  title: z.string(),', '   due: z.string(),'], Risky],
    [
      'a renamed export',
      ['-export const Task = z.object({', '+export const Item = z.object({'],
      Risky,
    ],
    ['a removed enum value', ["   Open: 'open',", "-  Closed: 'closed',"], Risky],
    ['a removed enum literal', ["   'open',", "-  'closed',"], Risky],
    ['a comment only', ['-// the title', '+// the task title'], Unknown],
    ['a changed type', ['-  due: z.string().max(80),', '+  due: z.string().max(40),'], Unknown],
  ])('%s is %s', (_name, hunk, want) => {
    expect(classifyContract(modified(hunk))).toBe(want);
  });
});
