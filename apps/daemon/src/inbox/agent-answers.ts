import {
  AcceptanceChoice,
  AcceptanceDetail,
  ACCOUNT_CARD_DETAIL,
  AccountCardChoice,
  CardType,
  CheckChoice,
  DelegableCard,
  DISMISS_CHOICES,
  FeedbackChoice,
  HOOK_APPROVAL_DETAIL,
  HookApprovalChoice,
  InboxKind,
  isCardType,
  MCP_APPROVAL_DETAIL,
  MCP_TOOL_GRANT_DETAIL,
  McpApprovalChoice,
  PASS_SIGN_OFF_CHOICE,
  PermissionChoice,
  PlanChoice,
  PRECEDENT_CARD_DETAIL,
  ProposalKind,
  SIGN_IN_OFFER,
  UNSANDBOXED_DETAIL,
  WatchpointChoice,
  type InboxItemDto,
} from '@10db/contracts';
import { z } from 'zod';
import { ESCALATED_KEY, isReadTool, SECRET_READ_KEY, storableRule } from '../permissions';
import { CAUSE_SYMPTOMS, CauseChoice } from './cause-detail';
import { LATER_CHOICE } from './failed-card-choices';
import { GUARDRAIL_HOLD_DETAIL, GuardrailPrChoice, GuardrailStrayChoice } from './guardrail-card';
import { GRANT_CALL_DETAIL, LIMIT_DETAIL, PLAIN_CALL_DETAIL } from './limit-card';
import { OUT_OF_MOVES_DETAIL, OutOfMovesChoice, OutOfMovesKind } from './out-of-moves-card';
import { REPEAT_FINDINGS_DETAIL } from './repeat-findings-detail';

// What an agent may answer on an Inbox card. Four kinds of answer are the builder's: one that signs in or shows a
// secret, one that lets something reach this Mac, one that loosens what agents may do (a spending cap and where the
// project's work is sent among them), and one that approves work for the builder.
//
// A card or a choice with no rule here is refused to an agent, so a card added without one fails closed. That is
// also why keys and labels another module owns are written out: this module can't import theirs without a cycle, and
// one that drifts is refused, never allowed.

export const AgentAnswer = { May: 'may', Builders: 'builders' } as const;
export type AgentAnswer = (typeof AgentAnswer)[keyof typeof AgentAnswer];
const { May, Builders } = AgentAnswer;

interface CardRule {
  /** One rule for every choice, for a card whose labels are written per case, or a rule per choice. */
  readonly answers: AgentAnswer | Readonly<Record<string, AgentAnswer>>;
  /** Why the card's other choices are the builder's. */
  readonly refusal?: string;
}

const NO_RULE = 'Only you can answer this card';
/** How a refusal says the builder can hand the kind over. */
const DELEGATE_HINT = ', unless they let an agent answer these in Settings › Lane Permissions';

const KIND_RULES: Readonly<Record<Exclude<InboxKind, 'flag' | 'proposal'>, CardRule | null>> = {
  [InboxKind.Question]: { answers: May },
  [InboxKind.PlaybookMoveReport]: { answers: May },
  [InboxKind.Permission]: {
    answers: {
      [PermissionChoice.AllowOnce]: Builders,
      [PermissionChoice.AllowWorkstream]: Builders,
      [PermissionChoice.AllowProject]: Builders,
      [PermissionChoice.AllowChat]: Builders,
      [PermissionChoice.AllowMcpServer]: Builders,
      [PermissionChoice.AlwaysInProject]: Builders,
      [PermissionChoice.Deny]: May,
    } satisfies Record<PermissionChoice, AgentAnswer>,
    refusal: 'Only the builder can allow this call',
  },
  [InboxKind.Plan]: {
    answers: {
      [PlanChoice.Approve]: Builders,
      [PlanChoice.SendBack]: May,
    } satisfies Record<PlanChoice, AgentAnswer>,
    refusal: 'Only the builder can approve a plan',
  },
  [InboxKind.Check]: {
    answers: {
      [CheckChoice.Approve]: Builders,
      [PASS_SIGN_OFF_CHOICE]: Builders,
      [CheckChoice.SendBack]: May,
    } satisfies Record<CheckChoice | typeof PASS_SIGN_OFF_CHOICE, AgentAnswer>,
    refusal: 'Only the builder can approve finished work',
  },
  [InboxKind.Watchpoint]: {
    answers: {
      [WatchpointChoice.LooksRight]: Builders,
      [WatchpointChoice.Merge]: Builders,
      [WatchpointChoice.SendBack]: May,
    } satisfies Record<WatchpointChoice, AgentAnswer>,
    refusal: 'Only the builder can say a watched change looks right',
  },
  [InboxKind.Acceptance]: {
    answers: {
      [AcceptanceChoice.Accept]: Builders,
      [AcceptanceChoice.Drop]: Builders,
      [AcceptanceChoice.SendBack]: May,
    } satisfies Record<AcceptanceChoice, AgentAnswer>,
    refusal: 'Only the builder can accept a criterion without proof or drop it',
  },
  [InboxKind.Feedback]: {
    answers: {
      [FeedbackChoice.MakeTask]: Builders,
      [FeedbackChoice.Dismiss]: Builders,
    } satisfies Record<FeedbackChoice, AgentAnswer>,
    refusal: "Only the builder can make a task of a reviewer's notes or dismiss them",
  },
  [InboxKind.Review]: null,
};

