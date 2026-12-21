import {
  ACCOUNT_CARD_DETAIL,
  AccountCardChoice,
  AcceptanceChoice,
  ASSUMED_OPTION_DETAIL,
  BuilderOwns,
  builderOwnsOf,
  CardType,
  CheckChoice,
  InboxKind,
  isCardType,
  MCP_TOOL_GRANT_DETAIL,
  McpToolGrant,
  PermissionChoice,
  PlanChoice,
  PrincipleVerdict,
  PROPOSAL_ACCEPT_LABELS,
  PROPOSAL_REJECT_LABEL,
  ProposalAnswer,
  ProposalKind,
  type InboxItemDto,
  type InboxOption,
} from '@10db/contracts';
import { z } from 'zod';
import { outOfMovesWords } from './out-of-moves-words';
import { WAITING_TASK_ANSWERS, WAITING_TASK_WORDS } from './waiting-tasks';
import { HOOK_APPROVAL_LABELS, hookReview } from './hook-approval';
import { MCP_APPROVAL_LABELS, mcpReview } from './mcp-approval';
import {
  SCOPE_ALL_PROJECTS,
  SCOPE_THIS_AREA,
  SCOPE_THIS_PROJECT,
} from '../knowledge/knowledge-labels';

/** The daemon stores permission choices as stable values; the builder reads words. */
export const PERMISSION_LABELS: Readonly<Record<PermissionChoice, string>> = {
  [PermissionChoice.AllowOnce]: 'Allow Once',
  [PermissionChoice.AllowWorkstream]: 'Allow for This Task',
  [PermissionChoice.AllowProject]: 'Always Allow Here',
  [PermissionChoice.AllowChat]: 'Allow for This Turn',
  // A card names its server (`permissionWords`); this is the reading when it does not.
  [PermissionChoice.AllowMcpServer]: 'Always allow every tool of this server in this project',
  [PermissionChoice.AlwaysInProject]: 'Always Allow Here',
  [PermissionChoice.Deny]: 'Deny',
};

/** A permission choice in words; the server choice names the server its card carries. */
function permissionWords(item: InboxItemDto, choice: PermissionChoice): string {
  // A conversation's session is the span a grant covers; a task's run is the span otherwise.
  if (
    choice === PermissionChoice.AllowWorkstream &&
    typeof item.detail?.['conversationId'] === 'string'
  )
    return 'Allow for this session';
  if (choice !== PermissionChoice.AllowMcpServer) return PERMISSION_LABELS[choice];
  // The detail is JSON read back from the daemon: a boundary, so parse it.
  const grant = McpToolGrant.safeParse(item.detail?.[MCP_TOOL_GRANT_DETAIL]);
  return grant.success
    ? `Always Allow ${grant.data.name.charAt(0).toUpperCase()}${grant.data.name.slice(1)} Tools`
    : PERMISSION_LABELS[choice];
}

/** A principle proposal card's choices, in words; the area one gets its area's name (`optionLabel`). */
export const PRINCIPLE_VERDICT_LABELS: Readonly<Record<PrincipleVerdict, string>> = {
  [PrincipleVerdict.AcceptProject]: SCOPE_THIS_PROJECT,
  [PrincipleVerdict.AcceptYou]: SCOPE_ALL_PROJECTS,
  [PrincipleVerdict.AcceptArea]: SCOPE_THIS_AREA,
  [PrincipleVerdict.Reject]: 'Reject',
};

export const KIND_LABELS: Readonly<Record<InboxKind, string>> = {
  [InboxKind.Question]: 'Question',
  [InboxKind.Permission]: 'Permission',
  [InboxKind.Proposal]: 'Proposal',
  [InboxKind.Review]: 'Review',
  [InboxKind.Flag]: 'Flag',
  [InboxKind.Check]: 'Check',
  [InboxKind.Plan]: 'Plan',
  [InboxKind.PlaybookMoveReport]: 'Settings Moved',
  [InboxKind.Acceptance]: 'Acceptance',
  [InboxKind.Watchpoint]: 'Look',
  [InboxKind.Feedback]: 'Feedback',
};

/** An answer card's stored choices, by kind, in the words the builder reads on its buttons and in its history. */
const ANSWER_WORDS: Readonly<Partial<Record<InboxKind, Readonly<Record<string, string>>>>> = {
  [InboxKind.Acceptance]: {
    [AcceptanceChoice.Accept]: 'Looks Done',
    [AcceptanceChoice.Drop]: 'Not Needed',
    [AcceptanceChoice.SendBack]: 'Needs Work',
  },
  [InboxKind.Check]: { [CheckChoice.Approve]: 'Looks Good', [CheckChoice.SendBack]: 'Needs Work' },
  [InboxKind.Plan]: { [PlanChoice.Approve]: 'Start Building', [PlanChoice.SendBack]: 'Re-plan' },
};

