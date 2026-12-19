import {
  BuilderOwns,
  CardDecider,
  decisionDetail,
  type CardDecision,
  type CardResolvesWhen,
} from '@10db/contracts';

/** What a card asks of the builder: an ask needs an answer, a notice is only told, a status shows state. */
export const CardTier = { Ask: 'ask', Notice: 'notice', Status: 'status' } as const;
export type CardTier = (typeof CardTier)[keyof typeof CardTier];

/** What a stored flag can be: a notice is an event and never a card. */
export type StoredTier = typeof CardTier.Ask | typeof CardTier.Status;

/** How an open card closes. */
export type CardClosesWhen =
  | { readonly by: 'answer' }
  | { readonly by: 'event'; readonly when: CardResolvesWhen }
  /** Names the code that withdraws or resolves it. */
  | { readonly by: 'withdrawn'; readonly when: string };

export const BY_ANSWER: CardClosesWhen = { by: 'answer' };

/** The builder decides this card, and it is the given one of the seven things only they own. */
export function decidedByBuilder(owns: BuilderOwns): CardDecision {
  return { decider: CardDecider.Builder, owns };
}

/**
 * The decision a read, host or tool permission card stores: the builder's, as one of their guardrails (what
 * their project lets an agent do). Without it the card reads as a one-way door, which it is not.
 */
export const GUARDRAILS_DECISION_DETAIL = decisionDetail(decidedByBuilder(BuilderOwns.Guardrails));

/** 10db settles this card itself: it is stored but never in Open, never pushed, and shows in Activity. */
export function decidedByRule(): CardDecision {
  return { decider: CardDecider.Rule };
}
