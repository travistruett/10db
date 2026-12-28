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
import { webPage } from './tool-words';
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
  /** What the running tool does, as "reading a.ts", for a screen whose list does not draw the running call. */
  readonly tool?: string;
  /** When the turn began, when the screen knows it: the clock counts from there, not from the line. */
  readonly startedAt?: string;
  /** The screen's own words and controls after the line (a page's files so far and Show Log). */
  readonly extra?: ReactNode;
  /** What runs in the background, at the line's end; it stays when no turn runs. */
  readonly background?: ReactNode;
  /** What the line says while the session starts; a screen that has nothing to wake (a docked discussion) says its own. */
  readonly starting?: string;
  /** The key that stops the turn on this screen, named at the line's end while the turn runs. */
  readonly stopKey?: string;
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

/** A running clock as the line reads it: "8s", "1m 12s", "1h 4m". */
function clockDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${String(seconds)}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${String(minutes)}m ${String(seconds % 60)}s`;
  return `${String(Math.floor(minutes / 60))}h ${String(minutes % 60)}m`;
}

/**
 * The line's words in each state, whether it draws the dot or the pause icon, and whether the turn can be
 * stopped from it now.
 */
function lineOf(
  conversation: WorkingLineProps['conversation'],
  streaming: Streaming,
  tool: string | undefined,
  elapsedMs: number,
  starting: string,
  agentLabel: string,
): {
  readonly words: string;
  readonly mark: 'dot' | 'pause' | null;
  readonly stoppable: boolean;
} | null {
  switch (conversation.state) {
    case ConversationState.Starting:
      return { words: starting, mark: 'dot', stoppable: true };
    case ConversationState.Running: {
      const clock = clockDuration(elapsedMs);
      const status = conversation.status ?? null;
      if (status?.kind === ConversationStatusKind.Compacting)
        return { words: 'Compacting the conversation…', mark: 'dot', stoppable: true };
      if (status?.kind === ConversationStatusKind.Retrying)
        return { words: retryWords(status, agentLabel), mark: 'dot', stoppable: true };
      if (streaming === 'reasoning')
        return { words: `Thinking… · ${clock}`, mark: 'dot', stoppable: true };
      if (streaming === 'text')
        return { words: `Writing… · ${clock}`, mark: 'dot', stoppable: true };
      const working = `Working · ${clock}`;
      return {
        // What the running tool does, or what the screen last heard the turn do.
        words: tool === undefined ? working : `${working} · ${tool}`,
        mark: 'dot',
        stoppable: true,
      };
    }
    case ConversationState.WaitingCard:
      return { words: 'Waiting for your answer', mark: null, stoppable: false };
    case ConversationState.Stopping:
      return { words: 'Stopping…', mark: 'dot', stoppable: false };
    case ConversationState.PausedAccount:
      return {
        words:
          conversation.pausedUntil === null
            ? 'Paused: the account’s monthly limit'
            : `Paused: usage limit, resumes ${dayjs(conversation.pausedUntil).format('HH:mm')}`,
        mark: 'pause',
        stoppable: false,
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
      return mcpDoing(call.server, call.tool);
    case 'subagent':
    case 'other':
      return call.title === '' ? 'using a tool' : `using ${call.title}`;
  }
}

/** 10db's own tools a session calls often, in the builder's words; the rest read as their name. */
const OWN_TOOL_WORDS: ReadonlyMap<string, string> = new Map([
  ['set_title', 'naming the session'],
  ['create_task', 'making a task'],
  ['edit_task', 'editing a task'],
  ['list_tasks', 'reading the Board'],
  ['search_knowledge', 'searching Knowledge'],
  ['save_decision', 'saving a decision'],
  ['find_knowledge', 'searching Knowledge'],
]);

/** The server 10db's own tools are served under. */
const OWN_SERVER = '10db';

/** What an MCP call does: 10db's own in words, another server's as "using github: create issue". */
function mcpDoing(server: string, tool: string): string {
  const words = tool.replaceAll('_', ' ');
  if (server === OWN_SERVER) return OWN_TOOL_WORDS.get(tool) ?? `using ${words}`;
  return server === '' ? `using ${words}` : `using ${server}: ${words}`;
}

/**
 * The words, the state's own ellipsis drawn as three dots that light in turn. Only the state's: what
 * follows its first " · " (the clock, a tool's words) is drawn as it is.
 */
function LineWords({ words }: { readonly words: string }): ReactNode {
  const cut = words.indexOf(' · ');
  const state = cut === -1 ? words : words.slice(0, cut);
  if (!state.endsWith('…')) return words;
  return (
    <>
      {state.slice(0, -1)}
      <span className={classes['ellipsis']}>
        <span>.</span>
        <span>.</span>
        <span>.</span>
      </span>
      {cut === -1 ? null : words.slice(cut)}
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
  background = null,
  starting = 'Waking up the session…',
  stopKey,
}: WorkingLineProps) {
  const elapsedMs = useTurnElapsed(
    IN_TURN.has(conversation.state),
    startedAt ?? conversation.turnStartedAt ?? undefined,
  );
  const line = lineOf(conversation, streaming, tool, elapsedMs, starting, agentLabel);
  if (line === null)
    return background === null ? null : (
      <Group px="md" pt={4} pb="xs" style={{ flex: 'none' }}>
        {background}
      </Group>
    );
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
      <Text size="sm" c="dimmed" lineClamp={1} style={{ minWidth: 0 }}>
        <LineWords words={line.words} />
      </Text>
      {extra}
      {background}
      {stopKey !== undefined && line.stoppable ? (
        <Text size="xs" c="dimmed" ml="auto" style={{ flex: 'none', opacity: 0.7 }}>
          {stopKey} to stop
        </Text>
      ) : null}
    </Group>
  );
}
