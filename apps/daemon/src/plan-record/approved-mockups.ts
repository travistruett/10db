import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { extname, join } from 'node:path';
import { createHash } from 'node:crypto';
import {
  ConversationFileId,
  TaskAttachmentKind,
  type ApprovedMockup,
  type TaskId,
} from '@10db/contracts';
import {
  deleteTaskAttachment,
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

/** The whole shape of a pinned copy's description, so a builder's own file whose text starts the same is never taken. */
const PINNED_DESCRIPTION = /^Approved mock-up for \S+ \([^()\s]+\)$/;

/** Whether a task file is a picture this module pinned: a picture, named and described as `pinnedName` and `pinnedDescription` make it. */
const isPinnedCopy = (a: {
  readonly mediaType: string;
  readonly name: string;
  readonly description: string;
}): boolean =>
  pictureKindOf(a.mediaType) !== null &&
  a.name.startsWith('mockup-') &&
  PINNED_DESCRIPTION.test(a.description);

const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** The hash of a plan's stored picture, or null when its file can no longer be read. */
function shaOfFile(path: string): string | null {
  try {
    return sha256Of(readFileSync(path));
  } catch {
    return null;
  }
}

/** The mock-ups the builder approved for a task, as its lane's brief and drawer carry them. */
export function approvedMockupsOf(db: DbReader, taskId: TaskId): ApprovedMockup[] {
  const held = listTaskAttachments(db, taskId);
  return listApprovedMockupsOfTask(db, taskId).map((row) => {
    if (row.kind !== 'image') return { id: row.id, key: row.key, html: row.body, image: null };
    const file = getShapeFile(db, ConversationFileId.parse(row.body));
    // The task holds a picture once per hash, so the row may be one the builder attached under its own words.
    const sha = shaOfFile(file.storedPath);
    const placed = sha === null ? undefined : held.find((a) => a.sha256 === sha);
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
 * The lane's own paths for the pictures among `mockups`, from what placing the task's files actually did:
 * a copy that already held another file's name is placed under the next free one, and a file that could
 * not be placed has no path.
 */
export function withPlacedPaths(
  mockups: readonly ApprovedMockup[],
  held: readonly { readonly name: string; readonly size: number; readonly description: string }[],
  placed: readonly { readonly path: string; readonly size: number; readonly description: string }[],
): ApprovedMockup[] {
  return mockups.map((m) => {
    if (m.image?.lanePath == null) return m;
    const row = held.find((h) => `${LANE_ATTACHMENTS}/${h.name}` === m.image?.lanePath);
    const there =
      row === undefined
        ? undefined
        : placed.find((p) => p.description === row.description && p.size === row.size);
    return { ...m, image: { ...m.image, lanePath: there?.path ?? null } };
  });
}

/**
 * Keeps each approved mock-up picture of the task as one of its attached files (a copy under the task's
 * files directory, so removing it from the task never touches the plan's file), and takes off the copies
 * of mock-ups no longer approved, so a lane never sees two design targets. A picture the task already
 * holds, by its bytes, is left. Run before a lane's brief is built; one picture failing is reported to
 * `onError` and does not stop the rest.
 */
export function pinApprovedMockupImages(
  deps: { readonly state: StateStore; readonly dataDir: string },
  taskId: TaskId,
  onError: (error: unknown) => void = () => undefined,
): void {
  const approved = listApprovedMockupsOfTask(deps.state.db, taskId).filter(
    (r) => r.kind === 'image',
  );
  const current = new Set(approved.map(pinnedDescription));
  for (const stale of listTaskAttachments(deps.state.db, taskId)) {
    if (!isPinnedCopy(stale) || current.has(stale.description)) continue;
    try {
      const { stillKept } = deps.state.write((ctx) => deleteTaskAttachment(ctx, taskId, stale.id));
      if (!stillKept) rmSync(stale.storedPath, { force: true });
    } catch (error) {
      onError(error);
    }
  }
  for (const row of approved) {
    try {
      const file = getShapeFile(deps.state.db, ConversationFileId.parse(row.body));
      const mediaType = pictureKindOf(file.mediaType);
      if (mediaType === null) continue;
      const bytes = readFileSync(file.storedPath);
      const sha256 = sha256Of(bytes);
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
    } catch (error) {
      onError(error);
    }
  }
}
