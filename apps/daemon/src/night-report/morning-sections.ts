import {
  AccountKind,
  AssumptionOutcome,
  BuilderOwns,
  CARD_TYPE,
  CardType,
  isCardType,
  type NightReportAccountUse,
  type NightReportAssumption,
  type NightReportCardLine,
} from '@10db/contracts';
import type { MorningInputs } from '@10db/db';
import { quotedWords } from '../knowledge';

// The sections of the report that answer "what do I need to do this morning": what the lanes assumed, what is
// waiting on the builder, what only their hands can fix, what was skipped, which settings files changed, and
// what each account paid for.

/** The fold key head of the card that lists what a run skipped, or the settings files it changed. */
const SKIPPED_FOLD_PREFIX = 'skipped:';

export interface MorningSections {
  readonly assumptions: NightReportAssumption[];
  readonly decisionsNeeded: NightReportCardLine[];
  readonly setupHealth: NightReportCardLine[];
  readonly skipped: NightReportCardLine[];
  readonly settingsChanged: NightReportCardLine[];
  readonly accounts: NightReportAccountUse[];
}

/** Accounts that bill by use: a key or Bedrock has no plan limit to run out. */
const NO_PLAN_LIMIT_KINDS: ReadonlySet<string> = new Set([
  AccountKind.AnthropicApiKey,
  AccountKind.Bedrock,
  AccountKind.OpenRouter,
]);

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** The most of an option or an answer a line quotes. */
const QUOTE_MAX = 200;

const quoted = (text: string | null): string =>
  text === null ? 'nothing' : quotedWords(text.replace(/\s+/g, ' ').trim(), QUOTE_MAX);

/**
 * What was answered and what the lane did about it. The row does not say who answered, and it can be a
 * stakeholder, so the words name nobody.
 */
function assumptionFact(row: MorningInputs['assumptions'][number]): string {
  const wentAhead = `went ahead on ${quoted(row.assumed)}`;
  const answered = `answered ${quoted(row.answer)}`;
  switch (row.outcome) {
    case AssumptionOutcome.Kept:
      return `${answered}; the lane had already gone ahead on it`;
    case AssumptionOutcome.OverriddenTold:
      return `${answered}; the lane had started on ${quoted(row.assumed)} and was told to change to the answer`;
    case AssumptionOutcome.Overridden:
      return row.changeTaskId === null
        ? `${answered}; the lane ${wentAhead}, and its next session is told`
        : `${answered}; the lane ${wentAhead}, so a change task was filed`;
    case AssumptionOutcome.Delivered:
      return `${answered}; the held run was given it`;
    case AssumptionOutcome.Answered:
      // With an option assumed, only words that matched none of the options end here.
      if (row.assumed !== null)
        return `${wentAhead}; ${answered}, which matched no option, so nothing changed`;
      return row.changeTaskId === null ? answered : `${answered}; a task was filed for it`;
    case AssumptionOutcome.Open:
      return `${wentAhead}; not answered yet`;
    case AssumptionOutcome.Unanswered:
      return `${wentAhead}; closed without an answer`;
  }
}

export function morningSections(inputs: MorningInputs): MorningSections {
  const names = new Map<string, string>();
  for (const p of inputs.projects) names.set(p.id, p.name);
  const nameOf = (id: string): string => names.get(id) ?? id;
  const skipCards = inputs.cards.filter((c) => c.foldKey?.startsWith(SKIPPED_FOLD_PREFIX) === true);
  const skipLines = (settingsOnly: boolean): NightReportCardLine[] =>
    skipCards
      .filter(
        (c) =>
          isCardType(
            { title: c.title, detail: c.cardType === null ? null : { [CARD_TYPE]: c.cardType } },
            CardType.SettingsChanged,
          ) === settingsOnly,
      )
      .map((c) => ({ project: nameOf(c.projectId), title: c.title }));
  return {
    assumptions: inputs.assumptions.map((a) => ({
      project: nameOf(a.projectId),
      taskId: a.taskId,
      question: a.question,
      assumed: a.assumed,
      outcome: a.outcome,
      fact: assumptionFact(a),
    })),
    decisionsNeeded: inputs.openAsks
      .filter((a) => a.owns !== BuilderOwns.YourHands)
      .map((a) => ({ project: nameOf(a.projectId), title: a.title, inboxItemId: a.id })),
    setupHealth: inputs.openAsks
      .filter((a) => a.owns === BuilderOwns.YourHands)
      .map((a) => ({ project: nameOf(a.projectId), title: a.title, inboxItemId: a.id })),
    skipped: skipLines(false),
    settingsChanged: skipLines(true),
    accounts: inputs.accountUse.map((a) => {
      const noPlanLimit = NO_PLAN_LIMIT_KINDS.has(a.kind);
      return {
        accountId: a.accountId,
        label: a.label,
        kind: a.kind,
        sessions: a.sessions,
        // `limit_share` is a fraction of the plan's limit; the report says percent.
        planSharePercent:
          a.kind === AccountKind.ClaudeSubscription ? round2(a.limitShare * 100) : null,
        tokens: a.tokens,
        costUsd: noPlanLimit ? round2(a.costUsd) : null,
        noPlanLimit,
      };
    }),
  };
}
