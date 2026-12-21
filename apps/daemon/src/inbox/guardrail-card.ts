import {
  BatchId,
  CardType,
  GUARDRAIL_DIFF_DETAIL,
  isCardType,
  type InboxOption,
} from '@10db/contracts';
import { z } from 'zod';
import { fitTitle } from './card-words';

export { GUARDRAIL_DIFF_DETAIL };

/** The answers a card for a task's stray write to a guardrail file offers, shown as written. */
export const GuardrailStrayChoice = { Keep: 'Keep', Revert: 'Revert' } as const;
export type GuardrailStrayChoice = (typeof GuardrailStrayChoice)[keyof typeof GuardrailStrayChoice];

/** The answers a card for a pull request that changes a guardrail offers, shown as written. */
export const GuardrailPrChoice = { Merge: 'Merge', Close: 'Close' } as const;
export type GuardrailPrChoice = (typeof GuardrailPrChoice)[keyof typeof GuardrailPrChoice];

/** The `detail` key of a held pull request's card: the root batch it belongs to and the diff hash it was raised for. */
export const GUARDRAIL_HOLD_DETAIL = 'guardrailHold';

export const GuardrailHoldDetail = z.object({
  batchId: BatchId,
  /** The hash of the guardrail diff the card shows; null when the diff could not be read. */
  hash: z.string().nullable(),
  prUrl: z.string(),
});
export type GuardrailHoldDetail = z.infer<typeof GuardrailHoldDetail>;

/**
 * The title of the card for a pull request that changes guardrails: the label of the first kind, in the
 * list's order, and how many more kinds the pull request touches.
 */
export function guardrailPrTitle(labels: readonly string[], readable = true): string {
  const [first, ...more] = labels;
  const name = first ?? 'guardrails';
  const said = `A pull request changes your ${name}${more.length === 0 ? '' : ` and ${String(more.length)} more`}`;
  // A diff that could not be read offers only Close, so the title asks nothing.
  return fitTitle(readable ? `${said}. Merge it?` : said);
}

/**
 * What the card offers: Merge approves exactly the diff the card shows and turns on auto-merge, Close closes
 * the pull request. A diff that could not be read can't be approved, so its card only offers Close.
 */
export function guardrailPrOptions(readable: boolean): InboxOption[] {
  const close: InboxOption = {
    label: GuardrailPrChoice.Close,
    description: 'Closes the pull request without merging it.',
  };
  if (!readable) return [close];
  return [
    {
      label: GuardrailPrChoice.Merge,
      description:
        'Approves exactly the change shown above and lets the pull request merge as planned.',
    },
    close,
  ];
}

/** The title of the card for the guardrail `label` names: "A task changed your git guard. Keep the change?". */
export const guardrailStrayTitle = (label: string): string =>
  fitTitle(`A task changed your ${label}. Keep the change?`);

/** Whether a card is one of the guardrail stray-write cards: its marker, or the title of one raised before markers. */
export const isGuardrailStrayCard = (card: Parameters<typeof isCardType>[0]): boolean =>
  isCardType(card, CardType.GuardrailStray);

/** What the card offers: Keep trusts what is there, Revert puts the file back or removes it, keeping a copy. */
export function guardrailStrayOptions(tracked: boolean): InboxOption[] {
  return [
    {
      label: GuardrailStrayChoice.Keep,
      description:
        'Leaves the file as the task wrote it. 10db stops flagging this exact text at this path, and flags any other change.',
    },
    {
      label: GuardrailStrayChoice.Revert,
      description: tracked
        ? 'Puts back the committed file, so the task’s change is gone.'
        : 'Removes the file and keeps a copy of it in your home folder.',
    },
  ];
}
