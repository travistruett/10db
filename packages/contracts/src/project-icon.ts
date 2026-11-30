import { z } from 'zod';
import { TaskPictureKind } from './task-thread';

/**
 * A project's own icon, shown in its tile in place of the initials. The daemon keeps the bytes under a
 * name that is their sha256, so the sha also keys the window's cache; the kind comes from the bytes.
 */
export const ProjectIcon = z.object({
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  mediaType: TaskPictureKind,
});
export type ProjectIcon = z.infer<typeof ProjectIcon>;

/** An icon is small: a tile is at most a few dozen pixels, so a larger file buys nothing. */
export const PROJECT_ICON_MAX_BYTES = 256 * 1024;
/** No SVG: it can carry script. */
export const PROJECT_ICON_KINDS: readonly TaskPictureKind[] = TaskPictureKind.options;
/** What the window and the daemon both say when a file is refused as an icon. */
export const PROJECT_ICON_REFUSAL = 'Pick a PNG, JPEG or WebP under 256 KB';
