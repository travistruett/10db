import { readFileSync } from 'node:fs';
import { ModelMarkBasis, ToolCallView, type SessionId } from '@10db/contracts';
import { z } from 'zod';
import type { InterruptReceipt } from './types';

const Json: z.ZodType = z.json();

export const FakeStep = z.discriminatedUnion('do', [
  /** A context reading: `percentage` of a window of `maxTokens`, 200,000 when the script names none. */
  z.object({
    do: z.literal('context'),
    percentage: z.number().min(0).max(100),
    maxTokens: z.int().positive().optional(),
  }),
  z.object({ do: z.literal('activity'), summary: z.string() }),
  z.object({
    do: z.literal('tool'),
    toolName: z.string(),
    input: z.record(z.string(), Json),
    /** The permission mode the agent reports with the call, as Claude Code's hook does; absent reports none. */
    reportedMode: z.enum(['auto', 'other']).optional(),
    /** What the tool answers when the call is allowed, as its result text; absent answers nothing. */
    result: z.string().optional(),
  }),
  /**
   * The agent writes a file as a Write call: the guard is asked for the path resolved from the
   * session's cwd, and the file is written there when the call is allowed.
   */
  z.object({ do: z.literal('edit'), path: z.string().min(1), text: z.string() }),
  z.object({ do: z.literal('mcp'), tool: z.string(), args: z.record(z.string(), Json) }),
  /**
   * Steps the Linear reporter's script runs once for each update its brief lists as owed, in order, with `$post`
   * standing for that update's post id. A run owes as many updates as events came due together, so a script
   * cannot name them one by one. The inner steps are read as steps when the session starts.
   */
  z.object({ do: z.literal('each_owed'), steps: z.array(z.record(z.string(), Json)) }),
  /** The agent writes a message: two text deltas, the text split at its middle, then the message. */
  z.object({ do: z.literal('say'), text: z.string().min(1) }),
  /** The agent shows its reasoning, in one delta. */
  z.object({ do: z.literal('think'), text: z.string().min(1) }),
  z.object({
    do: z.literal('plan'),
    steps: z.array(
      z.object({ text: z.string(), status: z.enum(['pending', 'in_progress', 'completed']) }),
    ),
  }),
  /** The slash commands the session offers, each described by its own name. */
  z.object({ do: z.literal('commands'), names: z.array(z.string().min(1)) }),
  /** A tool call as an adapter would report it, as it is. */
  z.object({
    do: z.literal('tool_call'),
    call: ToolCallView,
    /** What the call keeps whole past its view, as an adapter reports it. */
    full: z.object({ output: z.string().optional(), patch: z.string().optional() }).optional(),
  }),
  z.object({ do: z.literal('await_message'), contains: z.string() }),
  /** Continues only when the session's own prompt holds this text; otherwise the turn ends. */
  z.object({ do: z.literal('await_prompt'), contains: z.string() }),
  /** Waits until the test calls `signal` with this name, so a test can place the next step exactly. */
  z.object({ do: z.literal('await_signal'), name: z.string() }),
  /**
   * A turn takes in every message the session holds that it has not taken yet, the prompt's first:
   * their client uuids come as `consumed`, as an assistant message stamps `user_message_uuids`.
   */
  z.object({ do: z.literal('consume') }),
  z.object({
    do: z.literal('turn_complete'),
    result: z.enum(['success', 'max_turns', 'error']).optional(),
    /** What the model wrote in the turn's last message. */
    text: z.string().optional(),
    /**
     * The turn ends without taking what it holds, and drops it, as a Codex turn that fails or that
     * the guard interrupts does: their client uuids come as the completion's `dropped`.
     */
    drops: z.boolean().optional(),
    /** The agent began the turn itself, on a notice that background work ended, and took no message in it. */
    own: z.boolean().optional(),
  }),
  z.object({
    do: z.literal('rate_limit'),
    status: z.enum(['allowed', 'allowed_warning', 'rejected']),
    resetsInSeconds: z.number().nullable(),
    utilization: z.number().optional(),
    limitType: z.string().optional(),
  }),
  z.object({ do: z.literal('compact') }),
  /** Auto mode refuses a call: the session reports it, as a Claude lane does, and the run goes on. */
  z.object({
    do: z.literal('judge_denied'),
    toolName: z.string(),
    summary: z.string(),
    reason: z.string(),
    by: z.enum(['classifier', 'safety_check']),
    /** The call it denies, when the script names one the session made. */
    toolUseId: z.string().optional(),
  }),
  /** The commands running in the background now (none: they all finished). */
  z.object({
    do: z.literal('background'),
    tasks: z.array(
      z.union([
        z.string(),
        z.object({
          description: z.string(),
          kind: z.string().optional(),
          agent: z.string().optional(),
          /** Moved there by 10db so a message was read. */
          moved: z.literal(true).optional(),
        }),
      ]),
    ),
  }),
  /**
   * The agent starts a subagent that runs on past the turn, which reads these files and then keeps running
   * until it is stopped. It joins the background tasks the session reports.
   */
  z.object({
    do: z.literal('subagent'),
    description: z.string().min(1),
    agent: z.string().min(1),
    prompt: z.string(),
    reads: z.array(z.string().min(1)),
  }),
  z.object({ do: z.literal('crash'), message: z.string() }),
  /** The session ends before its first prompt, on a cause that may pass: the runner waits and tries again. */
  z.object({ do: z.literal('start_fails'), message: z.string() }),
  z.object({ do: z.literal('billing_refused'), message: z.string() }),
  /** The account cannot run the model the session was launched on; `wording` is an error's text alone. */
  z.object({ do: z.literal('model_refused'), basis: z.enum(ModelMarkBasis).optional() }),
  z.object({ do: z.literal('hang') }),
  z.object({ do: z.literal('end'), reason: z.enum(['completed', 'rate_limited']).optional() }),
]);
export type FakeStep = z.infer<typeof FakeStep>;

/** The steps that do a turn's work: one of them running means a turn is. */
export const TURN_STEPS: ReadonlySet<FakeStep['do']> = new Set([
  'consume',
  'tool',
  'edit',
  'mcp',
  'activity',
  'say',
  'think',
  'plan',
  'tool_call',
  'subagent',
]);

/** Task title → one step list per session, indexed by the session's sequence within its workstream. */
export const FakeScriptBook = z.record(z.string(), z.array(z.array(FakeStep)));
export type FakeScriptBook = z.infer<typeof FakeScriptBook>;

/** Reads a script book from a JSON file, validating it at the file boundary. */
export function loadFakeScriptBook(path: string): FakeScriptBook {
  return FakeScriptBook.parse(JSON.parse(readFileSync(path, 'utf8')));
}

export interface FakeObservation {
  readonly sessionId: SessionId;
  readonly sequence: number;
  readonly title: string;
  readonly step: number;
  readonly kind: 'denied_by_guard' | 'tool_allowed' | 'tool_denied' | 'mcp_result';
  readonly detail: Record<string, unknown>;
}

/** A message the runner sent a lane session, with how many images and the uuid it carried. */
export interface FakeSent {
  sessionId: SessionId;
  text: string;
  images: number;
  uuid: string | null;
}

/** A lane session's interrupt, with what it answered. */
export interface FakeInterrupt {
  sessionId: SessionId;
  receipt: InterruptReceipt;
}
