import { z } from 'zod';

/**
 * Settings › General: the folder outside the checkout where a project keeps its plans and notes, which a
 * session without Full access may write. Null when the project names none.
 */
export const NotesFolderDto = z.object({
  path: z.string().trim().min(1).max(1000).nullable(),
});
export type NotesFolderDto = z.infer<typeof NotesFolderDto>;
