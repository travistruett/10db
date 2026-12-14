import { WorkstreamState, type AssumptionDto, type TaskId } from '@10db/contracts';
import {
  getTask,
  getWorkstreamRow,
  pendingSkipFollowUps,
  unstartedChangeTasks,
  type DbReader,
} from '@10db/db';
import { followUpStart, type FollowUpStart } from './follow-up-start';
import { sourceStateOf } from './skip-follow-up';

// The follow-ups their starter still holds. Each is an ordinary open task with no run, so anything
// else that starts tasks by itself asks here first: a start of its own would cut from a base without
// the source's work, or take the place of the join the starter is about to make.

/** Where the change task an overriding answer filed starts, its source read as it stands now. */
export function changeTaskStart(
  db: DbReader,
  change: AssumptionDto,
  changeTaskId: TaskId,
): FollowUpStart {
  // A failed source's batch is not joined: the task depends on the source and starts from the base.
  // Nor is the batch of a source that depends on the task, a prerequisite the answer filed: joining it,
  // or waiting for the source to land, would wait for ever.
  if (
    getWorkstreamRow(db, change.workstreamId).state === WorkstreamState.Failed ||
    getTask(db, change.taskId).dependsOn.includes(changeTaskId)
  )
    return { kind: 'base', note: null };
  return followUpStart(sourceStateOf(db, change.workstreamId));
}

/** The skip follow-ups and change tasks that wait for their source or are to join its batch. */
export function heldFollowUps(db: DbReader): ReadonlySet<TaskId> {
  const held = new Set<TaskId>();
  for (const follow of pendingSkipFollowUps(db))
    if (followUpStart(sourceStateOf(db, follow.sourceWorkstreamId)).kind !== 'base')
      held.add(follow.taskId);
  for (const change of unstartedChangeTasks(db)) {
    const taskId = change.changeTaskId;
    if (taskId !== null && changeTaskStart(db, change, taskId).kind !== 'base') held.add(taskId);
  }
  return held;
}
