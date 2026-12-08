import {
  TaskStatus,
  type PassId,
  type ProjectId,
  type TaskDto,
  type TaskId,
  type TaskInput,
} from '@10db/contracts';
import { and, desc, eq, isNotNull } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';
import { insertTask } from './tasks';

// The task a pass's copy setup runs as (spec §5.3): made by 10db for one pass, run in that pass's copy, and
// never listed on the Board (`listTasks` leaves it out).

/** Makes the setup task of `passId`'s copy; it is a task like any other to the runner and the scheduler. */
export function insertCopySetupTask(
  ctx: WriteContext,
  projectId: ProjectId,
  passId: PassId,
  input: TaskInput,
): TaskDto {
  const task = insertTask(ctx, projectId, input);
  ctx.tx
    .update(schema.tasks)
    .set({ copySetupPassId: passId })
    .where(eq(schema.tasks.id, task.id))
    .run();
  return task;
}

/** The pass whose copy the task sets up, or null for any other task. */
export function copySetupPassOf(db: DbReader, taskId: TaskId): PassId | null {
  const row = db
    .select({ passId: schema.tasks.copySetupPassId })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, taskId))
    .get();
  return row?.passId ?? null;
}

/** The pass's open setup tasks (a restart or a Discard may leave one), newest first. */
export function openCopySetupTasks(db: DbReader, passId: PassId): TaskId[] {
  return db
    .select({ id: schema.tasks.id })
    .from(schema.tasks)
    .where(
      and(
        eq(schema.tasks.copySetupPassId, passId),
        isNotNull(schema.tasks.copySetupPassId),
        eq(schema.tasks.status, TaskStatus.Open),
      ),
    )
    .orderBy(desc(schema.tasks.createdAt))
    .all()
    .map((row) => row.id);
}
