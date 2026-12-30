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
import { and, asc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';

/** The longest step the list keeps, as `QaChecklistItemDto.step` allows. */
const STEP_MAX = 2000;

/** A step for the builder, with why it is theirs. */
export interface QaChecklistStep {
  readonly step: string;
  readonly note: string;
}

/** A step as the list stores it. */
const stored = (step: string): string => step.trim().slice(0, STEP_MAX);

/**
 * Adds the steps not already on the list for this run; returns how many it added. Steps are trimmed, empty ones
 * dropped and long ones cut to fit. A step already there with no note takes this one's. Appends no event: the
 * caller emits in its own write.
 */
export function addQaChecklistSteps(
  ctx: WriteContext,
  input: {
    readonly projectId: ProjectId;
    readonly goalId: GoalId | null;
    readonly taskId: TaskId;
    readonly workstreamId: WorkstreamId;
    readonly steps: readonly QaChecklistStep[];
  },
): number {
  let added = 0;
  for (const { step: text, note } of input.steps) {
    const step = stored(text);
    if (step === '') continue;
    added += ctx.tx
      .insert(schema.qaChecklistItems)
      .values({
        id: mintId('QaChecklistItem'),
        projectId: input.projectId,
        goalId: input.goalId,
        taskId: input.taskId,
        workstreamId: input.workstreamId,
        step,
        note,
        createdAt: ctx.now,
        doneAt: null,
      })
      .onConflictDoNothing({
        target: [schema.qaChecklistItems.workstreamId, schema.qaChecklistItems.step],
      })
      .run().changes;
    ctx.tx
      .update(schema.qaChecklistItems)
      .set({ note })
      .where(and(stepsIn(input.workstreamId, [step]), isNull(schema.qaChecklistItems.note)))
      .run();
  }
  return added;
}

const stepsIn = (workstreamId: WorkstreamId, steps: readonly string[]): SQL | undefined =>
  and(
    eq(schema.qaChecklistItems.workstreamId, workstreamId),
    inArray(schema.qaChecklistItems.step, steps.map(stored)),
  );

/** The run's steps on the list, ticked or not. */
export function qaChecklistStepsOf(
  db: DbReader,
  workstreamId: WorkstreamId,
): { readonly step: string; readonly note: string | null; readonly doneAt: string | null }[] {
  return db
    .select({
      step: schema.qaChecklistItems.step,
      note: schema.qaChecklistItems.note,
      doneAt: schema.qaChecklistItems.doneAt,
    })
    .from(schema.qaChecklistItems)
    .where(eq(schema.qaChecklistItems.workstreamId, workstreamId))
    .all();
}

/** Takes the run's `steps` that nobody ticked off the list, for ones no longer asked for. */
export function dropOpenQaChecklistSteps(
  ctx: WriteContext,
  workstreamId: WorkstreamId,
  steps: readonly string[],
): void {
  if (steps.length === 0) return;
  ctx.tx
    .delete(schema.qaChecklistItems)
    .where(and(stepsIn(workstreamId, steps), isNull(schema.qaChecklistItems.doneAt)))
    .run();
}

function selectItems(db: DbReader, where: SQL | undefined): QaChecklistItemDto[] {
  return db
    .select({
      id: schema.qaChecklistItems.id,
      taskId: schema.qaChecklistItems.taskId,
      taskTitle: schema.tasks.title,
      step: schema.qaChecklistItems.step,
      note: schema.qaChecklistItems.note,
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
