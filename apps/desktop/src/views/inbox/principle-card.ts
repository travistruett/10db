import {
  KnowledgeScope,
  PrincipleVerdict,
  ProposalId,
  type AreaDef,
  type InboxItemDto,
  type PrincipleDto,
} from '@10db/contracts';
import { useProposals } from '../../daemon/knowledge-queries';
import { isPrincipleCard } from './permission-labels';

/**
 * The principle a proposal card asks about, as the Knowledge view's proposals list it: its kind and
 * the area it is for. Null while it loads, for a card about no principle, and when `enabled` is false
 * (a card nobody has opened needs none of it).
 */
export function usePrincipleOf(item: InboxItemDto, enabled: boolean): PrincipleDto | null {
  const principleCard = isPrincipleCard(item);
  const proposals = useProposals(item.projectId, enabled && principleCard);
  if (!principleCard) return null;
  // The detail is JSON read back from the daemon: a boundary, so parse it.
  const id = ProposalId.safeParse(item.detail?.['proposalId']);
  if (!id.success) return null;
  return proposals.data?.find((p) => p.id === id.data)?.principle ?? null;
}

/**
 * A principle card whose area is gone, in words that are still true: the area is neither offered nor named, and the
 * project answer says where it puts the rule. Every other card, and one still loading, reads as stored.
 */
export function landedCard(
  item: InboxItemDto,
  principle: PrincipleDto | null,
  areas: readonly AreaDef[] | undefined,
): InboxItemDto {
  if (principle === null || areas === undefined) return item;
  const stands =
    principle.scope === KnowledgeScope.Area && areas.some(({ name }) => name === principle.area);
  if (stands || !item.options.some((o) => o.label === PrincipleVerdict.AcceptArea)) return item;
  const { parts } = principle.tags;
  const where = parts.length === 0 ? 'all of this project' : parts.join(', ');
  const gone = `The area it was proposed for is gone. Makes it a rule for ${where}.`;
  return {
    ...item,
    // The daemon's line about where it was proposed, rewritten with the rest of the card.
    body: item.body.replace(/Proposed for one area of this project \([^)\n]*\)\./, gone),
    recommendation:
      item.recommendation === PrincipleVerdict.AcceptArea
        ? PrincipleVerdict.AcceptProject
        : item.recommendation,
    options: item.options.flatMap((option) => {
      if (option.label === PrincipleVerdict.AcceptArea) return [];
      return option.label === PrincipleVerdict.AcceptProject
        ? [{ ...option, description: gone }]
        : [option];
    }),
  };
}