/** By the `proposalKind` its card names. A principle's card names its principle instead. */
const PROPOSAL_RULES: Readonly<Record<ProposalKind, CardRule>> = {
  [ProposalKind.NewTask]: { answers: May },
  [ProposalKind.ChangeTask]: { answers: May },
  [ProposalKind.Note]: { answers: May },
  [ProposalKind.PlanReview]: { answers: May },
  [ProposalKind.Principle]: {
    answers: Builders,
    refusal: 'Only the builder can accept or reject a principle or decision',
  },
  [ProposalKind.Watchpoint]: {
    answers: Builders,
    refusal: 'Only the builder can change what 10db watches',
  },
};

const STRAY_WRITE: CardRule = {
  answers: { 'Trust This Version': Builders, 'Keep It': Builders, Dismiss: May },
  refusal: 'Only the builder can trust a file no task was meant to write',
};

/** A Flag by its `cardType`. */
const CARD_TYPE_RULES: Readonly<Partial<Record<CardType, CardRule>>> = {
  // Whatever stopped the task; what else its card offers comes with the detail that offers it.
  [CardType.TaskFailed]: { answers: { Retry: May } },
  [CardType.StrayWrite]: STRAY_WRITE,
  [CardType.ForeignClaimWrite]: STRAY_WRITE,
  [CardType.GuardrailStray]: {
    // Dismiss leaves the change in place, as Keep does.
    answers: {
      [GuardrailStrayChoice.Keep]: Builders,
      Dismiss: Builders,
      [GuardrailStrayChoice.Revert]: May,
    },
    refusal: 'Only the builder can keep a change to a guardrail',
  },
};

const CAUSE_ANSWERS = {
  [CauseChoice.RetryDependency]: May,
  [CauseChoice.DropDependency]: May,
  [CauseChoice.CancelWaiting]: May,
} satisfies Record<CauseChoice, AgentAnswer>;

