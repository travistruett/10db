import {
  AssumptionDto,
  AssumptionOutcome,
  EventType,
  InboxState,
  mintId,
  TaskStatus,
  NotFoundError,
  type AssumptionId,
  type AssumptionInput,
  type InboxItemId,
  type ProjectId,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, notExists } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';

// What a lane assumed when it asked a question, and how the answer compared. One row per card.

type AssumptionRow = typeof schema.assumptions.$inferSelect;

function dtoOf(row: AssumptionRow): AssumptionDto {
  return AssumptionDto.parse({
    id: row.id,
    projectId: row.projectId,
    taskId: row.taskId,
    workstreamId: row.workstreamId,
    category: row.category,
    topic: row.topic,
    question: row.question,
    options: row.options,
    assumed: row.assumed,
    undo: row.undo,
    inboxId: row.inboxItemId,
    outcome: row.outcome,
    answer: row.answer,
    changeTaskId: row.changeTaskId,
    createdAt: row.createdAt,
    answeredAt: row.answeredAt,
  });
}

function changed(ctx: WriteContext, row: AssumptionRow): void {
  ctx.emit({
    type: EventType.AssumptionChanged,
    entityType: 'assumption',
    entityId: row.id,
    data: { taskId: row.taskId, outcome: row.outcome },
  });
}

/**
 * Records a question's assumption in the caller's write, open. A question folded into an open
 * identical card shares that card, so a second record for the same card returns the row already
 * there and writes nothing.
 */
export function insertAssumption(ctx: WriteContext, input: AssumptionInput): AssumptionDto {
  const existing = ctx.tx
    .select()
    .from(schema.assumptions)
    .where(eq(schema.assumptions.inboxItemId, input.inboxId))
    .get();
  if (existing !== undefined) return dtoOf(existing);
  const row = ctx.tx
    .insert(schema.assumptions)
    .values({
      id: mintId('Assumption'),
      projectId: input.projectId,
      taskId: input.taskId,
      workstreamId: input.workstreamId,
      inboxItemId: input.inboxId,
      category: input.category,
      topic: input.topic,
      question: input.question,
      options: [...input.options],
      assumed: input.assumed,
      undo: input.undo,
      outcome: AssumptionOutcome.Open,
      answer: null,
      changeTaskId: null,
      createdAt: ctx.now,
      updatedAt: ctx.now,
      answeredAt: null,
    })
    .returning()
    .get();
  changed(ctx, row);
  return dtoOf(row);
}

/** The assumption a card carries, if its question was a lane's. */
export function assumptionOfCard(db: DbReader, inboxId: InboxItemId): AssumptionDto | undefined {
  const row = db
    .select()
    .from(schema.assumptions)
    .where(eq(schema.assumptions.inboxItemId, inboxId))
    .get();
  return row === undefined ? undefined : dtoOf(row);
}

/**
 * Settles an assumption with how its question ended. `answeredAt` is stamped by the first settling
 * to an answered outcome; a settling to `unanswered` records no answer time.
 */
export function settleAssumption(
  ctx: WriteContext,
  id: AssumptionId,
  s: {
    readonly outcome: AssumptionOutcome;
    readonly answer: string | null;
    readonly changeTaskId: TaskId | null;
  },
): AssumptionDto {
  const before = ctx.tx
    .select()
    .from(schema.assumptions)
    .where(eq(schema.assumptions.id, id))
    .get();
  if (before === undefined) throw new NotFoundError('assumption', id);
  const answeredAt =
    s.outcome === AssumptionOutcome.Open || s.outcome === AssumptionOutcome.Unanswered
      ? before.answeredAt
      : (before.answeredAt ?? ctx.now);
  const row = ctx.tx
    .update(schema.assumptions)
    .set({
      outcome: s.outcome,
      answer: s.answer,
      changeTaskId: s.changeTaskId,
      answeredAt,
      updatedAt: ctx.now,
    })
    .where(eq(schema.assumptions.id, id))
    .returning()
    .get();
  changed(ctx, row);
  return dtoOf(row);
}

