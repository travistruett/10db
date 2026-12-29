import type {
  HookJSONOutput,
  McpServerConfig,
  PermissionResult,
  SDKAssistantMessage,
  SDKControlGetUsageResponse,
  SDKMessage,
  SDKUserMessage,
  SlashCommand,
} from '@anthropic-ai/claude-agent-sdk';
import type { UUID } from 'node:crypto';
import { MAX_STEP_SUMMARY, ModelMarkBasis, SubagentRunStatus } from '@10db/contracts';
import { z } from 'zod';
import type { GuardVerdict } from '../guard';
import { SandboxedMcpServer, YourMcpServer } from '../sandbox';
import { modelRefusalBasis, MODEL_NOT_FOUND_ERROR } from './account-check';
import type {
  AgentCommand,
  InterruptReceipt,
  SessionEvent,
  SessionMcpServer,
  ShapeImage,
  ShapeVerdict,
  ToolDecision,
  TurnResult,
} from './types';
import {
  mapClaudeStreamEvent,
  tallyAssistantUsage,
  unstreamedTextId,
  type ClaudeStreamState,
} from './claude-stream';
import type { ClaudeToolCalls } from './claude-tool-calls';

export const SUMMARY_CHARS = 200;
/** The most of a turn's last message a turn_complete event carries: what a step result may hold. */
const TURN_TEXT_CHARS = MAX_STEP_SUMMARY;
/** Unix seconds stay below this until the year 33658; milliseconds are already above it. */
const MILLISECONDS_FLOOR = 1e12;

/**
 * Whether an assistant message shows the account cannot run the model the session launched on, and what that rests
 * on; null when it does not. The first reply of a session, before any tool ran, may carry any error that names the
 * launched model (see `modelRefusalBasis`); Claude Code's own `model_not_found` counts wherever it comes.
 */
export function modelRefusalOf(
  msg: SDKAssistantMessage,
  launched: string,
  firstReply: boolean,
): ModelMarkBasis | null {
  if (!firstReply) return msg.error === MODEL_NOT_FOUND_ERROR ? ModelMarkBasis.Error : null;
  const text = msg.message.content.flatMap((block) => (block.type === 'text' ? [block.text] : []));
  return modelRefusalBasis(msg.error, text.join('\n'), launched);
}

/** The SDK reports reset times as Unix seconds or milliseconds depending on the CLI build; accept both. */
export function resetsAtToDate(value: number | undefined): Date | null {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return null;
  return new Date(value < MILLISECONDS_FLOOR ? value * 1_000 : value);
}

/** The plan windows Claude Code's usage answer names, in the order they are reported. */
const PLAN_WINDOWS = ['five_hour', 'seven_day', 'seven_day_opus', 'seven_day_sonnet'] as const;
const PERCENT = 100;

/**
 * The plan's own meter as a `plan_usage` event, from Claude Code's usage answer; null when the plan has
 * no limits to read (a keyed or cloud account) or no window carries a utilization from 0 to 100.
 */
export function planUsageOf(
  response: Pick<SDKControlGetUsageResponse, 'rate_limits_available' | 'rate_limits'>,
): Extract<SessionEvent, { type: 'plan_usage' }> | null {
  const limits = response.rate_limits_available ? response.rate_limits : null;
  if (limits === null) return null;
  const windows = PLAN_WINDOWS.flatMap((limitType) => {
    const read = limits[limitType];
    const percent = read?.utilization;
    if (read == null || percent == null || !Number.isFinite(percent)) return [];
    if (percent < 0 || percent > PERCENT) return [];
    const resets = read.resets_at === null ? null : new Date(read.resets_at);
    return [
      {
        limitType,
        utilization: percent / PERCENT,
        resetsAt: resets !== null && !Number.isNaN(resets.getTime()) ? resets : null,
      },
    ];
  });
  return windows.length === 0 ? null : { type: 'plan_usage', windows };
}

/**
 * The client uuids of the user messages a frame says its turn consumed, the evidence each was taken
 * (Workbench spec §6.3). The turn's first assistant message stamps those its prompt brought; a message
 * folded into the running turn between tool rounds is stamped on no later assistant message of a turn
 * a typed prompt started, only on the turn's result, which lists every one. An older producer stamps
 * only the one it is answering.
 */
function consumedBy(
  msg: Pick<SDKAssistantMessage, 'user_message_uuid' | 'user_message_uuids'>,
): readonly string[] {
  return (
    msg.user_message_uuids ?? (msg.user_message_uuid === undefined ? [] : [msg.user_message_uuid])
  );
}

/** Claude Code's slash commands as the session reports them; an empty hint is left out. */
export function agentCommands(commands: readonly SlashCommand[]): AgentCommand[] {
  return commands.map((c) => ({
    name: c.name,
    description: c.description,
    ...(c.argumentHint === '' ? {} : { argumentHint: c.argumentHint }),
  }));
}