/** A Flag by the detail key its card is made with. A card may carry several: each keeps its own rule. */
const FLAG_RULES: Readonly<Record<string, CardRule>> = {
  // A stray write to a git hook, .env or the like: its card is the only notice of it, so closing it accepts it.
  sensitive: {
    answers: { Dismiss: Builders },
    refusal: 'Only the builder can leave a file like this where a task put it',
  },
  passLocalhost: {
    answers: { 'Allow Localhost': Builders, Discard: May },
    refusal: 'Only the builder can let tasks reach localhost',
  },
  gateHost: {
    answers: { 'Allow for the project': Builders, 'Not now': May },
    refusal: 'Only the builder can let tasks reach a new host',
  },
  [MCP_APPROVAL_DETAIL]: {
    answers: {
      [McpApprovalChoice.Approve]: Builders,
      [McpApprovalChoice.Deny]: May,
    } satisfies Record<McpApprovalChoice, AgentAnswer>,
    refusal: "Only the builder can approve a project's MCP server",
  },
  [HOOK_APPROVAL_DETAIL]: {
    // Acknowledge records that the builder has seen the hooks, and stops asking.
    answers: {
      [HookApprovalChoice.AllowAll]: Builders,
      [HookApprovalChoice.AllowSelected]: Builders,
      [HookApprovalChoice.KeepOff]: Builders,
      [HookApprovalChoice.Acknowledge]: Builders,
      [HookApprovalChoice.NotNow]: May,
    } satisfies Record<HookApprovalChoice, AgentAnswer>,
    refusal: 'Only the builder can let a repo hook run or keep it off for good',
  },
  gitTrust: {
    answers: { 'Trust the checkout as it is now': Builders },
    refusal: "Only the builder can trust a checkout's git config",
  },
  dockerNeeded: {
    answers: Builders,
    refusal: "Only the builder can turn a project's Docker on or keep it off",
  },
  [GUARDRAIL_HOLD_DETAIL]: {
    answers: {
      [GuardrailPrChoice.Merge]: Builders,
      [GuardrailPrChoice.Close]: May,
    } satisfies Record<GuardrailPrChoice, AgentAnswer>,
    refusal: 'Only the builder can merge a change to a guardrail',
  },
  skippedRun: {
    answers: { 'Run these now': Builders, 'Run and Make Routine': Builders, Dismiss: May },
    refusal: 'Only the builder can run calls that were skipped at a limit',
  },
  heldRun: {
    answers: { 'Run These Now': Builders, 'Send Back': May, 'Cancel the Task': May },
    refusal: 'Only the builder can run calls that were skipped at a limit',
  },
  [PRECEDENT_CARD_DETAIL]: {
    answers: Builders,
    refusal: 'Only the builder settles a standing approval',
  },
  precedentConflict: {
    answers: Builders,
    refusal: 'Only the builder settles a standing approval',
  },
  autoCeiling: {
    answers: { 'Carry On Today': Builders, 'Wait Until Tomorrow': May },
    refusal: 'Only the builder can let work go on past the daily ceiling',
  },
  // Its other labels name an account to move to or a cap to raise: where the project's work is sent, and money.
  [ACCOUNT_CARD_DETAIL]: {
    answers: {
      [AccountCardChoice.Confirm]: Builders,
      [AccountCardChoice.RecordAgain]: Builders,
      [AccountCardChoice.Stay]: Builders,
      [AccountCardChoice.ClearModelAndMove]: Builders,
      [AccountCardChoice.CheckAgain]: May,
      [AccountCardChoice.Later]: May,
      [AccountCardChoice.MoveBack]: May,
      [AccountCardChoice.Resume]: May,
    } satisfies Record<AccountCardChoice, AgentAnswer>,
    refusal: 'Only the builder decides which account work runs on, who it is and what it may spend',
  },
  [CAUSE_SYMPTOMS]: { answers: CAUSE_ANSWERS },
  endedPrerequisite: { answers: CAUSE_ANSWERS },
  batchCard: {
    answers: { Retry: May, 'Ship anyway': May, 'Ship without it': May, Later: May },
  },
  loneRunCard: { answers: { Retry: May, Later: May } },
  branchCard: { answers: { 'Delete Branch': May, Keep: May } },
  worktreeCard: {
    answers: {
      Retry: May,
      'Abandon batch': May,
      'Remove worktree': May,
      'Remove anyway': May,
      'Delete directory': May,
      'Remove Merged Worktrees': May,
      'Save and Clear': May,
      Keep: May,
      'Switch back': May,
      'Switch to the base branch': May,
      'Leave it': May,
    },
  },
  startRefused: { answers: { 'Retry start': May, 'Cancel task': May } },
  lostMigrations: { answers: { 'Clear the notice': May } },
  ghCheck: { answers: { 'Check again': May } },
  refusedJobsOwner: { answers: { 'Try Now': May } },
  ciRerun: { answers: { Retry: May } },
  baseRed: { answers: { 'File Fix Task': May } },
  strayBranches: { answers: { 'Delete Them': May, Keep: May } },
  gateCrashCause: { answers: { 'Run Gate Again': May, 'Keep Waiting': May } },
  stallCard: {
    answers: {
      ...CAUSE_ANSWERS,
      'Cancel Run': May,
      'Cancel Blocking Run': May,
      'Abandon Batch': May,
      'Keep Waiting': May,
    },
  },
  // Its labels name the two tasks: which one waits, or is cancelled.
  deadlock: { answers: May },
  [REPEAT_FINDINGS_DETAIL]: { answers: { 'Fix Them': May, 'Leave Them': May } },
  hazardRemovals: {
    answers: { 'Remove them': Builders, 'Keep them': May },
    refusal: "Only the builder can take a command off the project's hazards",
  },
  iceboxRetire: { answers: { 'Remove Them': May, 'Keep Them': May } },
  [SIGN_IN_OFFER]: { answers: { 'Set Up Sign-In': May, 'Not Now': May } },
  linearReporter: { answers: { Retry: May, Dismiss: May } },
  selfUpdateCard: { answers: { 'Try Again': May } },
  // The answer was given already; this only delivers it again.
  redeliverCard: { answers: { 'Retry delivery': May } },
  chatWork: { answers: { 'Your Checkout': May, 'A New Branch': May } },
  passTurnId: { answers: { retry_turn: May } },
  // Its label names the branch the folder goes back to.
  passCard: { answers: May },
  // The tasks waiting to put their work aside until the project's folder is on its base again.
  runs: { answers: { 'Keep Waiting': May } },
};

