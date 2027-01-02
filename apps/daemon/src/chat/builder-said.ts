import {
  Answerer,
  ConversationItemAuthor,
  ConversationItemKind,
  InboxKind,
  PermissionChoice,
  cutWhole,
  isFromAgent,
  parseItemBody,
  type InboxItemDto,
} from '@10db/contracts';
import { getInboxItem, listItemsOfKind, type ChatRow, type DbReader } from '@10db/db';

/**
 * What the builder said in a conversation, for a judge that must know whether they asked for something. The session's
 * own judge is never shown it. Nothing else anyone wrote is here but the agent's questions, which a short answer is about.
 */

/** The builder's messages the judge is shown: the first, which says what the session is for, and the newest. */
const NEWEST = 15;
/** How much of each it is shown, both ends kept: a request is as often at the end as at the start. */
const SAID = 1200;
/** How much of what the agent asked in the reply before it, which a bare "yes" answers. */
const REPLY = 600;

/** The last `max` UTF-16 code units of `text`, never starting in the second half of a surrogate pair. */
const endOf = (text: string, max: number): string =>
  text.length <= max ? text : `…${text.slice(-max).replace(/^[\uDC00-\uDFFF]/, '')}`;

/** The questions in the end of a reply: what a short answer answers. What the agent claims is never shown. */
const askedIn = (reply: string): string =>
  endOf(reply, REPLY)
    .split(/\n+|(?<=[.!?])\s+(?=\p{Lu})/u)
    .filter((sentence) => sentence.trimEnd().endsWith('?'))
    .join(' ');

const bothEnds = (text: string): string =>
  text.length <= SAID ? text : `${cutWhole(text, SAID / 2)}\n${endOf(text, SAID / 2)}`;

/** What a Deny with no note says. */
export const NO = 'No.';

/** What the builder wrote or answered, and what the agent had asked before it, as a judge is shown it. */
export interface Said {
  readonly agent_asked?: string;
  readonly person_said: string;
}

/** One thing the builder said. */
export interface Spoken {
  readonly at: string;
  /** All of it: `shown` is cut. */
  readonly text: string;
  /** The card they pressed Deny on, where `noTo` knows it. */
  readonly no: InboxItemDto | null;
  readonly shown: Said;
}

/** One of them as it is stored: `asked` is what a card asked, and null for a message, which a reply came before. */
interface Found extends Pick<Spoken, 'at' | 'text' | 'no'> {
  readonly seq: number;
  readonly asked: string | null;
}

/**
 * What the builder wrote and answered in the conversation, oldest first. `noTo` is what a Deny on one of its cards was
 * a no to, or null where it takes nothing back.
 */
export function builderSaid(
  db: DbReader,
  conversationId: ChatRow['conversationId'],
  noTo: (card: InboxItemDto) => string | null,
): Spoken[] {
  const of = (kind: ConversationItemKind) => listItemsOfKind(db, conversationId, kind);
  const said: Found[] = [
    ...of(ConversationItemKind.Message).flatMap((item): Found[] => {
      const body = parseItemBody(ConversationItemKind.Message, item.body);
      // 10db's own lines and another agent's are stored as messages too; neither is the builder's word.
      const builders =
        item.author === ConversationItemAuthor.Builder &&
        body.purpose === undefined &&
        body.ours === undefined &&
        body.askedBy === undefined &&
        !isFromAgent(body.text) &&
        body.text.trim() !== '';
      return builders
        ? [{ seq: item.seq, at: item.createdAt, asked: null, text: body.text, no: null }]
        : [];
    }),
    ...of(ConversationItemKind.Card).flatMap((item): Found[] => {
      const card = getInboxItem(
        db,
        parseItemBody(ConversationItemKind.Card, item.body).inboxItemId,
      );
      if (card.answer?.answerer !== Answerer.Builder) return [];
      const { choice, note } = card.answer;
      // Given from the card's own chat, the answer is the builder's and its note may be the agent's.
      const own = note === undefined || isFromAgent(note) ? '' : note;
      const words = (said: string): string => [said, own].join('\n').trim();
      // When it was asked: the card is written again after its answer, and words never count as newer than they are.
      const at = item.createdAt;
      if (card.kind === InboxKind.Question) {
        const asked = askedIn(card.body) || card.body;
        return [{ seq: item.seq, at, asked, text: words(choice), no: null }];
      }
      const denied =
        card.kind === InboxKind.Permission && choice === PermissionChoice.Deny ? noTo(card) : null;
      return denied === null
        ? []
        : [{ seq: item.seq, at, asked: denied, text: words(NO), no: card }];
    }),
  ].sort((a, b) => a.seq - b.seq);
  const replies = of(ConversationItemKind.AgentMessage);
  const shown = said.length <= NEWEST + 1 ? said : [...said.slice(0, 1), ...said.slice(-NEWEST)];
  return shown.map(({ seq, at, asked, text, no }) => {
    const reply = replies.findLast((item) => item.seq < seq);
    const before =
      asked ??
      (reply === undefined
        ? ''
        : askedIn(parseItemBody(ConversationItemKind.AgentMessage, reply.body).text));
    return {
      at,
      text,
      no,
      shown: {
        ...(before === '' ? {} : { agent_asked: endOf(before, REPLY) }),
        person_said: bothEnds(text),
      },
    };
  });
}
