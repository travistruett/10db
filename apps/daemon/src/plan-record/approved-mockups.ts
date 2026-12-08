import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { createHash } from 'node:crypto';
import {
  ConversationFileId,
  TaskAttachmentKind,
  type ApprovedMockup,
  type TaskId,
} from '@10db/contracts';
import {
  getShapeFile,
  insertTaskAttachment,
  listApprovedMockupsOfTask,
  listTaskAttachments,
  type DbReader,
  type ShapeAttachmentRow,
} from '@10db/db';
import { taskFilesDir } from '../conversation';
import type { StateStore } from '../events';

// An approved mock-up reaches its task's lane as HTML in the brief, or, for a picture the builder
// dropped, as one of the task's attached files, which every lane reads at `.10db/attachments/<name>`.

/** Where a lane finds a task's attached files, relative to its copy. */
const LANE_ATTACHMENTS = '.10db/attachments';

/** What the pinned file's description says, which is also how its row is found again. */
const pinnedDescription = (row: Pick<ShapeAttachmentRow, 'id' | 'key'>): string =>
  `Approved mock-up for ${row.key} (${row.id})`;

/** The attachment kind of a stored picture's media type, or null when it is no picture. */
const pictureKindOf = (mediaType: string): TaskAttachmentKind | null =>
  [TaskAttachmentKind.Png, TaskAttachmentKind.Jpeg, TaskAttachmentKind.Webp].find(
    (kind) => kind === mediaType,
  ) ?? null;

/** A picture's name as a lane reads it: safe in a path, its extension agreeing with its bytes. */
const pinnedName = (key: string, storedPath: string): string =>
  `mockup-${key.replace(/[^\w.-]/g, '-')}${extname(storedPath)}`;

/** The mock-ups the builder approved for a task, as its lane's brief and drawer carry them. */
export function approvedMockupsOf(db: DbReader, taskId: TaskId): ApprovedMockup[] {
  const held = listTaskAttachments(db, taskId);
  return listApprovedMockupsOfTask(db, taskId).map((row) => {
    if (row.kind !== 'image') return { id: row.id, key: row.key, html: row.body, image: null };
    const file = getShapeFile(db, ConversationFileId.parse(row.body));
    const placed = held.find((a) => a.description === pinnedDescription(row));
    return {
      id: row.id,
      key: row.key,
      html: '',
      image: {
        shapeId: row.shapeId,
        name: file.name,
        lanePath: placed === undefined ? null : `${LANE_ATTACHMENTS}/${placed.name}`,
      },
    };
  });
}

/**
 * Keeps each approved mock-up picture of the task as one of its attached files (a copy under the task's
 * files directory, so removing it from the task never touches the plan's file). A picture the task already
 * holds, by its bytes, is left. Run before a lane's brief is built.
 */
export function pinApprovedMockupImages(
  deps: { readonly state: StateStore; readonly dataDir: string },
  taskId: TaskId,
): void {
  const approved = listApprovedMockupsOfTask(deps.state.db, taskId).filter(
    (r) => r.kind === 'image',
  );
  for (const row of approved) {
    const file = getShapeFile(deps.state.db, ConversationFileId.parse(row.body));
    const mediaType = pictureKindOf(file.mediaType);
    if (mediaType === null) continue;
    const bytes = readFileSync(file.storedPath);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const dir = taskFilesDir(deps.dataDir, taskId);
    const storedPath = join(dir, `${sha256}${extname(file.storedPath)}`);
    mkdirSync(dir, { recursive: true });
    if (!existsSync(storedPath)) copyFileSync(file.storedPath, storedPath);
    deps.state.write((ctx) =>
      insertTaskAttachment(ctx, taskId, {
        name: pinnedName(row.key, file.storedPath),
        mediaType,
        size: bytes.length,
        sha256,
        storedPath,
        description: pinnedDescription(row),
      }),
    );
  }
}
