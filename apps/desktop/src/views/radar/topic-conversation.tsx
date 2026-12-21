import {
  ConversationState,
  type ChatDto,
  type ConversationItemDto,
  type Effort,
} from '@10db/contracts';
import { Alert, Box, Group, Text } from '@mantine/core';
import { useRef, useState, type ReactNode } from 'react';
import { ConversationList, toolDoing, WorkingLine } from '../../conversation';
import { Composer } from '../../conversation/composer';
import { ModelMenu } from '../../conversation/model-menu';
import { composerPhase } from '../../conversation/composer-phase';
import { ConversationLayout } from '../../conversation/conversation-layout';
import { hasContent, type Draft } from '../../conversation/drafts';
import { HooksLine } from '../../conversation/hooks-line';
import type { ConversationEntry } from '../../conversation/entry';
import { itemEntries } from '../../conversation/item-entries';
import {
  DockedAsk,
  PermissionRequest,
  pendingAsks,
  useConversationCards,
} from '../../conversation/permission-request';
import type { Streaming } from '../../conversation/working-line';
import { useChatModels, usePatchChat } from '../../daemon/chat-queries';
import {
  useConversation,
  useConversationItemsState,
  useConversationLive,
  useRedoConversation,
  useSendConversationMessage,
  useStopConversation,
} from '../../daemon/conversation-queries';
import { useDaemonStatus } from '../../daemon/provider';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { DockedWorkChoice } from './docked-work-choice';
import { draftKey, useSessionDraft } from '../sessions/session-drafts';

/** What a docked conversation says about itself, and which setup message it hides. */
export interface DockedCopy {
  /** The conversation region's name. */
  readonly label: string;
  /** 10db's own setup message, which the builder did not write: the first message and nothing else. */
  readonly setup: RegExp;
  /** What the composer asks, given the agent's name when known. */
  readonly placeholder: (assistant: string | null) => string;
  /** What shows above the first reply; null for nothing. */
  readonly intro: ((assistant: string | null) => ReactNode) | null;
  /** The model chip in the composer, for a conversation the builder may run on another model. */
  readonly modelChip: boolean;
}

export const TOPIC_COPY: DockedCopy = {
  label: 'New Topic conversation',
  setup: /^New Topic draft/,
  placeholder: (assistant) =>
    assistant === null ? 'Ask about this topic' : `Ask ${assistant} about this topic`,
  intro: (assistant) => (
    <Box px="md" pt="md">
      <Text size="sm" c="var(--mantine-color-bright)">
        Ask for suggestions: measures, files to read first, sources or a rhythm.
      </Text>
      <Text size="xs" c="dimmed" mt={6}>
        {assistant ?? 'It'} proposes in its reply and writes a field into the form only after you
        agree.
      </Text>
    </Box>
  ),
  modelChip: true,
};

/** The Sessions model chip for a docked chat: a change takes effect between turns. */
export function DockedModel({
  chat,
  model,
  effort,
  busy,
}: {
  readonly chat: ChatDto;
  readonly model: string | null;
  readonly effort: Effort | null;
  readonly busy: boolean;
}) {
  const models = useChatModels(chat.projectId);
  const patch = usePatchChat();
  const [refusal, setRefusal] = useState<string | null>(null);
  const offered = models.data?.offered ?? [];
  if (offered.length === 0) return null;
  return (
    <Group gap={4} wrap="nowrap">
      <ModelMenu
        offered={offered}
        default={models.data?.default ?? null}
        picked={model}
        effort={effort}
        busy={busy}
        pending={patch.isPending}
        error={refusal}
        onPick={(next, nextEffort) => {
          setRefusal(null);
          patch.mutate(
            { chatId: chat.id, model: next, effort: nextEffort },
            {
              onError: (error) => {
                setRefusal(error.message);
              },
            },
          );
        }}
      />
    </Group>
  );
}

const WORKING_STATES: ReadonlySet<string> = new Set([
  'starting',
  'running',
  'waiting_card',
  'stopping',
]);

/**
 * A chat docked beside a Radar page, drawn without the session's own bar. New Topic's is a Plan-style chat in
 * the draft's first project: the agent suggests, the builder agrees, and an agreed field is written into the
 * form. A report's or a finding's is an ordinary chat about it. Either hides its setup message.
 */
