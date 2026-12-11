import { TaskId } from '@10db/contracts';
import { z } from 'zod';

// The tasks whose Preview Try It opened in this window: their picks belong to the Board's drawer, which has
// the notes and a Send, not to a Workbench pass, which has none of them. Kept in the window's session storage,
// since a Preview outlives a webview reload.

const TRY_IT_KEY = 'tendb.board.tryItTasks';
const Opened = z.array(TaskId);

function read(): readonly TaskId[] {
  try {
    const parsed = Opened.safeParse(JSON.parse(sessionStorage.getItem(TRY_IT_KEY) ?? '[]'));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

const write = (tasks: readonly TaskId[]): void => {
  sessionStorage.setItem(TRY_IT_KEY, JSON.stringify(tasks));
};

export const tryItTasks = {
  add: (taskId: TaskId): void => {
    write([...read().filter((one) => one !== taskId), taskId]);
  },
  has: (taskId: TaskId): boolean => read().includes(taskId),
  // A task put in a pass is a pass page: its notes belong to the Workbench from then on.
  forget: (taskId: TaskId): void => {
    write(read().filter((one) => one !== taskId));
  },
} as const;
