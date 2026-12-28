import { TaskStatus, type PassId, type TaskId } from '@10db/contracts';
import { and, desc, eq } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader } from './store';

// The tasks an earlier release ran a pass copy's setup session as (`tasks.copy_setup_pass_id`). None is made
// any more; `listTasks` still leaves them out, and a restart ends one left open.

/** The pass whose copy the task set up, or null for any other task. */
export function copySetupPassOf(db: DbReader, taskId: TaskId): PassId | null {
  const row = db
    .select({ passId: schema.tasks.copySetupPassId })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, taskId))
    .get();
  return row?.passId ?? null;
}

/** The pass's setup tasks still open, newest first. */
export function openCopySetupTasks(db: DbReader, passId: PassId): TaskId[] {
  return db
    .select({ id: schema.tasks.id })
    .from(schema.tasks)
    .where(and(eq(schema.tasks.copySetupPassId, passId), eq(schema.tasks.status, TaskStatus.Open)))
    .orderBy(desc(schema.tasks.createdAt))
    .all()
    .map((row) => row.id);
}
