import { z } from 'zod';
import { ChatId, TaskId } from './ids';

// Sessions UI §14: what a task's tab reads of the task: its title and what it came from.

export const TaskSessionDto = z.object({
  taskId: TaskId,
  title: z.string(),
  /** The title of the chat Do It made the task from, when it did. */
  fromChat: z.object({ chatId: ChatId, title: z.string() }).nullable(),
});
export type TaskSessionDto = z.infer<typeof TaskSessionDto>;
