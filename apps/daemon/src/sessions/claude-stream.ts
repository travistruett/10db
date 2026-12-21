import type { SDKPartialAssistantMessage } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { PROVISIONAL_INPUT_CHARS, type ClaudeToolCalls } from './claude-tool-calls';
import type { SessionEvent } from './types';

// Sessions spec §5.4: Claude Code's partial messages as text and reasoning deltas, and each text
// block's message once it stops. Claude gives text no item id of its own, so a block's is
// `<message id>:<block index>`. A tool use block shows as a running call from its start, under its
// own id, and its streamed input names the call's target as it arrives; the complete message's
// tool use then replaces it (`ClaudeToolCalls.starting`).

interface StreamBlock {
  readonly kind: 'text' | 'thinking';
  readonly itemId: string;
  text: string;
}

/** A tool use block whose input is streaming. */
interface StreamToolUse {
  readonly id: string;
  readonly name: string;
  readonly parentId: string | null;
  /** The input's JSON so far, up to `PROVISIONAL_INPUT_CHARS`. */
  json: string;
}

export interface ClaudeStreamState {
  /** The tool use blocks streaming now, by the block's parent tool use and index. */
  readonly toolUses: Map<string, StreamToolUse>;
  /** The message the frames are streaming now. */
  messageId: string | null;
  readonly blocks: Map<number, StreamBlock>;
  /** The messages that streamed, whose finished frame then brings no second message. */
  readonly streamed: Set<string>;
  /** For a message that didn't stream: how many of its text frames came, which numbers the next. */
  readonly textFrames: Map<string, number>;
  /** The session's own model calls and their tokens. */
  readonly usage: UsageTally;
}

type UsageEvent = Extract<SessionEvent, { type: 'usage' }>;

/** One model call's tokens, or a sum of them. */
type UsageFigures = Omit<UsageEvent, 'type' | 'calls'>;

/**
 * The session's own assistant messages so far. Claude Code sends one message as several frames,
 * each with the message's usage as it stood, so a message counts once and keeps its largest figures.
 */
interface UsageTally {
  calls: number;
  /** The messages before the current one, summed. */
  closed: UsageFigures;
  current: { readonly messageId: string; figures: UsageFigures } | null;
}

const NO_USAGE: UsageFigures = {
  uncachedInputTokens: 0,
  cacheWriteTokens: 0,
  cachedTokens: 0,
  outputTokens: 0,
};

/** The streamed messages a session remembers, oldest first; a finished frame follows its stream at once. */
const STREAMED_KEPT = 256;

export function createClaudeStreamState(): ClaudeStreamState {
  return {
    messageId: null,
    toolUses: new Map(),
    blocks: new Map(),
    streamed: new Set(),
    textFrames: new Map(),
    usage: { calls: 0, closed: NO_USAGE, current: null },
  };
}

function usageEvent(tally: UsageTally): UsageEvent {
  const now = tally.current?.figures ?? NO_USAGE;
  return {
    type: 'usage',
    calls: tally.calls,
    uncachedInputTokens: tally.closed.uncachedInputTokens + now.uncachedInputTokens,
    cacheWriteTokens: tally.closed.cacheWriteTokens + now.cacheWriteTokens,
    cachedTokens: tally.closed.cachedTokens + now.cachedTokens,
    outputTokens: tally.closed.outputTokens + now.outputTokens,
  };
}

/** Each figure the larger of the two: a later frame of a message restates its usage, never adds to it. */
function largest(held: UsageFigures, seen: UsageFigures): UsageFigures {
  return {
    uncachedInputTokens: Math.max(held.uncachedInputTokens, seen.uncachedInputTokens),
    cacheWriteTokens: Math.max(held.cacheWriteTokens, seen.cacheWriteTokens),
    cachedTokens: Math.max(held.cachedTokens, seen.cachedTokens),
    outputTokens: Math.max(held.outputTokens, seen.outputTokens),
  };
}

function rose(held: UsageFigures, next: UsageFigures): boolean {
  return (
    next.uncachedInputTokens > held.uncachedInputTokens ||
    next.cacheWriteTokens > held.cacheWriteTokens ||
    next.cachedTokens > held.cachedTokens ||
    next.outputTokens > held.outputTokens
  );
}

