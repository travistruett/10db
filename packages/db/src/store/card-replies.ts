import {
  ConversationItemAuthor,
  ConversationItemKind,
  EventType,
  IN_TURN_STATES,
  InboxState,
  parseItemBody,
  type ConversationId,
  type InboxItemDto,
  type InboxItemId,
} from '@10db/contracts';
import { and, asc, desc, eq, gte, inArray, isNull, ne } from 'drizzle-orm';
import * as schema from '../schema';
import { getItem } from './conversation-items';
import { toInboxItemDtos } from './inbox';
import { ofActiveProject } from './projects';
import type { DbReader } from './store';

/** What an agent said about a card the builder had asked about, once the card had closed and could not show it. */
export interface CardReply {
  readonly card: InboxItemDto;
  /** When the newest reply ended. */
  readonly at: string;
  /** The newest reply. */
  readonly text: string;
}

const { chats, conversations, conversationItems, events, inboxItems } = schema;

/** When the card left Open for good; its own time is moved again by each step of delivering the answer. */
function closedAt(db: DbReader, id: InboxItemId): string | null {
  const changes = db
    .select({ data: events.data, at: events.at })
    .from(events)
    .where(
      and(
        eq(events.entityType, 'inbox'),
        eq(events.entityId, id),
        eq(events.type, EventType.InboxChanged),
      ),
    )
    .orderBy(desc(events.seq))
    .all();
  const reopened = changes.findIndex(({ data }) => data['state'] === InboxState.Open);
  return (reopened === -1 ? changes : changes.slice(0, reopened)).at(-1)?.at ?? null;
}

/**
 * The newest finished reply of a card's chat, when a question asked before `closed` was answered after it; else
 * null. The reply under way is left out, so nothing shows half an answer and an earlier one stays.
 */
function lateReply(
  db: DbReader,
  conversationId: ConversationId,
  closed: string,
  inTurn: boolean,
): { readonly at: string; readonly text: string } | null {
  const said = db
    .select({
      id: conversationItems.id,
      kind: conversationItems.kind,
      author: conversationItems.author,
      createdAt: conversationItems.createdAt,
      updatedAt: conversationItems.updatedAt,
    })
    .from(conversationItems)
    .where(
      and(
        eq(conversationItems.conversationId, conversationId),
        inArray(conversationItems.kind, [
          ConversationItemKind.Message,
          ConversationItemKind.AgentMessage,
        ]),
      ),
    )
    .orderBy(asc(conversationItems.seq))
    .all();
  const lastAsked = said.findLastIndex((item) => item.author === ConversationItemAuthor.Builder);
  const finished = inTurn ? said.slice(0, lastAsked) : said;
  // The last question came before the card closed, and nothing was said to one that did.
  let askedBefore = false;
  let unanswered = false;
  let late = false;
  for (const item of finished) {
    if (item.author === ConversationItemAuthor.Builder) {
      askedBefore = item.createdAt <= closed;
      unanswered ||= askedBefore;
    } else if (item.updatedAt <= closed) unanswered = false;
    else late ||= askedBefore || unanswered;
  }
  const newest = finished.findLast((item) => item.kind === ConversationItemKind.AgentMessage);
  if (!late || newest === undefined) return null;
  const { text } = parseItemBody(ConversationItemKind.AgentMessage, getItem(db, newest.id).body);
  return { at: newest.updatedAt, text };
}

/**
 * The closed cards with a reply the builder was still waiting for when they closed, whose newest reply ended at or
 * after `since`. An archived chat was dealt with.
 */
export function cardRepliesAfterClose(db: DbReader, since: string): CardReply[] {
  return db
    .select({ conversationId: conversations.id, state: conversations.state, card: inboxItems })
    .from(chats)
    .innerJoin(inboxItems, eq(inboxItems.id, chats.aboutCardId))
    .innerJoin(conversations, eq(conversations.id, chats.conversationId))
    .where(
      and(
        ne(inboxItems.state, InboxState.Open),
        isNull(chats.archivedAt),
        gte(conversations.updatedAt, since),
        ofActiveProject(chats.projectId),
      ),
    )
    .all()
    .flatMap(({ conversationId, state, card }) => {
      const closed = closedAt(db, card.id) ?? card.updatedAt;
      const reply = lateReply(
        db,
        conversationId,
        closed,
        state !== null && IN_TURN_STATES.has(state),
      );
      if (reply === null || reply.at < since) return [];
      return toInboxItemDtos(db, [card]).map((dto) => ({ card: dto, ...reply }));
    });
}
