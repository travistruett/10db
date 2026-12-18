import { describe, expect, it } from 'vitest';
import { FollowUpInput, NewTaskInput, TaskPatch } from './index';
import {
  CriterionClass,
  criterionClassByTable,
  outsideRepository,
  processOnly,
  processOnlyProblem,
} from './criterion-class';

describe('criterionClassByTable', () => {
  it.each([
    'Run the related checks, type checks, lint and independent review',
    'The related checks, type checks and lint pass',
    'Run the tests',
    'The change is independently reviewed by a second model',
    'Independent review',
  ])('a process is void: %s', (criterion) => {
    expect(processOnly(criterion)).toBe(true);
    expect(criterionClassByTable(criterion)).toBe(CriterionClass.Void);
  });

  it.each([
    'The brainstorm-chat spec gives the count caps',
    "The research note's table is rerun",
    'The plan says which areas to claim',
    'The notes in ~/Agents/notes/10db/plans/x.md list the cards',
    'The file /Users/travistruett/Agents/notes/a.md names the cap',
    'The PR names who wrote the Ampsio folder at 13:47:35Z',
  ])('a proof outside the checkout is outside: %s', (criterion) => {
    expect(outsideRepository(criterion)).toBe(true);
    expect(criterionClassByTable(criterion)).toBe(CriterionClass.Outside);
  });

  it.each([
    'A lint rule rejects a constructor parameter property',
    'Run the tests for the parser: the new row fails without the fix',
    'Type checks reject a TaskId passed as a string',
    'The reviewer card lists each finding',
    'The plan card shows the task title',
    'The spec test reads the file back',
    'The daemon writes its notes under the data directory',
    'The PR names the files it changed',
  ])('a criterion that says what the code does stays with the judge: %s', (criterion) => {
    expect(criterionClassByTable(criterion)).toBeNull();
  });
});

describe('a process-only criterion is refused when a task is made or edited', () => {
  const process = 'Run the related checks and independent review';
  it('names the criterion in each create and edit input', () => {
    const task = {
      title: 'x',
      acceptanceCriteria: [process],
      areas: ['repo'],
    };
    const refused = [
      NewTaskInput.safeParse(task),
      TaskPatch.safeParse({ acceptanceCriteria: [process] }),
      FollowUpInput.safeParse({ title: 'x', description: 'y', acceptanceCriteria: [process] }),
    ];
    for (const parsed of refused) {
      expect(parsed.success).toBe(false);
      expect(parsed.error?.issues[0]?.message).toContain(process);
    }
    expect(processOnlyProblem(['The parser keeps a blank line'])).toBeNull();
  });
});