// The system frames whose fields are read, validated where they arrive: a shape that does not fit
// maps to nothing rather than to a half-read event.
const CommandsReport = z.looseObject({
  commands: z.array(
    z.looseObject({
      name: z.string(),
      description: z.string(),
      argumentHint: z.string().default(''),
    }),
  ),
});
const BackgroundTasksReport = z.looseObject({
  tasks: z.array(
    z.looseObject({
      task_id: z.string(),
      description: z.string(),
      task_type: z.string().optional(),
      subagent_type: z.string().optional(),
      ambient: z.boolean().optional(),
    }),
  ),
});

// A subagent's run: its start, a change of state and its end. A status 10db has no name for says
// nothing, so a paused or pending run stays as it was.
const TaskFrame = z.looseObject({
  task_id: z.string().min(1),
  tool_use_id: z.string().optional(),
});
const TaskStartedReport = TaskFrame.extend({
  is_backgrounded: z.boolean().optional().catch(undefined),
});
const TaskUpdatedReport = TaskFrame.extend({
  patch: z.looseObject({
    status: z.string().optional().catch(undefined),
    is_backgrounded: z.boolean().optional().catch(undefined),
  }),
});
const TaskEndedReport = TaskFrame.extend({
  status: z.enum(['completed', 'failed', 'stopped']),
  summary: z.string().optional().catch(undefined),
  usage: z.looseObject({ duration_ms: z.number().nonnegative() }).optional().catch(undefined),
});
const UPDATED_STATUS: Partial<Record<string, SubagentRunStatus>> = {
  completed: SubagentRunStatus.Completed,
  failed: SubagentRunStatus.Failed,
  killed: SubagentRunStatus.Stopped,
};

/** A `task_*` frame as what it says of a subagent's run; a task of no subagent call changes nothing. */
function taskEvents(msg: SDKMessage & { type: 'system' }, calls: ClaudeToolCalls): SessionEvent[] {
  if (msg.subtype === 'task_started') {
    const report = TaskStartedReport.safeParse(msg);
    if (!report.success) return [];
    const { task_id: taskId, tool_use_id: toolUseId, is_backgrounded: background } = report.data;
    return calls.run({ taskId, toolUseId, started: true, background });
  }
  if (msg.subtype === 'task_updated') {
    const report = TaskUpdatedReport.safeParse(msg);
    if (!report.success) return [];
    const { task_id: taskId, patch } = report.data;
    return calls.run({
      taskId,
      status: UPDATED_STATUS[patch.status ?? ''],
      background: patch.is_backgrounded,
    });
  }
  if (msg.subtype === 'task_notification') {
    const report = TaskEndedReport.safeParse(msg);
    if (!report.success) return [];
    const { task_id: taskId, tool_use_id: toolUseId, status, summary, usage } = report.data;
    return calls.run({ taskId, toolUseId, status, summary, durationMs: usage?.duration_ms });
  }
  return [];
}

/** What one session's mapping keeps between messages: its stream and its tool calls. */
export interface ClaudeMapContext {
  readonly pid: number | null;
  readonly stream: ClaudeStreamState;
  readonly calls: ClaudeToolCalls;
}

// A user frame's content is the Messages API's; only tool results are read, loosely.
const ToolResultBlock = z.looseObject({
  type: z.literal('tool_result'),
  tool_use_id: z.string().min(1),
  is_error: z.boolean().optional(),
  content: z.unknown(),
});

/** An `api_retry` message read tolerantly: every field may be missing or odd, and then says nothing. */
const ApiRetryReport = z.looseObject({
  attempt: z.number().optional(),
  retry_delay_ms: z.number().optional(),
  error: z.string().optional(),
});

/** The retry reasons short and safe to show; any other error says nothing. */
const RETRY_REASONS: Partial<Record<string, string>> = {
  overloaded: 'overloaded',
  rate_limit: 'rate limited',
  server_error: 'server error',
};

/**
 * Maps one SDK message to session events. Never emits `context` or `ended`; the adapter owns those.
 * `if` rather than `switch`: the SDK adds message types often, and every other type maps to nothing.
 */
