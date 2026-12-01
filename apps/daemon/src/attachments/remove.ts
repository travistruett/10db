import { rmSync } from 'node:fs';
import {
  THUMBNAIL_KINDS,
  TaskAttachmentKind,
  type TaskAttachmentId,
  type TaskId,
} from '@10db/contracts';
import { deleteTaskAttachment } from '@10db/db';
import type { StateStore } from '../events';
import { thumbnailPath } from './thumbnail';

/** The kinds a message's pasted picture is kept under too, by the same hash in the same directory. */
const SHARED_WITH_PICTURES: ReadonlySet<TaskAttachmentKind> = new Set([
  TaskAttachmentKind.Png,
  TaskAttachmentKind.Jpeg,
  TaskAttachmentKind.Webp,
]);

/**
 * Takes a file off a task: later sessions no longer get it. Its kept copy goes too, unless another row
 * keeps it or it is a picture, which a message in the task's thread may show from the same kept file. A
 * copy already placed in a lane stays where it is. NotFoundError when the task holds no such file.
 */
export function removeTaskAttachment(
  deps: { readonly state: StateStore },
  taskId: TaskId,
  id: TaskAttachmentId,
): void {
  const { row, stillKept } = deps.state.write((ctx) => deleteTaskAttachment(ctx, taskId, id));
  if (stillKept) return;
  if (THUMBNAIL_KINDS.has(row.mediaType))
    rmSync(thumbnailPath(row.storedPath, row.sha256), { force: true });
  if (!SHARED_WITH_PICTURES.has(row.mediaType)) rmSync(row.storedPath, { force: true });
}
