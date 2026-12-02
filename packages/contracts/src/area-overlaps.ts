import { z } from 'zod';

/** How many of an area's matching files belong to one earlier area, which comes first in the list. */
export const AreaOverlap = z.strictObject({
  earlier: z.string(),
  files: z.number().int().positive(),
});
export type AreaOverlap = z.infer<typeof AreaOverlap>;

/**
 * `GET /projects/:projectId/area-overlaps`: for each area that matches files an earlier area owns, which
 * area and how many of the tracked files. Read from `git ls-files` when asked, never stored.
 */
export const AreaOverlapsDto = z.strictObject({
  areas: z.array(z.strictObject({ name: z.string(), overlaps: z.array(AreaOverlap) })),
});
export type AreaOverlapsDto = z.infer<typeof AreaOverlapsDto>;
