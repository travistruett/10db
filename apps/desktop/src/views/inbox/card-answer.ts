import {
  BuilderOwns,
  builderOwnsOf,
  clipText,
  InboxKind,
  isParkChoice,
  RETRY_NOTE_DETAIL,
  RetryNote,
  type DecisionRecording,
  type InboxAnswer,
  type InboxItemDto,
} from '@10db/contracts';
import { hookPicks, hookReview, PICKS_CHOICES } from './hook-approval';

/**
 * The answer a card starts on: the one 10db recommends, unless it can't be taken back. On a one-way door every
 * answer counts as one unless it says it can be undone, so the builder always picks there.
 */
export function recommended(item: InboxItemDto): string | null {
  const option = item.options.find((o) => o.label === item.recommendation);
  if (option === undefined || option.undo === 'no') return null;
  return builderOwnsOf(item) === BuilderOwns.OneWayDoor && option.undo !== 'yes'
    ? null
    : option.label;
}

/** The longest note an answer carries. */
const NOTE_MAX_LENGTH = 4000;

/** What 10db tells the next run itself when the card's try-again answer is picked; nothing for any other. */
export function startingNote(item: InboxItemDto, choice: string | null): string {
  const retry = RetryNote.safeParse(item.detail?.[RETRY_NOTE_DETAIL]);
  return retry.success && retry.data.choice === choice ? retry.data.note : '';
}

/**
 * What a card's answer sends: the choice, 10db's note for the next run with the builder's after it, and for a
 * question how it is recorded, so the daemon never guesses from the category. Parking the task is 10db's control over
 * the run, not an answer: nothing is recorded, so nothing is sent.
 */
export function cardAnswer(
  item: InboxItemDto,
  choice: string,
  note: string,
  recording: DecisionRecording | null,
): InboxAnswer {
  const own = note.trim();
  // 10db's words go first and whole, so the daemon tells the builder's apart; only they give up room.
  const room = NOTE_MAX_LENGTH - own.length - 2;
  const given = room > 0 ? clipText(startingNote(item, choice), room) : '';
  const sent = [given, own].filter((part) => part !== '').join('\n\n');
  const noted: InboxAnswer = sent === '' ? { choice } : { choice, note: sent };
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
