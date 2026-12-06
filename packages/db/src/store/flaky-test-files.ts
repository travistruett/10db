import { TaskStatus, type ProjectId, type TaskId } from '@10db/contracts';
import { and, eq, gte } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';

/** Starts the count for the fix task 10db filed for `file`, at one flake. Appends no event. */
export function startFlakeCount(
  ctx: WriteContext,
  input: {
    readonly taskId: TaskId;
    readonly projectId: ProjectId;
    readonly file: string;
    readonly sourceTaskId: TaskId;
  },
): void {
  ctx.tx
    .insert(schema.flakyTestFiles)
    .values({ ...input, lastSourceTaskId: input.sourceTaskId, flakes: 1, updatedAt: ctx.now })
    .run();
}

/** Counts one more flake against a fix task 10db filed; a task with no count (not 10db's own) stays uncounted. */
export function addFlake(ctx: WriteContext, taskId: TaskId, sourceTaskId: TaskId): void {
  const row = ctx.tx
    .select({ flakes: schema.flakyTestFiles.flakes })
    .from(schema.flakyTestFiles)
    .where(eq(schema.flakyTestFiles.taskId, taskId))
    .get();
  if (row === undefined) return;
  ctx.tx
    .update(schema.flakyTestFiles)
    .set({ flakes: row.flakes + 1, lastSourceTaskId: sourceTaskId, updatedAt: ctx.now })
    .where(eq(schema.flakyTestFiles.taskId, taskId))
    .run();
}

/**
 * The test files of a project with at least `minFlakes` counted flakes whose fix task is still open, with
 * that task: the files a flake policy sets aside until the fix closes.
 */
export function flakyFilesWithOpenFix(
  db: DbReader,
  projectId: ProjectId,
  minFlakes: number,
): { readonly file: string; readonly taskId: TaskId }[] {
  return db
    .select({ file: schema.flakyTestFiles.file, taskId: schema.flakyTestFiles.taskId })
    .from(schema.flakyTestFiles)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.flakyTestFiles.taskId))
    .where(
      and(
        eq(schema.flakyTestFiles.projectId, projectId),
        gte(schema.flakyTestFiles.flakes, minFlakes),
        eq(schema.tasks.status, TaskStatus.Open),
      ),
    )
    .all();
}
