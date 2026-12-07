import {
  ConflictError,
  endedOnBranch,
  EventType,
  isTerminal,
  WorkstreamState,
  type SessionId,
  type TaskId,
  type WorkstreamDto,
  type WorkstreamId,
} from '@10db/contracts';
import { and, eq, sql } from 'drizzle-orm';
import * as schema from '../schema';
import { getTask } from './tasks';
import { findToolOp, hasToolOp, insertToolOp } from './tool-ops';
import type { DbReader, WriteContext } from './store';
import { getWorkstream, latestWorkstreamOf, transitionWorkstream } from './workstreams';

/** Who held a run, as the state change records it and the task's Blocked reason says it. */
export const HoldReason = {
  Builder: 'held by the builder',
  Agent: 'held by an agent',
} as const;
export type HoldReason = (typeof HoldReason)[keyof typeof HoldReason];

/**
 * Sets a started task aside before it runs: its QUEUED run becomes HELD, so it leaves the queue and
 * takes no lane, and its batch, branch and worktree stay as they are. It gives up a place Run Next
 * gave it: started again, it waits its turn in start order. A run that has begun (a lane, a
 * session, a recovery or a send-back behind it) is refused, naming the way to stop it. Holding a
 * held task answers it again and emits nothing.
 */
export function holdTask(
  ctx: WriteContext,
  taskId: TaskId,
  reason: HoldReason = HoldReason.Builder,
): WorkstreamDto {
  const task = getTask(ctx.tx, taskId);
  const run = latestWorkstreamOf(ctx.tx, taskId);
  if (!run || isTerminal(run.state))
    throw new ConflictError(`${task.title} hasn't been started, so there is nothing to hold`);
  if (run.state === WorkstreamState.Held) return getWorkstream(ctx.tx, run.id);
  const dto = getWorkstream(ctx.tx, run.id);
  if (run.state !== WorkstreamState.Queued)
    throw new ConflictError(
      `${task.title} is running: cancel it in Factory (/workstreams/${run.id}/cancel) instead`,
    );
  if (dto.sessionCount > 0 || run.attempt > 0 || run.recoveryAttempts > 0)
    throw new ConflictError(
      `${task.title} has already run: cancel it in Factory (/workstreams/${run.id}/cancel) instead`,
    );
  return transitionWorkstream(ctx, run.id, {
    to: WorkstreamState.Held,
    fence: null,
    patch: { runNextAt: null },
    reason,
  });
}

/** Puts a held run back in the queue, as the run it was: it takes the next free lane. */
export function resumeTask(ctx: WriteContext, taskId: TaskId): WorkstreamDto {
  const task = getTask(ctx.tx, taskId);
  const run = latestWorkstreamOf(ctx.tx, taskId);
  if (run?.state !== WorkstreamState.Held) throw new ConflictError(`${task.title} isn't held`);
  // A run that ended holding only its branch moves by its card's answer, never by starting it again.
  if (endedOnBranch(run))
    throw new ConflictError(`${task.title} waits on its card in the Inbox: answer it there`);
  return transitionWorkstream(ctx, run.id, {
    to: WorkstreamState.Queued,
    fence: null,
    reason: 'started again by the builder',
  });
}

/** The reason a run's move into HELD records when it ended on a block it could not go on past. */
export const HELD_BLOCKED_REASON = 'held: blocked';
/** The reason it records when it ended on a question that only the builder can answer. */
export const HELD_ONE_WAY_DOOR_REASON = 'held: one_way_door';

/** Whether the run was ever held for being blocked: its move into HELD says so for good. */
export function wasHeldBlocked(db: DbReader, id: WorkstreamId): boolean {
  return (
    db
      .select({ seq: schema.events.seq })
      .from(schema.events)
      .where(
        and(
          eq(schema.events.entityType, 'workstream'),
          eq(schema.events.entityId, id),
          eq(schema.events.type, EventType.WorkstreamChanged),
          sql`json_extract(${schema.events.data}, '$.reason') = ${HELD_BLOCKED_REASON}`,
        ),
      )
      .limit(1)
      .get() !== undefined
  );
}

/**
 * The tool record of a lane's `report_blocked` refused because its only skips were 10db's judge's doubts: the
 * one kind of `report_blocked` call a tool record keeps, since an accepted one holds the run instead.
 */
const DOUBT_BLOCKED_TOOL = 'report_blocked';

/**
 * Records that the session asked to hold its run for calls 10db's judge only doubted and was refused, so the
 * run's end still raises its skipped card and the kinds count as blocking. Once per session.
 */
export function recordDoubtBlocked(
  ctx: WriteContext,
  input: {
    readonly workstreamId: WorkstreamId;
    readonly sessionId: SessionId;
    readonly reason: string;
  },
): void {
  const opId = `doubt-blocked:${input.sessionId}`;
  if (findToolOp(ctx.tx, input.workstreamId, opId) !== undefined) return;
  insertToolOp(ctx, {
    workstreamId: input.workstreamId,
    sessionId: input.sessionId,
    opId,
    tool: DOUBT_BLOCKED_TOOL,
    result: { refused: 'doubt', reason: input.reason },
  });
}

/** Whether a session of the run asked to hold it for a doubted call and was refused (`recordDoubtBlocked`). */
export function wasDoubtBlocked(db: DbReader, id: WorkstreamId): boolean {
  return hasToolOp(db, id, DOUBT_BLOCKED_TOOL);
}
