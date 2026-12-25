import { CHAT_DEFAULT_TITLE, type TaskId, type TaskSessionDto } from '@10db/contracts';
import { chatThatMadeTask, getTask, type DbReader } from '@10db/db';

// Sessions UI §14: what a task's tab reads of the task: its title and what it came from.

/**
 * The task's title and the chat Do It made it from (read from the chat's filed tasks, so a later Do It from the
 * same chat doesn't lose it).
 */
export function taskSession(db: DbReader, taskId: TaskId): TaskSessionDto {
  const task = getTask(db, taskId);
  const chat = chatThatMadeTask(db, taskId);
  return {
    taskId,
    title: task.title,
    fromChat:
      chat === undefined ? null : { chatId: chat.id, title: chat.title ?? CHAT_DEFAULT_TITLE },
  };
}
