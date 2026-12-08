import type { ClosedTaskDto, ReleaseDependentsInput, TaskId } from '@10db/contracts';
import {
  dropDependency,
  dropPrerequisite,
  getTask,
  type ClosedTask,
  type ReleaseOption,
  type WriteContext,
} from '@10db/db';
import { withdrawPrerequisiteCards } from '../inbox';

/**
 * Runs a close or remove in the caller's write. With `releaseDependents`, the status cards saying a
 * released task waits on this one, and the closed task's own, are withdrawn in the same write, so no
 * card keeps saying a task waits for something it no longer waits on.
 */
export function releasingWrite(
  ctx: WriteContext,
  id: TaskId,
  input: ReleaseDependentsInput | undefined,
  run: (ctx: WriteContext, id: TaskId, opts: ReleaseOption) => ClosedTask,
): ClosedTaskDto {
  const release = input?.releaseDependents === true;
  const before = getTask(ctx.tx, id);
  const { task, released } = run(ctx, id, { releaseDependents: release });
  if (release) {
    for (const dependent of released)
      withdrawPrerequisiteCards(ctx, {
        projectId: task.projectId,
        taskId: dependent.id,
        prerequisiteIds: [id],
      });
    withdrawPrerequisiteCards(ctx, {
      projectId: task.projectId,
      taskId: id,
      prerequisiteIds: before.dependsOn,
    });
  }
  return { ...task, released: [...released] };
}

/**
 * Drops the prerequisite's edges to its open dependents in the caller's write, and withdraws the cards
 * saying each of them waits on it, so no card keeps saying a task waits for something it no longer
 * waits on. The prerequisite itself is left as it is.
 */
export function droppingWrite(ctx: WriteContext, prerequisiteId: TaskId): void {
  const { projectId } = getTask(ctx.tx, prerequisiteId);
  for (const dependent of dropPrerequisite(ctx, prerequisiteId))
    withdrawPrerequisiteCards(ctx, {
      projectId,
      taskId: dependent.id,
      prerequisiteIds: [prerequisiteId],
    });
}

/** `droppingWrite` for one edge: the task stops waiting on `dependsOnId`, and no other task changes. */
export function droppingEdgeWrite(ctx: WriteContext, taskId: TaskId, dependsOnId: TaskId): void {
  if (!dropDependency(ctx, taskId, dependsOnId)) return;
  const { projectId } = getTask(ctx.tx, taskId);
  withdrawPrerequisiteCards(ctx, { projectId, taskId, prerequisiteIds: [dependsOnId] });
}
