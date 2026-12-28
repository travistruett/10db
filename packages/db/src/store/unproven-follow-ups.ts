import type { TaskId, WorkstreamId } from '@10db/contracts';
import { eq, inArray } from 'drizzle-orm';
import * as schema from '../schema';
import { followUpChainOf } from './follow-up-chain';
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

/** Every run a fix task was filed for, whether or not that task is still on record. */
export function listUnprovenFollowUpSources(db: DbReader): WorkstreamId[] {
  return db
    .select({ id: schema.unprovenFollowUps.sourceWorkstreamId })
    .from(schema.unprovenFollowUps)
    .all()
    .map((r) => r.id);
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

/**
 * Which fix round `taskId` is, counted along its whole follow-up chain: the round it was filed as (1 for a task no
 * unproven run filed), or one more than the fix tasks already filed anywhere in the chain, whichever is higher. A
 * follow-up some other path filed (a retry limit, a product call's Change It, a skip) so continues the count
 * instead of restarting it, and a chain holds at most the fix tasks the budget allows.
 */
export function fixRoundOf(db: DbReader, taskId: TaskId): number {
  const own = db
    .select({ round: schema.unprovenFollowUps.round })
    .from(schema.unprovenFollowUps)
    .where(eq(schema.unprovenFollowUps.taskId, taskId))
    .get();
  const filed = db
    .select({ taskId: schema.unprovenFollowUps.taskId })
    .from(schema.unprovenFollowUps)
    .where(inArray(schema.unprovenFollowUps.taskId, followUpChainOf(db, taskId)))
    .all().length;
  return Math.max(own?.round ?? 1, 1 + filed);
}
