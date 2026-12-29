/**
 * A task whose work merged in a pull request 10db did not open: the one that did it, or the one that
 * appears to have, while the builder has not said.
 */
import {
  ConflictError,
  EventType,
  TaskStatus,
  type MaybeDoneBy,
  type TaskDto,
  type TaskId,
} from '@10db/contracts';
import { eq } from 'drizzle-orm';
import * as schema from '../schema';
import type { WriteContext } from './store';
import { getTask, setTaskStatus } from './tasks';

/**
 * Marks an open task Done by the merged pull request at `prUrl`. The caller ends a run still going.
 * Saying the same of a task already marked answers it and emits nothing; any other task that is not
 * open, or that a Workbench pass holds, is refused.
 */
export function markTaskDoneByPullRequest(ctx: WriteContext, id: TaskId, prUrl: string): TaskDto {
  const task = getTask(ctx.tx, id);
  if (task.status === TaskStatus.Done && task.doneByPr === prUrl) return task;
  if (task.status !== TaskStatus.Open)
    throw new ConflictError(
      `Task ${task.title} is ${task.status === TaskStatus.Done ? 'already finished' : 'removed'}, so it can't be marked done`,
    );
  if (task.passId != null)
    throw new ConflictError(
      `Task ${task.title} is a page of a Workbench pass; take it out of the pass first`,
    );
  // A parked card sits in its own column whatever its status.
  ctx.tx
    .update(schema.tasks)
    .set({ doneByPr: prUrl, maybeDoneBy: null, boardColumnId: null })
    .where(eq(schema.tasks.id, id))
    .run();
  setTaskStatus(ctx, id, TaskStatus.Done);
  return getTask(ctx.tx, id);
}

/** Records, or with null forgets, the merged pull request that appears to have done an open task. */
export function setMaybeDoneBy(ctx: WriteContext, id: TaskId, pr: MaybeDoneBy | null): void {
  ctx.tx
    .update(schema.tasks)
    .set({ maybeDoneBy: pr, updatedAt: ctx.now })
    .where(eq(schema.tasks.id, id))
    .run();
  ctx.emit({ type: EventType.TaskChanged, entityType: 'task', entityId: id });
}
