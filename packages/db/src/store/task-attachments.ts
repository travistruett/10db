import { extname } from 'node:path';
import {
  mintId,
  type TaskAttachmentDto,
  type TaskAttachmentKind,
  type TaskId,
} from '@10db/contracts';
import { and, asc, eq } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';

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
  return { row, added: true };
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