export function TopicConversation({
  chat,
  assistant,
  copy = TOPIC_COPY,
}: {
  readonly chat: ChatDto;
  /** Claude or Codex; null while unknown. */
  readonly assistant: string | null;
  readonly copy?: DockedCopy;
}) {
  /** Hides the setup message; every other item is the conversation kit's to draw. */
  const ownItem = (item: ConversationItemDto): ConversationEntry | null | undefined =>
    item.kind === 'message' && copy.setup.test(item.text) ? null : undefined;
  const conversation = useConversation(chat.conversationId).data ?? chat.conversation;
  const { items, loading } = useConversationItemsState(chat.conversationId);
  const live = useConversationLive(chat.conversationId);
  const daemon = useDaemonStatus();
  const [draft, setDraft] = useSessionDraft(draftKey.chat(chat.id));
  const send = useSendConversationMessage();
  const stop = useStopConversation();
  const redo = useRedoConversation();
  const open = useConversationCards(chat.conversationId);
  const asks = pendingAsks(open);
  const [sendError, setSendError] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement | HTMLInputElement>(null);
  const working = WORKING_STATES.has(conversation.state);
  const caps = conversation.capabilities;
  const post = async (d: Draft): Promise<void> => {
    await send.mutateAsync({
      conversationId: chat.conversationId,
      text: d.text,
      mentions: d.mentions,
      pictures: d.pictures,
    });
  };
  const stopNow = (): void => {
    stop.mutate(chat.conversationId);
  };
  const agentSpoke = items.some(
    (item) => item.kind === 'agent_message' && item.author !== 'system',
  );
  const entries = itemEntries(items, live, {
    sendNow: () => undefined,
    label: caps.label,
    receipts: caps.receipts,
    working,
    cards: open,
    own: ownItem,
  });
  const ended = conversation.state === ConversationState.EndedError;
  const lastLive = [...live.values()].at(-1);
  const streaming: Streaming =
    lastLive === undefined
      ? null
      : lastLive.kind === 'agent_message'
        ? 'text'
        : lastLive.kind === 'reasoning'
          ? 'reasoning'
          : 'tool';
  const tool =
    lastLive?.kind === 'tool_call' && lastLive.call !== null ? toolDoing(lastLive.call) : undefined;
  const phase = composerPhase({
    state: conversation.state,
    hasText: hasContent(draft),
    steer: caps.steer,
    project: '',
    fresh: false,
    narrow: true,
  });
  return (
    <ConversationLayout
      label={copy.label}
      footer={
        <>
          <WorkingLine
            conversation={conversation}
            streaming={streaming}
            agentLabel={caps.label}
            {...(tool === undefined ? {} : { tool })}
          />
          <PermissionRequest items={open} />
          <HooksLine conversationId={chat.conversationId} projectId={chat.projectId} />
          {ended ? (
            <Alert role="status" color="gray" mx="md" mb="xs" py={6}>
              The session stopped. Send a message to start it again.
            </Alert>
          ) : null}
          <DockedWorkChoice
            key={chat.id}
            chat={chat}
            agentLabel={caps.label}
            sealed={conversation.state === 'sealed'}
            input={input}
          />
          {asks.length > 0 ? (
            <DockedAsk items={open} onStop={stopNow} agentLabel={caps.label} />
          ) : (
            <Composer
              inputRef={input}
              draft={draft}
              onDraft={(next) => {
                setSendError(null);
                setDraft(next);
              }}
              capabilities={caps}
              phase={working ? phase : { ...phase, placeholder: copy.placeholder(assistant) }}
              {...(copy.modelChip && caps.modelSwitch !== 'none'
                ? {
                    modelControl: (
                      <DockedModel
                        chat={chat}
                        model={conversation.model}
                        effort={conversation.effort}
                        busy={working}
                      />
                    ),
                  }
                : {})}
              label={assistant === null ? 'Ask' : `Ask ${assistant}`}
              disabledReason={
                daemon.kind === 'reconnecting' ? 'Reconnecting… your message stays here.' : null
              }
              error={sendError}
              onSend={async (d) => {
                try {
                  await post(d);
                } catch (error) {
                  setSendError(error instanceof Error ? error.message : String(error));
                  throw error;
                }
              }}
              onStop={stopNow}
              onRedo={async (d) => {
                await redo.mutateAsync({
                  conversationId: chat.conversationId,
                  text: d.text,
                  mentions: d.mentions,
                  pictures: d.pictures,
                });
              }}
            />
          )}
        </>
      }
    >
      {loading ? (
        <Box px="md" pt="md">
          <PageLoading shape={PageLoadingShape.Lines} label="Loading the conversation" />
        </Box>
      ) : null}
      {agentSpoke || copy.intro === null ? null : copy.intro(assistant)}
      <ConversationList
        entries={entries}
        highlight={null}
        agentLabel={caps.label}
        busy={streaming !== null}
        working={working}
      />
    </ConversationLayout>
  );
}
