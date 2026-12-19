import { z } from 'zod';
import { ASSUMED_OPTION_DETAIL } from './assumptions';
import { isBuilderCard, isWaitingCard } from './card-decider';
import type { InboxItemDto } from './entities';
import { InboxItemId } from './ids';
import { RoutedBy, SendState } from './states';

/** The detail key a card carries when it opened again too soon after closing to be worth a push. */
export const CARD_NO_PUSH = 'noPush';

/**
 * How long an ordinary builder card is held before the desktop notifies or the phone is pushed: a card answered
 * or withdrawn in that time never interrupts anyone. A Permission card, a card raised by an open chat and a
 * Workbench page-ready check are not held.
 */
export const ORDINARY_CARD_NOTIFY_HOLD_MS = 4 * 60_000;

/**
 * Whether a card that just opened is worth a notification: a builder card (every one is, whatever its urgency
 * says), not one triage is still placing, and not one that went straight out to someone, since neither needs
 * the builder, and not a question whose lane went ahead on an option. The desktop's notification and the phone's push both read this, so the two cannot disagree.
 */
export function shouldNotifyOpened(item: InboxItemDto): boolean {
  if (!isBuilderCard(item)) return false;
  // A failure that still waits for 10db reaches the builder when its wait ends, not before.
  if (isWaitingCard(item)) return false;
  // A cause that reopened soon after it closed is on the board but never pushed again.
  if (item.detail?.[CARD_NO_PUSH] === true) return false;
  // A question the lane already went ahead on holds nothing: it stays in the Inbox to be answered, quietly.
  if (item.detail?.[ASSUMED_OPTION_DETAIL] !== undefined) return false;
  if (item.routedBy === RoutedBy.TriagePending) return false;
  const send = item.send;
  if (send?.state === SendState.Sent || send?.state === SendState.Sending) return false;
  // A draft nothing holds goes out by itself (Send Without Asking): it needs nothing from the builder.
  return !(send?.state === SendState.Draft && send.heldBy === null);
}

const ReturnedData = z.object({ returned: z.literal(true), inboxItemId: InboxItemId });

/**
 * The card whose send a change just brought back to the builder (its return clock newly set), or null for any
 * other change. It is the one send change worth a notification, since the card was out of the builder's Open
 * list until then.
 */
export function cardOfReturnedSend(data: unknown): InboxItemId | null {
  const parsed = ReturnedData.safeParse(data);
  return parsed.success ? parsed.data.inboxItemId : null;
}

const TriagedData = z.object({ toBuilder: z.boolean() });

/** Whether triage left a card with the builder, which is when it becomes worth a notification. */
export function triagedToBuilder(data: unknown): boolean {
  const parsed = TriagedData.safeParse(data);
  return parsed.success && parsed.data.toBuilder;
}
