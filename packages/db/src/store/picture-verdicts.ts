import type { TaskId, TaskPictureVerdict } from '@10db/contracts';
import { eq } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';

// What a task's after pictures came to, kept once when its after capture ends; Slack, Linear and the
// pull request read it instead of pairing pictures themselves.

/** The task's verdicts; null when none were made. */
export function getPictureVerdict(db: DbReader, taskId: TaskId): TaskPictureVerdict | null {
  const row = db
    .select()
    .from(schema.taskPictureVerdicts)
    .where(eq(schema.taskPictureVerdicts.taskId, taskId))
    .get();
  return row === undefined
    ? null
    : { taskId: row.taskId, afterId: row.afterId, routes: row.routes, computedAt: row.computedAt };
}

/** Keeps the task's verdicts, replacing those of an earlier after. */
export function savePictureVerdict(
  ctx: WriteContext,
  verdict: Omit<TaskPictureVerdict, 'computedAt'>,
): void {
  const row = { ...verdict, computedAt: ctx.now };
  ctx.tx
    .insert(schema.taskPictureVerdicts)
    .values(row)
    .onConflictDoUpdate({ target: schema.taskPictureVerdicts.taskId, set: row })
    .run();
}
