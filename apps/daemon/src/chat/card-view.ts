import { clipText, type InboxItemDto } from '@10db/contracts';
import { inboxCardContext, targetTaskIds, type DbReader } from '@10db/db';

// What `get_inbox_card` answers: one card as the Inbox shows it, small enough to read before each answer.

/** Characters kept of the card's words. */
const BODY_TEXT = 5_000;
/** Characters kept of what the card carries besides its words: a hook's command, a call's input, a review. */
const DETAIL_TEXT = 8_000;
/** The last messages of the conversation the card came from. */
const MESSAGES = 6;
const MESSAGE_TEXT = 1_500;

/** The card's detail whole, or the start of it as text when it is long. */
function detailView(detail: InboxItemDto['detail']): InboxItemDto['detail'] | string {
  const text = JSON.stringify(detail);
  return text.length <= DETAIL_TEXT ? detail : clipText(text, DETAIL_TEXT);
}

/** What the card says, the answers it offers, what it is about, and how it was answered once it was. */
export function cardForChat(db: DbReader, card: InboxItemDto) {
  return {
    card: {
      id: card.id,
      kind: card.kind,
      title: card.title,
      text: clipText(card.body, BODY_TEXT),
      // Numbered as the card draws them, so an answer is named by what the builder sees and can press.
      answers: card.options.map(({ label, description }, index) => ({
        number: index + 1,
        label,
        description,
      })),
      recommended: card.recommendation,
      detail: detailView(card.detail),
      raisedAt: card.createdAt,
    },
    stands: { state: card.state, answer: card.answer },
    /** The tasks it is about, for `get_task`. */
    taskIds: targetTaskIds(db, card.targets),
    lastMessages: inboxCardContext(db, card.id, MESSAGES).messages.map(({ author, text, at }) => ({
      author,
      at,
      text: clipText(text, MESSAGE_TEXT),
    })),
  };
}
