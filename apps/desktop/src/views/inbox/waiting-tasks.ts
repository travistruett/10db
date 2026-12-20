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

/**
 * The small heading over the answers about waiting tasks: how many wait and the first names. Null when the card
 * lists none. The detail is JSON read back from the daemon: a boundary, so it is parsed.
 */
export function waitingTasksHeading(item: Pick<InboxItemDto, 'detail'>): string | null {
  const parsed = Symptoms.safeParse(item.detail?.[CAUSE_SYMPTOMS_DETAIL]);
  if (!parsed.success || parsed.data.keys.length === 0) return null;
  const count = parsed.data.keys.length;
  const names = parsed.data.lines.slice(0, 3).map((l) => l.line);
  const more = count - names.length;
  const named =
    names.length === 0 ? '' : `: ${names.join(', ')}${more > 0 ? ` and ${String(more)} more` : ''}`;
  return `${count === 1 ? '1 task is' : `${String(count)} tasks are`} waiting on it${named}`;
}
