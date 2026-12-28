import {
  TaskStatus,
  type BatchId,
  type ProjectId,
  type TaskDto,
  type TaskId,
  type TaskInput,
} from '@10db/contracts';
import { and, desc, eq, isNotNull } from 'drizzle-orm';
import * as schema from '../schema';
import { copySetupPassOf } from './copy-setup-task';
import type { DbReader, WriteContext } from './store';
import { insertTask } from './tasks';

// The task a project's onboarding repair runs as: made by 10db for one run, run in a worktree on the onboarding
// branch, and never listed on the Board (`listTasks` leaves it out).

/** Makes the repair task of `projectId`'s onboarding; it is a task like any other to the runner and the scheduler. */
export function insertOnboardingTask(
  ctx: WriteContext,
  task: TaskInput,
  projectId: ProjectId,
): TaskDto {
  const made = insertTask(ctx, projectId, task);
  ctx.tx
    .update(schema.tasks)
    .set({ onboardingProjectId: projectId })
    .where(eq(schema.tasks.id, made.id))
    .run();
  return made;
}

/** The project whose onboarding the task repairs, or null for any other task. */
export function onboardingProjectOf(db: DbReader, taskId: TaskId): ProjectId | null {
  const row = db
    .select({ projectId: schema.tasks.onboardingProjectId })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, taskId))
    .get();
  return row?.projectId ?? null;
}

/** A task 10db runs to set an app up (onboarding, or an earlier release's copy setup): never on the Board, sized or matched. */
export function isSetupTask(db: DbReader, taskId: TaskId): boolean {
  return copySetupPassOf(db, taskId) !== null || onboardingProjectOf(db, taskId) !== null;
}

/** Whether the batch is an onboarding repair's: a run of such a task works in it. */
export function isOnboardingBatch(db: DbReader, batchId: BatchId): boolean {
  return (
    db
      .select({ id: schema.tasks.id })
      .from(schema.workstreams)
      .innerJoin(schema.tasks, eq(schema.tasks.id, schema.workstreams.taskId))
      .where(
        and(eq(schema.workstreams.batchId, batchId), isNotNull(schema.tasks.onboardingProjectId)),
      )
      .limit(1)
      .get() !== undefined
  );
}

/** The project's open repair tasks (a restart may leave one), newest first. */
export function openOnboardingTasks(db: DbReader, projectId: ProjectId): TaskId[] {
  return db
    .select({ id: schema.tasks.id })
    .from(schema.tasks)
    .where(
      and(
        eq(schema.tasks.onboardingProjectId, projectId),
        eq(schema.tasks.status, TaskStatus.Open),
      ),
    )
    .orderBy(desc(schema.tasks.createdAt))
    .all()
    .map((row) => row.id);
}