/** A pass's own Flag by its `detail.kind`. */
const PASS_FLAG_RULES: Readonly<Record<string, CardRule>> = {
  pass_move: { answers: { Move: May } },
  pass_retarget: { answers: { Retarget: May } },
  pass_move_to_copy: { answers: { 'Move to a Separate Copy': May, 'Not Now': May } },
};

const OUT_OF_MOVES_ANSWERS = {
  [OutOfMovesChoice.More]: May,
  [OutOfMovesChoice.Change]: May,
  [OutOfMovesChoice.Drop]: May,
} satisfies Record<OutOfMovesChoice, AgentAnswer>;

/** Checks on landed work are the builder's own call; anything else that ran out of moves is the run's. */
function outOfMovesRule(detail: InboxItemDto['detail']): CardRule | null {
  if (detail?.[OUT_OF_MOVES_DETAIL] === undefined) return null;
  // The detail is JSON read back from the database: a boundary, so parse it.
  const stopped = z.object({ kind: z.enum(OutOfMovesKind) }).safeParse(detail[OUT_OF_MOVES_DETAIL])
    .data?.kind;
  return stopped === undefined || stopped === OutOfMovesKind.Unproven
    ? { answers: Builders, refusal: 'Only the builder answers this card' }
    : { answers: OUT_OF_MOVES_ANSWERS };
}

function flagRules(item: InboxItemDto): CardRule[] {
  const { detail } = item;
  const passKind = detail?.['kind'];
  return [
    ...Object.entries(FLAG_RULES).flatMap(([key, rule]) =>
      detail?.[key] === undefined ? [] : [rule],
    ),
    ...Object.values(CardType).flatMap((type) => {
      const rule = CARD_TYPE_RULES[type];
      return rule !== undefined && isCardType(item, type) ? [rule] : [];
    }),
    typeof passKind === 'string' ? PASS_FLAG_RULES[passKind] : undefined,
    outOfMovesRule(detail),
  ].filter((rule) => rule !== undefined && rule !== null);
}

function rulesOf(item: InboxItemDto): readonly CardRule[] {
  if (item.kind === InboxKind.Flag) return flagRules(item);
  if (item.kind === InboxKind.Proposal) {
    if (item.detail?.['principleId'] !== undefined) return [PROPOSAL_RULES[ProposalKind.Principle]];
    const kind = z.enum(ProposalKind).safeParse(item.detail?.['proposalKind']);
    return kind.success ? [PROPOSAL_RULES[kind.data]] : [];
  }
  const rule = KIND_RULES[item.kind];
  return rule === null ? [] : [rule];
}

/** The detail keys of a card a judge, a limit or the checkout's secret is behind. */
const JUDGED_KEYS = [ESCALATED_KEY, LIMIT_DETAIL, GRANT_CALL_DETAIL, SECRET_READ_KEY] as const;
const marked = (item: InboxItemDto, keys: readonly string[]): boolean =>
  keys.some((key) => item.detail?.[key] !== undefined);

