import { describe, expect, it } from 'vitest';
import { proposePlacement } from './propose';

const project = {
  delivery: 'pull_request',
  workspaceMode: 'shared',
  localCopies: true,
  gateCommand: 'true',
  isolate: ['migrations', 'deps'],
} as const;
const migration = { key: 'migration', label: 'Migration', ownCopy: true };
const dependency = { key: 'dependency', label: 'Dependency', ownCopy: true };
const inFolder = { workspaceMode: 'shared', reason: null } as const;
const migrations = { workspaceMode: 'worktree', reason: 'touches migrations' } as const;

describe('proposePlacement', () => {
  it.each([
    ['a task with no match', { areas: ['app'] }, inFolder],
    ['an isolated hazard area', { areas: ['migrations'] }, migrations],
    [
      'an isolated hazard area, though shared is asked for',
      { areas: ['migrations'], workspaceMode: 'shared' },
      migrations,
    ],
    ['a migration kind', { areas: ['app'], kinds: [migration] }, migrations],
    [
      'a dependency kind, though shared is asked for',
      { areas: ['app'], kinds: [dependency], workspaceMode: 'shared' },
      { workspaceMode: 'worktree', reason: 'touches dependencies' },
    ],
    [
      'an explicit copy for a task with no match',
      { areas: ['app'], workspaceMode: 'worktree' },
      { workspaceMode: 'worktree', reason: null },
    ],
    ['a contracts area with the stock isolate list', { areas: ['contracts'] }, inFolder],
  ] as const)('places %s', (_name, task, expected) => {
    expect(proposePlacement(project, { kinds: [], ...task })).toEqual(expected);
  });
});
