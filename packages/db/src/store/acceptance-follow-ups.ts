import type { TaskId } from '@10db/contracts';
import { and, eq } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';

/** Records that `taskId` was filed from an acceptance check of `sourceId`. Appends no event. */
export function recordAcceptanceFollowUp(
  ctx: WriteContext,
  input: { readonly taskId: TaskId; readonly sourceId: TaskId },
): void {
  ctx.tx
    .insert(schema.acceptanceFollowUps)
    .values({ taskId: input.taskId, sourceTaskId: input.sourceId, createdAt: ctx.now })
    .run();
}

/** Whether `taskId` was filed from an acceptance check of `sourceId` (a Send Back or an unproven-checks fix). */
export function isAcceptanceFollowUpOf(db: DbReader, taskId: TaskId, sourceId: TaskId): boolean {
  return (
    db
      .select({ taskId: schema.acceptanceFollowUps.taskId })
      .from(schema.acceptanceFollowUps)
      .where(
        and(
          eq(schema.acceptanceFollowUps.taskId, taskId),
          eq(schema.acceptanceFollowUps.sourceTaskId, sourceId),
        ),
      )
      .get() !== undefined
  );
}
