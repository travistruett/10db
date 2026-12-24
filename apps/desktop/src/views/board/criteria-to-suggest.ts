import type { TaskId } from '@10db/contracts';

/** What asks a task's chat for acceptance criteria, pressed in the Brief or sent for a task made with none. */
export const SUGGEST_CRITERIA = 'Suggest acceptance criteria';

const made = new Set<TaskId>();

/** The tasks made in this window with no acceptance criteria: each one's drawer asks for some as it first opens. */
export const criteriaToSuggest = {
  add: (taskId: TaskId): void => {
    made.add(taskId);
  },
  /** Whether the task is one of them, once. */
  take: (taskId: TaskId): boolean => made.delete(taskId),
} as const;
