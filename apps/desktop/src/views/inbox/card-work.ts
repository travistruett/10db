import type { InboxItemDto, TaskId } from '@10db/contracts';

/** The task or work a card is about, for its source line and its row. */
export interface CardWork {
  /** The task the title opens, when the card names one; null for a batch of tasks. */
  readonly taskId: TaskId | null;
  /** The task's title, with "and N more" when the card names several; a batch's title; null when unknown. */
  readonly title: string | null;
}

/** What a card is about, as the daemon read it with the list; nothing is fetched per card. */
export function cardWorkOf(item: Pick<InboxItemDto, 'work'>): CardWork {
  const { work } = item;
  if (work === null) return { taskId: null, title: null };
  return {
    taskId: work.taskId,
    title: work.more > 0 ? `${work.title} and ${String(work.more)} more` : work.title,
  };
}
