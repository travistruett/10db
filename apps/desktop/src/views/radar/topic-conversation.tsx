import { ConversationState, type ChatDto, type ConversationItemDto } from '@10db/contracts';
import { Alert, Box, Text } from '@mantine/core';
import { useState } from 'react';
import { ConversationList, toolDoing, WorkingLine } from '../../conversation';
import { Composer } from '../../conversation/composer';
import { composerPhase } from '../../conversation/composer-phase';
import { ConversationLayout } from '../../conversation/conversation-layout';
import { hasContent, type Draft } from '../../conversation/drafts';
import type { ConversationEntry } from '../../conversation/entry';
import { itemEntries } from '../../conversation/item-entries';
import {
  DockedAsk,
  PermissionRequest,
  pendingAsks,
  useConversationCards,
} from '../../conversation/permission-request';
import type { Streaming } from '../../conversation/working-line';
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
import { draftKey, useSessionDraft } from '../sessions/session-drafts';

/** The conversation's first line: 10db's own setup message, which the builder did not write. */
const SETUP_FIRST_LINE = 'New Topic draft';

function Intro({ assistant }: { readonly assistant: string | null }) {
  return (
    <Box px="md" pt="md">
      <Text size="sm" c="var(--mantine-color-bright)">
        Ask for suggestions: measures, files to read first, sources or a rhythm.
      </Text>
      <Text size="xs" c="dimmed" mt={6}>
        {assistant ?? 'It'} proposes in its reply and writes a field into the form only after you
        agree.
      </Text>
    </Box>
  );
}

const WORKING_STATES: ReadonlySet<string> = new Set([
  'starting',
  'running',
  'waiting_card',
  'stopping',
]);

/** Hides the setup message; every other item is the conversation kit's to draw. */
function ownItem(item: ConversationItemDto): ConversationEntry | null | undefined {
  if (item.kind === 'message' && item.text.startsWith(SETUP_FIRST_LINE)) return null;
  return undefined;
}

/**
 * New Topic's optional conversation: the agent suggests, the builder agrees, and an agreed field is written into
 * the form. It is a Plan-style chat in the draft's first project, drawn without the session's own bar.
 */
export function TopicConversation({
  chat,
  assistant,
}: {
  readonly chat: ChatDto;
  /** Claude or Codex; null while unknown. */
  readonly assistant: string | null;
}) {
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
      label="New Topic conversation"
      footer={
        <>
          <WorkingLine
            conversation={conversation}
            streaming={streaming}
            {...(tool === undefined ? {} : { tool })}
          />
          <PermissionRequest items={open} />
          {ended ? (
            <Alert role="status" color="gray" mx="md" mb="xs" py={6}>
              The session stopped. Send a message to start it again.
            </Alert>
          ) : null}
          {asks.length > 0 ? (
            <DockedAsk items={open} onStop={stopNow} />
          ) : (
            <Composer
              draft={draft}
              onDraft={(next) => {
                setSendError(null);
                setDraft(next);
              }}
              capabilities={caps}
              phase={
                working
                  ? phase
                  : {
                      ...phase,
                      placeholder:
                        assistant === null
                          ? 'Ask about this topic'
                          : `Ask ${assistant} about this topic`,
                    }
              }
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
                await redo.mutateAsync({ conversationId: chat.conversationId, text: d.text });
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
      {agentSpoke ? null : <Intro assistant={assistant} />}
      <ConversationList
        entries={entries}
        highlight={null}
        agentLabel={caps.label}
        busy={streaming !== null}
      />
    </ConversationLayout>
  );
}
