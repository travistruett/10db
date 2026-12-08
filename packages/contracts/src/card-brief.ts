import { z } from 'zod';
import type { InboxOption } from './entities';

/** The `detail` key a builder card's brief is stored under, beside `detail.opens` and `detail.closesItself`. */
export const CARD_BRIEF = 'brief';

/** The `detail` key of the one line saying why the card recommends the answer it does. */
export const RECOMMENDATION_REASON_DETAIL = 'recommendationReason';

/** The `detail` key of the note a card's try-again answer starts with, which the builder can edit. */
export const RETRY_NOTE_DETAIL = 'retryNote';

/** The try-again answer's label, and the note its field starts with. */
export const RetryNote = z.strictObject({
  choice: z.string().min(1),
  note: z.string().min(1),
});
export type RetryNote = z.infer<typeof RetryNote>;

/**
 * What a builder card opens with, in 10db's words and never a model's: what happened, why the card is the
 * builder's, what a leftover does, and any facts 10db checked. What each button does is the option's own
 * `description`, so the four lines the builder reads are these three fields and the options.
 */
export const CardBrief = z.strictObject({
  /** One plain sentence: the outcome, then the work. */
  happened: z.string().min(1).max(200),
  /** Why only the builder can settle it: which of the seven things they own is at stake. */
  yours: z.string().min(1).max(300),
  /** Up to three facts 10db tried or checked, in the past tense. */
  did: z.array(z.string().min(1).max(200)).max(3),
  /** What happens if the card is left. */
  ifLeft: z.string().min(1).max(200),
});
export type CardBrief = z.infer<typeof CardBrief>;

/** A brief or its options break the grammar: a button with no line saying what it does. */
export class CardBriefError extends Error {
  override readonly name = 'CardBriefError';
}

/**
 * The card's detail with its brief stored in it. Every option must say what it does, since the brief's third
 * line is those descriptions; one that does not is refused at the write, not shown as a bare button.
 */
export function withBrief<V>(
  detail: Readonly<Record<string, V>> | undefined,
  brief: CardBrief,
  options: readonly Pick<InboxOption, 'label' | 'description'>[] = [],
): Record<string, V | CardBrief> {
  const parsed = CardBrief.parse(brief);
  const silent = options.find((option) => option.description.trim() === '');
  if (silent !== undefined)
    throw new CardBriefError(`the answer "${silent.label}" has no line saying what it does`);
  return { ...detail, [CARD_BRIEF]: parsed };
}

/** The brief a stored card carries, or null for a card raised without one. */
export function briefOf(card: {
  readonly detail: Record<string, unknown> | null;
}): CardBrief | null {
  const parsed = CardBrief.safeParse(card.detail?.[CARD_BRIEF]);
  return parsed.success ? parsed.data : null;
}
