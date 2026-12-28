import {
  CriterionMark,
  TaskStatus,
  EventType,
  TaskAutoChange,
  type CriterionMark as CriterionMarkType,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';

// Who checks each acceptance criterion and when: advice, keyed by the criterion's text.

function markOf(row: typeof schema.criterionMarks.$inferSelect): CriterionMarkType {
  return CriterionMark.parse({
    criterion: row.criterion,
    verifier: row.verifier,
    phase: row.phase,
    why: row.why,
    by: row.by,
  });
}

/**
 * Replaces a task's marks with these, each stamped with the fingerprint of the criteria they were
 * made for. A task's views follow.
 */
export function setCriterionMarks(
  ctx: WriteContext,
  taskId: TaskId,
  marks: readonly CriterionMarkType[],
  fingerprint: string,
): void {
  ctx.tx.delete(schema.criterionMarks).where(eq(schema.criterionMarks.taskId, taskId)).run();
  for (const m of new Map(marks.map((m) => [m.criterion, m])).values())
    ctx.tx
      .insert(schema.criterionMarks)
      .values({
        taskId,
        criterion: m.criterion,
        verifier: m.verifier,
        phase: m.phase,
        why: m.why,
        by: m.by,
        fingerprint,
        updatedAt: ctx.now,
      })
      .run();
  ctx.emit({
    type: EventType.TaskChanged,
    entityType: 'task',
    entityId: taskId,
    data: { criterionMarks: marks.length, auto: TaskAutoChange.CriterionMarks },
  });
}

/** A task's marks in the order they were set. */
export function criterionMarksOf(db: DbReader, taskId: TaskId): CriterionMarkType[] {
  return db
    .select()
    .from(schema.criterionMarks)
    .where(eq(schema.criterionMarks.taskId, taskId))
    .orderBy(asc(sql`rowid`))
    .all()
    .map(markOf);
}

/** The marks of every task of a project, read in one query. */
export function criterionMarksOfProject(
  db: DbReader,
  projectId: ProjectId,
  only?: SQL,
): Map<TaskId, CriterionMarkType[]> {
  const rows = db
    .select()
    .from(schema.criterionMarks)
    .where(
      inArray(
        schema.criterionMarks.taskId,
        db
          .select({ id: schema.tasks.id })
          .from(schema.tasks)
          .where(and(eq(schema.tasks.projectId, projectId), only)),
      ),
    )
    .orderBy(asc(sql`rowid`))
    .all();
  const byTask = new Map<TaskId, CriterionMarkType[]>();
  for (const row of rows) {
    const list = byTask.get(row.taskId) ?? [];
    list.push(markOf(row));
    byTask.set(row.taskId, list);
  }
  return byTask;
}

/** The fingerprint the task's marks were made for; null when it has none. */
export function criterionMarksFingerprint(db: DbReader, taskId: TaskId): string | null {
  return (
    db
      .select({ fingerprint: schema.criterionMarks.fingerprint })
      .from(schema.criterionMarks)
      .where(eq(schema.criterionMarks.taskId, taskId))
      .get()?.fingerprint ?? null
  );
}

/**
 * Open tasks with acceptance criteria whose marks were never set, or hold one the judge still owes an answer for
 * (a mark by rules with `owedWhy` as its reason), oldest first, each with when it was made.
 */
export function listTasksNeedingMarks(
  db: DbReader,
  owedWhy: string,
): { id: TaskId; createdAt: string }[] {
  const owed = db
    .select({ id: schema.criterionMarks.taskId })
    .from(schema.criterionMarks)
    .where(and(eq(schema.criterionMarks.by, 'rules'), eq(schema.criterionMarks.why, owedWhy)));
  const marked = db.select({ id: schema.criterionMarks.taskId }).from(schema.criterionMarks);
  const open = db
    .select({
      id: schema.tasks.id,
      createdAt: schema.tasks.createdAt,
      criteria: schema.tasks.acceptanceCriteria,
    })
    .from(schema.tasks)
    .where(eq(schema.tasks.status, TaskStatus.Open))
    .orderBy(asc(schema.tasks.createdAt), asc(schema.tasks.id))
    .all();
  const owedIds = new Set(owed.all().map((r) => r.id));
  const markedIds = new Set(marked.all().map((r) => r.id));
  return open
    .filter((t) => t.criteria.length > 0 && (owedIds.has(t.id) || !markedIds.has(t.id)))
    .map(({ id, createdAt }) => ({ id, createdAt }));
}
