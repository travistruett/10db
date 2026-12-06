import { TaskStatus, type ProjectId, type TaskId } from '@10db/contracts';
import { and, eq, inArray } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';

/** Starts the record for the fix task 10db filed for `file`, with its first flake. Appends no event. */
export function startFlakeCount(
  ctx: WriteContext,
  input: {
    readonly taskId: TaskId;
    readonly projectId: ProjectId;
    readonly file: string;
    readonly sourceTaskId: TaskId;
  },
): void {
  const { sourceTaskId, ...row } = input;
  ctx.tx
    .insert(schema.flakyTestFiles)
    .values({ ...row, sourceTaskIds: [sourceTaskId], updatedAt: ctx.now })
    .run();
}

/**
 * Counts a flake against a fix task 10db filed, once per task whose check flaked. Answers how many
 * tasks have flaked in the file now; 0 for a task 10db keeps no record for (not its own).
 */
export function addFlake(ctx: WriteContext, taskId: TaskId, sourceTaskId: TaskId): number {
  const row = ctx.tx
    .select({ sources: schema.flakyTestFiles.sourceTaskIds })
    .from(schema.flakyTestFiles)
    .where(eq(schema.flakyTestFiles.taskId, taskId))
    .get();
  if (row === undefined) return 0;
  if (row.sources.includes(sourceTaskId)) return row.sources.length;
  const sources = [...row.sources, sourceTaskId];
  ctx.tx
    .update(schema.flakyTestFiles)
    .set({ sourceTaskIds: sources, updatedAt: ctx.now })
    .where(eq(schema.flakyTestFiles.taskId, taskId))
    .run();
  return sources.length;
}

/** The ones of `taskIds` that 10db keeps a flake record for: only these are 10db's own flaky-file tasks. */
export function flakeRecordedAmong(db: DbReader, taskIds: readonly TaskId[]): Set<TaskId> {
  if (taskIds.length === 0) return new Set();
  return new Set(
    db
      .select({ id: schema.flakyTestFiles.taskId })
      .from(schema.flakyTestFiles)
      .where(inArray(schema.flakyTestFiles.taskId, [...taskIds]))
      .all()
      .map((r) => r.id),
  );
}

/** The test files of a project whose fix task is still open, with that task and the tasks that flaked in each. */
export function flakyFilesWithOpenFix(
  db: DbReader,
  projectId: ProjectId,
): { readonly file: string; readonly taskId: TaskId; readonly sources: readonly TaskId[] }[] {
  return db
    .select({
      file: schema.flakyTestFiles.file,
      taskId: schema.flakyTestFiles.taskId,
      sources: schema.flakyTestFiles.sourceTaskIds,
    })
    .from(schema.flakyTestFiles)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.flakyTestFiles.taskId))
    .where(
      and(eq(schema.flakyTestFiles.projectId, projectId), eq(schema.tasks.status, TaskStatus.Open)),
    )
    .all();
}
