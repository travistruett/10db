import {
  ConversationState,
  type ChatDto,
  type ChatId,
  type ConversationItemDto,
  type ProjectId,
} from '@10db/contracts';
import { Anchor, Box, Group, Splitter, Text } from '@mantine/core';
import { useState, type ReactNode } from 'react';
import { ConversationList, toolDoing, WorkingLine } from '../../conversation';
import { Composer } from '../../conversation/composer';
import { composerPhase } from '../../conversation/composer-phase';
import {
  applyDraftChange,
  EMPTY_DRAFT,
  hasContent,
  type Draft,
  type DraftChange,
} from '../../conversation/drafts';
import { itemEntries } from '../../conversation/item-entries';
import type { Streaming } from '../../conversation/working-line';
import { useOpenChats } from '../../daemon/chat-queries';
import {
  useConversation,
  useConversationItemsState,
  useConversationLive,
  useSendConversationMessage,
  useStopConversation,
} from '../../daemon/conversation-queries';
import { px, storedWidth } from '../../shell/stored-width';
import { useOpenSessionNotice } from '../sessions/open-session';
import { DockedModel } from './topic-conversation';
import { visibleText, withSetup, type DiscussionAbout } from './discussion-setup';
import classes from './discussion.module.css';

// A finding's or a report's discussion lives where it is read: an "Ask about this …" box under it, which makes the
// discussion's chat with the first question, and the thread under the item once there is one.

/** The share of a split the finding or report keeps, in percent; one size for every finding. */
const KEPT = storedWidth({ key: 'tendb.radar.discussion.split', min: 20, max: 80, initial: 55 });
const THREAD_PANE_MIN_PX = 160;
const ITEM_PANE_MIN_PX = 160;

/** The discussion's chat, when it is still open. */
export function useDiscussionChat(chatId: ChatId | null): ChatDto | null {
  const chats = useOpenChats().data;
  return chatId === null ? null : (chats?.find((chat) => chat.id === chatId) ?? null);
}

/** The item above and its thread below, each scrolling on its own, with a hairline between that is the handle. */
export function DiscussionSplit({
  item,
  thread,
  bare = false,
}: {
  readonly item: ReactNode;
  readonly thread: ReactNode;
  /** The item scrolls and pads itself (a page), so its pane adds neither. */
  readonly bare?: boolean;
}) {
  const { width: kept, setWidth } = KEPT.use();
  return (
    <Splitter
      orientation="vertical"
      className={classes['split']}
      classNames={{ handle: classes['handle'] }}
      withHandle={false}
      lineSize={1}
      sizes={[kept, 100 - kept]}
      onSizeChange={([top]) => {
        if (top !== undefined) setWidth(parseFloat(String(top)));
      }}
    >
      <Splitter.Pane defaultSize={55} min={px(ITEM_PANE_MIN_PX)} className={classes['pane']}>
        {bare ? item : <Box className={classes['scroll']}>{item}</Box>}
      </Splitter.Pane>
      <Splitter.Pane defaultSize={45} min={px(THREAD_PANE_MIN_PX)} className={classes['pane']}>
        {thread}
      </Splitter.Pane>
    </Splitter>
  );
}

/** The discussion so far: a small header with a way into Sessions, then the conversation, the setup hidden. */
export function DiscussionThread({ chat }: { readonly chat: ChatDto }) {
  const conversation = useConversation(chat.conversationId).data ?? chat.conversation;
  const { items } = useConversationItemsState(chat.conversationId);
  const live = useConversationLive(chat.conversationId);
  const { open, notice } = useOpenSessionNotice();
  const caps = conversation.capabilities;
  const shown: ConversationItemDto[] = [];
  for (const item of items) {
    if (item.kind !== 'message') shown.push(item);
    else {
      const text = visibleText(item.text);
      if (text !== null) shown.push({ ...item, text });
    }
  }
  const entries = itemEntries(shown, live, {
    sendNow: () => undefined,
    label: caps.label,
    receipts: caps.receipts,
    working: false,
    cards: [],
  });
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
  return (
    <Box className={classes['thread']} role="region" aria-label="Discussion">
      <Group justify="space-between" px="md" pt={8} pb={4} wrap="nowrap">
        <Text size="xs" c="dimmed">
          Discussion
        </Text>
        <Anchor
          component="button"
          type="button"
          fz={12}
          onClick={() => {
            open(chat.id);
          }}
        >
          Open in Sessions
        </Anchor>
      </Group>
      {notice}
      <ConversationList
        entries={entries}
        highlight={null}
        agentLabel={caps.label}
        busy={streaming !== null}
      />
      <WorkingLine
        conversation={conversation}
        streaming={streaming}
        starting="Working…"
        {...(tool === undefined ? {} : { tool })}
      />
    </Box>
  );
}

const WORKING: ReadonlySet<string> = new Set([
  ConversationState.Starting,
  ConversationState.Running,
  ConversationState.WaitingCard,
  ConversationState.Stopping,
]);

/**
 * The box under a finding or a report: the first question makes the discussion's chat (`start`, which says where)
 * and carries the setup in front of it; later ones go to the same chat.
 */
export function DiscussionAsk({
  about,
  chat,
  start,
}: {
  readonly about: DiscussionAbout;
  readonly chat: ChatDto | null;
  /** Makes (or goes back to) the discussion's chat and answers its id. */
  readonly start: (project: ProjectId | null) => Promise<ChatId>;
}) {
  const chats = useOpenChats();
  const send = useSendConversationMessage();
  const stop = useStopConversation();
  const conversation =
    useConversation(chat?.conversationId ?? null).data ?? chat?.conversation ?? null;
  const { items } = useConversationItemsState(chat?.conversationId ?? null);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [error, setError] = useState<string | null>(null);
  const working = conversation !== null && WORKING.has(conversation.state);
  const noun = about.kind;
  const asked = chat !== null && items.some((item) => item.kind === 'message');
  const phase = composerPhase({
    state: conversation?.state ?? ConversationState.IdleCold,
    hasText: hasContent(draft),
    steer: conversation?.capabilities.steer ?? 'queue',
    project: '',
    fresh: false,
    narrow: true,
  });
  const onSend = async (sent: Draft): Promise<void> => {
    try {
      let target = chat;
      if (target === null) {
        const id = await start(null);
        const read = await chats.refetch();
        target = read.data?.find((candidate) => candidate.id === id) ?? null;
        if (target === null) throw new Error('The discussion could not be opened.');
      }
      await send.mutateAsync({
        conversationId: target.conversationId,
        text: asked ? sent.text : withSetup(about, sent.text),
        mentions: [],
        pictures: [],
      });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      throw failure;
    }
  };
  return (
    <Box className={classes['ask']}>
      <Composer
        draft={draft}
        onDraft={(change: DraftChange) => {
          setError(null);
          setDraft((now) => applyDraftChange(now, change));
        }}
        capabilities={{ images: [] }}
        phase={
          working ? phase : { ...phase, placeholder: asked ? 'Reply…' : `Ask about this ${noun}…` }
        }
        disabledReason={null}
        error={error}
        label={`Ask about this ${noun}`}
        {...(chat === null ||
        conversation === null ||
        conversation.capabilities.modelSwitch === 'none'
          ? {}
          : {
              modelControl: (
                <DockedModel
                  chat={chat}
                  model={conversation.model}
                  effort={conversation.effort}
                  busy={working}
                />
              ),
            })}
        onSend={onSend}
        onStop={() => {
          if (chat !== null) stop.mutate(chat.conversationId);
        }}
      />
    </Box>
  );
}
