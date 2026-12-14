import {
  InboxKind,
  isParkChoice,
  RETRY_NOTE_DETAIL,
  RetryNote,
  type DecisionRecording,
  type InboxAnswer,
  type InboxItemDto,
} from '@10db/contracts';
import { hookPicks, hookReview, PICKS_CHOICES } from './hook-approval';

/** A recommendation preselects only when it names one of the options. */
export function recommended(item: InboxItemDto): string | null {
  return item.options.some((o) => o.label === item.recommendation) ? item.recommendation : null;
}

/**
 * What the note field holds until the builder types in it: the words the card's try-again answer tells the
 * next run while that answer is picked, and nothing for any other.
 */
export function startingNote(item: InboxItemDto, choice: string | null): string {
  const retry = RetryNote.safeParse(item.detail?.[RETRY_NOTE_DETAIL]);
  return retry.success && retry.data.choice === choice ? retry.data.note : '';
}

/**
 * What a card's answer sends: the choice, the note when one was typed, and for a question how it is
 * recorded, so the daemon never guesses from the category. Parking the task is 10db's control over
 * the run, not an answer: nothing is recorded, so nothing is sent.
 */
export function cardAnswer(
  item: InboxItemDto,
  choice: string,
  note: string,
  recording: DecisionRecording | null,
): InboxAnswer {
  const trimmed = note.trim();
  const noted: InboxAnswer = trimmed === '' ? { choice } : { choice, note: trimmed };
  // Allow Selected and Keep Off on a hook card send the hooks left ticked; the daemon acts only on those it
  // asks about, and refuses a Keep Off naming any other.
  const base: InboxAnswer =
    PICKS_CHOICES.has(choice) && hookReview(item) !== null
      ? { ...noted, picks: hookPicks(item) }
      : noted;
  return item.kind === InboxKind.Question && !isParkChoice(choice)
    ? { ...base, record: recording }
    : base;
}
