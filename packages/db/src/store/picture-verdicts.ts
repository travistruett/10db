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

export type PictureCompositeRow = typeof schema.taskPictureComposites.$inferSelect;

/** A composite whose file is already written. */
export type NewPictureComposite = Omit<PictureCompositeRow, 'taskId' | 'createdAt'>;

/** The task's composites, one per route and look they lead. */
export function listPictureComposites(db: DbReader, taskId: TaskId): PictureCompositeRow[] {
  return db
    .select()
    .from(schema.taskPictureComposites)
    .where(eq(schema.taskPictureComposites.taskId, taskId))
    .orderBy(schema.taskPictureComposites.createdAt, schema.taskPictureComposites.afterId)
    .all();
}

/**
 * Replaces the task's composites with `rows` (those of an earlier after go) and answers the hashes of
 * the files the old ones named, which may now be unnamed.
 */
export function replacePictureComposites(
  ctx: WriteContext,
  taskId: TaskId,
  rows: readonly NewPictureComposite[],
): string[] {
  const old = ctx.tx
    .select({ sha256: schema.taskPictureComposites.sha256 })
    .from(schema.taskPictureComposites)
    .where(eq(schema.taskPictureComposites.taskId, taskId))
    .all()
    .map((r) => r.sha256);
  ctx.tx
    .delete(schema.taskPictureComposites)
    .where(eq(schema.taskPictureComposites.taskId, taskId))
    .run();
  for (const row of rows)
    ctx.tx
      .insert(schema.taskPictureComposites)
      .values({ ...row, taskId, createdAt: ctx.now })
      .run();
  return old;
}

/** Whether a composite names the file of `sha256`. */
export function compositeNamed(db: DbReader, sha256: string): boolean {
  return (
    db
      .select({ afterId: schema.taskPictureComposites.afterId })
      .from(schema.taskPictureComposites)
      .where(eq(schema.taskPictureComposites.sha256, sha256))
      .get() !== undefined
  );
}
