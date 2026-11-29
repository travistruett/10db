import {
  AcceptanceChoice,
  CheckChoice,
  InboxKind,
  MCP_TOOL_GRANT_DETAIL,
  McpToolGrant,
  PermissionChoice,
  PlanChoice,
  PrincipleVerdict,
  type InboxItemDto,
  type InboxOption,
} from '@10db/contracts';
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
  [PermissionChoice.AllowProject]: 'Always Allow in This Project',
  [PermissionChoice.AllowChat]: 'For this command in this turn',
  // A card names its server (`permissionWords`); this is the reading when it does not.
  [PermissionChoice.AllowMcpServer]: 'Always allow every tool of this server in this project',
  [PermissionChoice.AlwaysInProject]: 'Always in This Project',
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
    ? `Always allow every ${grant.data.name} tool in this project`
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
  'Drop It': 'Give Up',
  'Abandon batch': 'Give Up',
  Retry: 'Try Again',
  'Retry start': 'Try Again',
};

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
  if (mcpReview(item)) return MCP_APPROVAL_LABELS[option.label] ?? option.label;
  if (isPrincipleCard(item) && isPrincipleVerdict(option.label)) {
    const words = PRINCIPLE_VERDICT_LABELS[option.label];
    return option.label === PrincipleVerdict.AcceptArea && area !== null
      ? `${words} (${area})`
      : words;
  }
  if (isTryItCard(item)) return TRY_IT_WORDS[option.label] ?? option.label;
  return ANSWER_WORDS[item.kind]?.[option.label] ?? CHOICE_WORDS[option.label] ?? option.label;
}
