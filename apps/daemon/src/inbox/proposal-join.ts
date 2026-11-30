import { z } from 'zod';
import { ProposalId, type InboxItemDto } from '@10db/contracts';
import {
  getProposal,
  proposalSourceTask,
  updateInboxItem,
  type Json,
  type WriteContext,
} from '@10db/db';

/** The detail key of a proposal card that lists the other lanes' proposals joined to it. */
export const JOINED_PROPOSALS_DETAIL = 'joinedProposalIds';
/** The detail key of a proposal card that holds how many lanes asked for its work. */
export const ASKED_BY_LANES_DETAIL = 'askedByLanes';

/** The proposals joined to a proposal card; none on a card nothing joined. */
export function joinedProposalIds(detail: InboxItemDto['detail']): ProposalId[] {
  const parsed = z.array(ProposalId).safeParse(detail?.[JOINED_PROPOSALS_DETAIL]);
  return parsed.success ? parsed.data : [];
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Folds another lane's proposal for the same work into `card`, the open card of a waiting proposal: the
 * card lists it, and opens with how many lanes asked (the distinct tasks whose lanes raised its proposals)
 * and what the others called it. The joined proposal stays pending; the card's answer resolves it too.
 * Answers how many lanes asked.
 */
export function joinProposalCard(
  ctx: WriteContext,
  card: InboxItemDto,
  joining: ProposalId,
): number {
  const joined = [...new Set([...joinedProposalIds(card.detail), joining])];
  const original = ProposalId.parse(card.detail?.['proposalId']);
  const lanes = new Set(
    [original, ...joined].map((id) => proposalSourceTask(ctx.tx, id)?.id ?? `proposal:${id}`),
  );
  const asked = lanes.size;
  const heading = [
    `Asked by ${String(asked)} ${asked === 1 ? 'lane' : 'lanes'}.`,
    ...joined.map((id) => `Also asked as: ${oneLine(getProposal(ctx.tx, id).title)}`),
  ].join('\n');
  // A card joined before opens with the earlier heading, which this one replaces.
  const body =
    card.detail?.[ASKED_BY_LANES_DETAIL] === undefined
      ? card.body
      : card.body.slice(card.body.indexOf('\n\n') + 2);
  const detail: Record<string, Json> = {
    ...(card.detail ?? {}),
    [JOINED_PROPOSALS_DETAIL]: joined,
    [ASKED_BY_LANES_DETAIL]: asked,
  };
  updateInboxItem(ctx, card.id, { body: `${heading}\n\n${body}`, detail });
  return asked;
}
