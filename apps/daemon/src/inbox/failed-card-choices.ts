import {
  CARD_BRIEF,
  CardBrief,
  InboxAnswerRefused,
  InboxOption,
  type InboxItemDto,
  type TaskId,
} from '@10db/contracts';
import { endedPrerequisites, findOpenByFoldKey, type DbReader, type Json } from '@10db/db';
import { causeSymptomsOf, withCauseOptions } from './cause-detail';

/** The fold key prefix of every failure card. */
export const FAILED_CARD_KEY_PREFIX = 'failed:';
/** A task has one failed card: a later run's failure folds into it. */
export const failedCardKey = (taskId: TaskId): string => `${FAILED_CARD_KEY_PREFIX}${taskId}`;

/** The answer that closes a failed task's card and leaves the work for the task's drawer. */
export const LATER_CHOICE = 'Later';
/** The detail key keeping a failed card's Later while tasks wait on it. */
const HELD_LATER = 'heldLater';

/** What a failed card says of being left: the safe default, which is that nothing moves. */
export function failedCardIfLeft(waitedOn: boolean, hasAnswers: boolean): string {
  if (waitedOn)
    return "Nothing runs until you answer. The waiting tasks stay paused, and this task's work stays in its drawer.";
  return hasAnswers
    ? 'Stays here, and the task goes no further, until you answer.'
    : 'Stays here until you dismiss it; nothing more runs for the task meanwhile.';
}

/**
 * A failed card's answers and detail for what is attached to it now. While tasks wait on it, Later is held
 * back: closing the card would only bring the same decision back on a card of its own.
 */
export function failedCardChoices(
  options: readonly InboxOption[],
  detail: Readonly<Record<string, Json>>,
): { options: InboxOption[]; detail: Record<string, Json> } {
  const { [HELD_LATER]: held, ...rest } = detail;
  const waitedOn = causeSymptomsOf(detail) !== null;
  const offered = withCauseOptions(options, detail);
  // The detail is JSON read back from the database: a boundary, so parse it.
  const later = offered.find((o) => o.label === LATER_CHOICE) ?? InboxOption.safeParse(held).data;
  // Retry Dependency would run the same task again, so only Try Again shows, and its line says who else starts.
  const others = offered
    .filter((o) => o.label !== LATER_CHOICE)
    .map((o) =>
      waitedOn && o.label === 'Retry'
        ? {
            ...o,
            description: `${o.description.replace(/\.$/, '')}. The waiting tasks start once it passes.`,
          }
        : o,
    );
  const answers = waitedOn || later === undefined ? others : [...others, later];
  const brief = CardBrief.safeParse(rest[CARD_BRIEF]).data;
  return {
    options: answers,
    detail: {
      ...rest,
      ...(waitedOn && later !== undefined
        ? { [HELD_LATER]: { label: later.label, description: later.description } }
        : {}),
      ...(brief === undefined
        ? {}
        : { [CARD_BRIEF]: { ...brief, ifLeft: failedCardIfLeft(waitedOn, answers.length > 0) } }),
    },
  };
}

/**
 * Refuses Later on a failed card other tasks wait on, read from the store: a screen can still offer it from
 * before the card took the wait. Any other card's Later passes.
 */
export function refuseLaterWhileWaitedOn(db: DbReader, card: InboxItemDto): void {
  const waitedOn = endedPrerequisites(db, card.projectId).some((ended) => {
    if (ended.ended !== 'failed') return false;
    const key = failedCardKey(ended.prerequisite.id);
    const failed = findOpenByFoldKey(db, card.projectId, key);
    // A card that does not speak for the failed run is not where its waiters are asked about.
    return failed?.id === card.id && card.targets.some((t) => t.workstreamId === ended.failedRunId);
  });
  if (waitedOn)
    throw new InboxAnswerRefused(
      'A task is waiting for this one, so the card stays open until you choose what happens. Nothing runs meanwhile.',
    );
}
