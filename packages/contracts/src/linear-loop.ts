import { z } from 'zod';
import type { ProjectId } from './ids';

/** The Linear project a 10db project runs to done, stored as an app setting under `linearLoopKey`. */
export const LinearLoop = z.strictObject({
  linearProjectId: z.string().min(1).max(200),
  name: z.string().min(1).max(200),
});
export type LinearLoop = z.infer<typeof LinearLoop>;

export const linearLoopKey = (projectId: ProjectId): string => `linear-loop.${projectId}`;
