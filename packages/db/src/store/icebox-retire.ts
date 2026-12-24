import {
  ConflictError,
  EventType,
  TaskAutoChange,
  TaskFiledBy,
  TaskStatus,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import { and, asc, eq, is, isNull, lt } from 'drizzle-orm';
import { getTableConfig, SQLiteTable } from 'drizzle-orm/sqlite-core';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';
import { cancelTask, getTask, iceboxColumnId } from './tasks';

/** A task 10db filed by itself that nobody has touched since. */
export interface UntouchedTask {
  readonly id: TaskId;
  readonly title: string;
}

/** What 10db writes about any task it files, so a row in one says nothing of a person's interest. */
const OWN_RECORDS: ReadonlySet<SQLiteTable> = new Set<SQLiteTable>([
  schema.criterionMarks,
  schema.flakyTestFiles,
]);

/**
 * Every column that points at a task: a run, a dependency either way, an attachment, a chat, a goal, a pass, a
 * link. Read from the schema, so a table added later keeps the tasks it names with no change here.
 */
const TASK_POINTERS = Object.values(schema).flatMap((table) => {
  if (!is(table, SQLiteTable) || OWN_RECORDS.has(table)) return [];
  return getTableConfig(table).foreignKeys.flatMap((key) => {
    const { columns, foreignColumns } = key.reference();
    const [column] = columns;
    return column !== undefined && foreignColumns[0] === schema.tasks.id ? [{ table, column }] : [];
  });
});

const isOneOf = (values: Readonly<Record<string, string>>, value: unknown): boolean =>
  Object.values(values).some((known) => known === value);

/** Whether 10db filed the task with nobody asked and every event on it since is 10db's own. */
function onlyTendbWrote(db: DbReader, id: TaskId): boolean {
  const events = db
    .select({ type: schema.events.type, data: schema.events.data })
    .from(schema.events)
    .where(and(eq(schema.events.entityType, 'task'), eq(schema.events.entityId, id)))
    .all();
  return (
    events.some(
      (e) => e.type === EventType.TaskCreated && isOneOf(TaskFiledBy, e.data['filedBy']),
    ) &&
    events.every(
      (e) =>
        e.type === EventType.TaskCreated ||
        e.type === EventType.NoticePosted ||
        (e.type === EventType.TaskChanged && isOneOf(TaskAutoChange, e.data['auto'])),
    )
  );
}

const isPointedAt = (db: DbReader, id: TaskId): boolean =>
  TASK_POINTERS.some(
    ({ table, column }) =>
      db.select({ held: column }).from(table).where(eq(column, id)).limit(1).get() !== undefined,
  );

/**
 * The project's open tasks 10db filed by itself before `filedBefore` that still sit in the Icebox untouched, in
 * board order. Anything it can't show to be 10db's alone is left out: a task with no `filedBy` on its creation
 * (one a person filed, or one older than the mark), one with an event that is not 10db's own (an edit, a move, a
 * message, an attachment), and one any other row points at, such as a task that waits on it.
 */
export function untouchedFiledTasks(
  db: DbReader,
  projectId: ProjectId,
  filedBefore: string,
): UntouchedTask[] {
  const icebox = iceboxColumnId(db, projectId);
  if (icebox === null) return [];
  return db
    .select({ id: schema.tasks.id, title: schema.tasks.title })
    .from(schema.tasks)
    .where(
      and(
        eq(schema.tasks.projectId, projectId),
        eq(schema.tasks.status, TaskStatus.Open),
        eq(schema.tasks.boardColumnId, icebox),
        lt(schema.tasks.createdAt, filedBefore),
        isNull(schema.tasks.goalId),
        isNull(schema.tasks.passId),
        isNull(schema.tasks.externalKind),
      ),
    )
    .orderBy(asc(schema.tasks.boardOrder), asc(schema.tasks.id))
    .all()
    .filter(({ id }) => onlyTendbWrote(db, id) && !isPointedAt(db, id));
}

/**
 * Removes the project's untouched filed tasks as `cancelTask` does: each keeps its row, words and history. All of
 * them or none: a refusal (a batch being cut) throws and the caller's write rolls back. With `among`, only those of
 * them that are still untouched.
 */
export function retireUntouchedTasks(
  ctx: WriteContext,
  projectId: ProjectId,
  filedBefore: string,
  among?: readonly TaskId[],
): UntouchedTask[] {
  const retired = untouchedFiledTasks(ctx.tx, projectId, filedBefore).filter(
    ({ id }) => among === undefined || among.includes(id),
  );
  for (const { id } of retired) cancelTask(ctx, id);
  return retired;
}

/**
 * Puts retired tasks back in the project's Icebox, open. A task that is no longer removed is left as it is. The
 * event is a person's, so none of them is retired again. Refused on a Board with no column to park them in: a task
 * in none is planned work, which 10db may start.
 */
export function restoreRetiredTasks(
  ctx: WriteContext,
  projectId: ProjectId,
  ids: readonly TaskId[],
): TaskId[] {
  const icebox = iceboxColumnId(ctx.tx, projectId);
  if (icebox === null)
    throw new ConflictError('The Board has no column to put these tasks back in; add one first');
  const back = ids.filter((id) => {
    const task = getTask(ctx.tx, id);
    return task.projectId === projectId && task.status === TaskStatus.Cancelled;
  });
  for (const id of back) {
    ctx.tx
      .update(schema.tasks)
      .set({ status: TaskStatus.Open, boardColumnId: icebox, updatedAt: ctx.now })
      .where(eq(schema.tasks.id, id))
      .run();
    ctx.emit({
      type: EventType.TaskChanged,
      entityType: 'task',
      entityId: id,
      data: { status: TaskStatus.Open },
    });
  }
  return back;
}

/** Records that a person chose to keep these tasks, so 10db never offers to retire them again. */
export function keepFiledTasks(ctx: WriteContext, ids: readonly TaskId[]): void {
  for (const id of ids)
    ctx.emit({
      type: EventType.TaskChanged,
      entityType: 'task',
      entityId: id,
      data: { kept: true },
    });
}
