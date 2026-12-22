import { BuilderOwns, builderOwnsOf, InboxKind, type InboxItemDto } from '@10db/contracts';

/** Why a decision is the builder's and not 10db's, in a few words, by what of theirs it touches. */
const WHY_YOU: Readonly<Record<BuilderOwns, string>> = {
  [BuilderOwns.Money]: 'it spends your money',
  [BuilderOwns.OneWayDoor]: "it can't be undone",
  [BuilderOwns.Guardrails]: 'it changes what agents are allowed to do',
  [BuilderOwns.ProductAndTaste]: 'it decides what your product does',
  [BuilderOwns.Promise]: 'it goes to other people in your name',
  [BuilderOwns.YourHands]: 'it needs something only you can do',
  [BuilderOwns.OutOfMoves]: '10db tried, and is out of moves',
};

/** The one line every decision card shows on why it came to the builder; null for a card that is no one's to settle. */
export function whyYou(item: Pick<InboxItemDto, 'detail' | 'kind'>): string | null {
  // A permission is a one-way door by default, yet what makes it theirs is the line it asks to cross.
  if (item.kind === InboxKind.Permission) return 'an agent asks for more than you allow it';
  const owns = builderOwnsOf(item);
  return owns === null ? null : WHY_YOU[owns];
}
