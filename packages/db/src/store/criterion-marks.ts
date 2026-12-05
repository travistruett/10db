import {
  CriterionMark,
  EventType,
  type CriterionMark as CriterionMarkType,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import { asc, eq, inArray, sql } from 'drizzle-orm';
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
    data: { criterionMarks: marks.length },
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
          .where(eq(schema.tasks.projectId, projectId)),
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
