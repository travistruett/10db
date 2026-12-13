import {
  BuilderOwns,
  HOOK_APPROVAL_DETAIL,
  HookApprovalChoice,
  HookApprovalDetail,
  type HookReview,
  type InboxAnswer,
  type InboxItemDto,
  type ProjectId,
  Urgency,
} from '@10db/contracts';
import type { WriteContext } from '@10db/db';
import { approveHooks } from '../permissions';
import { BY_ANSWER, CardTier, decidedByBuilder } from './card-tier';
import type { FlagInput, InboxService } from './service';
import { visible } from './repo-text';

/** Hooks the body names one by one; the rest are counted, and the card's detail lists them all. */
const LISTED = 20;

/** One project's hook card, whatever hooks it asks about now. */
export const hookApprovalFoldKey = (projectId: ProjectId): string => `project-hooks:${projectId}`;

/**
 * The hook with its repo text escaped, as the card shows it everywhere. The hash still names the hook as
 * written, and approving stores this text, so Settings › Trust lists what the builder saw.
 */
const shownReview = (review: HookReview): HookReview => ({
  ...review,
  event: visible(review.event),
  matcher: visible(review.matcher),
  type: visible(review.type),
  shown: visible(review.shown),
});

/** Each hook whole, never clipped: the approval covers every field of it. */
function hookLine(review: HookReview): string {
  const where = review.matcher === '' ? review.event : `${review.event} (${review.matcher})`;
  return `- ${where}: ${review.shown}`;
}

function listedLines(reviews: readonly HookReview[]): string[] {
  const lines = reviews.slice(0, LISTED).map(hookLine);
  if (reviews.length > LISTED) lines.push(`- and ${String(reviews.length - LISTED)} more`);
  return lines;
}

function hookApprovalBody(pending: readonly HookReview[], leftOut: readonly HookReview[]): string {
  const lines = [
    "The repo's .claude/settings.json declares hooks that this project's sessions run without until you approve them.",
    'An approved hook runs outside the sandbox, with the session’s environment.',
    ...listedLines(pending),
  ];
  if (leftOut.length > 0) {
    lines.push(
      "Can't run in 10db sessions, since 10db's guard owns their events:",
      ...listedLines(leftOut),
    );
  }
  lines.push('Each approval covers the hook exactly as written. Any change to it asks again.');
  return lines.join('\n');
}

const HOOK_OPTIONS = [
  {
    label: HookApprovalChoice.AllowAll,
    description: "Run every hook listed in this project's sessions",
  },
  {
    label: HookApprovalChoice.AllowSelected,
    description: "Run only the hooks you ticked in this project's sessions",
  },
  {
    label: HookApprovalChoice.NotNow,
    description: 'Sessions run without them; the next session asks again',
  },
];

/**
 * The project's hook card for the hooks waiting now. It is project-wide, so no workstream's end cancels it,
 * and a lane never waits on it.
 */
export function hookApprovalCard(
  projectId: ProjectId,
  waiting: readonly HookReview[],
  unrunnable: readonly HookReview[],
): FlagInput {
  const pending = waiting.map(shownReview);
  const leftOut = unrunnable.map(shownReview);
  const count = pending.length === 1 ? 'a hook' : `${String(pending.length)} hooks`;
  const detail: HookApprovalDetail = { pending, leftOut };
  return {
    projectId,
    workstreamId: null,
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.Guardrails),
    title:
      pending.length === 1
        ? "Run the repo's hook in this project's sessions?"
        : `Run the repo's ${String(pending.length)} hooks in this project's sessions?`,
    brief: {
      happened: `The repo's .claude/settings.json declares ${count} you haven't approved.`,
      yours:
        'A hook runs a command outside the sandbox, and a lane can change the file, so only you can say which run.',
      did: ['Started sessions without them.'],
      ifLeft: 'Sessions keep running without these hooks.',
    },
    body: hookApprovalBody(pending, leftOut),
    options: HOOK_OPTIONS,
    detail: { [HOOK_APPROVAL_DETAIL]: detail },
    foldKey: hookApprovalFoldKey(projectId),
    refresh: true,
  };
}

/** Raises the project's hook card, or rewrites the open one with the hooks waiting now. */
export function requestHookApproval(
  inbox: InboxService,
  projectId: ProjectId,
  pending: readonly HookReview[],
  leftOut: readonly HookReview[],
): InboxItemDto {
  return inbox.flag(hookApprovalCard(projectId, pending, leftOut));
}

/**
 * In the answer's own transaction: approves every waiting hook, or the picked ones among them. A pick the
 * card doesn't hold approves nothing, so a stale selection can't approve a hook the builder never saw.
 */
export function applyHookApproval(
  ctx: WriteContext,
  item: InboxItemDto,
  answer: InboxAnswer,
): void {
  const detail = HookApprovalDetail.safeParse(item.detail?.[HOOK_APPROVAL_DETAIL]);
  if (!detail.success) return;
  const runnable = detail.data.pending.filter((review) => !review.owned);
  if (answer.choice === HookApprovalChoice.AllowAll) {
    approveHooks(ctx, item.projectId, runnable);
  } else if (answer.choice === HookApprovalChoice.AllowSelected) {
    const picks = new Set(answer.picks ?? []);
    approveHooks(
      ctx,
      item.projectId,
      runnable.filter((review) => picks.has(review.hash)),
    );
  }
}
