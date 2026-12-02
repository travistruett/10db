import type { TaskId, WorkstreamId } from '@10db/contracts';
import { eq } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';

/** The fix task a run's unproven criteria were filed as, and its round; the task is null once its row is gone. */
export interface UnprovenFollowUp {
  readonly taskId: TaskId | null;
  readonly round: number;
}

/** Inserts the run's row, or replaces its task and round. Appends no event. */
export function setUnprovenFollowUp(
  ctx: WriteContext,
  input: {
    readonly taskId: TaskId;
    readonly sourceWorkstreamId: WorkstreamId;
    readonly round: number;
  },
): void {
  ctx.tx
    .insert(schema.unprovenFollowUps)
    .values({ ...input, createdAt: ctx.now })
    .onConflictDoUpdate({
      target: schema.unprovenFollowUps.sourceWorkstreamId,
      set: { taskId: input.taskId, round: input.round },
    })
    .run();
}

export function unprovenFollowUpOf(
  db: DbReader,
  sourceWorkstreamId: WorkstreamId,
): UnprovenFollowUp | null {
  return (
    db
      .select({ taskId: schema.unprovenFollowUps.taskId, round: schema.unprovenFollowUps.round })
      .from(schema.unprovenFollowUps)
      .where(eq(schema.unprovenFollowUps.sourceWorkstreamId, sourceWorkstreamId))
      .get() ?? null
  );
}

/** The run whose unproven criteria `taskId` was filed to fix, or null for a task no unproven run filed. */
export function sourceRunOfFixTask(db: DbReader, taskId: TaskId): WorkstreamId | null {
  return (
    db
      .select({ id: schema.unprovenFollowUps.sourceWorkstreamId })
      .from(schema.unprovenFollowUps)
      .where(eq(schema.unprovenFollowUps.taskId, taskId))
      .get()?.id ?? null
  );
}

/** Which fix round `taskId` is: the round it was filed as, or 1 for a task no unproven run filed. */
export function fixRoundOf(db: DbReader, taskId: TaskId): number {
  const row = db
    .select({ round: schema.unprovenFollowUps.round })
    .from(schema.unprovenFollowUps)
    .where(eq(schema.unprovenFollowUps.taskId, taskId))
    .get();
  return row?.round ?? 1;
}
