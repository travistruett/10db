import {
  ConversationState,
  type ChatDto,
  type AccountId,
  type ChatId,
  type Effort,
  type ConversationItemDto,
  type ProjectId,
} from '@10db/contracts';
import { ActionIcon, Anchor, Box, Group, Splitter, Text, Tooltip } from '@mantine/core';
import { IconX } from '@tabler/icons-react';
import { useRef, useState, type ReactNode } from 'react';
import {
  DockedAsk,
  PermissionRequest,
  pendingAsks,
  useConversationCards,
} from '../../conversation/permission-request';
import { ConversationList, toolDoing, WorkingLine } from '../../conversation';
import { HooksLine } from '../../conversation/hooks-line';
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
import { useChat, usePatchChat, useReadChat } from '../../daemon/chat-queries';
import {
  useConversation,
  useConversationItemsState,
  useConversationLive,
  useSendConversationMessage,
  useStopConversation,
} from '../../daemon/conversation-queries';
import { EdgeShadows, ScrollPane } from '../../shell/scroll-edges';
import { px, storedWidth } from '../../shell/stored-width';
import type { HiddenEdges } from '../../shell/use-hidden-edges';
import { AccessRefusal, ChatAccessControl } from '../sessions/full-access';
import { useOpenSessionNotice } from '../sessions/open-session';
import { DockedModel } from './topic-conversation';
import { useDiscussionHidden } from './discussion-hidden';
import { DockedWorkChoice } from './docked-work-choice';
import { RadarModelChip } from './radar-model-chip';
import { visibleText, withSetup, type DiscussionAbout } from './discussion-setup';
import classes from './discussion.module.css';

// A finding's or a report's discussion lives where it is read: an "Ask about this …" box under it, which makes the
// discussion's chat with the first question, and the thread under the item once there is one.

/** The share of a split the finding or report keeps, in percent; one size for every finding. */
const KEPT = storedWidth({ key: 'tendb.radar.discussion.split', min: 20, max: 80, initial: 55 });
const THREAD_PANE_MIN_PX = 160;
const ITEM_PANE_MIN_PX = 160;

/** The discussion's chat, read by id: its Sessions tab may be closed, which leaves the discussion as it is. */
export function useDiscussionChat(chatId: ChatId | null): ChatDto | null {
  const chat = useChat(chatId).data;
  return chat?.archivedAt === null ? chat : null;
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
        {bare ? (
          item
        ) : (
          <ScrollPane padding="12px var(--surface-drawer-inset, 24px) 12px">{item}</ScrollPane>
        )}
      </Splitter.Pane>
      <Splitter.Pane defaultSize={45} min={px(THREAD_PANE_MIN_PX)} className={classes['pane']}>
        {thread}
      </Splitter.Pane>
    </Splitter>
  );
}

