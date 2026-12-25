import { execFile } from 'node:child_process';
import type { TaskAttachmentDto, TaskAttachmentId, TaskId } from '@10db/contracts';
import {
  getTask,
  getTaskAttachment,
  listTaskAttachments,
  toTaskAttachmentDto,
  type DbReader,
} from '@10db/db';

export { placeAttachments, placedAttachments } from './materialize';
export { addTaskAttachment } from './receive';
export { refuseSecrets } from './secret-check';
export { addTaskLink, linksForSession, removeTaskLink, taskLinks } from './links';
export { removeTaskAttachment } from './remove';
export { attachmentThumbnail } from './thumbnail';

/** The task's attached files, oldest first; NotFoundError for an unknown task. */
export function taskAttachments(db: DbReader, taskId: TaskId): TaskAttachmentDto[] {
  getTask(db, taskId);
  return listTaskAttachments(db, taskId).map(toTaskAttachmentDto);
}

/** Opens a path on the Mac with `/usr/bin/open`; rejects when it can't. */
export type OpenPath = (path: string) => Promise<void>;

const openWithSystem: OpenPath = (path) =>
  new Promise((resolve, reject) => {
    execFile('/usr/bin/open', [path], (error) => {
      if (error === null) resolve();
      else reject(error instanceof Error ? error : new Error('open failed'));
    });
  });

/**
 * Opens the task's kept file on the Mac, in the app macOS picks for its kind. NotFoundError when the task
 * holds no such file.
 */
export function openTaskAttachment(
  db: DbReader,
  taskId: TaskId,
  id: TaskAttachmentId,
  open: OpenPath = openWithSystem,
): Promise<void> {
  return open(getTaskAttachment(db, taskId, id).storedPath);
}
