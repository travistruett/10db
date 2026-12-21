import { ConversationId, type ChatDto, type InboxItemDto, type TaskId } from '@10db/contracts';
import { Badge, Text } from '@mantine/core';
import { useOpenChats, useRecentChats } from '../../daemon/chat-queries';
import { useWorkstreams } from '../../daemon/queries';
import { useOpenSessionNotice } from '../sessions/open-session';
import { CardLinkButton } from './card-actions';
import classes from './card-header.module.css';

/** The chat a card was raised by, when its detail names a chat's conversation. */
export function useSessionOfCard(item: InboxItemDto): ChatDto | null {
  const conversationId = ConversationId.safeParse(item.detail?.['conversationId']);
  const open = useOpenChats().data ?? [];
  const recent = useRecentChats(conversationId.success ? item.projectId : null);
  if (!conversationId.success) return null;
  return [...open, ...recent].find((chat) => chat.conversationId === conversationId.data) ?? null;
}

/** Where a chat's card comes from, as `CardSource` says it for a task's: "From", a Chat mark and the chat's title. */
export function SessionSource({ chat }: { readonly chat: ChatDto }) {
  return (
    <span className={classes['source']}>
      <span>From</span>
      <Badge size="xs" variant="outline" style={{ flexShrink: 0, alignSelf: 'center' }}>
        Chat
      </Badge>
      <Text
        span
        inherit
        c="var(--mantine-color-text)"
        className={classes['sourceTitle']}
        title={chat.title}
      >
        {chat.title}
      </Text>
    </span>
  );
}

/** Open Session, a way out in the card's bar: selects the chat's tab, reopening it where it was when it is closed. */
export function OpenSessionLink({ chat }: { readonly chat: ChatDto }) {
  const { open, notice } = useOpenSessionNotice();
  return (
    <>
      <CardLinkButton
        label="Open Session"
        onClick={() => {
          open(chat.id);
        }}
      />
      {notice}
    </>
  );
}

/**
 * The task a card's lane works on, for a card a task's run raised: Open Session then opens the task's tab.
 * A card that names no workstream has none.
 */
export function useTaskOfCard(item: InboxItemDto): TaskId | null {
  const workstreamId = item.targets[0]?.workstreamId;
  const workstreams = useWorkstreams({ active: true });
  if (workstreamId === undefined) return null;
  return workstreams.data?.find((w) => w.id === workstreamId)?.taskId ?? null;
}
