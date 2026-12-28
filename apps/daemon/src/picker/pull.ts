import { WorkspaceMode, type TaskDto, type TaskId } from '@10db/contracts';

export interface PullCandidate {
  readonly task: Pick<
    TaskDto,
    'id' | 'boardOrder' | 'workstreamId' | 'passId' | 'workspaceMode' | 'criteriaOwed'
  >;
  /** Why the task can't start now; null when nothing is in its way. */
  readonly conflict: string | null;
}

/**
 * The task a free lane starts on its own: the highest on the Board of the Ready tasks that can start
 * now. The picker's resumed-first and unblocks order is for a sheet the builder reads, so it is not
 * followed here. A task that has a run already is never started again, and a pass starts its own pages.
 * A task set to Your folder is never taken: a run there checks out a branch in the builder's own
 * checkout, which only the builder's Start may do. Nor is one that still owes its acceptance criteria: nobody has
 * said yet what its run is to come to.
 */
export function nextToPull<C extends PullCandidate>(
  candidates: readonly C[],
  passOver: (taskId: TaskId) => boolean,
): C | null {
  const inBoardOrder = [...candidates].sort((a, b) => a.task.boardOrder - b.task.boardOrder);
  return (
    inBoardOrder.find(
      ({ task, conflict }) =>
        conflict === null &&
        task.workstreamId === null &&
        (task.passId ?? null) === null &&
        task.workspaceMode !== WorkspaceMode.Shared &&
        task.criteriaOwed !== true &&
        !passOver(task.id),
    ) ?? null
  );
}
