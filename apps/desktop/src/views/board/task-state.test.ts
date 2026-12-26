import { expect, it } from 'vitest';
import { taskDto, workstreamDto } from '../../test/fixtures';
import { canStart } from './task-card-menu';
import { canRetryRun, taskState } from './task-state';

const run = workstreamDto({ state: 'FAILED', batchId: null });
const failed = taskDto({
  boardStatus: 'blocked',
  workstreamId: run.id,
  blocked: { why: 'Its checks kept failing after each fix', next: 'Start it' },
});

it.each([
  ['a failed run with no batch', undefined, true, false],
  ['one whose project now delivers by pull request', true as const, false, true],
])('%s', (_row, startAgain, retry, start) => {
  const task = { ...failed, blocked: { why: 'why', next: 'Start it', startAgain } };
  expect(canRetryRun(task, run, undefined)).toBe(retry);
  expect(canStart(task, run.state)).toBe(start);
  expect(taskState(run, undefined, null, undefined, undefined, task)?.line.includes('Retry ')).toBe(
    retry,
  );
});
