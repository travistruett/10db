import {
  ConversationItemAuthor,
  ConversationItemId,
  ConversationItemKind,
  NotFoundError,
  parseItemBody,
  SecondOpinionState,
  type ConversationId,
  type SecondOpinionBody,
  type SecondOpinionId,
} from '@10db/contracts';
import {
  chatOfConversation,
  getItem,
  insertItem,
  listItems,
  listItemsOfKind,
  updateItem,
  type ChatRow,
  type DbReader,
  type WriteContext,
} from '@10db/db';

// A second opinion is one `second_opinion` item in the asking chat's conversation. Its id is the item's id, so
// everything that holds the opinion's id can read the item.

/** The item id an opinion is stored under: the same text, read as the item kind's id. */
const itemIdOf = (id: SecondOpinionId): ConversationItemId => ConversationItemId.parse(id);

/** The opinion `id`, with the conversation it is drawn in. */
export function readOpinion(
  db: DbReader,
  id: SecondOpinionId,
): { readonly body: SecondOpinionBody; readonly conversationId: ConversationId } {
  const item = getItem(db, itemIdOf(id));
  if (item.kind !== ConversationItemKind.SecondOpinion)
    throw new NotFoundError('second opinion', id);
  return {
    body: parseItemBody(ConversationItemKind.SecondOpinion, item.body),
    conversationId: item.conversationId,
  };
}

/** The chat an opinion was asked from. */
export function chatOfOpinion(db: DbReader, conversationId: ConversationId): ChatRow {
  const chat = chatOfConversation(db, conversationId);
  if (chat === null) throw new NotFoundError('chat of conversation', conversationId);
  return chat;
}

/** A chat's opinions, oldest first. */
export function opinionsOf(db: DbReader, conversationId: ConversationId): SecondOpinionBody[] {
  return listItemsOfKind(db, conversationId, ConversationItemKind.SecondOpinion).map((item) =>
    parseItemBody(ConversationItemKind.SecondOpinion, item.body),
  );
}

/** The chat's Draft: at most one exists. */
export function draftOf(db: DbReader, conversationId: ConversationId): SecondOpinionBody | null {
  return opinionsOf(db, conversationId).find((o) => o.state === SecondOpinionState.Draft) ?? null;
}

/**
 * Whether the builder typed a message after the item at `seq`: a line 10db posted to the agent (a purpose is
 * set) is not the builder's own.
 */
export function builderTypedAfter(
  db: DbReader,
  conversationId: ConversationId,
  seq: number,
): boolean {
  return listItems(db, conversationId, { afterSeq: seq }).some(
    (item) =>
      item.kind === ConversationItemKind.Message &&
      parseItemBody(item.kind, item.body).purpose === undefined,
  );
}

/** The newest opinion's item, for a rule that reads its place in the transcript. */
export function newestOpinionSeq(db: DbReader, conversationId: ConversationId): number | null {
  const items = listItemsOfKind(db, conversationId, ConversationItemKind.SecondOpinion);
  return items.at(-1)?.seq ?? null;
}

/** Adds the opinion to the chat's transcript, in the caller's write. */
export function insertOpinion(
  ctx: WriteContext,
  conversationId: ConversationId,
  body: SecondOpinionBody,
): void {
  insertItem(ctx, conversationId, {
    id: itemIdOf(body.id),
    author: ConversationItemAuthor.System,
    kind: ConversationItemKind.SecondOpinion,
    body,
  });
}

/** Stores the opinion as it now stands, in the caller's write; the window redraws its card. */
export function saveOpinion(ctx: WriteContext, body: SecondOpinionBody): void {
  updateItem(ctx, itemIdOf(body.id), { body });
}
