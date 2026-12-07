import { ProposalId, type InboxItemDto } from '@10db/contracts';
import { getProposal, resolveProposal, type WriteContext } from '@10db/db';
import { joinedProposalIds } from './proposal-join';
import { resolveCard } from './service';

/**
 * Closes a waiting proposal's card once 10db filed its work as a lane's prerequisite. Its proposal and
 * those joined to it count as accepted: a rejected one would read as work the builder turned down.
 */
export function closeCardAsFiled(ctx: WriteContext, card: InboxItemDto, title: string): void {
  const reason = `10db filed this work as the task "${title}", a prerequisite`;
  const ids = [ProposalId.parse(card.detail?.['proposalId']), ...joinedProposalIds(card.detail)];
  for (const id of ids) {
    if (getProposal(ctx.tx, id).status !== 'pending') continue;
    resolveProposal(ctx, id, { status: 'accepted', rationale: reason });
  }
  resolveCard(ctx, card.id, reason);
}
