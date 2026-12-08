import { WorkstreamState, type WorkstreamId } from '@10db/contracts';
import {
  clearLease,
  getTask,
  getWorkstreamRow,
  releaseClaims,
  transitionWorkstream,
  type WriteContext,
} from '@10db/db';
import { laneBranchOf } from '../delivery';
import { withdrawPrerequisiteCards } from '../inbox';

/** Closes the cards saying the run's task waits on its prerequisites, in the caller's write. */
export function withdrawWaitCards(ctx: WriteContext, id: WorkstreamId): void {
  const row = getWorkstreamRow(ctx.tx, id);
  withdrawPrerequisiteCards(ctx, {
    projectId: row.projectId,
    taskId: row.taskId,
    prerequisiteIds: getTask(ctx.tx, row.taskId).dependsOn,
  });
}

/**
 * Ends a run as CANCELLED inside the caller's write: its lease goes and its wait cards close. A lane
 * run's claims cover its files in Your folder, so the scheduler's park puts them out and releases them
 * instead. The caller closes the run's other cards afterwards (`InboxService.cancelForWorkstream`).
 */
export function cancelWorkstreamIn(
  ctx: WriteContext,
  id: WorkstreamId,
  fence: number | null,
  reason: string,
): void {
  transitionWorkstream(ctx, id, {
    to: WorkstreamState.Cancelled,
    fence,
    patch: { currentSessionId: null },
    reason,
  });
  if (laneBranchOf(getWorkstreamRow(ctx.tx, id)) === null) releaseClaims(ctx, id);
  clearLease(ctx, id);
  withdrawWaitCards(ctx, id);
}
