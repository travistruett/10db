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
 * A principle card whose area is gone, in words that are still true: the area's answer and the project's both say where
 * the rule goes. Only words change, never the options, their order or the recommendation: each surface that draws a
 * card reads its keys and its default answer from the stored one. Every other card reads as stored.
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
  const words: Readonly<Record<string, string>> = {
    [PrincipleVerdict.AcceptProject]: `Makes it a rule for ${where}.`,
    [PrincipleVerdict.AcceptArea]: `That area is gone, so this makes it a rule for ${where} too.`,
  };
  return {
    ...item,
    // The daemon's line about where it was proposed, rewritten with the rest of the card.
    body: item.body.replace(
      /Proposed for one area of this project \([^)\n]*\)\./,
      `The area it was proposed for is gone. Accepting it here makes it a rule for ${where}.`,
    ),
    options: item.options.map((option) => ({
      ...option,
      description: words[option.label] ?? option.description,
    })),
  };
}
