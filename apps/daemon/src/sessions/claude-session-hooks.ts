import type {
  HookCallbackMatcher,
  HookJSONOutput,
  Options,
  PreToolUseHookInput,
} from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { DeniedBy, type LimitName } from '@10db/contracts';
import type { Logger } from '../log';
import { toHookOutput, toPermissionResult } from './claude-mapping';
import type { ClaudeDenial } from './claude-tool-calls';
import type { AgentSessionCore, ToolDecision, ToolRequest } from './types';
import { remember } from './bounded-map';

/**
 * How long Claude Code waits on 10db's PreToolUse hook, in seconds: a call the hook settles waits
 * there on the builder's card, so Claude Code's own default would cancel it while the card is open.
 */
export const CLAUDE_HOOK_TIMEOUT_SECONDS = 15_000;

export const BILLING_UNVERIFIED =
  'The billing check for this session did not pass, so 10db allows no tools in it.';

const CANCELLED_WHILE_JUDGED = 'The call was cancelled while 10db judged it, so it did not run.';

/** Every tool waits for `verified`; from the moment `refused()` is true every tool is denied. */
export interface ToolGate {
  readonly verified: Promise<boolean>;
  refused(): boolean;
}

/** What the hook keeps of a call by its tool use id, read once; the newest 256 calls are kept. */
export interface KeptByCall<V> {
  remember(toolUseId: string, value: V): void;
  take(toolUseId: string): V | undefined;
}

/** How many calls are kept: one that ran, or that the hook allowed, is never read again. */
const HOOK_CALLS_KEPT = 256;

/** A `Map`, because the ids come from the SDK and an id such as `__proto__` must name nothing. */
export function createKeptByCall<V>(): KeptByCall<V> {
  const kept = new Map<string, V>();
  return {
    remember(toolUseId, value) {
      remember(kept, toolUseId, value, HOOK_CALLS_KEPT);
    },
    take(toolUseId) {
      const value = kept.get(toolUseId);
      kept.delete(toolUseId);
      return value;
    },
  };
}

/**
 * The PreToolUse hook is the only place Claude Code says where a call runs (its `cwd`, which an
 * earlier Bash call's `cd` moves); `canUseTool` for the same call gets it by the tool use id, so the
 * permission broker reads a relative path from the same directory the guard does.
 */
export type HookCwds = KeptByCall<string>;

/** A call as the PreToolUse hook saw it, which is all a later denial of the call can be shown with. */
export interface HookCall {
  readonly toolName: string;
  readonly input: unknown;
}

/** The hook's calls by tool use id, read once when Claude Code reports that call denied. */
export type HookCalls = KeptByCall<HookCall>;

/**
 * What Claude Code adds to a permission request when it says the call needs a person. Its auto mode
 * classifier sets them; a marked call becomes a card that no stored rule answers. The SDK passes
 * these fields at runtime but its typings omit them.
 */
const EscalationFields = z.looseObject({
  requiresUserInteraction: z.boolean().optional(),
  decisionReasonType: z.string().optional(),
});

export function isClassifierEscalation(options: unknown): boolean {
  const parsed = EscalationFields.safeParse(options);
  return (
    parsed.success &&
    (parsed.data.requiresUserInteraction === true ||
      parsed.data.decisionReasonType === 'classifier')
  );
}

/** A hook answer that is 10db's judge refusing the call at a limit (null: it named none), not a rule. */
export interface JudgedHookAnswer {
  readonly output: HookJSONOutput;
  readonly judged: { readonly limit: LimitName | null };
}

const isJudgedAnswer = (answer: HookJSONOutput | JudgedHookAnswer): answer is JudgedHookAnswer =>
  'judged' in answer;

/** A refusal 10db made, as a tool call records who denied it. */
const tenDb = (reason: string): ClaudeDenial => ({
  by: DeniedBy.TenDb,
  reason,
  limit: null,
  soft: null,
});

