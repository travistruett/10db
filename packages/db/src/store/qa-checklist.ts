import {
  mintId,
  NotFoundError,
  type GoalId,
  type ProjectId,
  type QaChecklistItemDto,
  type QaChecklistItemId,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import { and, asc, eq, isNull, sql, type SQL } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';

/** The longest step the list keeps, as `QaChecklistItemDto.step` allows. */
const STEP_MAX = 2000;

/**
 * Adds the steps not already on the list for this run; returns how many it added. Steps are trimmed, empty ones
 * dropped and long ones cut to fit. Appends no event: the caller emits in its own write.
 */
export function addQaChecklistSteps(
  ctx: WriteContext,
  input: {
    readonly projectId: ProjectId;
    readonly goalId: GoalId | null;
    readonly taskId: TaskId;
    readonly workstreamId: WorkstreamId;
    readonly steps: readonly string[];
  },
): number {
  const steps = input.steps.map((s) => s.trim().slice(0, STEP_MAX)).filter((s) => s.length > 0);
  if (steps.length === 0) return 0;
  const result = ctx.tx
    .insert(schema.qaChecklistItems)
    .values(
      steps.map((step) => ({
        id: mintId('QaChecklistItem'),
        projectId: input.projectId,
        goalId: input.goalId,
        taskId: input.taskId,
        workstreamId: input.workstreamId,
        step,
        createdAt: ctx.now,
        doneAt: null,
      })),
    )
    .onConflictDoNothing({
      target: [schema.qaChecklistItems.workstreamId, schema.qaChecklistItems.step],
    })
    .run();
  return result.changes;
}

function selectItems(db: DbReader, where: SQL | undefined): QaChecklistItemDto[] {
  return db
    .select({
      id: schema.qaChecklistItems.id,
      projectId: schema.qaChecklistItems.projectId,
      goalId: schema.qaChecklistItems.goalId,
      taskId: schema.qaChecklistItems.taskId,
      taskTitle: schema.tasks.title,
      step: schema.qaChecklistItems.step,
      addedAt: schema.qaChecklistItems.createdAt,
      doneAt: schema.qaChecklistItems.doneAt,
    })
    .from(schema.qaChecklistItems)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.qaChecklistItems.taskId))
    .where(where)
    .orderBy(
      asc(sql`${schema.qaChecklistItems.doneAt} IS NOT NULL`),
      asc(schema.qaChecklistItems.createdAt),
      asc(schema.qaChecklistItems.id),
    )
    .all();
}

/** A goal's list, or the project's steps outside any goal when `goalId` is null: open first, then oldest first. */
export function listQaChecklist(
  db: DbReader,
  where: { readonly projectId: ProjectId; readonly goalId: GoalId | null },
): QaChecklistItemDto[] {
  return selectItems(
    db,
    and(
      eq(schema.qaChecklistItems.projectId, where.projectId),
      where.goalId === null
        ? isNull(schema.qaChecklistItems.goalId)
        : eq(schema.qaChecklistItems.goalId, where.goalId),
    ),
  );
}

/** Ticks a step, keeping when it was first ticked, or opens it again. Appends no event. */
export function setQaChecklistItemDone(
  ctx: WriteContext,
  id: QaChecklistItemId,
  done: boolean,
): QaChecklistItemDto {
  const result = ctx.tx
    .update(schema.qaChecklistItems)
    .set({
      doneAt: done ? sql`COALESCE(${schema.qaChecklistItems.doneAt}, ${ctx.now})` : null,
    })
    .where(eq(schema.qaChecklistItems.id, id))
    .run();
  const item = selectItems(ctx.tx, eq(schema.qaChecklistItems.id, id))[0];
  if (result.changes === 0 || item === undefined) throw new NotFoundError('qa checklist item', id);
  return item;
}
