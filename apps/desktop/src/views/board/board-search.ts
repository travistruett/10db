import type { TaskDto } from '@10db/contracts';

/**
 * Whether a task answers the board's search: its title, the short name its card shows or its ID contains the text,
 * ignoring case, so a
 * pasted short ID (`tsk_01a23259`) finds it as a whole ID does. Blank text matches every task.
 */
export function taskMatchesSearch(
  task: Pick<TaskDto, 'id' | 'title' | 'shortTitle'>,
  search: string,
): boolean {
  const needle = search.trim().toLowerCase();
  if (needle === '') return true;
  return [task.title, task.shortTitle ?? '', task.id].some((text) =>
    text.toLowerCase().includes(needle),
  );
}