/** Who denied a call, told for its tool call. */
type OnDenied = (toolUseId: string, denial: ClaudeDenial) => void;

/** Claude Code's permission callback, held behind the billing gate and handed the hook's cwd. */
export function canUseToolBridge(bridge: {
  readonly gate: ToolGate;
  readonly cwds: HookCwds;
  readonly canUseTool: (req: ToolRequest) => Promise<ToolDecision>;
  /** Lane: isClassifierEscalation. Explore: () => false. */
  readonly escalated: (options: unknown) => boolean;
  /** Asked only for an mcp__ tool. */
  readonly listedTools: (() => Promise<readonly string[]>) | undefined;
  readonly onDenied: OnDenied;
}): NonNullable<Options['canUseTool']> {
  const { onDenied } = bridge;
  return async (toolName, input, options) => {
    if (!(await bridge.gate.verified) || bridge.gate.refused()) {
      onDenied(options.toolUseID, tenDb(BILLING_UNVERIFIED));
      return { behavior: 'deny', message: BILLING_UNVERIFIED, interrupt: true };
    }
    const cwd = bridge.cwds.take(options.toolUseID);
    // Only a call to an MCP tool is offered a server rule, and only it needs the tool list.
    const listedTools = toolName.startsWith('mcp__') ? await bridge.listedTools?.() : undefined;
    const decision = await bridge.canUseTool({
      toolName,
      input,
      toolUseId: options.toolUseID,
      escalated: bridge.escalated(options),
      signal: options.signal,
      ...(cwd === undefined ? {} : { cwd }),
      ...(listedTools === undefined ? {} : { listedTools }),
    });
    // The session can be refused while the answer was pending.
    if (bridge.gate.refused()) {
      onDenied(options.toolUseID, tenDb(BILLING_UNVERIFIED));
      return { behavior: 'deny', message: BILLING_UNVERIFIED, interrupt: true };
    }
    if (decision.behavior === 'deny')
      onDenied(options.toolUseID, {
        by: decision.by,
        reason: decision.message,
        limit: null,
        soft: null,
      });
    return toPermissionResult(decision, input);
  };
}

const InputRecord = z.record(z.string(), z.unknown());

/** What a hook's answer decides for its call, or null when it gives no decision. */
function permissionDecisionOf(output: HookJSONOutput): string | null {
  if (!('hookSpecificOutput' in output)) return null;
  const specific = output.hookSpecificOutput;
  return specific.hookEventName === 'PreToolUse' ? (specific.permissionDecision ?? null) : null;
}

/** The reason a hook's answer denies its call, or null when it doesn't. */
function deniedBy(output: HookJSONOutput): string | null {
  if (!('hookSpecificOutput' in output)) return null;
  const specific = output.hookSpecificOutput;
  if (specific.hookEventName !== 'PreToolUse' || specific.permissionDecision !== 'deny')
    return null;
  return specific.permissionDecisionReason ?? '';
}

/**
 * Denies while the gate is closed; a judge that throws or rejects becomes a deny naming 10db's guard. Before it
 * judges, `beforeCall` sees the call (where its previous text is read), and a deny is told to
 * `onDenied`.
 */
