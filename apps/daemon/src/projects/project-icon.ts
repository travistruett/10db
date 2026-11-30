import {
  InvalidError,
  PROJECT_ICON_MAX_BYTES,
  PROJECT_ICON_REFUSAL,
  ShapeFileKind,
  TaskPictureKind,
} from '@10db/contracts';
import { readImageHeader, readImageSize } from '../conversation';

export interface CheckedIcon {
  readonly mediaType: TaskPictureKind;
  readonly bytes: Uint8Array;
}

/**
 * What an uploaded icon really is, from its bytes alone: the name and the content type the window sent
 * are not trusted. Throws InvalidError saying what is allowed for anything but a whole PNG, JPEG or WebP
 * within the cap.
 */
export function checkProjectIcon(bytes: Uint8Array): CheckedIcon {
  if (bytes.length === 0 || bytes.length > PROJECT_ICON_MAX_BYTES)
    throw new InvalidError(PROJECT_ICON_REFUSAL);
  const header = readImageHeader(bytes);
  // A whole PNG or JPEG has a header; a whole WebP has only a size.
  const kind = header?.mediaType ?? (readImageSize(bytes) === null ? null : ShapeFileKind.Webp);
  const mediaType = TaskPictureKind.safeParse(kind);
  if (!mediaType.success) throw new InvalidError(PROJECT_ICON_REFUSAL);
  return { mediaType: mediaType.data, bytes };
}
