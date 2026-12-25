import { ModelTier } from '@10db/contracts';

/**
 * Each maker's families and the rung the maker itself puts them on, with the maker's own words for it. Keyed
 * by the catalogue's family, never a model ID, so a new release in a family takes the rung without a change
 * here. A maker missing from the table is ranked by price.
 */
export const MAKER_LINES: Readonly<Record<string, Readonly<Record<string, ModelTier>>>> = {
  anthropic: {
    'claude-haiku': ModelTier.Efficient, // "lowest latency and price"
    'claude-sonnet': ModelTier.Balanced, // "best combination of speed and intelligence"
    'claude-opus': ModelTier.Capable, // "most capable"
    'claude-fable': ModelTier.Frontier, // "most capable, newest generation"
  },
  openai: {
    'gpt-luna': ModelTier.Efficient, // "most efficient"
    'gpt-terra': ModelTier.Balanced, // "balance intelligence and cost"
    'gpt-sol': ModelTier.Capable, // "most capable"
    'gpt-astra': ModelTier.Frontier, // "most capable, flagship"
  },
};
