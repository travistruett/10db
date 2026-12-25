import {
  ConversationState,
  type ChatDto,
  type ChatToolResult,
  type AccountId,
  type ChatId,
  type Effort,
  type ConversationItemDto,
  type ProjectId,
} from '@10db/contracts';
import { ActionIcon, Anchor, Box, Button, Group, Splitter, Text, Tooltip } from '@mantine/core';
import { IconX } from '@tabler/icons-react';
import { useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react';
import {
  DockedAsk,
  PermissionRequest,
  pendingAsks,
  useConversationCards,
} from '../../conversation/permission-request';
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
import { streamingOf } from '../../conversation/live-items';
import type { Streaming } from '../../conversation/working-line';
import { useChat, usePatchChat, useReadChat } from '../../daemon/chat-queries';
import {
  useConversation,
  useConversationItemsState,
  useConversationLive,
  useSendConversationMessage,
  useStopConversation,
} from '../../daemon/conversation-queries';
import { ScrollPane } from '../../shell/scroll-edges';
import { px, storedWidth } from '../../shell/stored-width';
import { chatToolResult } from '../sessions/chat-entries';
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
  hideable = true,
  foot = null,
}: {
  readonly chat: ChatDto;
  /** It shares its place with what it discusses, so it is named and can be hidden; false where it has a tab. */
  readonly hideable?: boolean;
  /** Drawn under the last message, such as the buttons an answer offers. */
  readonly foot?: ReactNode;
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
  const caps = conversation.capabilities;
  const shown: ConversationItemDto[] = [];
  for (const item of items) {
    // What an answer offers is drawn under it, where there is a foot to draw it in, and not as the call too.
    if (foot !== null && item.kind === 'tool_call' && OFFERS.has(chatToolResult(item.call)?.kind))
      continue;
    if (item.kind !== 'message') shown.push(item);
    else {
      const text = visibleText(item.text);
      if (text !== null) shown.push({ ...item, text });
    }
  }
  // A finished item stays in the live store, so what is stored comes out of it: a hidden offer's
  // call would else be drawn again, and a finished reply or call would read as still streaming.
  const stored = new Set(items.map((item) => item.id));
  const unfiled = new Map([...live].filter(([id]) => !stored.has(id)));
  const entries = itemEntries(shown, unfiled, {
    sendNow: () => undefined,
    label: caps.label,
    receipts: caps.receipts,
    working: WORKING.has(conversation.state),
    cards: open,
  });
  const now = streamingOf(live, stored);
  const streaming: Streaming = now.streaming;
  const tool = now.call === null ? undefined : toolDoing(now.call);
  const body = (
    <Box className={classes['thread']} role="region" aria-label="Discussion">
      <Box className={classes['bar']} data-plain={hideable ? undefined : ''}>
        <Group
          justify={hideable ? 'space-between' : 'flex-end'}
          {...(column ? {} : { px: 'md' })}
          h={36}
          wrap="nowrap"
          className={column ? classes['barColumn'] : undefined}
          style={
            column ? { paddingInline: 'var(--shell-content-padding-inline, 24px)' } : undefined
          }
        >
          {hideable ? (
            <Text size="xs" c="dimmed">
              Discussion
            </Text>
          ) : null}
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
            {hideable ? (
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
            ) : null}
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
        <ConversationList
          entries={entries}
          highlight={null}
          agentLabel={caps.label}
          busy={streaming !== null}
          working={WORKING.has(conversation.state)}
        />
        <WorkingLine
          conversation={conversation}
          streaming={streaming}
          agentLabel={caps.label}
          starting="Working…"
          {...(tool === undefined ? {} : { tool })}
        />
        {foot}
      </Box>
    </Box>
  );
  return body;
}

/** The results drawn under an answer: its buttons, and the acceptance criteria it suggests. */
const OFFERS: ReadonlySet<ChatToolResult['kind'] | undefined> = new Set([
  'task_offer',
  'task_criteria',
]);

const WORKING: ReadonlySet<string> = new Set([
  ConversationState.Starting,
  ConversationState.Running,
  ConversationState.WaitingCard,
  ConversationState.Stopping,
]);

/**
 * The box under a finding, a report or a task: the first question makes the discussion's chat (`start`, which says
 * where) and carries the setup in front of it; later ones go to the same chat.
 */
export function DiscussionAsk({
  about,
  chat,
  start,
  scope,
  quiet = false,
  suggestions = [],
  disabledReason = null,
  onAsk,
  askRef,
}: {
  readonly about: DiscussionAbout;
  readonly chat: ChatDto | null;
  /** The project the chat will start in, whose default account's models the box offers before the chat exists. */
  readonly scope: { readonly projectId: ProjectId | null; readonly accountId: AccountId | null };
  /** Makes (or goes back to) the discussion's chat and answers its id. */
  readonly start: (project: ProjectId | null) => Promise<ChatId>;
  /** Nobody is using the box: while it holds nothing it is one line. */
  readonly quiet?: boolean;
  /** Questions to ask with one press, over the empty box. */
  readonly suggestions?: readonly string[];
  /** Why nothing can be asked, such as an account with no model for a chat. */
  readonly disabledReason?: string | null;
  /** Told as a question is sent, before it has arrived. */
  readonly onAsk?: () => void;
  /** Asks a question for a button elsewhere, as a press on a suggestion does. */
  readonly askRef?: Ref<(question: string) => void>;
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
  // A hidden thread leaves the box as it was before the first question, and a task's thread is in a tab of its own.
  const replying = asked && !hidden && about.kind !== 'task';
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
      onAsk?.();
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
  const idle = !hasContent(draft) && !working && error === null;
  // The message a pressed suggestion was asked after: until the question stands under it, a second press is the
  // same press.
  const newest = items.findLast((item) => item.kind === 'message')?.id ?? null;
  const [pressed, setPressed] = useState<{ readonly after: typeof newest } | null>(null);
  const suggested = pressed !== null && pressed.after === newest;
  /** A suggestion goes as it is pressed; one that fails, or can't go now, is left in the box. */
  const askSuggested = (question: string): void => {
    if (suggested) return;
    const keep = (): void => {
      setDraft((now) => (hasContent(now) ? now : { ...now, text: question }));
    };
    if (disabledReason !== null) {
      keep();
      return;
    }
    setError(null);
    setPressed({ after: newest });
    onSend({ ...EMPTY_DRAFT, text: question }).catch(() => {
      setPressed(null);
      keep();
    });
  };
  useImperativeHandle(askRef, () => askSuggested);
  return (
    <Box className={classes['ask']}>
      {idle &&
      !suggested &&
      asks.length === 0 &&
      suggestions.length > 0 &&
      disabledReason === null ? (
        <Group gap={6} px="md" pt="xs" role="group" aria-label="Suggested questions">
          {suggestions.map((question) => (
            <Button
              key={question}
              size="compact-sm"
              variant="default"
              fw={400}
              radius="xl"
              // The press must not take the focus from the box, which would put the questions away before the click.
              onMouseDown={(event) => {
                event.preventDefault();
              }}
              onClick={() => {
                askSuggested(question);
              }}
            >
              {question}
            </Button>
          ))}
        </Group>
      ) : null}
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
            working || conversation?.state === ConversationState.TakenOver
              ? phase
              : { ...phase, placeholder: replying ? 'Reply…' : `Ask about this ${noun}…` }
          }
          quiet={quiet && idle}
          disabledReason={disabledReason}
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