/**
 * A read tool's card for an absolute path, with no judge, limit or secret behind it. One from a session with no
 * sandbox names the call, not a path, and its Allow for project would answer every later read.
 */
function isPlainRead(item: InboxItemDto): boolean {
  const toolName = item.detail?.['toolName'];
  const summary = item.detail?.['summary'];
  if (typeof toolName !== 'string' || typeof summary !== 'string' || !isReadTool(toolName))
    return false;
  return !marked(item, JUDGED_KEYS) && storableRule(toolName, summary)?.pattern != null;
}

/** A call the broker marked plain when it asked, with nothing on the card that says otherwise. */
const isPlainCall = (item: InboxItemDto): boolean =>
  item.detail?.[PLAIN_CALL_DETAIL] === true &&
  !marked(item, [...JUDGED_KEYS, UNSANDBOXED_DETAIL, MCP_TOOL_GRANT_DETAIL]);

const isDismissal = (choice: string): boolean =>
  DISMISS_CHOICES.some((word) => word.toLowerCase() === choice.toLowerCase());

/** The kind the builder can hand over that covers one of their own answers, or null when it is always theirs. */
function delegableOf(item: InboxItemDto, choice: string): DelegableCard | null {
  switch (item.kind) {
    case InboxKind.Plan:
      return choice === PlanChoice.Approve ? DelegableCard.Plan : null;
    case InboxKind.Check:
      return choice === CheckChoice.Approve || choice === PASS_SIGN_OFF_CHOICE
        ? DelegableCard.Checks
        : null;
    case InboxKind.Watchpoint:
      return choice === WatchpointChoice.LooksRight ? DelegableCard.Checks : null;
    case InboxKind.Acceptance: {
      if (choice !== AcceptanceChoice.Accept && choice !== AcceptanceChoice.Drop) return null;
      const detail = AcceptanceDetail.safeParse(item.detail);
      return detail.success && detail.data.tryIt ? DelegableCard.TryIt : DelegableCard.Acceptance;
    }
    case InboxKind.Permission:
      if (isPlainRead(item)) return DelegableCard.ReadPermission;
      return choice === PermissionChoice.AllowOnce && isPlainCall(item)
        ? DelegableCard.AllowOnce
        : null;
    case InboxKind.Question:
    case InboxKind.Proposal:
    case InboxKind.Review:
    case InboxKind.Flag:
    case InboxKind.PlaybookMoveReport:
    case InboxKind.Feedback:
      return null;
  }
}

function refusalOf(
  item: InboxItemDto,
  choice: string,
  rules: readonly CardRule[],
  delegable: DelegableCard | null,
): string {
  if (item.kind === InboxKind.Watchpoint && choice === WatchpointChoice.Merge)
    return 'Only the builder can release the hold on this pull request';
  const toolName = item.detail?.['toolName'];
  if (item.kind === InboxKind.Permission && typeof toolName === 'string' && isReadTool(toolName))
    return delegable === null
      ? 'Only the builder can allow this read: a judge, a limit or the checkout’s secret is behind it'
      : `Only the builder can allow a read outside the copy${DELEGATE_HINT}`;
  const why = rules.find((rule) => rule.refusal !== undefined)?.refusal ?? NO_RULE;
  return delegable === null ? why : `${why}${DELEGATE_HINT}`;
}

/** Whether an agent may give this answer, and the kind the builder can hand over if it may not. */
export function agentAnswerOf(
  item: InboxItemDto,
  choice: string,
):
  | { readonly may: true }
  | { readonly may: false; readonly delegable: DelegableCard | null; readonly refusal: string } {
  const rules = rulesOf(item);
  const given = rules.map((rule) =>
    typeof rule.answers === 'string' ? rule.answers : rule.answers[choice],
  );
  const isFlag = item.kind === InboxKind.Flag;
  // Later leaves the card's question open, and is taken on a card that no longer offers it. A Flag that offers
  // nothing only tells something, so dismissing it does nothing else.
  const may =
    given.includes(May) ||
    (isFlag && choice === LATER_CHOICE) ||
    (isFlag && item.options.length === 0 && isDismissal(choice));
  if (may && !given.includes(Builders)) return { may: true };
  const delegable = delegableOf(item, choice);
  return { may: false, delegable, refusal: refusalOf(item, choice, rules, delegable) };
}