/**
 * Folds one of the session's own assistant frames into its usage. A frame of a new message is a new
 * call; the session's usage so far comes back when it rose, else null.
 */
export function tallyAssistantUsage(
  state: ClaudeStreamState,
  messageId: string,
  usage: {
    readonly input_tokens: number;
    readonly output_tokens: number;
    readonly cache_creation_input_tokens: number | null;
    readonly cache_read_input_tokens: number | null;
  },
): UsageEvent | null {
  const tally = state.usage;
  const seen: UsageFigures = {
    uncachedInputTokens: usage.input_tokens,
    cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
    cachedTokens: usage.cache_read_input_tokens ?? 0,
    outputTokens: usage.output_tokens,
  };
  const current = tally.current;
  if (current?.messageId !== messageId) {
    if (current !== null) tally.closed = sumOf(tally.closed, current.figures);
    tally.calls += 1;
    tally.current = { messageId, figures: seen };
    return usageEvent(tally);
  }
  if (!rose(current.figures, seen)) return null;
  current.figures = largest(current.figures, seen);
  return usageEvent(tally);
}

function sumOf(a: UsageFigures, b: UsageFigures): UsageFigures {
  return {
    uncachedInputTokens: a.uncachedInputTokens + b.uncachedInputTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
    cachedTokens: a.cachedTokens + b.cachedTokens,
    outputTokens: a.outputTokens + b.outputTokens,
  };
}

// The Messages API's streaming events, checked loosely: only the fields 10db reads.
const Index = z.int().nonnegative();
const ToolUseStart = z.looseObject({
  type: z.literal('tool_use'),
  id: z.string().min(1),
  name: z.string().min(1),
});
const InputJsonDelta = z.looseObject({
  type: z.literal('input_json_delta'),
  partial_json: z.string(),
});
const StreamEvent = z.union([
  z.looseObject({
    type: z.literal('message_start'),
    message: z.looseObject({ id: z.string().min(1) }),
  }),
  z.looseObject({
    type: z.literal('content_block_start'),
    index: Index,
    content_block: z.looseObject({ type: z.string() }),
  }),
  z.looseObject({
    type: z.literal('content_block_delta'),
    index: Index,
    delta: z.union([
      z.looseObject({ type: z.literal('text_delta'), text: z.string() }),
      z.looseObject({ type: z.literal('thinking_delta'), thinking: z.string() }),
      z.looseObject({ type: z.string() }),
    ]),
  }),
  z.looseObject({ type: z.literal('content_block_stop'), index: Index }),
  z.looseObject({
    type: z.literal('message_delta'),
    usage: z.looseObject({ output_tokens: z.int().nonnegative().optional() }).optional(),
  }),
]);

/** The streaming tool use blocks a session remembers at most. */
const TOOL_USES_KEPT = 256;

const toolUseKey = (parentId: string | null, index: number): string =>
  `${parentId ?? ''}:${String(index)}`;

/** A tool use block's start, input or end as the call it is; null for a block of any other kind. */
function mapToolUseFrame(
  event: z.infer<typeof StreamEvent>,
  parentId: string | null,
  state: ClaudeStreamState,
  calls: ClaudeToolCalls,
): SessionEvent[] | null {
  switch (event.type) {
    case 'content_block_start': {
      const block = ToolUseStart.safeParse(event.content_block);
      if (!block.success) return null;
      const held = { id: block.data.id, name: block.data.name, parentId, json: '' };
      state.toolUses.set(toolUseKey(parentId, event.index), held);
      // A subagent's stream that was cut leaves its block here: the oldest go past the bound.
      if (state.toolUses.size > TOOL_USES_KEPT) {
        const oldest = state.toolUses.keys().next();
        if (oldest.done !== true) state.toolUses.delete(oldest.value);
      }
      return calls.starting(held, '');
    }
    case 'content_block_delta': {
      const held = state.toolUses.get(toolUseKey(parentId, event.index));
      if (held === undefined) return null;
      const delta = InputJsonDelta.safeParse(event.delta);
      if (!delta.success || held.json.length >= PROVISIONAL_INPUT_CHARS) return [];
      held.json = (held.json + delta.data.partial_json).slice(0, PROVISIONAL_INPUT_CHARS);
      return calls.starting(held, held.json);
    }
    case 'content_block_stop': {
      const key = toolUseKey(parentId, event.index);
      const held = state.toolUses.get(key);
      if (held === undefined) return null;
      state.toolUses.delete(key);
      // What the input named last is shown at once; the call stays until the complete message's tool
      // use replaces it.
      return calls.starting(held, held.json, true);
    }
    case 'message_start':
    case 'message_delta':
      return null;
  }
}

