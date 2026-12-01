import { z } from 'zod';
import { TaskAttachmentId, TaskId } from './ids';
import { ShapeFileKind } from './shape-files';

// A task's attached files: copies the builder hands a task, kept by their hash in 10db's data directory
// and placed read-only at `.10db/attachments/<name>` in every lane's copy, never committed.

const Timestamp = z.iso.datetime();

/** What an attached file may be, by its bytes: text, a PDF, a picture, or a Word or PowerPoint document. */
export const TaskAttachmentKind = {
  Text: ShapeFileKind.Text,
  Markdown: ShapeFileKind.Markdown,
  Pdf: ShapeFileKind.Pdf,
  Png: ShapeFileKind.Png,
  Jpeg: ShapeFileKind.Jpeg,
  Webp: ShapeFileKind.Webp,
  Docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  Pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
} as const;
export type TaskAttachmentKind = (typeof TaskAttachmentKind)[keyof typeof TaskAttachmentKind];

/** The largest file a task takes: it streams to disk, so the limit is the data directory's, not memory's. */
export const ATTACHMENT_MAX_BYTES = 100 * 1024 * 1024;
/** An attachment's name, as it is kept, shown and placed, is at most this many characters. */
export const ATTACHMENT_NAME_MAX_CHARS = 255;

/** `POST /tasks/:taskId/attachments?name=`: the file's bytes are the body. */
export const AttachmentQuery = z.object({ name: z.string().min(1).max(ATTACHMENT_NAME_MAX_CHARS) });
export type AttachmentQuery = z.infer<typeof AttachmentQuery>;

/** A file attached to a task. Where the daemon keeps it stays with the daemon. */
export const TaskAttachmentDto = z.object({
  id: TaskAttachmentId,
  taskId: TaskId,
  name: z.string(),
  size: z.int().min(0),
  mediaType: z.enum(TaskAttachmentKind),
  /** One line saying what it is: its first line of text, or its kind. */
  description: z.string(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  createdAt: Timestamp,
});
export type TaskAttachmentDto = z.infer<typeof TaskAttachmentDto>;
