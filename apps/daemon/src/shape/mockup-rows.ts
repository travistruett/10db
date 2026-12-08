import { readFileSync } from 'node:fs';
import { isShapePictureType, type ShapeId } from '@10db/contracts';
import {
  listShapeFiles,
  MOCKUP_KINDS,
  type DbReader,
  type ShapeAttachmentRow,
  type ShapeFileRow,
} from '@10db/db';

// A mock-up is one of two kinds of attachment row: `mockup`, whose body is HTML the session drew, or
// `image`, whose body is the id of a picture the builder dropped into the plan.

export const isMockupRow = (row: Pick<ShapeAttachmentRow, 'kind'>): boolean =>
  MOCKUP_KINDS.some((kind) => kind === row.kind);

/** An `image` row's picture, as its file and bytes; null for any other row, or a picture that is gone. */
export function pictureOf(
  db: DbReader,
  shapeId: ShapeId,
  row: Pick<ShapeAttachmentRow, 'kind' | 'body'>,
): { readonly file: ShapeFileRow; readonly bytes: Uint8Array<ArrayBuffer> } | null {
  if (row.kind !== 'image') return null;
  const file = listShapeFiles(db, shapeId).find((f) => f.id === row.body);
  if (file === undefined || !isShapePictureType(file.mediaType)) return null;
  try {
    return { file, bytes: readFileSync(file.storedPath) };
  } catch {
    // A file removed from the data directory by hand is gone, not a fault of the daemon.
    return null;
  }
}
