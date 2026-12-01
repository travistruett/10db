import { extname } from 'node:path';
import {
  EventType,
  mintId,
  NotFoundError,
  type ProjectId,
  type TaskAttachmentDto,
  type TaskAttachmentId,
  type TaskAttachmentKind,
  type TaskId,
  type TaskLinkId,
} from '@10db/contracts';
import { and, asc, count, eq, sql } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';

/** Tells the window a task's files or links changed, so its card's count and its drawer read them again. */
function emitChanged(ctx: WriteContext, taskId: TaskId): void {
  const task = ctx.tx
    .select({ projectId: schema.tasks.projectId })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, taskId))
    .get();
  ctx.emit({
    type: EventType.TaskAttachmentsChanged,
    entityType: 'task',
    entityId: taskId,
    data: task === undefined ? {} : { projectId: task.projectId },
  });
}

// A task's attached files. A task holds a file once however often it is attached, and each under a name
// of its own, so every lane can place them all side by side.

export type TaskAttachmentRow = typeof schema.taskAttachments.$inferSelect;

/** A file already kept on disk, at `storedPath`, under its hash. */
export interface NewTaskAttachment {
  readonly name: string;
  readonly mediaType: TaskAttachmentKind;
  readonly size: number;
  readonly sha256: string;
  readonly storedPath: string;
  readonly description: string;
}

/** The name a task can take: `name` itself, or `stem-2.ext`, `stem-3.ext`… when another file holds it. */
function freeName(ctx: WriteContext, taskId: TaskId, name: string): string {
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let n = 1; ; n += 1) {
    const candidate = n === 1 ? name : `${stem}-${String(n)}${ext}`;
    const taken = ctx.tx
      .select({ id: schema.taskAttachments.id })
      .from(schema.taskAttachments)
      .where(
        and(eq(schema.taskAttachments.taskId, taskId), eq(schema.taskAttachments.name, candidate)),
      )
      .get();
    if (taken === undefined) return candidate;
  }
}

/**
 * The task's row for this file: the one it already holds for the same hash (`added` false), or a new one
 * under a name no other of its files holds.
 */
export function insertTaskAttachment(
  ctx: WriteContext,
  taskId: TaskId,
  file: NewTaskAttachment,
): { readonly row: TaskAttachmentRow; readonly added: boolean } {
  const held = ctx.tx
    .select()
    .from(schema.taskAttachments)
    .where(
      and(
        eq(schema.taskAttachments.taskId, taskId),
        eq(schema.taskAttachments.sha256, file.sha256),
      ),
    )
    .get();
  if (held !== undefined) return { row: held, added: false };
  const row: TaskAttachmentRow = {
    id: mintId('TaskAttachment'),
    taskId,
    ...file,
    name: freeName(ctx, taskId, file.name),
    createdAt: ctx.now,
  };
  ctx.tx.insert(schema.taskAttachments).values(row).run();
  emitChanged(ctx, taskId);
  return { row, added: true };
}

/** One of the task's attached files; NotFoundError when the task holds none with this id. */
export function getTaskAttachment(
  db: DbReader,
  taskId: TaskId,
  id: TaskAttachmentId,
): TaskAttachmentRow {
  const row = db
    .select()
    .from(schema.taskAttachments)
    .where(and(eq(schema.taskAttachments.taskId, taskId), eq(schema.taskAttachments.id, id)))
    .get();
  if (row === undefined) throw new NotFoundError('attachment', id);
  return row;
}

/**
 * Takes a file off the task and answers its row and whether another row still keeps the same stored file;
 * NotFoundError when the task holds none with this id.
 */
export function deleteTaskAttachment(
  ctx: WriteContext,
  taskId: TaskId,
  id: TaskAttachmentId,
): { readonly row: TaskAttachmentRow; readonly stillKept: boolean } {
  const row = getTaskAttachment(ctx.tx, taskId, id);
  ctx.tx.delete(schema.taskAttachments).where(eq(schema.taskAttachments.id, id)).run();
  const other = ctx.tx
    .select({ id: schema.taskAttachments.id })
    .from(schema.taskAttachments)
    .where(eq(schema.taskAttachments.storedPath, row.storedPath))
    .get();
  emitChanged(ctx, taskId);
  return { row, stillKept: other !== undefined };
}

export type TaskLinkRow = typeof schema.taskLinks.$inferSelect;

/** The task's row for this path: the one it already holds, or a new one. */
export function insertTaskLink(ctx: WriteContext, taskId: TaskId, path: string): TaskLinkRow {
  const held = ctx.tx
    .select()
    .from(schema.taskLinks)
    .where(and(eq(schema.taskLinks.taskId, taskId), eq(schema.taskLinks.path, path)))
    .get();
  if (held !== undefined) return held;
  const row: TaskLinkRow = { id: mintId('TaskLink'), taskId, path, createdAt: ctx.now };
  ctx.tx.insert(schema.taskLinks).values(row).run();
  emitChanged(ctx, taskId);
  return row;
}

/** The task's linked paths, oldest first. */
export function listTaskLinks(db: DbReader, taskId: TaskId): TaskLinkRow[] {
  return db
    .select()
    .from(schema.taskLinks)
    .where(eq(schema.taskLinks.taskId, taskId))
    .orderBy(asc(schema.taskLinks.createdAt), asc(schema.taskLinks.id))
    .all();
}

/** Takes a link off the task; NotFoundError when the task holds none with this id. */
export function deleteTaskLink(ctx: WriteContext, taskId: TaskId, id: TaskLinkId): void {
  const done = ctx.tx
    .delete(schema.taskLinks)
    .where(and(eq(schema.taskLinks.taskId, taskId), eq(schema.taskLinks.id, id)))
    .run();
  if (done.changes === 0) throw new NotFoundError('link', id);
  emitChanged(ctx, taskId);
}

/**
 * How many files and links each of the project's tasks carries, in two grouped reads however many tasks
 * there are; a task with none is left out.
 */
export function countTaskAttachments(db: DbReader, projectId: ProjectId): Map<TaskId, number> {
  const ofProject = sql`(select ${schema.tasks.id} from ${schema.tasks} where ${schema.tasks.projectId} = ${projectId})`;
  const counts = new Map<TaskId, number>();
  for (const table of [schema.taskAttachments, schema.taskLinks]) {
    const rows = db
      .select({ taskId: table.taskId, n: count() })
      .from(table)
      .where(sql`${table.taskId} in ${ofProject}`)
      .groupBy(table.taskId)
      .all();
    for (const row of rows) counts.set(row.taskId, (counts.get(row.taskId) ?? 0) + row.n);
  }
  return counts;
}

/** The task's attached files, oldest first. */
export function listTaskAttachments(db: DbReader, taskId: TaskId): TaskAttachmentRow[] {
  return db
    .select()
    .from(schema.taskAttachments)
    .where(eq(schema.taskAttachments.taskId, taskId))
    .orderBy(asc(schema.taskAttachments.createdAt), asc(schema.taskAttachments.id))
    .all();
}

export const toTaskAttachmentDto = (row: TaskAttachmentRow): TaskAttachmentDto => ({
  id: row.id,
  taskId: row.taskId,
  name: row.name,
  size: row.size,
  mediaType: row.mediaType,
  description: row.description,
  sha256: row.sha256,
  createdAt: row.createdAt,
});
