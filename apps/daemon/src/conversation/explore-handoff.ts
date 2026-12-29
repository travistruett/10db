import {
  ConversationItemKind,
  parseItemBody,
  type ConversationId,
  type ConversationItemId,
} from '@10db/contracts';
import {
  getItem,
  lastItems,
  listItems,
  markItemsDelivered,
  updateItem,
  type ConversationItemRow,
  type DbReader,
  type WriteContext,
} from '@10db/db';

// The hand-off note: before a session is left for a fresh one, it is sent a request, and its reply is the note.
// The request is an ordinary message 10db words, sent as a turn of its own. Here is what tells it apart and how
// it ends; the engine decides when it is asked.

/** How long the note's turn has before the fresh session starts without it. */
export const HANDOFF_DEADLINE_MS = 3 * 60_000;
export const HANDOFF_NOTICE = 'Continued in a fresh session from the hand-off note above.';
export const NO_HANDOFF_NOTICE =
  'No hand-off note could be written. Continued in a fresh session from the recent messages.';

/** How far back a restart looks for the request it left open. */
const OPEN_LOOKBACK = 50;

export function isHandoffRequest(item: ConversationItemRow): boolean {
  return (
    item.kind === ConversationItemKind.Message &&
    parseItemBody(item.kind, item.body).purpose === 'handoff'
  );
}

/** The request no turn has taken and nothing has ended, which a restart leaves waiting; null for none. */
export function openRequest(
  db: DbReader,
  conversationId: ConversationId,
): ConversationItemId | null {
  const open = lastItems(db, conversationId, OPEN_LOOKBACK).find(
    (item) =>
      item.kind === ConversationItemKind.Message &&
      item.deliveredAt === null &&
      isHandoffRequest(item) &&
      parseItemBody(item.kind, item.body).noted === undefined,
  );
  return open?.id ?? null;
}

/** Whether the session answered `request` with words of its own, which are the note. */
export function repliedTo(
  db: DbReader,
  conversationId: ConversationId,
  request: ConversationItemId,
): boolean {
  return listItems(db, conversationId, { afterSeq: getItem(db, request).seq }).some(
    (item) => item.kind === ConversationItemKind.AgentMessage && !item.partial,
  );
}

/** The request is over, its note written or not: it is never sent again. */
export function closeRequest(
  ctx: WriteContext,
  conversationId: ConversationId,
  request: ConversationItemId,
  noted: boolean,
): void {
  markItemsDelivered(ctx, conversationId, [request]);
  const { body } = getItem(ctx.tx, request);
  // A stored message's body is an object, and the write parses what it is given as a message's.
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return;
  updateItem(ctx, request, { body: { ...body, noted } });
}
