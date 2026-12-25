import {
  ConversationState,
  type ChatDto,
  type ConversationDto,
  type ConversationItemDto,
} from '@10db/contracts';
import { toolDoing, type ConversationEntry } from '../../conversation';
import { itemEntries } from '../../conversation/item-entries';
import { useConversationCards } from '../../conversation/permission-request';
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
  const working = WORKING.has(conversation.state);
  const caps = conversation.capabilities;
  const entries = itemEntries(
    shown,
    words ? new Map([...live].filter(([, item]) => item.kind === 'agent_message')) : live,
    {
      sendNow: () => undefined,
      label: caps.label,
      // Said beside the work, not where only the words are drawn.
      receipts: caps.receipts && !words,
      working,
      cards,
    },
  );
  const last = [...live.values()].at(-1);
  const streaming: Streaming =
    last === undefined
      ? null
      : last.kind === 'agent_message'
        ? 'text'
        : last.kind === 'reasoning'
          ? 'reasoning'
          : 'tool';
  const tool = last?.kind === 'tool_call' && last.call !== null ? toolDoing(last.call) : undefined;
  return {
    conversation,
    entries: words ? entries.filter((entry) => entry.kind !== 'turn_length') : entries,
    working,
    streaming,
    tool,
  };
}
