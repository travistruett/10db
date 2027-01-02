import {
  IN_TURN_STATES,
  type ConversationDto,
  type DiscussionDto,
  type InboxItemId,
} from '@10db/contracts';
import { notifications } from '@mantine/notifications';
import type { QueryClient } from '@tanstack/react-query';
import { chatKeys } from './chat-queries';
import { conversationKeys } from './conversation-queries';

/**
 * Says where the reply will be when a card is answered while a question about it is still being answered: the card
 * leaves with its answer, and the reply comes to Updates.
 */
export function tellOfComingReply(queryClient: QueryClient, cardId: InboxItemId): void {
  const chat = queryClient.getQueryData<DiscussionDto>(chatKeys.aboutCard(cardId))?.chat;
  if (chat === undefined || chat === null) return;
  // The chat's own copy is as old as its last read; the conversation on screen is kept as it runs.
  const { state } =
    queryClient.getQueryData<ConversationDto>(conversationKeys.one(chat.conversationId)) ??
    chat.conversation;
  if (!IN_TURN_STATES.has(state)) return;
  notifications.show({
    color: 'gray',
    message: 'Answer sent. The reply to your question will be in Updates.',
  });
}
