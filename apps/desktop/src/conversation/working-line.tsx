import {
  ConversationState,
  ConversationStatusKind,
  type ConversationDto,
  type ConversationStatus,
  type ToolCallView,
} from '@10db/contracts';
import { Box, Group, Text } from '@mantine/core';
import { IconPlayerPause } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { useEffect, useState, type ReactNode } from 'react';
import { formatDuration, webPage } from './tool-words';
import classes from './working-line.module.css';

// Sessions UI spec §7.5: one line pinned under the transcript, outside the windowed list, saying what
// the turn is doing. It is not a live region: it ticks, and a tick is never announced. It names no
// provider; the idle and error states draw nothing, since the transcript says those.

/** What is streaming now: the reply's text, the agent's thinking, or a tool call. */
export type Streaming = 'text' | 'reasoning' | 'tool' | null;

export interface WorkingLineProps {
  /** `turnStartedAt` and `status` come with a stored conversation; a screen's own stand-in leaves them out. */
  readonly conversation: Pick<ConversationDto, 'state' | 'pausedUntil'> &
    Partial<Pick<ConversationDto, 'turnStartedAt' | 'status'>>;
  /** Who is retrying, in the retry line ("Claude Code is retrying"). */
  readonly agentLabel?: string;
  readonly streaming: Streaming;
  /** What the running tool does, as "reading a.ts". */
  readonly tool?: string;
  /** When the turn began, when the screen knows it: the clock counts from there, not from the line. */
  readonly startedAt?: string;
  /** The screen's own words and controls after the line (a page's files so far and Show Log). */
  readonly extra?: ReactNode;
  /** What the line says while the session starts; a screen that has nothing to wake (a docked discussion) says its own. */
  readonly starting?: string;
}

/** A turn is under way in these states, so the line's clock keeps counting through them. */
const IN_TURN: ReadonlySet<ConversationState> = new Set([
  ConversationState.Starting,
  ConversationState.Running,
  ConversationState.WaitingCard,
  ConversationState.Stopping,
]);

const TICK_MS = 1_000;

/** The milliseconds since the turn began, or since the line saw it begin; 0 outside a turn. */
function useTurnElapsed(inTurn: boolean, startedAt: string | undefined): number {
  const [clock, setClock] = useState<{ readonly start: number; readonly now: number } | null>(null);
  useEffect(() => {
    if (!inTurn) return;
    const began = startedAt === undefined ? Number.NaN : Date.parse(startedAt);
    const start = Number.isNaN(began) ? Date.now() : began;
    const tick = (): void => {
      setClock({ start, now: Date.now() });
    };
    tick();
    const timer = setInterval(tick, TICK_MS);
    return () => {
      clearInterval(timer);
      setClock(null);
    };
  }, [inTurn, startedAt]);
  return clock === null ? 0 : Math.max(0, clock.now - clock.start);
}

/** "Claude Code is retrying · attempt 2 · in 8s · overloaded": each part only when the provider gave it. */
function retryWords(
  status: Extract<ConversationStatus, { kind: 'retrying' }>,
  agentLabel: string,
): string {
  const parts = [`${agentLabel} is retrying`];
  if (status.attempt !== null) parts.push(`attempt ${String(status.attempt)}`);
  if (status.retryAt !== null) {
    const seconds = Math.ceil((Date.parse(status.retryAt) - Date.now()) / 1000);
    if (seconds > 0) parts.push(`in ${String(seconds)}s`);
  }
  if (status.reason !== null) parts.push(status.reason);
  return parts.join(' · ');
}