export function preToolUseHook(hook: {
  readonly gate: ToolGate;
  readonly cwds: HookCwds;
  /** The guard, then the session's judge where it has one, which may take a model's answer. */
  readonly judge: (
    input: PreToolUseHookInput,
    signal: AbortSignal,
  ) => HookJSONOutput | JudgedHookAnswer | Promise<HookJSONOutput | JudgedHookAnswer>;
  readonly beforeCall: (input: PreToolUseHookInput) => void;
  readonly onDenied: OnDenied;
  /**
   * The broker, for a call the judge asks about that a deny rule of Claude Code's would refuse
   * before it reached `canUseTool`: the hook settles it, on the input the broker gives. Null leaves
   * the ask to Claude Code.
   */
  readonly settleAsk?: (
    hookInput: PreToolUseHookInput,
    input: Record<string, unknown>,
    signal: AbortSignal,
  ) => Promise<ToolDecision> | null;
}): HookCallbackMatcher {
  const { onDenied } = hook;
  const refuse = (reason: string): HookJSONOutput => toHookOutput({ decision: 'deny', reason });
  /** The hook's answer, and whether a denial in it was told already. */
  const answer = async (
    hookInput: PreToolUseHookInput,
    signal: AbortSignal,
  ): Promise<{
    readonly output: HookJSONOutput;
    readonly told: boolean;
    readonly judged?: JudgedHookAnswer['judged'];
  }> => {
    const untold = (output: HookJSONOutput) => ({ output, told: false });
    if (!(await hook.gate.verified) || hook.gate.refused())
      return untold(refuse(BILLING_UNVERIFIED));
    let output: HookJSONOutput;
    let judged: JudgedHookAnswer['judged'] | undefined;
    let settling: { decision: Promise<ToolDecision>; input: Record<string, unknown> } | null = null;
    // The model's own JSON, read here: a call whose input is no object is left to Claude Code.
    const input = InputRecord.safeParse(hookInput.tool_input);
    try {
      hook.cwds.remember(hookInput.tool_use_id, hookInput.cwd);
      hook.beforeCall(hookInput);
      const answered = await hook.judge(hookInput, signal);
      if (isJudgedAnswer(answered)) {
        output = answered.output;
        judged = answered.judged;
      } else output = answered;
      // A slow judge can answer after the session was refused or the call was cancelled.
      if (hook.gate.refused()) return untold(refuse(BILLING_UNVERIFIED));
      if (signal.aborted) return untold(refuse(CANCELLED_WHILE_JUDGED));
      if (permissionDecisionOf(output) === 'ask' && input.success) {
        const decision = hook.settleAsk?.(hookInput, input.data, signal) ?? null;
        if (decision !== null) settling = { decision, input: input.data };
      }
    } catch (error) {
      // A guard that fails must never let the call run.
      return untold(
        refuse(`10db's guard failed: ${error instanceof Error ? error.message : String(error)}`),
      );
    }
    if (settling === null)
      return { output, told: false, ...(judged === undefined ? {} : { judged }) };
    hook.cwds.take(hookInput.tool_use_id);
    const decision = await settling.decision;
    // The session can be refused while the answer was pending.
    if (hook.gate.refused()) return untold(refuse(BILLING_UNVERIFIED));
    if (decision.behavior === 'deny') {
      onDenied(hookInput.tool_use_id, {
        by: decision.by,
        reason: decision.message,
        limit: null,
        soft: null,
      });
      return { output: refuse(decision.message), told: true };
    }
    return untold({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
        updatedInput: decision.updatedInput ?? settling.input,
      },
    });
  };
  return {
    timeout: CLAUDE_HOOK_TIMEOUT_SECONDS,
    hooks: [
      async (hookInput, _toolUseId, { signal }) => {
        if (hookInput.hook_event_name !== 'PreToolUse') return {};
        const { output, told, judged } = await answer(hookInput, signal);
        const reason = told ? null : deniedBy(output);
        if (reason !== null)
          onDenied(
            hookInput.tool_use_id,
            judged === undefined
              ? tenDb(reason)
              : // A lane's skip is final: no go-ahead clears it.
                { by: DeniedBy.Judge, reason, limit: judged.limit, soft: false },
          );
        return output;
      },
    ],
  };
}

/** The settings files whose change mid-session is checked again: a lane's is the project's only. */
export type SettingsSource = 'user_settings' | 'project_settings' | 'local_settings';

/** Both sets of hooks: for each event the two sets share, the first's list then the second's. */
export function mergeHooks(
  first: NonNullable<Options['hooks']>,
  second: NonNullable<Options['hooks']>,
): NonNullable<Options['hooks']> {
  return {
    ...first,
    ...second,
    PostToolUse: [...(first.PostToolUse ?? []), ...(second.PostToolUse ?? [])],
    PostToolUseFailure: [...(first.PostToolUseFailure ?? []), ...(second.PostToolUseFailure ?? [])],
    ConfigChange: [...(first.ConfigChange ?? []), ...(second.ConfigChange ?? [])],
  };
}

