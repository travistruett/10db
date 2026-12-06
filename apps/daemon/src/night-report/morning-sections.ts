import {
  AccountKind,
  BuilderOwns,
  type NightReportAccountUse,
  type NightReportAssumption,
  type NightReportCardLine,
} from '@10db/contracts';
import type { MorningInputs } from '@10db/db';

// The sections of the report that answer "what do I need to do this morning": what the lanes assumed, what is
// waiting on the builder, what only their hands can fix, what was skipped, and what each account paid for.

/** The fold key head of the status that lists what a run skipped while the builder was away. */
const SKIPPED_FOLD_PREFIX = 'skipped:';

export interface MorningSections {
  readonly assumptions: NightReportAssumption[];
  readonly decisionsNeeded: NightReportCardLine[];
  readonly setupHealth: NightReportCardLine[];
  readonly skipped: NightReportCardLine[];
  readonly accounts: NightReportAccountUse[];
}

/** Accounts that bill by use: a key or Bedrock has no plan limit to run out. */
const NO_PLAN_LIMIT_KINDS: ReadonlySet<string> = new Set([
  AccountKind.AnthropicApiKey,
  AccountKind.Bedrock,
  AccountKind.OpenRouter,
]);

const round2 = (n: number): number => Math.round(n * 100) / 100;

export function morningSections(inputs: MorningInputs): MorningSections {
  const names = new Map<string, string>();
  for (const p of inputs.projects) names.set(p.id, p.name);
  const nameOf = (id: string): string => names.get(id) ?? id;
  return {
    assumptions: inputs.assumptions.map((a) => ({
      project: nameOf(a.projectId),
      taskId: a.taskId,
      question: a.question,
      assumed: a.assumed,
      outcome: a.outcome,
    })),
    decisionsNeeded: inputs.openAsks
      .filter((a) => a.owns !== BuilderOwns.YourHands)
      .map((a) => ({ project: nameOf(a.projectId), title: a.title, inboxItemId: a.id })),
    setupHealth: inputs.openAsks
      .filter((a) => a.owns === BuilderOwns.YourHands)
      .map((a) => ({ project: nameOf(a.projectId), title: a.title, inboxItemId: a.id })),
    skipped: inputs.cards
      .filter((c) => c.foldKey?.startsWith(SKIPPED_FOLD_PREFIX) === true)
      .map((c) => ({ project: nameOf(c.projectId), title: c.title })),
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