/** The line's words in each state, and whether it draws the dot or the pause icon. */
function lineOf(
  conversation: WorkingLineProps['conversation'],
  streaming: Streaming,
  tool: string | undefined,
  elapsedMs: number,
  starting: string,
  agentLabel: string,
): { readonly words: string; readonly mark: 'dot' | 'pause' | null } | null {
  switch (conversation.state) {
    case ConversationState.Starting:
      return { words: starting, mark: 'dot' };
    case ConversationState.Running: {
      const status = conversation.status ?? null;
      if (status?.kind === ConversationStatusKind.Compacting)
        return { words: 'Compacting the conversation…', mark: 'dot' };
      if (status?.kind === ConversationStatusKind.Retrying)
        return { words: retryWords(status, agentLabel), mark: 'dot' };
      if (streaming === 'reasoning') return { words: 'Thinking…', mark: 'dot' };
      if (streaming === 'text') return { words: 'Writing…', mark: 'dot' };
      const working = `Working · ${formatDuration(elapsedMs) ?? '0 s'}`;
      return {
        // What the running tool does, or what the screen last heard the turn do.
        words: tool === undefined ? working : `${working} · ${tool}`,
        mark: 'dot',
      };
    }
    case ConversationState.WaitingCard:
      return { words: 'Waiting for your answer', mark: null };
    case ConversationState.Stopping:
      return { words: 'Stopping…', mark: 'dot' };
    case ConversationState.PausedAccount:
      return {
        words:
          conversation.pausedUntil === null
            ? 'Paused: the account’s monthly limit'
            : `Paused: usage limit, resumes ${dayjs(conversation.pausedUntil).format('HH:mm')}`,
        mark: 'pause',
      };
    case ConversationState.IdleCold:
    case ConversationState.IdleWarm:
    case ConversationState.TakenOver:
    case ConversationState.EndedError:
    case ConversationState.Sealed:
      return null;
  }
}

/** A web call names the site it reads, or what it searches for; never a whole address. */
function webDoing(url: string | null, query: string | null): string {
  const page = query === null ? url : webPage(query);
  if (page !== null) return `reading ${URL.parse(page)?.host ?? page}`;
  return query === null || query === '' ? 'searching the web' : `searching the web for ${query}`;
}

/** What a running tool call is doing, as the line says it: "reading src/a.ts". */
export function toolDoing(call: ToolCallView): string {
  switch (call.kind) {
    case 'command':
      return `running ${call.command}`;
    case 'edit':
      return `editing ${call.path}`;
    case 'read':
      return `reading ${call.path}`;
    case 'search':
      return `searching for ${call.pattern}`;
    case 'web':
      return webDoing(call.url, call.query);
    case 'mcp':
    case 'subagent':
    case 'other':
      return call.title === '' ? 'using a tool' : `using ${call.title}`;
  }
}

/** The words, with a trailing ellipsis drawn as three dots that light in turn. */
function LineWords({ words }: { readonly words: string }): ReactNode {
  if (!words.endsWith('…')) return words;
  return (
    <>
      {words.slice(0, -1)}
      <span className={classes['ellipsis']}>
        <span>.</span>
        <span>.</span>
        <span>.</span>
      </span>
    </>
  );
}

export function WorkingLine({
  conversation,
  streaming,
  tool,
  startedAt,
  agentLabel = 'The agent',
  extra,
  starting = 'Waking up the session…',
}: WorkingLineProps) {
  const elapsedMs = useTurnElapsed(
    IN_TURN.has(conversation.state),
    startedAt ?? conversation.turnStartedAt ?? undefined,
  );
  const line = lineOf(conversation, streaming, tool, elapsedMs, starting, agentLabel);
  if (line === null) return null;
  return (
    <Group gap="xs" px="md" pt={4} pb="xs" wrap="nowrap" style={{ flex: 'none' }}>
      {line.mark === 'dot' ? (
        <Box
          aria-hidden="true"
          className={classes['dot']}
          w={8}
          h={8}
          bg="blue"
          style={{ borderRadius: '50%', flex: 'none' }}
        />
      ) : null}
      {line.mark === 'pause' ? (
        <IconPlayerPause
          size={12}
          stroke={1.5}
          color="var(--mantine-color-orange-filled)"
          aria-hidden="true"
        />
      ) : null}
      <Text size="sm" c="dimmed" lineClamp={1}>
        <LineWords words={line.words} />
      </Text>
      {extra}
    </Group>
  );
}
