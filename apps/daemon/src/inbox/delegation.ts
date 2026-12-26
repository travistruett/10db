import {
  ANSWERED_BY_AGENTS_DAYS,
  DelegableCard,
  InboxDelegation,
  NONE_ANSWERED_BY_AGENTS,
  type DelegationHours,
  type InboxDelegationDto,
  type InboxDelegationInput,
  type InboxItemDto,
} from '@10db/contracts';
import {
  deleteAppSetting,
  getAppSetting,
  getProject,
  listAnsweredByAgentsSince,
  setAppSetting,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';
import { agentAnswerOf } from './agent-answers';
import { postNotice } from './notice';

/** The app setting that holds the builder's delegation; unset is none. */
const INBOX_DELEGATION_SETTING = 'inbox_delegation';
const HOUR_MS = 60 * 60 * 1000;

/** What each kind lets an agent do that can't be taken back, as the builder reads it when turning it on. */
export const DELEGATION_CANT_UNDO: Record<DelegableCard, string> = {
  [DelegableCard.Acceptance]:
    'Acceptance: Looks Done accepts a criterion without proof; Not Needed drops it from the task.',
  [DelegableCard.ReadPermission]:
    'Read Access: Allow for Project opens the folder to every later session of the project.',
  [DelegableCard.Plan]: 'Plans: Approve starts the build on a plan you asked to see first.',
  [DelegableCard.Checks]:
    'Checks and Looks: Approve and Looks Right pass work you asked to look at, and it can ship. A held merge stays yours.',
  [DelegableCard.AllowOnce]:
    "Allow a Command Once: the command or edit runs, and what it changes isn't put back. A call at a limit stays yours.",
};

/** A stored delegation may name `try_it`, which is no kind of card: the rest of it holds. */
const StoredDelegation = InboxDelegation.extend({
  kinds: z
    .array(z.string())
    .transform((kinds) => kinds.filter((kind) => kind !== 'try_it'))
    .pipe(InboxDelegation.shape.kinds),
});

/**
 * The delegation in force at `now`: null when none is stored, the stored value doesn't parse, or its window has
 * ended. Every reader goes through this, so a window past its end is never read as on.
 */
export function readDelegation(db: DbReader, now: string): InboxDelegation | null {
  const parsed = StoredDelegation.safeParse(getAppSetting(db, INBOX_DELEGATION_SETTING));
  if (!parsed.success) return null;
  const { until } = parsed.data;
  if (until !== null && Date.parse(until) <= Date.parse(now)) return null;
  return parsed.data;
}

/**
 * Turns delegation on or off in the caller's write, and posts a notice saying so. `until` is the daemon's clock
 * plus the hours asked for. A project it names must exist.
 */
export function setDelegation(
  ctx: WriteContext,
  input: InboxDelegationInput['delegation'],
): InboxDelegation | null {
  if (input === null) {
    const was = readDelegation(ctx.tx, ctx.now);
    deleteAppSetting(ctx, INBOX_DELEGATION_SETTING);
    if (was !== null)
      postNotice(ctx, {
        projectId: null,
        taskId: null,
        key: `inbox-delegation:off:${ctx.now}`,
        tone: 'info',
        line: 'You stopped letting an agent answer cards for you',
        body: 'A coordinating agent is refused the answers that are yours again.',
      });
    return null;
  }
  const project = input.projectId === null ? null : getProject(ctx.tx, input.projectId);
  const delegation: InboxDelegation = {
    kinds: [...new Set(input.kinds)],
    projectId: input.projectId,
    until: untilOf(ctx.now, input.hours),
    since: ctx.now,
  };
  setAppSetting(ctx, INBOX_DELEGATION_SETTING, delegation);
  postNotice(ctx, {
    projectId: null,
    taskId: null,
    key: `inbox-delegation:on:${ctx.now}`,
    tone: 'warning',
    line: 'You let an agent answer cards for you',
    body: [
      project === null ? 'In every project.' : `In ${project.name}.`,
      delegation.until === null ? 'Until you turn it off.' : `Until ${delegation.until}.`,
      ...delegation.kinds.map((kind) => DELEGATION_CANT_UNDO[kind]),
    ].join('\n'),
  });
  return delegation;
}

function untilOf(now: string, hours: DelegationHours | null): string | null {
  return hours === null ? null : new Date(Date.parse(now) + hours * HOUR_MS).toISOString();
}

/** How many answers of each kind agents gave in the days up to `now`, by the rule that decides who gives them. */
export function answeredByAgents(
  db: DbReader,
  now: string,
): InboxDelegationDto['answeredByAgents'] {
  const since = new Date(Date.parse(now) - ANSWERED_BY_AGENTS_DAYS * 24 * HOUR_MS).toISOString();
  const counts = { ...NONE_ANSWERED_BY_AGENTS };
  for (const item of listAnsweredByAgentsSince(db, since)) {
    if (item.answer === null) continue;
    const verdict = agentAnswerOf(item, item.answer.choice);
    if (!verdict.may && verdict.delegable !== null) counts[verdict.delegable] += 1;
  }
  return counts;
}

/** Whether `delegation` lets an agent give `item` this answer for the builder. */
export function delegationCovers(
  delegation: InboxDelegation | null,
  item: InboxItemDto,
  choice: string,
): boolean {
  if (delegation === null) return false;
  const verdict = agentAnswerOf(item, choice);
  if (verdict.may || verdict.delegable === null || !delegation.kinds.includes(verdict.delegable))
    return false;
  return delegation.projectId === null || delegation.projectId === item.projectId;
}
