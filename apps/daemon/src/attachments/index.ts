import type { TaskAttachmentDto, TaskId } from '@10db/contracts';
import { getTask, listTaskAttachments, toTaskAttachmentDto, type DbReader } from '@10db/db';

export { ATTACHMENTS_DIR, placeAttachments, type PlacedAttachment } from './materialize';
export { addTaskAttachment, type AttachmentDeps } from './receive';
export { refuseSecrets } from './secret-check';

/** The task's attached files, oldest first; NotFoundError for an unknown task. */
export function taskAttachments(db: DbReader, taskId: TaskId): TaskAttachmentDto[] {
  getTask(db, taskId);
  return listTaskAttachments(db, taskId).map(toTaskAttachmentDto);
}
