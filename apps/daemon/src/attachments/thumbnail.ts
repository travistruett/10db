import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  NotFoundError,
  THUMBNAIL_KINDS,
  type TaskAttachmentId,
  type TaskId,
} from '@10db/contracts';
import { getTaskAttachment, type DbReader } from '@10db/db';

// A small PNG of a picture or of a PDF's first page, for the file's chip. It is made once, by macOS's own
// `sips`, the first time it is asked for, and kept beside the files by the file's hash, so a file kept
// once has one thumbnail however many times it is shown.

/** The thumbnail's longest side, in pixels: a 32 px chip at three times the density. */
const THUMBNAIL_PIXELS = 96;
const SIPS = '/usr/bin/sips';
const SIPS_TIMEOUT_MS = 20_000;

/** Makes a PNG of `from` at `to`, no side longer than `pixels`; rejects when it can't. */
export type MakeThumbnail = (from: string, to: string, pixels: number) => Promise<void>;

const sipsThumbnail: MakeThumbnail = (from, to, pixels) =>
  new Promise((resolve, reject) => {
    execFile(
      SIPS,
      ['-s', 'format', 'png', '-Z', String(pixels), from, '--out', to],
      { timeout: SIPS_TIMEOUT_MS },
      (error) => {
        if (error === null) resolve();
        else reject(error instanceof Error ? error : new Error('sips failed'));
      },
    );
  });

/** Where the thumbnail of the file kept at `storedPath` is kept. */
export const thumbnailPath = (storedPath: string, sha256: string): string =>
  join(dirname(storedPath), 'thumbnails', `${sha256}.png`);

/**
 * The thumbnail's PNG bytes, made on the first ask. NotFoundError for a file of a kind that has none, or
 * one no thumbnail could be made of (its chip then shows the kind's icon).
 */
export async function attachmentThumbnail(
  db: DbReader,
  taskId: TaskId,
  id: TaskAttachmentId,
  make: MakeThumbnail = sipsThumbnail,
): Promise<Uint8Array<ArrayBuffer>> {
  const row = getTaskAttachment(db, taskId, id);
  if (!THUMBNAIL_KINDS.has(row.mediaType)) throw new NotFoundError('thumbnail', id);
  const kept = thumbnailPath(row.storedPath, row.sha256);
  if (!existsSync(kept)) {
    mkdirSync(dirname(kept), { recursive: true });
    // A name of its own: two first asks would otherwise make one file and one would find it gone.
    const making = `${kept}.${randomUUID()}.part.png`;
    try {
      await make(row.storedPath, making, THUMBNAIL_PIXELS);
      renameSync(making, kept);
    } catch {
      throw new NotFoundError('thumbnail', id);
    } finally {
      rmSync(making, { force: true });
    }
  }
  return new Uint8Array(readFileSync(kept));
}