/**
 * Stored choices that name 10db's own machinery, in the words a builder would say. The stored values stay as
 * they are, since cards already answered by them read them back.
 */
const CHOICE_WORDS: Readonly<Record<string, string>> = {
  'Spend More Attempts': 'Keep Trying',
  'Drop It': 'Drop This Work',
  'Abandon batch': 'Drop This Work',
  Retry: 'Try Again',
  'Retry start': 'Try Again',
  'Cancel task': 'Remove the Task',
  'Ship anyway': 'Ship It As It Is',
  'Ship without it': 'Ship Without This Task',
  Later: 'Decide Later',
  'Run these now': 'Run the Calls',
  'Run and Make Routine': 'Run Them and Stop Asking',
  // The git trust card, which names a folder where the stored label says checkout.
  'Trust the checkout as it is now': 'Trust It as It Is',
  // The Docker card.
  'Turn Docker on': 'Turn Docker On',
  'Keep it off': 'Keep It Off',
  // The hazard card.
  'Remove them': 'Remove Them',
  'Keep them': 'Keep Them',
  'Retry delivery': 'Send the Answer Again',
  sign_off: 'Commit the Page',
  'Remove worktree': 'Remove the Copy',
  'Remove anyway': 'Remove It Anyway',
  'Delete directory': 'Delete the Folder',
  'Remove Merged Worktrees': 'Remove the Merged Folders',
  'Switch to the base branch': 'Switch Branch',
  'Leave it': 'Leave It Here',
  'Switch back': 'Switch Back',
  'Delete Them': 'Delete the Branches',
};

/** A held run's answers, which share their stored labels with no other card's. */
const HELD_WORDS: Readonly<Record<string, string>> = {
  'Run These Now': 'Run the Skipped Calls',
  'Send Back': 'Tell It What to Do',
  'Cancel the Task': 'Stop the Task',
};

const ACCOUNT_WORDS: Readonly<Record<string, string>> = {
  [AccountCardChoice.Later]: 'Keep Waiting',
  [AccountCardChoice.CheckAgain]: 'Check Again',
  [AccountCardChoice.Stay]: 'Keep It There',
  [AccountCardChoice.MoveBack]: 'Move It Back',
  [AccountCardChoice.Confirm]: 'Confirm This Login',
  [AccountCardChoice.ClearModelAndMove]: 'Let 10db Choose Their Models',
};

/** Answers whose stored label is shared with other cards and means something on this one. */
function cardTypeWords(item: InboxItemDto, label: string): string | null {
  // The card that asks to let a host through: its buttons are the permission cards' own.
  if (item.detail?.['gateHost'] !== undefined) {
    if (label === 'Allow for the project') return PERMISSION_LABELS[PermissionChoice.AllowProject];
    if (label === 'Not now') return PERMISSION_LABELS[PermissionChoice.Deny];
  }
  // A card that lists waiting tasks, or a stuck card about one: nobody reads "dependency".
  if (WAITING_TASK_ANSWERS.has(label) && item.detail?.['causeSymptoms'] !== undefined)
    return WAITING_TASK_WORDS[label] ?? null;
  if (item.detail?.['stallCard'] !== undefined && label === 'Retry Dependency')
    return 'Run the Failed Task Again';
  if (item.detail?.['stallCard'] !== undefined && label === 'Drop Dependency')
    return 'Stop the Wait';
  // An account card's answers read as what they do to the account's work.
  if (item.detail?.[ACCOUNT_CARD_DETAIL] !== undefined) {
    const words = ACCOUNT_WORDS[label];
    if (words !== undefined) return words;
  }
  if (label === 'Cancel task') {
    const ids: unknown = item.detail?.['taskIds'];
    return Array.isArray(ids) && ids.length > 1 ? 'Remove the Tasks' : null;
  }
  if (isCardType(item, CardType.SkippedCalls) && label === 'Dismiss') return 'Leave Them Skipped';
  // A task changed a guardrail file: its two answers keep the change or put the file back.
  if (isCardType(item, CardType.GuardrailStray)) {
    if (label === 'Keep') return 'Keep the Change';
    if (label === 'Revert') return 'Put It Back';
  }
  // A claim deadlock: its answers are lettered for the tasks the card names.
  if (isCardType(item, CardType.ClaimDeadlock)) {
    const waits = /^(.+) Waits$/.exec(label)?.[1];
    if (waits !== undefined) return `Make ${waits} Wait`;
    const cancel = /^Cancel (.+)$/.exec(label)?.[1];
    if (cancel !== undefined) return `Stop Task ${cancel}`;
  }
  // A paused standing approval: its stored answers are one word each.
  if (item.detail?.['precedentConflict'] !== undefined) {
    if (label === 'Keep') return 'Allow It Again';
    if (label === 'Edit') return 'Change It';
    if (label === 'Remove') return 'Take It Away';
  }
  if (item.detail?.['passLocalhost'] === true && label === 'Discard') return 'Leave It Off';
  // A held run's card: its Run These Now, Send Back and Cancel the Task are its own.
  if (item.detail?.['heldRun'] !== undefined) return HELD_WORDS[label] ?? null;
  return null;
}

