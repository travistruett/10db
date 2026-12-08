import type { ConversationItemDto } from '@10db/contracts';

// A second opinion's item is stored before the turn that writes its brief ends: the button stores it and then
// asks, and the agent's tool stores it mid-turn. The dialog needs it at once, so the card is moved where it is
// drawn instead: under that turn, which ends at the next message, or at the foot while none follows. Only the
// stored order is read, so a reload draws the same.

export function cardsAfterTheirTurns<E extends { readonly id: string }>(
  entries: readonly E[],
  items: readonly ConversationItemDto[],
): readonly E[] {
  /** Each card's id, to the message it is drawn before; null for the foot. */
  const places = new Map<string, string | null>();
  items.forEach((item, index) => {
    if (item.kind !== 'second_opinion') return;
    // The button's card is followed by 10db's own ask, which opens its turn rather than ending it.
    const next = items[index + 1];
    const asked = next?.kind === 'message' && next.purpose === 'carry_on';
    const following = items.slice(index + (asked ? 2 : 1)).find((i) => i.kind === 'message');
    places.set(item.id, following?.id ?? null);
  });
  const cards = entries.filter((entry) => places.has(entry.id));
  const placed = entries
    .filter((entry) => !places.has(entry.id))
    .flatMap((entry) => [...cards.filter((card) => places.get(card.id) === entry.id), entry]);
  return [...placed, ...cards.filter((card) => places.get(card.id) === null)];
}
