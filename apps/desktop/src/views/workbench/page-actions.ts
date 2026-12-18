import type { ConversationId, TaskId } from '@10db/contracts';
import { useRedoConversation, useSendConversationMessage } from '../../daemon/conversation-queries';
import { usePostTaskMessage, useStopPage } from '../../daemon/pass-queries';
import type { PageActions } from './page-composer';

/**
 * What a page's composer does: Send posts to the task's conversation, a plain Stop ends its turn, Stop
 * and Redo stops it and sends the draft. A page whose task
 * has no conversation yet sends its first message through the task's own intake, which makes one.
 */
export function usePageActions(taskId: TaskId, conversationId: ConversationId | null): PageActions {
  const post = useSendConversationMessage();
  const task = usePostTaskMessage(taskId);
  const stop = useStopPage(taskId);
  const redo = useRedoConversation();
  return {
    send: async ({ text, mentions, pictures, reviewNotes = [] }) => {
      if (conversationId === null || reviewNotes.length > 0)
        await task.mutateAsync({
          text,
          mentions,
          pictures,
          reviewNoteIds: reviewNotes.map((n) => n.note.id),
        });
      else await post.mutateAsync({ conversationId, text, mentions, pictures: [...pictures] });
    },
    stop: async () => {
      await stop.mutateAsync();
    },
    redo: async ({ text, mentions, pictures, reviewNotes = [] }) => {
      // A turn runs, so the task's conversation is there.
      if (conversationId === null) throw new Error('This page has no turn to redo');
      if (reviewNotes.length > 0)
        await task.mutateAsync({
          text,
          mentions,
          pictures,
          reviewNoteIds: reviewNotes.map((n) => n.note.id),
          redo: true,
        });
      else await redo.mutateAsync({ conversationId, text, mentions, pictures: [...pictures] });
    },
  };
}
