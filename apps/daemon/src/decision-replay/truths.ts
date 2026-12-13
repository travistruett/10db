import {
  Answerer,
  InboxState,
  isBuildersAnswer,
  JudgeDecision,
  JudgeOutcome,
  type ReplayDecision,
  type InboxItemDto,
  type InboxItemId,
} from '@10db/contracts';
import { getInboxItem, listReplayableCalls, type DbReader, type ReplayableCall } from '@10db/db';
import { inputKeptSince } from '../judge';
import { shadowTruths } from '../shape';
import { OPTION_LETTERS, stakeholderOptions } from '../stakeholders';
import type { Truth } from './score';

/** A logged call with what happened after it. */
export type ScorableCall = ReplayableCall & { readonly truth: NonNullable<Truth> };

export interface ScorableCalls {
  /** The decision's logged calls that can be asked again. */
  readonly logged: number;
  /** Those with a known outcome, newest first. */
  readonly known: readonly ScorableCall[];
}

const ANSWERED: ReadonlySet<InboxState> = new Set([
  InboxState.Answered,
  InboxState.Delivering,
  InboxState.Resolved,
]);

/**
 * The card's answer when it says what happened: the builder's, or a stakeholder's. A rule's default, or an answer
 * an agent gave unasked, says nothing of whether the judge was right.
 */
function answerThatStands(card: InboxItemDto): string | null {
  const answer = card.answer;
  if (!ANSWERED.has(card.state) || answer === null) return null;
  return isBuildersAnswer(answer) || answer.answerer === Answerer.Stakeholder
    ? answer.choice
    : null;
}

/** A routing that the builder changed was wrong; one that was acted on and led to an answer was right. */
function routeTruth(db: DbReader, call: ReplayableCall): Truth {
  if (call.answer === null || call.subject === null) return null;
  if (call.outcome === JudgeOutcome.Overridden) return { wrong: call.answer };
  if (call.outcome !== JudgeOutcome.Acted) return null;
  return answerThatStands(getInboxItem(db, call.subject)) === null ? null : { right: call.answer };
}

/** The letter of the option the card was answered with, which is where the conversation ended up. */
function threadTruth(db: DbReader, subject: InboxItemId): Truth {
  const card = getInboxItem(db, subject);
  const choice = answerThatStands(card);
  const index = stakeholderOptions(card).findIndex((option) => option.label === choice);
  const letter = OPTION_LETTERS[index];
  return letter === undefined ? null : { right: letter };
}

function truthsOf(
  db: DbReader,
  decision: ReplayDecision,
  calls: readonly ReplayableCall[],
  now: Date,
): (call: ReplayableCall) => Truth {
  switch (decision) {
    case JudgeDecision.ShapeRecord:
    case JudgeDecision.ShapeElsewhere: {
      const truths = shadowTruths(db, now);
      return (call) => {
        const truth = truths.get(call.id);
        return truth === undefined ? null : { right: truth ? 'yes' : 'no' };
      };
    }
    case JudgeDecision.QuestionRoute:
      return (call) => routeTruth(db, call);
    case JudgeDecision.ThreadAnswer: {
      // A conversation is read again as it grows: only its newest reading saw what the answer came from.
      const newest = new Set<string>();
      const read = new Set<InboxItemId>();
      for (const call of calls) {
        if (call.subject === null || read.has(call.subject)) continue;
        read.add(call.subject);
        newest.add(call.id);
      }
      return (call) =>
        call.subject !== null && newest.has(call.id) ? threadTruth(db, call.subject) : null;
    }
  }
}

export function scorableCalls(db: DbReader, decision: ReplayDecision, now: Date): ScorableCalls {
  const calls = listReplayableCalls(db, decision, inputKeptSince(now));
  const truthOf = truthsOf(db, decision, calls, now);
  return {
    logged: calls.length,
    known: calls.flatMap((call) => {
      const truth = truthOf(call);
      return truth === null ? [] : [{ ...call, truth }];
    }),
  };
}
