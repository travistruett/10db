import { TaskStatus, WorkstreamState, type TaskDto, type WorkstreamDto } from '@10db/contracts';
import { canCancel } from '../factory/workstream-state';
import { heldOnCard } from './task-hold';

/**
 * Whether the card menu and the drawer offer Cancel: an open task whose latest run can still stop.
 * A held run is left to Start and Remove, which say what becomes of its worktree; one that ended holding
 * only its branch waits on its card and can be cancelled.
 */
export function canCancelRun(
  task: Pick<TaskDto, 'status'>,
  workstream: Pick<WorkstreamDto, 'state' | 'nextAction'> | undefined,
): boolean {
  if (!workstream || task.status !== TaskStatus.Open) return false;
  if (heldOnCard(workstream)) return true;
  return workstream.state !== WorkstreamState.Held && canCancel(workstream.state);
}