export function mapSdkMessage(msg: SDKMessage, ctx: ClaudeMapContext): SessionEvent[] {
  if (msg.type === 'stream_event') return mapClaudeStreamEvent(msg, ctx.stream, ctx.calls);
  if (msg.type === 'user') {
    const content = msg.message.content;
    if (!Array.isArray(content)) return [];
    return content.flatMap((block) => {
      const result = ToolResultBlock.safeParse(block);
      return result.success
        ? ctx.calls.result(result.data.tool_use_id, {
            isError: result.data.is_error === true,
            content: result.data.content,
          })
        : [];
    });
  }
  if (msg.type === 'system') {
    if (msg.subtype === 'commands_changed') {
      const report = CommandsReport.safeParse(msg);
      return report.success
        ? [{ type: 'commands', commands: agentCommands(report.data.commands) }]
        : [];
    }
    if (msg.subtype === 'init')
      return [{ type: 'started', providerSessionId: msg.session_id, pid: ctx.pid }];
    if (msg.subtype === 'compact_boundary')
      return [{ type: 'compacted', trigger: msg.compact_metadata.trigger }];
    if (msg.subtype === 'api_retry') {
      const retry = ApiRetryReport.safeParse(msg);
      const { attempt, retry_delay_ms: delay, error } = retry.success ? retry.data : {};
      return [
        {
          type: 'status',
          status: {
            kind: 'retrying',
            attempt: Number.isInteger(attempt) && (attempt ?? 0) > 0 ? (attempt ?? null) : null,
            retryInMs:
              typeof delay === 'number' && Number.isFinite(delay) && delay >= 0 ? delay : null,
            reason: (typeof error === 'string' ? RETRY_REASONS[error] : undefined) ?? null,
          },
        },
      ];
    }
    if (msg.subtype === 'status') {
      if (msg.status === 'compacting') return [{ type: 'status', status: { kind: 'compacting' } }];
      // A compaction that ended without a boundary (it failed) is over; `requesting` says nothing.
      return msg.status === null && msg.compact_result !== undefined
        ? [{ type: 'status', status: null }]
        : [];
    }
    if (msg.subtype === 'background_tasks_changed') {
      const report = BackgroundTasksReport.safeParse(msg);
      if (!report.success) return [];
      return [
        // First, so a run that left the list is stored as ended before anything reads the list.
        ...ctx.calls.listed(new Set(report.data.tasks.map((t) => t.task_id))),
        {
          type: 'background_tasks',
          tasks: report.data.tasks
            .filter((t) => t.ambient !== true)
            .map((t) => ({
              id: t.task_id,
              description: t.description,
              ...(t.task_type === undefined ? {} : { kind: t.task_type }),
              ...(t.subagent_type === undefined ? {} : { agent: t.subagent_type }),
            })),
        },
      ];
    }
    return taskEvents(msg, ctx.calls);
  }
  if (msg.type === 'assistant') {
    const events: SessionEvent[] = [];
    // A subagent's text is its own conversation: it shows as activity, never as the session's message.
    const own = msg.parent_tool_use_id === null;
    // First, so the context reading this frame leads to finds the call counted.
    const usage = own ? tallyAssistantUsage(ctx.stream, msg.message.id, msg.message.usage) : null;
    if (usage !== null) events.push(usage);
    for (const block of msg.message.content) {
      if (block.type === 'text') {
        const text = block.text.trim();
        if (text)
          events.push({ type: 'activity', kind: 'text', summary: text.slice(0, SUMMARY_CHARS) });
        const itemId = own && text ? unstreamedTextId(ctx.stream, msg.message.id) : null;
        if (itemId !== null) events.push({ type: 'message', itemId, text: block.text });
      } else if (block.type === 'tool_use') {
        events.push(
          ...ctx.calls.use({
            id: block.id,
            name: block.name,
            input: block.input,
            parentId: msg.parent_tool_use_id,
          }),
        );
      }
    }
    const taken = consumedBy(msg);
    if (taken.length > 0) events.push({ type: 'consumed', uuids: taken });
    if (msg.error === 'rate_limit')
      events.push({
        type: 'rate_limit',
        status: 'rejected',
        resetsAt: null,
        utilization: null,
        limitType: null,
      });
    return events;
  }
  if (msg.type === 'result') {
    const abandoned = ctx.calls.turnEnded();
    const usage = msg.usage;
    const result: TurnResult =
      msg.subtype === 'error_max_turns'
        ? 'max_turns'
        : msg.subtype !== 'success' || msg.is_error
          ? 'error'
          : 'success';
    // What the model wrote last: a review that never calls complete_step may have put its findings here.
    const text = msg.subtype === 'success' ? msg.result.trim().slice(0, TURN_TEXT_CHARS) : '';
    // The result lists what the turn consumed, a message folded in between tool rounds among it,
    // which no later assistant message stamps; it comes first, so the turn's end sees it taken.
    const taken = consumedBy(msg);
    return [
      ...abandoned,
      ...(taken.length > 0 ? [{ type: 'consumed' as const, uuids: taken }] : []),
      {
        type: 'turn_complete',
        // Only a turn that didn't end normally says so; the others stay as they were.
        ...(result === 'success' ? {} : { result }),
        ...(text === '' ? {} : { text }),
        ...(msg.origin?.kind === 'task-notification' && taken.length === 0 ? { own: true } : {}),
        inputTokens: usage.input_tokens + usage.cache_creation_input_tokens,
        outputTokens: usage.output_tokens,
        cachedTokens: usage.cache_read_input_tokens,
        cacheWriteTokens: usage.cache_creation_input_tokens,
        // The session's calls so far, which the adapter passes on as they are.
        calls: ctx.stream.usage.calls,
        costUsd: msg.total_cost_usd,
      },
    ];
  }
  if (msg.type === 'rate_limit_event') {
    const info = msg.rate_limit_info;
    // Spending extra usage costs money a subscription run never asked for, so it pauses like a hard limit.
    const overage = info.isUsingOverage === true;
    // A share of the limit; a value outside 0 to 1 is a shape 10db hasn't seen, so no threshold fires on it.
    const utilization =
      typeof info.utilization === 'number' && info.utilization >= 0 && info.utilization <= 1
        ? info.utilization
        : null;
    // Claude Code's payload is not checked against its types, so a limit type is a string or nothing.
    const limitType = typeof info.rateLimitType === 'string' ? info.rateLimitType : null;
    return [
      {
        type: 'rate_limit',
        status: overage ? 'rejected' : info.status,
        resetsAt: resetsAtToDate(overage ? (info.overageResetsAt ?? info.resetsAt) : info.resetsAt),
        utilization,
        limitType,
      },
    ];
  }
  return [];
}

