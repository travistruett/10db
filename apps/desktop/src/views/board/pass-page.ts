import {
  TaskStatus,
  WorkstreamState,
  type BatchDto,
  type TaskDto,
  type WorkstreamSummaryDto,
} from '@10db/contracts';

/** A task's latest run and the batch it ships in, as the Board shows them. */
export interface BoardRun {
  readonly workstream: WorkstreamSummaryDto | undefined;
  readonly batch: BatchDto | undefined;
  /**
   * The task is open, in no pass, and the hidden run is the cancelled one a pass left it with: Close
   * marks it Done. It keeps in step with the store's `leftByPass`.
   */
  readonly closeFinishes: boolean;
}

/**
 * A task's run as the Board shows it. A task taken out of a Workbench pass keeps its last run in the
 * pass's batch, which is no longer its: the Board shows it as a task with no run, so its card shares
 * no branch and its drawer offers nothing of the pass's.
 */
export function boardRun(
  task: Pick<TaskDto, 'status' | 'passId'>,
  workstream: WorkstreamSummaryDto | undefined,
  batch: BatchDto | undefined,
): BoardRun {
  if (batch?.passId != null && batch.passId !== task.passId)
    return {
      workstream: undefined,
      batch: undefined,
      closeFinishes:
        task.status === TaskStatus.Open &&
        task.passId == null &&
        workstream?.state === WorkstreamState.Cancelled,
    };
  return { workstream, batch, closeFinishes: false };
}
