import {
  CARD_WAITS_UNASKED,
  CARD_WAITS_UNTIL,
  EventType,
  InboxState,
  isWaitingCard,
  type InboxItemDto,
  type InboxItemId,
} from '@10db/contracts';
import { getInboxItem, listInbox, updateInboxItem, type Json, type WriteContext } from '@10db/db';
import type { StateStore } from '../events';

/** How long a failure waits for 10db and the agents to settle it before it is the builder's. */
export const CARD_WAIT_MS = 30 * 60_000;

/** A card whose fold key was open or closed within this long is not made to wait again: the failure is back. */
export const CARD_WAIT_REPEAT_MS = 24 * 60 * 60_000;

/** The `waitsUntil` a card inserted at `now` carries. */
export function waitsUntilFrom(now: string): string {
  return new Date(Date.parse(now) + CARD_WAIT_MS).toISOString();
}

/** A card's detail without the wait: what it was stored with, or what it becomes when the wait ends. */
export function withoutWait(detail: InboxItemDto['detail']): Record<string, Json> {
  return Object.fromEntries(
    Object.entries(detail ?? {}).filter(([key]) => key !== CARD_WAITS_UNTIL),
  );
}

/**
 * Ends a waiting card's wait in the caller's write: the key goes and `inbox.triaged` says the card is the
 * builder's now, so the desktop and the phone tell them as they do for a card that just opened. The removed key
 * is the record that it was announced. A card that is not waiting is left as it is.
 */
export function endWait(ctx: WriteContext, item: InboxItemDto): InboxItemDto {
  if (!isWaitingCard(item)) return item;
  const updated = updateInboxItem(ctx, item.id, { detail: withoutWait(item.detail) });
  ctx.emit({
    type: EventType.InboxTriaged,
    entityType: 'inbox',
    entityId: item.id,
    data: { routedBy: item.routedBy, toBuilder: true },
  });
  return updated;
}

/**
 * Whether the wait's time has passed. A value that does not parse, or lies further ahead than a wait lasts (the
 * clock was wrong when it was written), counts as passed, so nothing is hidden for good but a card no one is asked.
 */
function isDue(waitsUntil: unknown, now: string): boolean {
  if (waitsUntil === CARD_WAITS_UNASKED) return false;
  if (typeof waitsUntil !== 'string') return true;
  const at = Date.parse(waitsUntil);
  return Number.isNaN(at) || at <= Date.parse(now) || at > Date.parse(now) + CARD_WAIT_MS;
}

/**
 * Ends the wait of every open card whose time has come, each in its own write, so a card that cannot be
 * written never leaves the others hidden. `onError` hears each failure. Returns how many it ended.
 */
export function endDueWaits(
  state: StateStore,
  onError: (error: unknown, card: InboxItemId) => void,
): number {
  let ended = 0;
  const due = state.write((ctx) =>
    listInbox(ctx.tx, { states: [InboxState.Open] })
      .filter((item) => isWaitingCard(item) && isDue(item.detail?.[CARD_WAITS_UNTIL], ctx.now))
      .map((item) => item.id),
  );
  for (const id of due) {
    try {
      state.write((ctx) => {
        const item = getInboxItem(ctx.tx, id);
        // Answered or closed since it was read: nothing to announce.
        if (item.state !== InboxState.Open) return;
        endWait(ctx, item);
        ended += 1;
      });
    } catch (error) {
      onError(error, id);
    }
  }
  return ended;
}