/** What Claude Code's interrupt answered, as a session reports it: null when it gave no receipt. */
export function interruptReceipt(
  answer: { readonly still_queued?: readonly string[] } | undefined,
): InterruptReceipt {
  return answer?.still_queued === undefined ? null : { stillQueued: [...answer.still_queued] };
}

export function toPermissionResult(
  decision: ToolDecision,
  input: Record<string, unknown>,
): PermissionResult {
  if (decision.behavior === 'allow')
    return { behavior: 'allow', updatedInput: decision.updatedInput ?? input };
  return {
    behavior: 'deny',
    message: decision.message,
    ...(decision.interrupt === undefined ? {} : { interrupt: decision.interrupt }),
  };
}

/**
 * An `ask` sends the call to canUseTool, past any allow rule and auto mode's classifier. A settled
 * `allow` approves the call in the hook, so no classifier or card follows; a bare one has no opinion.
 */
export function toHookOutput(verdict: GuardVerdict): HookJSONOutput {
  if (verdict.decision === 'allow') {
    if (verdict.settled === undefined) return {};
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
        permissionDecisionReason: verdict.settled,
      },
    };
  }
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: verdict.decision,
      permissionDecisionReason: verdict.reason,
    },
  };
}

/** A Shape session's hook answer: an allowed call may run with 10db's input in place of the model's. */
export function toShapeHookOutput(verdict: ShapeVerdict): HookJSONOutput {
  if (verdict.decision !== 'allow' || !('updatedInput' in verdict)) return toHookOutput(verdict);
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'allow',
      updatedInput: verdict.updatedInput,
    },
  };
}

const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isUuid = (text: string): text is UUID => UUID_TEXT.test(text);

/**
 * A user message for the session. `uuid` is the client uuid a turn that takes the message stamps in
 * `user_message_uuids`; text that is no UUID is left off, as Claude Code would refuse it.
 */
export function userMessage(
  text: string,
  priority?: 'now' | 'next' | 'later',
  images: readonly ShapeImage[] = [],
  uuid?: string,
): SDKUserMessage {
  return {
    type: 'user',
    message: {
      role: 'user',
      content:
        images.length === 0
          ? text
          : [
              { type: 'text', text },
              ...images.map((image) => ({
                type: 'image' as const,
                source: {
                  type: 'base64' as const,
                  media_type: image.mediaType,
                  data: image.data,
                },
              })),
            ],
    },
    parent_tool_use_id: null,
    ...(priority ? { priority } : {}),
    ...(uuid !== undefined && isUuid(uuid) ? { uuid } : {}),
  };
}

/**
 * A repo-declared or builder-declared MCP server in the SDK's shape. A stdio server is 10db's own launch,
 * the lane sandbox's under srt or the builder's from home, both through `env -i`; it never gets an `env` block, which Claude Code would merge over the
 * session's environment, credentials and all.
 */
export function toSdkMcpServer(server: SessionMcpServer | YourMcpServer): McpServerConfig {
  if (server instanceof SandboxedMcpServer || server instanceof YourMcpServer) {
    const { command, args } = server.launch();
    return { type: 'stdio', command, args: [...args] };
  }
  return {
    type: server.type,
    url: server.url,
    ...(server.headers ? { headers: { ...server.headers } } : {}),
  };
}
