import {
  ConversationState,
  type ChatDto,
  type ConversationDto,
  type ConversationItemDto,
} from '@10db/contracts';
import { toolDoing, type ConversationEntry } from '../../conversation';
import { itemEntries } from '../../conversation/item-entries';
import { useConversationCards } from '../../conversation/permission-request';
import { streamingOf } from '../../conversation/live-items';
import type { Streaming } from '../../conversation/working-line';
import {
  useConversation,
  useConversationItemsState,
  useConversationLive,
} from '../../daemon/conversation-queries';
import { visibleText } from './discussion-setup';

/** The states a turn is under way in. */
export const WORKING: ReadonlySet<string> = new Set([
  ConversationState.Starting,
  ConversationState.Running,
  ConversationState.WaitingCard,
  ConversationState.Stopping,
]);

/** A discussion as it is drawn: its entries with the setup hidden, and what its turn is doing. */
export interface DiscussionEntries {
  readonly conversation: ConversationDto;
  readonly entries: readonly ConversationEntry[];
  readonly working: boolean;
  readonly streaming: Streaming;
  /** What the running tool does, as "reading a.ts". */
  readonly tool: string | undefined;
}

/**
 * `leaveOut` drops the stored items a place draws elsewhere or not at all; `words` keeps only what is said, without
 * the work behind it or how long it took.
 */
export function useDiscussionEntries(
  chat: ChatDto,
  {
    leaveOut = () => false,
    words = false,
  }: {
    readonly leaveOut?: (item: ConversationItemDto) => boolean;
    readonly words?: boolean;
  } = {},
): DiscussionEntries {
  const conversation = useConversation(chat.conversationId).data ?? chat.conversation;
  const { items } = useConversationItemsState(chat.conversationId);
  const live = useConversationLive(chat.conversationId);
  const cards = useConversationCards(chat.conversationId);
  const shown: ConversationItemDto[] = [];
  for (const item of items) {
    if (leaveOut(item) || (words && (item.kind === 'tool_call' || item.kind === 'reasoning')))
      continue;
    if (item.kind !== 'message') shown.push(item);
    else {
      const text = visibleText(item.text);
      if (text !== null) shown.push({ ...item, text });
    }
  }
  // A finished item stays in the live store, so what is stored comes out of it: an item left out would else be
  // drawn again, and a finished reply or call would read as still streaming.
  const stored = new Set(items.map((item) => item.id));
  const unfiled = new Map(
    [...live].filter(([id, item]) => !stored.has(id) && (!words || item.kind === 'agent_message')),
  );
  const working = WORKING.has(conversation.state);
  const caps = conversation.capabilities;
  const entries = itemEntries(shown, unfiled, {
    sendNow: () => undefined,
    label: caps.label,
    // Said beside the work, not where only the words are drawn.
    receipts: caps.receipts && !words,
    working,
    cards,
  });
  const now = streamingOf(live, stored);
  return {
    conversation,
    entries: words ? entries.filter((entry) => entry.kind !== 'turn_length') : entries,
    working,
    streaming: now.streaming,
    tool: now.call === null ? undefined : toolDoing(now.call),
  };
}
