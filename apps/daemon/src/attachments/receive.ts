import { rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_NAME_MAX_CHARS,
  InvalidError,
  ShapeFileKind,
  TaskAttachmentKind,
  type TaskAttachmentDto,
  type TaskId,
} from '@10db/contracts';
import { getTask, insertTaskAttachment, toTaskAttachmentDto } from '@10db/db';
import {
  classifyBytes,
  DroppedKind,
  ExtractionError,
  extractText,
  receiveToPart,
  safeFileName,
  settleKept,
  taskFilesDir,
  unsupportedOffice,
} from '../conversation';
import type { StateStore } from '../events';
import { describeAttachment } from './describe';
import { refuseSecrets } from './secret-check';

// A file attached to a task: streamed to a temporary file while it is hashed, judged by its bytes, checked
// for secrets, then kept by its hash in the task's files directory, the store its pasted pictures share.

export interface AttachmentDeps {
  readonly state: StateStore;
  readonly dataDir: string;
}

/** The extensions a kind is read under: the first is the one a kept or misnamed file takes. */
const EXTENSIONS: Readonly<Partial<Record<TaskAttachmentKind, readonly string[]>>> = {
  [TaskAttachmentKind.Pdf]: ['pdf'],
  [TaskAttachmentKind.Png]: ['png'],
  [TaskAttachmentKind.Jpeg]: ['jpg', 'jpeg'],
  [TaskAttachmentKind.Webp]: ['webp'],
  [TaskAttachmentKind.Docx]: ['docx'],
  [TaskAttachmentKind.Pptx]: ['pptx'],
};
const BINARY_EXTENSIONS = new Set(Object.values(EXTENSIONS).flat());
const MARKDOWN_NAME = /\.(?:md|markdown)$/i;

const extensionOf = (name: string): string => extname(name).slice(1).toLowerCase();

/** The name a lane reads it under: its extension always agrees with its bytes, as Claude's Read goes by it. */
function placedName(name: string, kind: TaskAttachmentKind): string {
  const allowed = EXTENSIONS[kind];
  if (allowed === undefined) return BINARY_EXTENSIONS.has(extensionOf(name)) ? `${name}.txt` : name;
  return allowed.includes(extensionOf(name)) ? name : `${name}.${allowed[0] ?? 'bin'}`;
}

/** The extension the store keeps a kind under. */
function storedExtension(kind: TaskAttachmentKind): string {
  if (kind === TaskAttachmentKind.Markdown) return '.md';
  return `.${EXTENSIONS[kind]?.[0] ?? 'txt'}`;
}

interface Judged {
  readonly kind: TaskAttachmentKind;
  /** The text the secret check reads and the description opens with; null for a picture or a PDF with none. */
  readonly text: string | null;
}

/** What the bytes are and the text they hold; throws the reason a file is refused, naming it. */
async function judge(name: string, bytes: Uint8Array): Promise<Judged> {
  const classified = classifyBytes(bytes);
  if (classified === null)
    throw new InvalidError(
      `${name} can't be attached: ${unsupportedOffice(bytes) ?? '10db attaches text, PDF, PNG, JPEG, WebP, .docx and .pptx files, the kinds it can check for secrets'}`,
    );
  switch (classified.kind) {
    case DroppedKind.Image:
      return {
        kind:
          classified.mediaType === ShapeFileKind.Png
            ? TaskAttachmentKind.Png
            : classified.mediaType === ShapeFileKind.Jpeg
              ? TaskAttachmentKind.Jpeg
              : TaskAttachmentKind.Webp,
        text: null,
      };
    case DroppedKind.Text:
      return {
        kind: MARKDOWN_NAME.test(name) ? TaskAttachmentKind.Markdown : TaskAttachmentKind.Text,
        text: new TextDecoder().decode(bytes),
      };
    case DroppedKind.Pdf:
      return { kind: TaskAttachmentKind.Pdf, text: await readText(name, 'pdf', bytes) };
    case DroppedKind.Docx:
      return { kind: TaskAttachmentKind.Docx, text: await readText(name, 'docx', bytes) };
    case DroppedKind.Pptx:
      return { kind: TaskAttachmentKind.Pptx, text: await readText(name, 'pptx', bytes) };
  }
}

/** A document's text, read in a worker under its deadline; a file that can't be read can't be checked. */
async function readText(
  name: string,
  kind: 'pdf' | 'docx' | 'pptx',
  bytes: Uint8Array,
): Promise<string | null> {
  try {
    return await extractText({ kind, bytes });
  } catch (error) {
    if (error instanceof ExtractionError)
      throw new InvalidError(
        `${name} can't be attached: 10db couldn't read it to check it for secrets (${error.message})`,
      );
    throw error;
  }
}

/**
 * Keeps the file and answers its row: the row the task already holds for the same bytes, or a new one.
 * Throws NotFoundError for an unknown task and InvalidError, naming the file and why, for one refused; a
 * refused file leaves nothing behind.
 */
export async function addTaskAttachment(
  deps: AttachmentDeps,
  taskId: TaskId,
  rawName: string,
  body: ReadableStream<Uint8Array>,
): Promise<TaskAttachmentDto> {
  getTask(deps.state.db, taskId);
  const name = safeFileName(rawName);
  if (name.length > ATTACHMENT_NAME_MAX_CHARS)
    throw new InvalidError(
      `An attachment's name is at most ${String(ATTACHMENT_NAME_MAX_CHARS)} characters`,
    );
  const dir = taskFilesDir(deps.dataDir, taskId);
  const part = await receiveToPart(dir, body, ATTACHMENT_MAX_BYTES);
  let judged: Judged;
  try {
    if (part.size === 0) throw new InvalidError(`${name} is empty`);
    const bytes = await readFile(part.partPath);
    judged = await judge(name, bytes);
    if (judged.text !== null) await refuseSecrets(name, judged.text);
  } catch (error) {
    rmSync(part.partPath, { force: true });
    throw error;
  }
  const kept = settleKept(dir, part.partPath, part.sha256, storedExtension(judged.kind));
  try {
    const { row, added } = deps.state.write((ctx) =>
      insertTaskAttachment(ctx, taskId, {
        name: placedName(name, judged.kind),
        mediaType: judged.kind,
        size: part.size,
        sha256: part.sha256,
        storedPath: kept.storedPath,
        description: describeAttachment(judged.kind, judged.text),
      }),
    );
    // The same bytes under another extension: no row names this copy, unless it restored the held one.
    if (!added && kept.written && row.storedPath !== kept.storedPath)
      rmSync(kept.storedPath, { force: true });
    return toTaskAttachmentDto(row);
  } catch (error) {
    // No row names a file this call kept; one kept before stays.
    if (kept.written) rmSync(kept.storedPath, { force: true });
    throw error;
  }
}
