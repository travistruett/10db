/** The `detail` key a card's writer sets to say what kind of card it is, so no code has to read its words. */
export const CARD_TYPE = 'cardType';

export const CardType = {
  TaskFailed: 'task_failed',
  SkippedCalls: 'skipped_calls',
  SettingsChanged: 'settings_changed',
  StrayWrite: 'stray_write',
  GuardrailStray: 'guardrail_stray',
  ForeignClaimWrite: 'foreign_claim_write',
  ClaimDeadlock: 'claim_deadlock',
  SigningInSetup: 'signing_in_setup',
  AppProof: 'app_proof',
} as const;
export type CardType = (typeof CardType)[keyof typeof CardType];

/**
 * The titles a card of each type carried before its writer set the marker. A card raised then stays open
 * under them, so this is the one place that still reads a title; it goes once none of them can be open.
 */
const EARLIER_TITLES: Readonly<Record<CardType, RegExp>> = {
  [CardType.TaskFailed]: /^(?:Task|Workstream) failed: /,
  [CardType.SkippedCalls]: /^Skipped while you were away: /,
  [CardType.SettingsChanged]: /^Settings changed in /,
  [CardType.StrayWrite]:
    /^(?:A file changed that no task was working on|Write outside every claim$|\d+ (?:files changed that no task was working on|writes outside every claim)$)/,
  [CardType.GuardrailStray]: /^A (?:task|lane) edited your /,
  [CardType.ForeignClaimWrite]:
    /^(?:Write inside another task's claim|A task wrote in files another task holds)$/,
  [CardType.ClaimDeadlock]: /^Claim deadlock: /,
  [CardType.SigningInSetup]: /^10db is setting up .+'s picture sign-in$/,
  [CardType.AppProof]: /(?:'s app is set up|^10db\.json's pull request was closed)$/,
};

/** Whether a title is one a card of `type` carried before its writer set the marker. */
const isEarlierCardTitle = (title: string, type: CardType): boolean =>
  EARLIER_TITLES[type].test(title);

/** The `detail` of a card of `type`, to spread into the card's own. */
export const cardType = (type: CardType): Record<string, string> => ({ [CARD_TYPE]: type });

/** Whether a card is of `type`: its marker says so, or, for a card raised before markers, its old title does. */
export function isCardType(
  card: { readonly title: string; readonly detail?: Readonly<Record<string, unknown>> | null },
  type: CardType,
): boolean {
  const marked = card.detail?.[CARD_TYPE];
  if (marked !== undefined) return marked === type;
  return isEarlierCardTitle(card.title, type);
}

/** Whether a card is a failed-run card: its marker, or the title of one raised before markers (`isCardType`). */
export function isFailedRunCard(card: {
  readonly title: string;
  readonly detail?: Readonly<Record<string, unknown>> | null;
}): boolean {
  return isCardType(card, CardType.TaskFailed);
}
