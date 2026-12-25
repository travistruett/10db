import { z } from 'zod';
import { TaskId } from './ids';

/** `POST /projects/:projectId/placement`: `dryRun` answers what would move and writes nothing. */
export const PlacementMoveRequest = z.object({ dryRun: z.boolean().optional() });
export type PlacementMoveRequest = z.infer<typeof PlacementMoveRequest>;

/**
 * What Move Open Tasks moved to the project's Where Tasks Work, and the open tasks that stayed with
 * the reason each one stayed. A task already where the project's tasks work is in neither list.
 */
export const OpenTaskMove = z.object({
  /** Set by a dry run: `moved` is what would move, and nothing was written. */
  dryRun: z.literal(true).optional(),
  moved: z.array(TaskId),
  stayed: z.array(z.object({ taskId: TaskId, reason: z.string() })),
});
export type OpenTaskMove = z.infer<typeof OpenTaskMove>;
