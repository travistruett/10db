import { isDeepStrictEqual } from 'node:util';
import {
  BuilderOwns,
  CARD_DECIDER,
  CardDecider,
  HOOK_APPROVAL_DETAIL,
  HookApprovalChoice,
  HookApprovalDetail,
  type HookReview,
  type InboxAnswer,
  type InboxItemDto,
  InboxKind,
  InboxState,
  InvalidError,
  type ProjectId,
  Urgency,
} from '@10db/contracts';
import {
  type DbReader,
  getInboxItem,
  getProject,
  listOpenByFoldKeyPrefix,
  updateInboxItem,
  type WriteContext,
} from '@10db/db';
import type { StateStore } from '../events';
import {
  acknowledgeHooks,
  approveHooks,
  hookApprovals,
  keepHooksOff,
  keptOffHooks,
} from '../permissions';
import { readProjectHooks, readRegisteredConfigFileIn } from '../sessions';
import { BY_ANSWER, CardTier, decidedByBuilder } from './card-tier';
import type { FlagInput, InboxService } from './service';
import { visible } from './repo-text';

/** Hooks the body names one by one; the rest are counted, and the card's detail lists them all. */
const LISTED = 20;

const FOLD_PREFIX = 'project-hooks:';

/** One project's hook card, whatever hooks it asks about now. */
const hookApprovalFoldKey = (projectId: ProjectId): string => `${FOLD_PREFIX}${projectId}`;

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
      "Can't run in sandboxed sessions, since 10db's guard owns their events (a Full access chat runs them, as Claude Code does):",
      ...listedLines(leftOut),
    );
  }
  lines.push(
    'Each approval covers the hook exactly as written. Any change to it asks again.',
    "Keep Off Until Changed keeps the ticked hooks out of this project's sandboxed sessions and stops this card asking about them until one changes; it runs nothing. A Full access chat loads the repo's settings itself and runs its hooks, as Claude Code does.",
  );
  return lines.join('\n');
}

const HOOK_OPTIONS = [
  {
    label: HookApprovalChoice.AllowAll,
    description:
      "Every listed hook runs in this project's sessions. A change to a hook asks you again.",
  },
  {
    label: HookApprovalChoice.AllowSelected,
    description: "Only the hooks you ticked run in this project's sessions.",
  },
  {
    label: HookApprovalChoice.NotNow,
    description: 'Sessions run without them, and the next session asks again.',
  },
  {
    label: HookApprovalChoice.KeepOff,
    description:
      'Sessions run without the ticked hooks, and 10db stops asking about them until one changes. Nothing runs.',
  },
];

/**
 * What the card says and offers; the rest of it is the same whatever hooks it lists. Both forms set all four,
 * so the card can name each one.
 */
type HookCardWords = Required<Pick<FlagInput, 'title' | 'brief' | 'body' | 'options'>>;

const hookCount = (reviews: readonly HookReview[]): string =>
  reviews.length === 1 ? 'a hook' : `${String(reviews.length)} hooks`;

function approvalWords(
  pending: readonly HookReview[],
  leftOut: readonly HookReview[],
): HookCardWords {
  return {
    title:
      pending.length === 1
        ? "Run the repo's hook in this project's sessions?"
        : `Run the repo's ${String(pending.length)} hooks in this project's sessions?`,
    brief: {
      happened: `The repo's .claude/settings.json declares ${hookCount(pending)} you haven't approved.`,
      yours:
        'A hook runs a command outside the sandbox, and a task can change the file, so only you can say which run.',
      did: ['Started sessions without them.'],
      ifLeft: 'Sessions keep running without these hooks.',
    },
    body: hookApprovalBody(pending, leftOut),
    options: HOOK_OPTIONS,
  };
}

/**
 * The card when no hook waits and some can't run: it asks for nothing to be run, so it offers no Allow, and
 * its one answer records that the builder was told.
 */
function cannotRunWords(leftOut: readonly HookReview[]): HookCardWords {
  return {
    title:
      leftOut.length === 1
        ? "The repo's hook can't run in sandboxed sessions"
        : `The repo's ${String(leftOut.length)} hooks can't run in sandboxed sessions`,
    brief: {
      happened: `The repo's .claude/settings.json declares ${hookCount(leftOut)} that this project's sandboxed sessions can't run.`,
      yours:
        "A repo's hooks are its guardrails, so you should know which don't run: 10db's guard owns these events, where a repo hook could change a call after the guard judged it.",
      did: ['Started sessions without them.'],
      ifLeft: 'Nothing changes: sessions keep running without these hooks.',
    },
    body: [
      "The repo's .claude/settings.json declares hooks on events 10db's guard owns, so this project's sandboxed sessions run without them:",
      ...listedLines(leftOut),
      "A repo hook on one of these events could change a call after the guard judged it, so no answer runs them there. A Full access chat loads the repo's settings itself and runs them, as Claude Code does.",
      'Any change to one of these hooks tells you again.',
    ].join('\n'),
    options: [
      {
        label: HookApprovalChoice.Acknowledge,
        description: 'Closes this card. 10db tells you again only if one of these hooks changes.',
      },
    ],
  };
}

/**
 * The project's hook card for the hooks waiting now, or, when none waits, for the ones that can't run. It is
 * project-wide, so no workstream's end cancels it, and a task never waits on it.
 */
