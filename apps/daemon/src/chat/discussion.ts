import {
  ChatTitleSource,
  ConversationOwnerKind,
  ConversationProfile,
  ConversationState,
  cutTitle,
  mintId,
  type ChatId,
  type InboxItemId,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import {
  cardDiscussion,
  getInboxItem,
  getTask,
  insertChat,
  insertConversation,
  setChatTitle,
  taskDiscussion,
  type WriteContext,
} from '@10db/db';
import type { StateStore } from '../events';

/** What a chat is started to ask about, by the column that names it. */
type About = { readonly aboutTaskId: TaskId } | { readonly aboutCardId: InboxItemId };

/**
 * A chat to ask about one thing in, on its project's account. It starts no turn, and its tab is closed: it is read
 * where the question was asked, and Open in Sessions gives it a tab. It is named for the thing in the builder's
 * lists; the agent is told only the thing's id and reads the rest.
 */
function startDiscussion(
  ctx: WriteContext,
  { projectId, title }: { readonly projectId: ProjectId; readonly title: string },
  about: About,
): ChatId {
  const id = mintId('Chat');
  // No model asks for the account's default for a chat; the builder picks another where they ask.
  const conversation = insertConversation(ctx, {
    projectId,
    owner: { kind: ConversationOwnerKind.Chat, id },
    profile: ConversationProfile.Explore,
    state: ConversationState.IdleCold,
  });
  insertChat(ctx, {
    id,
    projectId,
    conversationId: conversation.id,
    title: cutTitle(title),
    tabPosition: null,
    ...about,
  });
  setChatTitle(ctx, id, cutTitle(title), ChatTitleSource.Builder);
  return id;
}

/** The chat the builder asks about the task in, made when there is none open. Throws NotFoundError for an unknown task. */
export function discussTask(state: StateStore, taskId: TaskId): ChatId {
  return state.write((ctx) => {
    const task = getTask(ctx.tx, taskId);
    return taskDiscussion(ctx.tx, task.id) ?? startDiscussion(ctx, task, { aboutTaskId: task.id });
  });
}

/**
 * The chat the builder asks about the Inbox card in, made when there is none open. A card always belongs to a
 * project, so the project's account pays for it. Throws NotFoundError for an unknown card.
 */
export function discussCard(state: StateStore, cardId: InboxItemId): ChatId {
  return state.write((ctx) => {
    const card = getInboxItem(ctx.tx, cardId);
    return cardDiscussion(ctx.tx, card.id) ?? startDiscussion(ctx, card, { aboutCardId: card.id });
  });
}
