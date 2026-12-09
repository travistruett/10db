import type { TaskId } from '@10db/contracts';

// The tasks whose Preview Try It opened in this window: their picks belong to the Board's drawer, which has
// the notes and a Send, not to a Workbench pass, which has none of them.

const opened = new Set<TaskId>();

export const tryItTasks = {
  add: (taskId: TaskId): void => {
    opened.add(taskId);
  },
  has: (taskId: TaskId): boolean => opened.has(taskId),
  // A task put in a pass is a pass page: its notes belong to the Workbench from then on.
  forget: (taskId: TaskId): void => {
    opened.delete(taskId);
  },
} as const;
