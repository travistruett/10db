import { ChatId } from '@10db/contracts';
import { rememberedIds } from './remembered-ids';

// Which discussions the builder has hidden. Hiding only collapses the thread back to the ask box: the chat stays
// on its report or finding, and showing it again brings the same messages.

const hidden = rememberedIds('tendb.radar.discussion.hidden', ChatId);

/** Whether the discussion in this chat is hidden, and a way to hide or show it. */
export function useDiscussionHidden(
  chatId: ChatId | null,
): readonly [boolean, (hide: boolean) => void] {
  const list = hidden.useIds();
  return [
    chatId !== null && list.has(chatId),
    (hide) => {
      if (chatId !== null) hidden.set(chatId, hide);
    },
  ];
}
