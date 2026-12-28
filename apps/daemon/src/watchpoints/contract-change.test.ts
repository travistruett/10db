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
      Unknown,
    ],
    [
      'a type change that is also optional',
      ['-  due: z.string(),', '+  due: z.number().optional(),'],
      Unknown,
    ],
    [
      'a new nullable field',
      ['   id: TaskId,', '+  due: z.string().nullable(),', '   title: z.string(),'],
      Unknown,
    ],
    [
      'a new required field',
      ['   id: TaskId,', '+  due: z.string(),', '   title: z.string(),'],
      Unknown,
    ],
    [
      'a union narrowed on its export line',
      ["-export type Kind = 'a' | 'b';", "+export type Kind = 'a';"],
      Unknown,
    ],
    [
      'a z.enum that shrank',
      ["-export const Kind = z.enum(['a', 'b']);", "+export const Kind = z.enum(['a']);"],
      Unknown,
    ],
    [
      'a const whose value changed',
      ['-export const MAX = 80;', '+export const MAX = 40;'],
      Unknown,
    ],
    [
      'a function that gained a parameter',
      ['-export function pick(a: string) {', '+export function pick(a: string, b: number) {'],
      Unknown,
    ],
    [
      'a new interface that merges into an existing one',
      ['   id: TaskId,', '+export interface Task { owner: string }', '   title: z.string(),'],
      Unknown,
    ],
    [
      'closing lines inserted to split an object',
      [
        '   id: TaskId,',
        '+});',
        '+export const Other = z.object({',
        '+  owner: z.string(),',
        '   title: z.string(),',
      ],
      Unknown,
    ],
    [
      'a required field holding an optional one',
      [
        '   id: TaskId,',
        '+  owner: z.object({ id: z.string().optional() }),',
        '   title: z.string(),',
      ],
      Unknown,
    ],
    [
      'a required field whose comment names optional',
      ['   id: TaskId,', '+  due: z.string(), // was .optional()', '   title: z.string(),'],
      Unknown,
    ],
    [
      'a field that stopped being optional but holds an optional one',
      [
        '-  owner: z.object({ id: z.string() }).optional(),',
        '+  owner: z.object({ id: z.string().optional() }),',
      ],
      Risky,
    ],
    [
      'an optional field with a closing line',
      ['   id: TaskId,', '+  owner: z.string().optional(),', '+});', '   title: z.string(),'],
      Unknown,
    ],
    [
      'a new export that never closes',
      [' ', '+export const Other = z.object({', '+  owner: z.string(),'],
      Unknown,
    ],
    [
      'a field moved to another object',
      [
        '-  due: z.string(),',
        ' });',
        ' ',
        ' export const Other = z.object({',
        '+  due: z.string(),',
      ],
      Unknown,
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
