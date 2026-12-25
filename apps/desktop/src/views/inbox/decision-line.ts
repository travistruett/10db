import {
  AcceptanceChoice,
  AcceptanceDetail,
  AcceptanceVerdict,
  InboxKind,
  ProposalKind,
  WatchpointCardDetail,
  type InboxItemDto,
} from '@10db/contracts';
import { isPrincipleCard, isProductCallCard, isTryItCard } from './permission-labels';

/** What the card's own state adds to its line: facts the card's data alone does not hold. */
export interface DecisionFacts {
  /** The batch answers a not-shipped flag offers. */
  readonly batch?: { readonly retry: boolean; readonly abandon: boolean };
  /** The flag closes itself when what it reports clears, so it has no Dismiss. */
  readonly closesItself?: boolean;
  /** How many cards a folded flag stands for; its Dismiss is Dismiss All above one. */
  readonly count?: number;
}

/** The unmet criteria an acceptance card lists, and whether it names something the task didn't ask for. */
export function acceptanceCounts(item: InboxItemDto): { unmet: number; extra: boolean } {
  const detail = AcceptanceDetail.safeParse(item.detail);
  if (!detail.success) return { unmet: 0, extra: false };
  return {
    unmet: detail.data.criteria.filter((c) => c.verdict !== AcceptanceVerdict.Met).length,
    extra: detail.data.unasked !== null,
  };
}

/** The card's header already counts what is unconfirmed, so the line says only where the work is and what the answers do. */
function acceptanceLine(item: InboxItemDto): string {
  if (isTryItCard(item)) {
    const skip = item.options.some((o) => o.label === AcceptanceChoice.Drop)
      ? ' Skip stops asking.'
      : '';
    return `Works keeps the change.${skip} Still Broken files a task to fix it.`;
  }
  const shipped =
    item.detail?.['reviewFollows'] === true ? 'The work moved on to review.' : 'Already shipped.';
  const drop = item.options.some((o) => o.label === AcceptanceChoice.Drop)
    ? ' Not Needed stops asking for it.'
    : '';
  if (isProductCallCard(item))
    return `${shipped} Right As It Is leaves it as it is.${drop} Change It files a task with your note.`;
  return `${shipped} Looks Done leaves it as it is.${drop} Needs Work files a task to fix it.`;
}

/** The card's body already names the areas the change touched, so the line says only what the answers do. */
const WATCHPOINT_LINE =
  'Nothing is waiting on this. Looks Right records it as a decision; Send Back files a follow-up task.';

/** A card that holds a pull request offers Merge and Send Back in place of Looks Right. */
const HELD_WATCHPOINT_LINE =
  'The pull request waits for your answer. Merge lets it go on; Send Back closes it and files a follow-up task.';

/** Until the pull request is open there is none for Send Back to close. */
const UNOPENED_WATCHPOINT_LINE =
  'The pull request waits for your answer. Merge lets it go on; Send Back files a follow-up task.';

function watchpointLine(item: InboxItemDto): string {
  const detail = WatchpointCardDetail.safeParse(item.detail);
  const held = detail.success ? detail.data.held : undefined;
  if (held === undefined) return WATCHPOINT_LINE;
  return held.prUrl === null ? UNOPENED_WATCHPOINT_LINE : HELD_WATCHPOINT_LINE;
}

/** A line of several, one per button, as "Name: what it does". */
function flagLine(item: InboxItemDto, facts: DecisionFacts): string | null {
  const { retry, abandon } = facts.batch ?? { retry: false, abandon: false };
  if (retry || abandon) {
    return [
      retry
        ? typeof item.detail?.['retryFirst'] === 'string'
          ? `Try Again: ${item.detail['retryFirst']}`
          : 'Try Again: Runs the checks and ships again. Nothing has been merged yet.'
        : null,
      abandon ? 'Drop This Work: Closes it without merging.' : null,
    ]
      .filter((clause) => clause !== null)
      .join('\n');
  }
  if (facts.closesItself === true || item.options.length > 0) return null;
  return (facts.count ?? 1) > 1 ? 'Dismiss All only hides these cards.' : DISMISS_LINE;
}

const DISMISS_LINE = 'Dismiss only hides this card.';

/** What accepting a proposal writes, by the kind it says; a card that does not say its kind gets no line. */
function proposalLine(item: InboxItemDto): string | null {
  if (isPrincipleCard(item)) return 'Accepting adds a rule.';
  const kind = item.detail?.['proposalKind'];
  if (kind === ProposalKind.NewTask) return 'Create Task adds it to the Board.';
  if (kind === ProposalKind.Watchpoint) return 'Accepting changes your watchpoints.';
  if (kind === ProposalKind.PlanReview)
    return 'Accepting adds a Plan Review step after the plan, while the plan is still being written.';
  return null;
}

/**
 * The sentence by a card's buttons saying what its answers do, built from the card's kind and counts, never
 * from the agent's words. Null where the options already name their effect.
 */
export function decisionLine(item: InboxItemDto, facts: DecisionFacts = {}): string | null {
  switch (item.kind) {
    case InboxKind.Acceptance:
      return acceptanceLine(item);
    case InboxKind.Watchpoint:
      return watchpointLine(item);
    case InboxKind.Check:
      // The card's body says how many commits are ready.
      return 'Looks Good merges the work and finishes the task.';
    case InboxKind.Plan:
      return 'Start Building begins the work. Re-plan sends the plan back with your note.';
    case InboxKind.Proposal:
      return proposalLine(item);
    case InboxKind.Flag:
      return flagLine(item, facts);
    // Their options already name their effect.
    case InboxKind.Permission:
    case InboxKind.Question:
    case InboxKind.Review:
      return null;
    case InboxKind.PlaybookMoveReport:
      return DISMISS_LINE;
    case InboxKind.Feedback:
      return 'Read the notes and send them on';
  }
}