/**
 * One partial-message frame as session events; every event but a subagent's tool use blocks gives
 * none of a subagent's.
 */
export function mapClaudeStreamEvent(
  msg: SDKPartialAssistantMessage,
  state: ClaudeStreamState,
  calls: ClaudeToolCalls,
): SessionEvent[] {
  const parsed = StreamEvent.safeParse(msg.event);
  if (!parsed.success) return [];
  const event = parsed.data;
  const toolUse = mapToolUseFrame(event, msg.parent_tool_use_id, state, calls);
  if (toolUse !== null) return toolUse;
  if (msg.parent_tool_use_id !== null) return [];
  switch (event.type) {
    case 'message_start': {
      state.messageId = event.message.id;
      state.blocks.clear();
      for (const [key, held] of state.toolUses)
        if (held.parentId === null) state.toolUses.delete(key);
      state.streamed.add(event.message.id);
      if (state.streamed.size > STREAMED_KEPT) {
        const oldest = state.streamed.values().next();
        if (oldest.done !== true) state.streamed.delete(oldest.value);
      }
      // A message that begins again, as a retry or a fallback does, leaves the calls shown for the
      // blocks of the one that died.
      return calls.abandon(null);
    }
    case 'content_block_start': {
      const kind = event.content_block.type;
      if (state.messageId === null || (kind !== 'text' && kind !== 'thinking')) return [];
      state.blocks.set(event.index, {
        kind,
        itemId: `${state.messageId}:${String(event.index)}`,
        text: '',
      });
      return [];
    }
    case 'content_block_delta': {
      const block = state.blocks.get(event.index);
      if (block === undefined) return [];
      const delta = event.delta;
      const piece =
        block.kind === 'text' && delta.type === 'text_delta' && 'text' in delta
          ? delta.text
          : block.kind === 'thinking' && delta.type === 'thinking_delta' && 'thinking' in delta
            ? delta.thinking
            : null;
      if (typeof piece !== 'string' || piece === '') return [];
      const offset = block.text.length;
      block.text += piece;
      return [
        {
          type: block.kind === 'text' ? 'text_delta' : 'reasoning_delta',
          itemId: block.itemId,
          offset,
          text: piece,
        },
      ];
    }
    case 'content_block_stop': {
      const block = state.blocks.get(event.index);
      state.blocks.delete(event.index);
      if (block?.kind !== 'text') return [];
      return [{ type: 'message', itemId: block.itemId, text: block.text }];
    }
    case 'message_delta': {
      // The delta names no message: it is the streaming one's, counted only once a frame of it has.
      const output = event.usage?.output_tokens;
      const current = state.usage.current;
      if (output === undefined || current?.messageId !== state.messageId) return [];
      if (output <= current.figures.outputTokens) return [];
      current.figures = { ...current.figures, outputTokens: output };
      return [usageEvent(state.usage)];
    }
  }
}

/**
 * The item id of a finished frame's text when its message didn't stream: `<message id>:a<n>`, `n`
 * counting that message's text frames; null when it streamed, whose deltas already gave its message.
 */
export function unstreamedTextId(state: ClaudeStreamState, messageId: string): string | null {
  if (state.streamed.has(messageId)) return null;
  const n = state.textFrames.get(messageId) ?? 0;
  state.textFrames.set(messageId, n + 1);
  if (state.textFrames.size > STREAMED_KEPT) {
    const oldest = state.textFrames.keys().next();
    if (oldest.done !== true) state.textFrames.delete(oldest.value);
  }
  return `${messageId}:a${String(n)}`;
}