function hookApprovalCard(
  projectId: ProjectId,
  waiting: readonly HookReview[],
  unrunnable: readonly HookReview[],
): FlagInput {
  const pending = waiting.map(shownReview);
  const leftOut = unrunnable.map(shownReview);
  const detail: HookApprovalDetail = { pending, leftOut };
  const words = pending.length === 0 ? cannotRunWords(leftOut) : approvalWords(pending, leftOut);
  return {
    projectId,
    workstreamId: null,
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.Guardrails),
    // Named one by one, never spread: the repo's check that a builder card opens with a brief reads this literal.
    title: words.title,
    brief: words.brief,
    body: words.body,
    options: words.options,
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
 * Whether a card stored without Keep Off may gain it: the builder's open hook card with the three answers it was
 * raised with, every hook it asks about still declared as the card shows it, and none approved or kept off.
 */
function mayGainKeepOff(
  db: DbReader,
  item: InboxItemDto,
  declared: readonly HookReview[],
): boolean {
  if (item.state !== InboxState.Open || item.kind !== InboxKind.Flag) return false;
  if (item.targets.length > 0 || item.detail?.[CARD_DECIDER] !== CardDecider.Builder) return false;
  const without = HOOK_OPTIONS.filter((option) => option.label !== HookApprovalChoice.KeepOff);
  if (!isDeepStrictEqual(item.options, without)) return false;
  const detail = HookApprovalDetail.safeParse(item.detail[HOOK_APPROVAL_DETAIL]);
  if (!detail.success || detail.data.pending.length === 0) return false;
  const approved = hookApprovals(db, item.projectId);
  const refused = keptOffHooks(db, item.projectId);
  return detail.data.pending.every(
    (asked) =>
      !approved.has(asked.hash) &&
      !refused.has(asked.hash) &&
      declared.some((review) => isDeepStrictEqual(review, asked)),
  );
}

/**
 * At startup: a card stores its answers, so one raised without Keep Off gets it in place, with nothing else
 * changed. The checkout is read outside the write. A card that can't be read or checked stays as it is, and the
 * next sandboxed session rewrites it as usual.
 */
export function addKeepOffToOpenHookCards(
  state: StateStore,
  onFailure: (projectId: ProjectId, error: unknown) => void = () => undefined,
): void {
  for (const { id, projectId, foldKey } of listOpenByFoldKeyPrefix(state.db, FOLD_PREFIX)) {
    if (foldKey !== hookApprovalFoldKey(projectId)) continue;
    try {
      const { repoPath } = getProject(state.db, projectId);
      const declared = readProjectHooks(repoPath, readRegisteredConfigFileIn)
        .hooks.filter(({ review }) => !review.owned)
        .map(({ review }) => shownReview(review));
      state.write((ctx) => {
        if (mayGainKeepOff(ctx.tx, getInboxItem(ctx.tx, id), declared))
          updateInboxItem(ctx, id, { options: HOOK_OPTIONS });
      });
    } catch (error) {
      onFailure(projectId, error);
    }
  }
}

/**
 * The hooks a Keep Off answer names: every pick must be a distinct hook the card asks about now. The card is
 * rewritten in place when a session finds other hooks, so a pick made on an older version names a hook it no
 * longer holds, and is refused rather than silencing a different command.
 */
function keptOffPicks(runnable: readonly HookReview[], answer: InboxAnswer): HookReview[] {
  const picks = answer.picks ?? [];
  if (picks.length === 0) throw new InvalidError('Tick the hooks to keep off, then answer');
  if (new Set(picks).size !== picks.length) throw new InvalidError('A hook is ticked twice');
  const byHash = new Map(runnable.map((review) => [review.hash, review]));
  return picks.map((pick) => {
    const review = byHash.get(pick);
    if (review === undefined)
      throw new InvalidError('This card no longer asks about a ticked hook; tick them again');
    return review;
  });
}

/**
 * In the answer's own transaction: approves every waiting hook, or the picked ones among them. A pick the
 * card doesn't hold approves nothing, so a stale selection can't approve a hook the builder never saw. Keep
 * Off remembers the picked hooks as refused, and refuses the whole answer for a pick the card doesn't hold.
 * Every answer but Not Now and Keep Off also records the hooks the card listed as unable to run, so the
 * builder is told of them again only when one changes.
 */
export function applyHookApproval(
  ctx: WriteContext,
  item: InboxItemDto,
  answer: InboxAnswer,
): void {
  const detail = HookApprovalDetail.safeParse(item.detail?.[HOOK_APPROVAL_DETAIL]);
  if (!detail.success) return;
  const runnable = detail.data.pending.filter((review) => !review.owned);
  if (answer.choice === HookApprovalChoice.KeepOff) {
    // The hooks it can't run stay unacknowledged: keeping one hook off says nothing of the guard's events.
    keepHooksOff(ctx, item.projectId, keptOffPicks(runnable, answer));
    return;
  }
  if (answer.choice === HookApprovalChoice.AllowAll) {
    approveHooks(ctx, item.projectId, runnable);
  } else if (answer.choice === HookApprovalChoice.AllowSelected) {
    const picks = new Set(answer.picks ?? []);
    approveHooks(
      ctx,
      item.projectId,
      runnable.filter((review) => picks.has(review.hash)),
    );
  } else if (answer.choice !== HookApprovalChoice.Acknowledge) {
    // Not Now stores nothing, so the next session asks again.
    return;
  }
  acknowledgeHooks(ctx, item.projectId, detail.data.leftOut);
}
