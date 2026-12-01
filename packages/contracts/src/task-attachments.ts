import { z } from 'zod';
import { TaskAttachmentId, TaskId, TaskLinkId } from './ids';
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

/** The kinds a thumbnail is made for: the pictures and a PDF's first page. */
export const THUMBNAIL_KINDS: ReadonlySet<TaskAttachmentKind> = new Set([
  TaskAttachmentKind.Png,
  TaskAttachmentKind.Jpeg,
  TaskAttachmentKind.Webp,
  TaskAttachmentKind.Pdf,
]);

/** What a linked path is when it is read: a file, a folder, or gone (missing or unreadable). */
export const TaskLinkKind = { File: 'file', Folder: 'folder', Gone: 'gone' } as const;
export type TaskLinkKind = (typeof TaskLinkKind)[keyof typeof TaskLinkKind];

/** The longest path a link names. */
export const TASK_LINK_PATH_MAX_CHARS = 1024;

/** `POST /tasks/:taskId/links`: an absolute path in the builder's home, or one under `~/`. */
export const TaskLinkInput = z.object({ path: z.string().min(1).max(TASK_LINK_PATH_MAX_CHARS) });
export type TaskLinkInput = z.infer<typeof TaskLinkInput>;

/**
 * A file or folder linked to a task: 10db keeps its path and never a copy, and every session on the task
 * reads what is there then, in place and read-only.
 */
export const TaskLinkDto = z.object({
  id: TaskLinkId,
  taskId: TaskId,
  /** The absolute path, as every session reads it. */
  path: z.string(),
  /** What is there now. */
  kind: z.enum(TaskLinkKind),
  createdAt: Timestamp,
});
export type TaskLinkDto = z.infer<typeof TaskLinkDto>;

/** The answer on a proposal's card that hands the asking lane's task the files it asked for. */
export const PROPOSAL_ATTACH_FILES = 'Attach Files';
/** The detail key of a proposal's card naming the task its Attach Files answer attaches to. */
export const PROPOSAL_ATTACH_TASK_DETAIL = 'attachToTaskId';
