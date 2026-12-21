import type { InboxItemDto } from '@10db/contracts';
import { z } from 'zod';

/** The detail key of the tasks waiting on a card (`CAUSE_SYMPTOMS` in the daemon's `inbox/cause-detail.ts`). */
const CAUSE_SYMPTOMS_DETAIL = 'causeSymptoms';
const Symptoms = z.object({
  keys: z.array(z.string()),
  lines: z.array(z.object({ line: z.string() })),
});

/** The stored answers that act on the tasks waiting on a card. */
export const WAITING_TASK_ANSWERS: ReadonlySet<string> = new Set([
  'Retry Dependency',
  'Drop Dependency',
  'Cancel Waiting Tasks',
]);

/** The words of those answers on a card that lists waiting tasks, as the builder reads them. */
export const WAITING_TASK_WORDS: Readonly<Record<string, string>> = {
  'Retry Dependency': 'Run the Failed Task Again',
  'Drop Dependency': 'Let the Waiting Tasks Go On',
  'Cancel Waiting Tasks': 'Cancel the Waiting Tasks',
};

/** How many titles of waiting tasks the card lists before "and N more". */
const LISTED_TITLES = 5;

/**
 * The tasks waiting on a card: a heading that counts them and the titles under it, one a line. Null when the card
 * lists none. The detail is JSON read back from the daemon: a boundary, so it is parsed.
 */
export function waitingTasksOf(
  item: Pick<InboxItemDto, 'detail'>,
): { readonly heading: string; readonly titles: string[]; readonly more: number } | null {
  const parsed = Symptoms.safeParse(item.detail?.[CAUSE_SYMPTOMS_DETAIL]);
  if (!parsed.success || parsed.data.keys.length === 0) return null;
  const count = parsed.data.keys.length;
  const titles = parsed.data.lines.slice(0, LISTED_TITLES).map((l) => l.line);
  return {
    heading: `${count === 1 ? '1 task is' : `${String(count)} tasks are`} waiting on it`,
    titles,
    more: Math.max(0, count - titles.length),
  };
}
