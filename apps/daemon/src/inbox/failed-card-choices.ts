import {
  BuilderOwns,
  CARD_BRIEF,
  CARD_OWNS,
  CardBrief,
  type CardDecider,
  type CardDecision,
  decisionDetail,
  isBuilderCard,
  InboxAnswerRefused,
  InboxOption,
  type InboxItemDto,
  type TaskId,
} from '@10db/contracts';
import { endedPrerequisites, findOpenByFoldKey, type DbReader, type Json } from '@10db/db';
import { CardTier, decidedByBuilder, decidedByRule, type StoredTier } from './card-tier';
import { fitSentence } from './card-words';
import { CauseChoice, causeSymptomsOf, withCauseOptions } from './cause-detail';

// Read by name, so a standing is not taken for a card's own literal.
const ASK = CardTier.Ask;
const STATUS = CardTier.Status;

/** The fold key prefix of every failure card. */
export const FAILED_CARD_KEY_PREFIX = 'failed:';
/** A task has one failed card: a later run's failure folds into it. */
export const failedCardKey = (taskId: TaskId): string => `${FAILED_CARD_KEY_PREFIX}${taskId}`;

/** The answers a failed card keeps for the task itself that run it again, whatever their stored label. */
const RERUN_LABELS: ReadonlySet<string> = new Set(['Retry', 'Spend More Attempts']);
/** The answers about the tasks waiting on it. */
const CAUSE_LABELS: ReadonlySet<string> = new Set([
  CauseChoice.RetryDependency,
  CauseChoice.DropDependency,
  CauseChoice.CancelWaiting,
]);

const waitingStarts = (n: number): string =>
  n === 1
    ? 'The waiting task starts once it passes.'
    : `The ${String(n)} waiting tasks start once it passes.`;
/**
 * A failed card's sentence without any count of the tasks that wait on it: the card lists them under their own
 * heading above the answers about them, so the sentence does not say it too.
 */
export function waitingSentence(happened: string): string {
  return fitSentence(happened.replace(WAITING_NOW_START, ''));
}

/** What an earlier attach put at the end of a line, or at the start of the sentence: any count, any number of times. */
const WAITING_LINE_END = /(?:\s*The (?:\d+ )?waiting tasks? starts? once it passes\.)+$/;
const WAITING_NOW_START = /^(?:(?:Tasks are|A task is|\d+ tasks are) waiting on it\. )+/;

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
    : 'Nothing more runs for the task until you start it again from the Board.';
}

/**
 * Whether a failed card asks: only while it has an answer to give. A failure with none (a task in no batch whose
 * session stopped with an error, say) is a status in Activity and the Report, and the task's drawer starts it
 * again; a task that comes to wait on it gives it the waiting tasks' answers, which make it the builder's.
 */
export function failedCardStanding(asks: boolean): {
  readonly tier: StoredTier;
  readonly decision: CardDecision;
} {
  return {
    tier: asks ? ASK : STATUS,
    decision: asks ? decidedByBuilder(BuilderOwns.OutOfMoves) : decidedByRule(),
  };
}

/**
 * A stored failed card's answers, detail and standing for what is attached to it now (`failedCardChoices`, then
 * `failedCardStanding`), and whether that made it the builder's: a status a waiting task turned into an ask.
 */
export function failedCardRewrite(
  card: Pick<InboxItemDto, 'options' | 'detail'>,
  detail: Readonly<Record<string, Json>>,
): {
  readonly options: InboxOption[];
  readonly detail: Record<string, Json>;
  readonly tier: StoredTier;
  readonly decider: CardDecider;
  readonly nowAsks: boolean;
} {
  const chosen = failedCardChoices(card.options, detail);
  const { tier, decision } = failedCardStanding(chosen.options.length > 0);
  // A status names no owner, so the owner an ask stored goes with it.
  const rest = Object.fromEntries(
    Object.entries(chosen.detail).filter(([key]) => key !== CARD_OWNS),
  );
  return {
    options: chosen.options,
    detail: { ...rest, ...decisionDetail(decision) },
    tier,
    decider: decision.decider,
    nowAsks: tier === ASK && !isBuilderCard(card),
  };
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
  const waiting = causeSymptomsOf(detail)?.keys.length ?? 0;
  const waitedOn = waiting > 0;
  const offered = withCauseOptions(options, detail);
  // The detail is JSON read back from the database: a boundary, so parse it.
  const later = offered.find((o) => o.label === LATER_CHOICE) ?? InboxOption.safeParse(held).data;
  // The task's own answers come first and the answers about the waiting tasks after them. The line on the answer
  // that runs the task again is worked out from the tasks that wait now, each time: it says nothing when none do.
  const kept = offered.filter((o) => o.label !== LATER_CHOICE);
  const isCause = (o: InboxOption): boolean => CAUSE_LABELS.has(o.label);
  const others = [...kept.filter((o) => !isCause(o)), ...kept.filter(isCause)].map((o) =>
    RERUN_LABELS.has(o.label)
      ? {
          ...o,
          description: `${o.description.replace(WAITING_LINE_END, '')}${waitedOn ? ` ${waitingStarts(waiting)}` : ''}`,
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
        : {
            [CARD_BRIEF]: {
              ...brief,
              happened: waitingSentence(brief.happened),
              ifLeft: failedCardIfLeft(waitedOn, answers.length > 0),
            },
          }),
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
