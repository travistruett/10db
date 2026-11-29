import { and, eq } from 'drizzle-orm';
import { EventType, InvalidError, TaskStatus, type TaskDto, type TaskId } from '@10db/contracts';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';
import { dependenciesDone, getTask, moveTask } from './tasks';

export interface PrerequisiteAdded {
  /** The prerequisite as it stands now: out of the Icebox when it was parked there. */
  readonly prerequisite: TaskDto;
  /** False when the task already depended on it. */
  readonly added: boolean;
  /** Whether the task still has a dependency that is not done, so its run must wait. */
  readonly waits: boolean;
}

/** Whether `from` reaches `target` by following dependencies. */
function reaches(db: DbReader, from: TaskId, target: TaskId): boolean {
  const seen = new Set<TaskId>();
  const stack = [from];
  for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
    if (id === target) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    const deps = db
      .select({ id: schema.taskDeps.dependsOnId })
      .from(schema.taskDeps)
      .where(eq(schema.taskDeps.taskId, id))
      .all();
    for (const dep of deps) stack.push(dep.id);
  }
  return false;
}

/**
 * Makes `prerequisiteId` a dependency of `taskId`, because the task's run can't go on without it. The
 * prerequisite leaves the Icebox (or any column it was parked in) for the Board's planned work, since a
 * parked task never finishes and its dependent would wait for ever. A task that already depends on it
 * is left as it is. Refused: itself, a task of another project, a removed task, and a task that
 * (through its own dependencies) already waits on this one.
 */
export function addPrerequisite(
  ctx: WriteContext,
  taskId: TaskId,
  prerequisiteId: TaskId,
): PrerequisiteAdded {
  const task = getTask(ctx.tx, taskId);
  const prerequisite = getTask(ctx.tx, prerequisiteId);
  if (taskId === prerequisiteId) throw new InvalidError('A task cannot be its own prerequisite');
  if (prerequisite.projectId !== task.projectId)
    throw new InvalidError('A prerequisite must be a task of the same project');
  if (prerequisite.status === TaskStatus.Cancelled)
    throw new InvalidError('A removed task cannot be a prerequisite');
  if (reaches(ctx.tx, prerequisiteId, taskId))
    throw new InvalidError(
      `${prerequisite.title} already waits on this task, so it can't be its prerequisite`,
    );
  const held = ctx.tx
    .select({ id: schema.taskDeps.dependsOnId })
    .from(schema.taskDeps)
    .where(and(eq(schema.taskDeps.taskId, taskId), eq(schema.taskDeps.dependsOnId, prerequisiteId)))
    .get();
  if (held === undefined) {
    ctx.tx.insert(schema.taskDeps).values({ taskId, dependsOnId: prerequisiteId }).run();
    ctx.emit({
      type: EventType.TaskChanged,
      entityType: 'task',
      entityId: taskId,
      data: { dependsOn: prerequisiteId },
    });
  }
  const parked =
    prerequisite.status === TaskStatus.Open &&
    prerequisite.boardColumnId !== null &&
    prerequisite.workstreamId === null;
  const placed = parked
    ? moveTask(ctx, prerequisiteId, { to: null, after: null, before: null })
    : getTask(ctx.tx, prerequisiteId);
  return {
    prerequisite: placed,
    added: held === undefined,
    waits: !dependenciesDone(ctx.tx, taskId),
  };
}
