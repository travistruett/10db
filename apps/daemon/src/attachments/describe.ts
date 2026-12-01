import { TaskAttachmentKind } from '@10db/contracts';

// The one line a brief gives an attached file: what its text opens with, or what kind of file it is.

const MAX_CHARS = 120;

const LABEL: Readonly<Record<TaskAttachmentKind, string>> = {
  [TaskAttachmentKind.Text]: 'Text file',
  [TaskAttachmentKind.Markdown]: 'Markdown file',
  [TaskAttachmentKind.Pdf]: 'PDF document',
  [TaskAttachmentKind.Png]: 'PNG picture',
  [TaskAttachmentKind.Jpeg]: 'JPEG picture',
  [TaskAttachmentKind.Webp]: 'WebP picture',
  [TaskAttachmentKind.Docx]: 'Word document',
  [TaskAttachmentKind.Pptx]: 'PowerPoint deck',
};

/** The first line of text that says something, without Markdown's heading and list marks. */
function firstLine(text: string): string | null {
  for (const raw of text.split(/\r?\n/, 200)) {
    const line = raw
      .replace(/^\s*(?:#{1,6}|[-*>]|\d+\.)\s+/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (/[\p{L}\p{N}]/u.test(line))
      return line.length > MAX_CHARS ? `${line.slice(0, MAX_CHARS - 1)}…` : line;
  }
  return null;
}

/** A text file's first line; for any other kind, its kind, with its first line of text when it has one. */
export function describeAttachment(kind: TaskAttachmentKind, text: string | null): string {
  const line = text === null ? null : firstLine(text);
  if (kind === TaskAttachmentKind.Text || kind === TaskAttachmentKind.Markdown)
    return line ?? LABEL[kind];
  return line === null ? LABEL[kind] : `${LABEL[kind]}: ${line}`;
}
