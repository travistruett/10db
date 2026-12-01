import {
  AcceptanceDetail,
  DelegableCard,
  InboxDelegation,
  InboxKind,
  type DelegationHours,
  type InboxDelegationInput,
  type InboxItemDto,
} from '@10db/contracts';
import {
  deleteAppSetting,
  getAppSetting,
  getProject,
  setAppSetting,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import { ESCALATED_KEY, isReadTool, SECRET_READ_KEY, storableRule } from '../permissions';
import { CardTier } from './card-tier';
import { GRANT_CALL_DETAIL, LIMIT_DETAIL } from './limit-card';
import { postNotice } from './notice';

/** The app setting that holds the builder's delegation; unset is none. */
const INBOX_DELEGATION_SETTING = 'inbox_delegation';
const HOUR_MS = 60 * 60 * 1000;

/** What each kind lets an agent do that can't be taken back, as the builder reads it when turning it on. */
export const DELEGATION_CANT_UNDO: Record<DelegableCard, string> = {
  [DelegableCard.Acceptance]:
    'Acceptance: Looks Done accepts a criterion without proof; Not Needed drops it from the task.',
  [DelegableCard.TryIt]:
    'Try It: Works closes the check you were asked to try, untried; Skip stops asking.',
  [DelegableCard.ReadPermission]:
    'Read Access: Allow for Project opens the folder to every later session of the project.',
};

/**
 * The delegation in force at `now`: null when none is stored, the stored value doesn't parse, or its window has
 * ended. Every reader goes through this, so a window past its end is never read as on.
 */
export function readDelegation(db: DbReader, now: string): InboxDelegation | null {
  const parsed = InboxDelegation.safeParse(getAppSetting(db, INBOX_DELEGATION_SETTING));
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
        tier: CardTier.Notice,
        projectId: null,
        taskId: null,
        key: `inbox-delegation:off:${ctx.now}`,
        tone: 'info',
        line: 'You stopped letting an agent answer cards for you',
        body: 'A coordinating agent is refused your acceptance, Try it and Read cards again.',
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
    tier: CardTier.Notice,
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

/** The detail keys that mark a Read card as judged, a limit's or the checkout's secret: never delegated. */
const NOT_PLAIN_KEYS = [ESCALATED_KEY, LIMIT_DETAIL, GRANT_CALL_DETAIL, SECRET_READ_KEY] as const;

/**
 * The delegable kind a card is, or null when no delegation covers it. A Read card is delegable only when it is
 * plain: a read tool's card for an absolute path, with no judge, limit or secret behind it. One from a session
 * with no sandbox names the call, not a path, and its Allow for project would answer every later read.
 */
export function delegableKindOf(item: InboxItemDto): DelegableCard | null {
  if (item.kind === InboxKind.Acceptance) {
    const detail = AcceptanceDetail.safeParse(item.detail);
    return detail.success && detail.data.tryIt ? DelegableCard.TryIt : DelegableCard.Acceptance;
  }
  if (item.kind !== InboxKind.Permission) return null;
  const toolName = item.detail?.['toolName'];
  const summary = item.detail?.['summary'];
  if (typeof toolName !== 'string' || typeof summary !== 'string' || !isReadTool(toolName))
    return null;
  if (NOT_PLAIN_KEYS.some((key) => item.detail?.[key] !== undefined)) return null;
  const rule = storableRule(toolName, summary);
  return rule?.pattern == null ? null : DelegableCard.ReadPermission;
}

/** Whether `delegation` lets an agent answer `item` for the builder. */
export function delegationCovers(delegation: InboxDelegation | null, item: InboxItemDto): boolean {
  if (delegation === null) return false;
  const kind = delegableKindOf(item);
  if (kind === null || !delegation.kinds.includes(kind)) return false;
  return delegation.projectId === null || delegation.projectId === item.projectId;
}
