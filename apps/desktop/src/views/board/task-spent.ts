import { TaskStatus, WorkstreamState, type TaskDto, type WorkstreamDto } from '@10db/contracts';

/**
 * A task with nothing left in it: open, in no pass, with no saved work, its run cancelled. The Board
 * offers Remove for it as for a held one; the daemon checks every run of it, not only the latest, and
 * says why when it refuses. It keeps in step with the store's `isSpentTask`.
 */
export function isSpent(
  task: Pick<TaskDto, 'status' | 'passId' | 'keptWork'>,
  workstream: Pick<WorkstreamDto, 'state'> | undefined,
): boolean {
  return task.keptWork !== true && isSpentButForSavedWork(task, workstream);
}

/**
 * A task that is spent but for the work it saved: Remove is offered for it, after a confirm that the
 * remove discards that work.
 */
export function holdsSavedWorkOnly(
  task: Pick<TaskDto, 'status' | 'passId' | 'keptWork'>,
  workstream: Pick<WorkstreamDto, 'state'> | undefined,
): boolean {
  return task.keptWork === true && isSpentButForSavedWork(task, workstream);
}

function isSpentButForSavedWork(
  task: Pick<TaskDto, 'status' | 'passId'>,
  workstream: Pick<WorkstreamDto, 'state'> | undefined,
): boolean {
  return (
    task.status === TaskStatus.Open &&
    task.passId == null &&
    workstream?.state === WorkstreamState.Cancelled
  );
}
