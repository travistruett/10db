import { ModelTier } from '@10db/contracts';

/** One of a maker's own lines: the rung it sells the family as, in its own words. */
export interface MakerLine {
  readonly tier: ModelTier;
  readonly says: string;
}

/**
 * Each maker's families and the rung the maker itself puts them on. Keyed by the catalogue's family, never a
 * model ID, so a new release in a family takes the rung without a change here. A maker missing from the table
 * is ranked by price.
 */
export const MAKER_LINES: Readonly<Record<string, Readonly<Record<string, MakerLine>>>> = {
  anthropic: {
    'claude-haiku': { tier: ModelTier.Efficient, says: 'lowest latency and price' },
    'claude-sonnet': {
      tier: ModelTier.Balanced,
      says: 'best combination of speed and intelligence',
    },
    'claude-opus': { tier: ModelTier.Capable, says: 'most capable' },
    'claude-fable': { tier: ModelTier.Frontier, says: 'most capable, newest generation' },
  },
  openai: {
    'gpt-luna': { tier: ModelTier.Efficient, says: 'most efficient' },
    'gpt-terra': { tier: ModelTier.Balanced, says: 'balance intelligence and cost' },
    'gpt-sol': { tier: ModelTier.Capable, says: 'most capable' },
    'gpt-astra': { tier: ModelTier.Frontier, says: 'most capable, flagship' },
  },
};
