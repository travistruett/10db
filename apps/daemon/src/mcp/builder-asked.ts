import { InvalidError, TaskMessageAuthor, TaskMessageKind, type TaskId } from '@10db/contracts';
import { answeredCardsForTask, listTaskThreadRows, type DbReader } from '@10db/db';

const plain = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * Whether the builder asked for the task a lane is filing: the words it quotes stand in one of the builder's
 * messages or answers on the lane's own task. False when it quotes none; words found nowhere are refused, so a lane
 * can't file past the harm rule on its own say.
 */
export function builderAskedFor(db: DbReader, taskId: TaskId, quote: string | undefined): boolean {
  if (quote === undefined) return false;
  const said = [
    ...listTaskThreadRows(db, taskId)
      .filter((m) => m.author === TaskMessageAuthor.Builder && m.kind === TaskMessageKind.Message)
      .map((m) => m.body),
    ...answeredCardsForTask(db, taskId).flatMap((card) => [card.choice, card.note ?? '']),
  ];
  if (said.some((text) => plain(text).includes(plain(quote)))) return true;
  throw new InvalidError(
    '`builderAsked` holds words the builder never wrote on this task. Quote their message or answer exactly, or leave it out and name the harm.',
  );
}
