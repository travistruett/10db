import { z } from 'zod';
import { GoalId, ProjectId, QaChecklistItemId, TaskId } from './ids';

/** One step the builder can try once a finished task is in their hands, listed per goal or per project. */
export const QaChecklistItemDto = z.strictObject({
  id: QaChecklistItemId,
  projectId: ProjectId,
  /** Null for a task outside any goal, or one whose goal was removed. */
  goalId: GoalId.nullable(),
  taskId: TaskId,
  taskTitle: z.string(),
  step: z.string().min(1).max(2000),
  addedAt: z.iso.datetime(),
  /** When the builder ticked it; null while it is open. */
  doneAt: z.iso.datetime().nullable(),
});
export type QaChecklistItemDto = z.infer<typeof QaChecklistItemDto>;

/** Which list to read: a goal's, or the project's own steps outside any goal when no goal is named. */
export const QaChecklistQuery = z.strictObject({ goalId: GoalId.optional() });
export type QaChecklistQuery = z.infer<typeof QaChecklistQuery>;

/** Ticks a step, or opens it again. */
export const QaChecklistItemPatch = z.strictObject({ done: z.boolean() });
export type QaChecklistItemPatch = z.infer<typeof QaChecklistItemPatch>;