/** A project's latest questions from its agents, newest first, however each ended. */
export function latestAssumptions(
  db: DbReader,
  projectId: ProjectId,
  limit: number,
): AssumptionDto[] {
  return db
    .select()
    .from(schema.assumptions)
    .where(eq(schema.assumptions.projectId, projectId))
    .orderBy(desc(schema.assumptions.id))
    .limit(limit)
    .all()
    .map(dtoOf);
}

/**
 * A project's assumptions answered at or after `since` (an ISO time), oldest first. Every outcome
 * with an answer time is returned; the override rate counts only `kept` and `overridden`.
 */
export function answeredAssumptionsSince(
  db: DbReader,
  projectId: ProjectId,
  since: string,
): AssumptionDto[] {
  return db
    .select()
    .from(schema.assumptions)
    .where(
      and(
        eq(schema.assumptions.projectId, projectId),
        isNotNull(schema.assumptions.answeredAt),
        gte(schema.assumptions.answeredAt, since),
      ),
    )
    .orderBy(asc(schema.assumptions.answeredAt), asc(schema.assumptions.id))
    .all()
    .map(dtoOf);
}

/**
 * The run's questions where nothing was assumed and the builder answered, that no change task has
 * picked up: the answers the run ended without having seen. A `delivered` one reached its run.
 */
export function unheldAnswersOfRun(db: DbReader, id: WorkstreamId): AssumptionDto[] {
  return db
    .select()
    .from(schema.assumptions)
    .where(
      and(
        eq(schema.assumptions.workstreamId, id),
        isNull(schema.assumptions.assumed),
        eq(schema.assumptions.outcome, AssumptionOutcome.Answered),
        isNull(schema.assumptions.changeTaskId),
      ),
    )
    .orderBy(asc(schema.assumptions.createdAt), asc(schema.assumptions.id))
    .all()
    .map(dtoOf);
}

/**
 * Overrides that filed no change task because the task's run was still open and not landed, and that
 * no implement session has been told of yet, oldest first; one task's, or every task's.
 */
export function pendingOverrides(db: DbReader, taskId?: TaskId): AssumptionDto[] {
  return db
    .select()
    .from(schema.assumptions)
    .where(
      and(
        ...(taskId === undefined ? [] : [eq(schema.assumptions.taskId, taskId)]),
        eq(schema.assumptions.outcome, AssumptionOutcome.Overridden),
        isNull(schema.assumptions.changeTaskId),
      ),
    )
    .orderBy(asc(schema.assumptions.createdAt), asc(schema.assumptions.id))
    .all()
    .map(dtoOf);
}

/**
 * Open assumptions whose card is no longer open: answered, delivered, resolved or cancelled. A settling
 * that missed its answer's write (the card was answered before settling existed, or closed some other way)
 * is found here and settled once.
 */
export function openAssumptionsOfClosedCards(db: DbReader): AssumptionDto[] {
  return db
    .select({ row: schema.assumptions })
    .from(schema.assumptions)
    .innerJoin(schema.inboxItems, eq(schema.inboxItems.id, schema.assumptions.inboxItemId))
    .where(
      and(
        eq(schema.assumptions.outcome, AssumptionOutcome.Open),
        inArray(schema.inboxItems.state, [
          InboxState.Answered,
          InboxState.Delivering,
          InboxState.Resolved,
          InboxState.Cancelled,
        ]),
      ),
    )
    .orderBy(asc(schema.assumptions.createdAt), asc(schema.assumptions.id))
    .all()
    .map((r) => dtoOf(r.row));
}

/** Assumptions whose change task is open and has no run yet: it waits for its source to let it start. */
export function unstartedChangeTasks(db: DbReader): AssumptionDto[] {
  return db
    .select({ row: schema.assumptions })
    .from(schema.assumptions)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.assumptions.changeTaskId))
    .where(
      and(
        eq(schema.tasks.status, TaskStatus.Open),
        notExists(
          db
            .select({ id: schema.workstreams.id })
            .from(schema.workstreams)
            .where(eq(schema.workstreams.taskId, schema.tasks.id)),
        ),
      ),
    )
    .orderBy(asc(schema.assumptions.answeredAt), asc(schema.assumptions.id))
    .all()
    .map((r) => dtoOf(r.row));
}