/** A tool can write the loaded settings mid-session, where no billing check would look again. */
export function settingsRecheckHooks(
  recheck: (what: string) => HookJSONOutput,
  sources: readonly SettingsSource[] = ['project_settings'],
): NonNullable<Options['hooks']> {
  return {
    PostToolUse: [{ hooks: [() => Promise.resolve(recheck('A tool changed'))] }],
    PostToolUseFailure: [{ hooks: [() => Promise.resolve(recheck('A tool changed'))] }],
    // Writers that are not tool calls: a background command, a repo MCP server, a dev server.
    ConfigChange: [
      {
        hooks: [
          (hookInput) =>
            Promise.resolve(
              hookInput.hook_event_name === 'ConfigChange' &&
                sources.some((source) => source === hookInput.source)
                ? recheck('Something changed')
                : {},
            ),
        ],
      },
    ],
  };
}

/**
 * Holds a turn that would end with the builder's messages unanswered: `owed` gives what the session is
 * told to reply to, once for each message, or null to let it end.
 */
export function replyHooks(
  owed: (lastWords: string | undefined) => string | null,
): NonNullable<Options['hooks']> {
  return {
    Stop: [
      {
        hooks: [
          (hookInput) => {
            if (hookInput.hook_event_name !== 'Stop') return Promise.resolve({});
            const reason = owed(hookInput.last_assistant_message);
            return Promise.resolve(reason === null ? {} : { decision: 'block' as const, reason });
          },
        ],
      },
    ],
  };
}

/**
 * What a subagent last said as it stopped, which is its report. A background one's call returned long
 * before, so this is the only place its own words come to the session.
 */
export function subagentReportHooks(
  report: (agentId: string, text: string) => void,
): NonNullable<Options['hooks']> {
  return {
    SubagentStop: [
      {
        hooks: [
          (hookInput) => {
            if (
              hookInput.hook_event_name === 'SubagentStop' &&
              hookInput.last_assistant_message !== undefined
            )
              report(hookInput.agent_id, hookInput.last_assistant_message);
            return Promise.resolve({});
          },
        ],
      },
    ],
  };
}

/** Plan's measurement of what each call returned or failed to, for the reads it counts. */
export function measurementHooks(
  spec: Pick<AgentSessionCore, 'postToolUse' | 'toolFailed'>,
  logger: Logger,
): NonNullable<Options['hooks']> {
  return {
    PostToolUse: [
      {
        hooks: [
          (hookInput) => {
            if (hookInput.hook_event_name !== 'PostToolUse') return Promise.resolve({});
            try {
              spec.postToolUse?.({
                toolName: hookInput.tool_name,
                input: hookInput.tool_input,
                response: hookInput.tool_response,
                agentId: hookInput.agent_id,
                agentType: hookInput.agent_type,
              });
            } catch (error) {
              // A measurement that fails leaves the Read counted as it was, which is the safe side.
              logger.warn({ err: String(error) }, 'a tool result could not be measured');
            }
            return Promise.resolve({});
          },
        ],
      },
    ],
    PostToolUseFailure: [
      {
        hooks: [
          (hookInput) => {
            if (hookInput.hook_event_name !== 'PostToolUseFailure') return Promise.resolve({});
            try {
              spec.toolFailed?.({
                toolName: hookInput.tool_name,
                input: hookInput.tool_input,
                agentId: hookInput.agent_id,
                agentType: hookInput.agent_type,
              });
            } catch (error) {
              // As with a measurement that fails, the Read stays counted, which is the safe side.
              logger.warn({ err: String(error) }, 'a failed tool call could not be noted');
            }
            return Promise.resolve({});
          },
        ],
      },
    ],
  };
}