/** The discussion so far: a small header with a way into Sessions, then the conversation, the setup hidden. */
export function DiscussionThread({
  chat,
  column = false,
}: {
  readonly chat: ChatDto;
  /** The report page's content column: the header, messages and working line share the report's width. */
  readonly column?: boolean;
}) {
  const conversation = useConversation(chat.conversationId).data ?? chat.conversation;
  const [, setHidden] = useDiscussionHidden(chat.id);
  const [accessError, setAccessError] = useState<string | null>(null);
  const { items } = useConversationItemsState(chat.conversationId);
  const live = useConversationLive(chat.conversationId);
  const open = useConversationCards(chat.conversationId);
  const { open: openSession, notice } = useOpenSessionNotice();
  const [edges, setEdges] = useState<HiddenEdges>({
    top: false,
    bottom: false,
    left: false,
    right: false,
  });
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
    working: WORKING.has(conversation.state),
    cards: open,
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
  const body = (
    <Box className={classes['thread']} role="region" aria-label="Discussion">
      <Box className={classes['bar']}>
        <Group
          justify="space-between"
          {...(column ? {} : { px: 'md' })}
          h={36}
          wrap="nowrap"
          className={column ? classes['barColumn'] : undefined}
          style={
            column ? { paddingInline: 'var(--shell-content-padding-inline, 24px)' } : undefined
          }
        >
          <Text size="xs" c="dimmed">
            Discussion
          </Text>
          <Group gap="sm" wrap="nowrap">
            <ChatAccessControl
              chat={chat}
              conversation={conversation}
              onFailed={setAccessError}
              compact
            />
            <Anchor
              component="button"
              type="button"
              fz={12}
              onClick={() => {
                openSession(chat.id);
              }}
            >
              Open in Sessions
            </Anchor>
            <Tooltip label="Hide discussion" openDelay={300}>
              <ActionIcon
                variant="subtle"
                color="gray"
                size="sm"
                aria-label="Hide discussion"
                onClick={() => {
                  setHidden(true);
                }}
              >
                <IconX size={14} />
              </ActionIcon>
            </Tooltip>
          </Group>
        </Group>
      </Box>
      <AccessRefusal
        message={accessError}
        onClose={() => {
          setAccessError(null);
        }}
      />
      <Box className={column ? classes['column'] : classes['rest']}>
        {notice}
        <Box
          pos="relative"
          style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}
        >
          <ConversationList
            entries={entries}
            highlight={null}
            agentLabel={caps.label}
            busy={streaming !== null}
            working={WORKING.has(conversation.state)}
            onEdges={setEdges}
          />
          <EdgeShadows edges={edges} />
        </Box>
        <WorkingLine
          conversation={conversation}
          streaming={streaming}
          agentLabel={caps.label}
          starting="Working…"
          {...(tool === undefined ? {} : { tool })}
        />
      </Box>
    </Box>
  );
  return body;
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
  scope,
}: {
  readonly about: DiscussionAbout;
  readonly chat: ChatDto | null;
  /** The project the chat will start in, whose default account's models the box offers before the chat exists. */
  readonly scope: { readonly projectId: ProjectId | null; readonly accountId: AccountId | null };
  /** Makes (or goes back to) the discussion's chat and answers its id. */
  readonly start: (project: ProjectId | null) => Promise<ChatId>;
}) {
  const readChat = useReadChat();
  const [hidden, setHidden] = useDiscussionHidden(chat?.id ?? null);
  const send = useSendConversationMessage();
  const stop = useStopConversation();
  const conversation =
    useConversation(chat?.conversationId ?? null).data ?? chat?.conversation ?? null;
  const { items } = useConversationItemsState(chat?.conversationId ?? null);
  const open = useConversationCards(chat?.conversationId ?? null);
  const asks = pendingAsks(open);
  const input = useRef<HTMLTextAreaElement | HTMLInputElement>(null);
  const stopNow = (): void => {
    if (chat !== null) stop.mutate(chat.conversationId);
  };
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [error, setError] = useState<string | null>(null);
  // The model and effort picked before the first question, applied to the chat once it exists.
  const [pick, setPick] = useState<{
    readonly model: string | null;
    readonly effort: Effort | null;
  } | null>(null);
  const patch = usePatchChat();
  const working = conversation !== null && WORKING.has(conversation.state);
  const noun = about.kind;
  const asked = chat !== null && items.some((item) => item.kind === 'message');
  // A hidden thread leaves the box as it was before the first question.
  const replying = asked && !hidden;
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
      setHidden(false);
      const target = chat ?? (await readChat(await start(null)));
      // The pick stays until it has been applied, so a refused patch is tried again with the next send.
      if (pick !== null) {
        await patch.mutateAsync({ chatId: target.id, model: pick.model, effort: pick.effort });
        setPick(null);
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
      {hidden ? (
        <Group justify="flex-end" px="md" pb={4}>
          <Anchor
            component="button"
            type="button"
            fz={12}
            onClick={() => {
              setHidden(false);
            }}
          >
            Show discussion
          </Anchor>
        </Group>
      ) : null}
      <PermissionRequest items={open} />
      {chat === null || hidden ? null : (
        <HooksLine conversationId={chat.conversationId} projectId={chat.projectId} />
      )}
      {chat === null ? null : (
        <DockedWorkChoice
          key={chat.id}
          chat={chat}
          agentLabel={conversation?.capabilities.label ?? 'The agent'}
          sealed={conversation?.state === 'sealed'}
          input={input}
        />
      )}
      {asks.length > 0 ? (
        <DockedAsk
          items={open}
          onStop={stopNow}
          {...(conversation === null ? {} : { agentLabel: conversation.capabilities.label })}
        />
      ) : (
        <Composer
          inputRef={input}
          draft={draft}
          onDraft={(change: DraftChange) => {
            setError(null);
            if (hidden) setHidden(false);
            setDraft((now) => applyDraftChange(now, change));
          }}
          capabilities={{ images: [] }}
          phase={
            working
              ? phase
              : { ...phase, placeholder: replying ? 'Reply…' : `Ask about this ${noun}…` }
          }
          disabledReason={null}
          error={error}
          label={`Ask about this ${noun}`}
          {...(chat === null
            ? {
                modelControl: (
                  <RadarModelChip
                    projectId={scope.projectId}
                    accountId={scope.accountId}
                    model={pick?.model ?? null}
                    effort={pick?.effort ?? null}
                    onPick={(model, effort) => {
                      setPick({ model, effort });
                    }}
                  />
                ),
              }
            : conversation === null || conversation.capabilities.modelSwitch === 'none'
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
          onStop={stopNow}
        />
      )}
    </Box>
  );
}
