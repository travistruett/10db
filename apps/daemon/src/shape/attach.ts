import { readFileSync } from 'node:fs';
import {
  InvalidError,
  NotFoundError,
  ShapeAttachment,
  isShapePictureType,
  ShapeMessageAuthor,
  ShapeMessageKind,
  ShapeProposalBody,
  ShapeProposalKind,
  type FigmaAction,
  type FigmaLinkDto,
  type ShapeAttachmentId,
  type ShapeAttachTarget,
  type ShapeAttachmentDto,
  type ShapeId,
} from '@10db/contracts';
import {
  insertShapeAttachment,
  getShape,
  listShapeFiles,
  insertShapeMessage,
  listShapeAttachments,
  listShapeLinks,
  listShapeProposals,
  type DbReader,
  type ShapeAttachmentRow,
  type WriteContext,
} from '@10db/db';
import { fileOf, frameOf } from './figma';

// Shape spec §10.3. The session attaches a Mermaid diagram, a chart or an HTML mockup to a proposed
// task or goal, or to one this conversation converted. The schema already refused a chart that names a
// URL; the screen renders every attachment inert.

/** Every key a proposal row answers to: its own, and a goal's tasks' keys. */
function proposalKeys(db: DbReader, shapeId: ShapeId): Set<string> {
  const keys = new Set<string>();
  for (const row of listShapeProposals(db, shapeId)) {
    keys.add(row.key);
    if (row.kind === ShapeProposalKind.Goal)
      for (const task of ShapeProposalBody.goal.parse(row.body).tasks) keys.add(task.key);
  }
  return keys;
}

/** The text a row stores for an attachment: its source, HTML, spec as JSON, or the dropped file's id. */
function bodyOf(attachment: ShapeAttachment): string {
  switch (attachment.kind) {
    case 'mermaid':
      return attachment.source;
    case 'mockup':
      return attachment.html;
    case 'image':
      return attachment.fileId;
    case 'chart':
      return JSON.stringify(attachment.spec);
  }
}

export function attach(
  ctx: WriteContext,
  shapeId: ShapeId,
  input: { readonly target: ShapeAttachTarget; readonly attachment: ShapeAttachment },
): { readonly attached: true } {
  const { target, attachment } = input;
  let key: string;
  let goalId = null;
  let taskId = null;
  if ('key' in target) {
    if (!proposalKeys(ctx.tx, shapeId).has(target.key))
      throw new InvalidError(`There is no task or goal with the key ${target.key} in the plan`);
    key = target.key;
  } else {
    const links = listShapeLinks(ctx.tx, shapeId);
    const id = 'goalId' in target ? target.goalId : target.taskId;
    if (!links.some((l) => l.goalId === id || l.taskId === id))
      throw new InvalidError(`${id} did not come from this conversation`);
    key = id;
    if ('goalId' in target) goalId = target.goalId;
    else taskId = target.taskId;
  }
  if (attachment.kind === 'image') {
    const { fileId } = attachment;
    const file = listShapeFiles(ctx.tx, shapeId).find((f) => f.id === fileId);
    if (file === undefined)
      throw new InvalidError(`${fileId} is not a file dropped into this plan`);
    if (!isShapePictureType(file.mediaType))
      throw new InvalidError(
        `${file.name} is not a PNG, JPEG or WebP picture, so it is no mock-up`,
      );
  }
  const body = bodyOf(attachment);
  insertShapeAttachment(ctx, { shapeId, kind: attachment.kind, key, body, goalId, taskId });
  insertShapeMessage(ctx, shapeId, {
    author: ShapeMessageAuthor.Claude,
    kind: ShapeMessageKind.Tool,
    body: `attach · ${attachment.kind} · ${key}`,
  });
  return { attached: true };
}

/** The attachment a stored row holds; null for a spec, an eval, or a body that no longer parses. */
function attachmentOf(kind: string, body: string): ShapeAttachment | null {
  let candidate: unknown;
  if (kind === 'mermaid') candidate = { kind, source: body };
  else if (kind === 'mockup') candidate = { kind, html: body };
  else if (kind === 'image') candidate = { kind, fileId: body };
  else if (kind === 'chart') {
    try {
      candidate = { kind, spec: JSON.parse(body) as unknown };
    } catch {
      return null;
    }
  } else return null;
  const parsed = ShapeAttachment.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

/** What a mock-up shows of Figma: its frame link, and the press not carried out yet. */
function figmaOf(
  db: DbReader,
  row: ShapeAttachmentRow,
  pending: (id: ShapeAttachmentId) => FigmaAction | null,
  fileStored: boolean,
): FigmaLinkDto | null {
  if (row.kind !== 'mockup') return null;
  return { fileUrl: frameOf(db, row.id)?.fileUrl ?? null, pending: pending(row.id), fileStored };
}

/** The view's attachments: diagrams, charts and mockups, oldest first. */
export function attachmentsOf(
  db: DbReader,
  shapeId: ShapeId,
  pending: (id: ShapeAttachmentId) => FigmaAction | null = () => null,
): ShapeAttachmentDto[] {
  const fileStored = fileOf(db, getShape(db, shapeId).projectId) !== null;
  return listShapeAttachments(db, shapeId).flatMap((row) => {
    const attachment = attachmentOf(row.kind, row.body);
    return attachment === null
      ? []
      : [
          {
            id: row.id,
            key: row.key,
            goalId: row.goalId,
            taskId: row.taskId,
            attachment,
            approved: row.approvedAt !== null,
            figma: figmaOf(db, row, pending, fileStored),
          },
        ];
  });
}

/** The picture a mock-up image shows: its file's bytes and type. NotFoundError for a row that is no image of the plan, or whose file is gone. */
export function mockupImage(
  db: DbReader,
  shapeId: ShapeId,
  attachmentId: ShapeAttachmentId,
): { readonly bytes: Uint8Array<ArrayBuffer>; readonly mediaType: string } {
  const row = listShapeAttachments(db, shapeId).find((a) => a.id === attachmentId);
  if (row?.kind !== 'image') throw new NotFoundError('mock-up picture', attachmentId);
  const file = listShapeFiles(db, shapeId).find((f) => f.id === row.body);
  if (file === undefined || !isShapePictureType(file.mediaType))
    throw new NotFoundError('mock-up picture', attachmentId);
  try {
    return { bytes: readFileSync(file.storedPath), mediaType: file.mediaType };
  } catch {
    // A file removed from the data directory by hand is gone, not a fault of the daemon.
    throw new NotFoundError('mock-up picture', attachmentId);
  }
}
