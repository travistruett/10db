import {
  ChatTitleSource,
  ConversationOwnerKind,
  ConversationProfile,
  ConversationState,
  cutTitle,
  mintId,
  type ChatId,
  type TaskId,
} from '@10db/contracts';
import { getTask, insertChat, insertConversation, setChatTitle, taskDiscussion } from '@10db/db';
import type { StateStore } from '../events';

/**
 * The chat the builder asks about the task in, made when there is none open. It starts no turn, and its tab is
 * closed: it is read in the task's drawer, and Open in Sessions gives it a tab. It is named for the task in the
 * builder's lists; the agent is told only the task's id and reads the rest. Throws NotFoundError for an unknown task.
 */
export function discussTask(state: StateStore, taskId: TaskId): ChatId {
  return state.write((ctx) => {
    const task = getTask(ctx.tx, taskId);
    const open = taskDiscussion(ctx.tx, task.id);
    if (open !== null) return open;
    const id = mintId('Chat');
    // No model asks for the account's default for a chat; the builder picks another in the drawer.
    const conversation = insertConversation(ctx, {
      projectId: task.projectId,
      owner: { kind: ConversationOwnerKind.Chat, id },
      profile: ConversationProfile.Explore,
      state: ConversationState.IdleCold,
    });
    insertChat(ctx, {
      id,
      projectId: task.projectId,
      conversationId: conversation.id,
      title: cutTitle(task.title),
      tabPosition: null,
      aboutTaskId: task.id,
    });
    setChatTitle(ctx, id, cutTitle(task.title), ChatTitleSource.Builder);
    return id;
  });
}
