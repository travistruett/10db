import {
  endedOnBranch,
  isTerminal,
  TaskStatus,
  WorkstreamState,
  type TaskDto,
  type WorkstreamSummaryDto,
} from '@10db/contracts';

/** What a started task's menu and drawer offer for Hold: the action, or why it is held back. */
export type HoldOption =
  | { readonly kind: 'hold' }
  | { readonly kind: 'refused'; readonly reason: string };

/**
 * A run set aside before it ran: it keeps its batch and worktree and takes no lane. A run that ended
 * holding only its branch waits on its card instead (`heldOnCard`), and Start is not how it goes on.
 */
export function isHeld(
  workstream: Pick<WorkstreamSummaryDto, 'state' | 'nextAction'> | undefined,
): boolean {
  return workstream?.state === WorkstreamState.Held && !heldOnCard(workstream);
}

/** A run that ended holding only its branch: it moves by its card's answer or Cancel alone. */
export function heldOnCard(
  workstream: Pick<WorkstreamSummaryDto, 'state' | 'nextAction'> | undefined,
): boolean {
  return workstream !== undefined && endedOnBranch(workstream);
}

/**
 * Whether a task can be held. Only a queued run that has not run can: once a lane, a session, a
 * retry or a recovery is behind it, the daemon refuses, and the menu says so (it mirrors
 * `holdTask`). Null when there is nothing to hold: no run, a finished or held one, a removed task.
 */
export function holdOption(
  task: Pick<TaskDto, 'status'>,
  workstream: WorkstreamSummaryDto | undefined,
): HoldOption | null {
  if (!workstream || task.status !== TaskStatus.Open) return null;
  if (isTerminal(workstream.state) || isHeld(workstream)) return null;
  // The reasons never name the task: the card menu and the drawer already show whose it is.
  if (workstream.state !== WorkstreamState.Queued)
    return { kind: 'refused', reason: 'It is running: cancel it first.' };
  if (workstream.sessionCount > 0 || workstream.attempt > 0 || workstream.recoveryAttempts > 0)
    return { kind: 'refused', reason: 'It has already run: cancel it first.' };
  return { kind: 'hold' };
}