function isPermissionChoice(label: string): label is PermissionChoice {
  return Object.hasOwn(PERMISSION_LABELS, label);
}

function isPrincipleVerdict(label: string): label is PrincipleVerdict {
  return Object.hasOwn(PRINCIPLE_VERDICT_LABELS, label);
}

/** The acceptance card that asks the builder to try a change once it is in their hands. */
export function isTryItCard(item: InboxItemDto): boolean {
  return item.kind === InboxKind.Acceptance && item.detail?.['tryIt'] === true;
}

/** The try-it card's answers, in the words of a person asking for a quick test. */
const TRY_IT_WORDS: Readonly<Record<string, string>> = {
  [AcceptanceChoice.Accept]: 'Works',
  [AcceptanceChoice.SendBack]: 'Still Broken',
  [AcceptanceChoice.Drop]: 'Skip',
};

/**
 * The acceptance card that asks for the builder's own product call (declared Product and Taste): it is the
 * builder's call to make, so its answers read as that call, not as a check of the work.
 */
export function isProductCallCard(item: InboxItemDto): boolean {
  return (
    item.kind === InboxKind.Acceptance &&
    builderOwnsOf({ detail: item.detail, kind: item.kind }) === BuilderOwns.ProductAndTaste
  );
}

/** The product-call card's answers. The stored choices are the acceptance ones. */
const PRODUCT_CALL_WORDS: Readonly<Record<string, string>> = {
  [AcceptanceChoice.Accept]: 'Right As It Is',
  [AcceptanceChoice.Drop]: 'Not Needed',
  [AcceptanceChoice.SendBack]: 'Change It',
};

/** A proposal card about a principle: the daemon puts the principle's id in its detail. */
export function isPrincipleCard(item: InboxItemDto): boolean {
  return item.kind === InboxKind.Proposal && typeof item.detail?.['principleId'] === 'string';
}

/**
 * An option as the builder reads it. `area` is the name of the area a principle proposal is for, when
 * known; the area choice names it.
 */
export function optionLabel(
  item: InboxItemDto,
  option: InboxOption,
  area: string | null = null,
): string {
  if (item.kind === InboxKind.Permission && isPermissionChoice(option.label))
    return permissionWords(item, option.label);
  // A lane's question the run went ahead on: the option it assumed is the one to keep.
  if (item.detail?.[ASSUMED_OPTION_DETAIL] === option.label) return `Keep: ${option.label}`;
  if (mcpReview(item)) return MCP_APPROVAL_LABELS[option.label] ?? option.label;
  if (hookReview(item)) return HOOK_APPROVAL_LABELS[option.label] ?? option.label;
  if (isPrincipleCard(item) && isPrincipleVerdict(option.label)) {
    const words = PRINCIPLE_VERDICT_LABELS[option.label];
    return option.label === PrincipleVerdict.AcceptArea && area !== null
      ? `${words} (${area})`
      : words;
  }
  if (isTryItCard(item)) return TRY_IT_WORDS[option.label] ?? option.label;
  if (isProductCallCard(item)) return PRODUCT_CALL_WORDS[option.label] ?? option.label;
  if (item.kind === InboxKind.Proposal) {
    const words = proposalWords(item, option.label);
    if (words !== null) return words;
  }
  const words =
    ANSWER_WORDS[item.kind]?.[option.label] ??
    outOfMovesWords(item, option.label) ??
    cardTypeWords(item, option.label) ??
    CHOICE_WORDS[option.label] ??
    option.label;
  // A lane's own options are its words, shown as written; every other card's are 10db's stored values.
  return item.kind === InboxKind.Question ? words : plainLabel(words);
}

/** The kind a proposal's detail declares; the detail is JSON read back from the daemon, so it is parsed. */
const DeclaredProposalKind = z.enum(ProposalKind);

/** A proposal card's stored accept and reject, in the words of what accepting does for the kind it declares. */
function proposalWords(item: InboxItemDto, label: string): string | null {
  if (label === ProposalAnswer.Reject) return PROPOSAL_REJECT_LABEL;
  if (label !== ProposalAnswer.Accept) return null;
  const kind = DeclaredProposalKind.safeParse(item.detail?.['proposalKind']);
  return kind.success ? PROPOSAL_ACCEPT_LABELS[kind.data] : 'Accept';
}

/** A stored value written as an identifier (`looks_right`, `accept`), read as title-case words. */
const IDENTIFIER_LABEL = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

/**
 * A button never shows a stored value as it is kept: one written as an identifier reads as words, and any other
 * label is the card's own wording and stays as written.
 */
export function plainLabel(label: string): string {
  if (!IDENTIFIER_LABEL.test(label)) return label;
  return label
    .split('_')
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join(' ');
}
