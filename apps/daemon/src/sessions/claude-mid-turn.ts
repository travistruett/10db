import type { PreToolUseHookInput, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import type { Clock, Timer } from '../clock';
import { runsInBackground } from '../guard';
import { ReportedMode } from '../trust';
import type { ShapeToolRequest } from './types';
import type { UnansweredMessages } from './unanswered-messages';

// Claude Code reads a message sent mid-turn only between tool rounds, so one behind a long command or a
// subagent waits for it to end. Moving that call to the background ends the round; the call runs on and
// Claude Code tells the session when it finishes.

/** How long a message waits behind a running call before the call is moved to the background. */
export const MID_TURN_GRACE_MS = 8_000;
/** How often it looks again, and how long a call has run before it is moved: a quick one ends by itself. */
export const MID_TURN_RECHECK_MS = 2_000;

/** The built-in tools whose running call Claude Code can move to the background. */
const MOVABLE: ReadonlySet<string> = new Set(['Bash', 'Agent', 'Task']);
/** A call's input, as far as its flags go; anything else in it is the guard's to read. */
const Flags = z.looseObject({});
const Reply = z.looseObject({ type: z.literal('tool_result'), tool_use_id: z.string() });
const Said = z.looseObject({ type: z.literal('text'), text: z.string() });

export interface MidTurnMessages {
  /** A call the PreToolUse hook saw, before it runs. */
  calling(call: PreToolUseHookInput): void;
  /**
   * Input is going to Claude Code; `awaited` when somebody sent it and waits for it to be read.
   * Whether it goes into a turn that is under way.
   */
  sent(awaited: boolean): boolean;
  /** Each message Claude Code sends. */
  heard(msg: SDKMessage): void;
  /** Whether a background task of Claude Code's is a call that was moved there. */
  movedTask(taskId: string): boolean;
  /** The turn is being interrupted: nothing is moved for the messages waiting on it. */
  interrupted(): void;
  /** The session ended: nothing more is moved. */
  stop(): void;
}

interface Call {
  readonly since: number;
  readonly request: ShapeToolRequest;
}

export function createMidTurnMessages(deps: {
  readonly clock: Clock;
  /** Claude Code's own move; false when no call with this id is running in the foreground yet. */
  background(toolUseId: string): Promise<boolean>;
  /** Whether the session's rules let this call run in the background. */
  mayMove(request: ShapeToolRequest): boolean;
  /** Told that a call is being moved, or that it was not after all. */
  moving(toolUseId: string, moved: boolean): void;
  /** Claude Code refused to move anything. */
  failed(error: unknown): void;
  /** The messages owed a reply, told what Claude Code has read and written. */
  readonly replies: UnansweredMessages;
}): MidTurnMessages {
  /** The session's own commands and subagents that have no result yet. */
  const calls = new Map<string, Call>();
  const asked = new Set<string>();
  /** The tool use of each call moved to the background. */
  const movedCalls = new Set<string>();
  /** The tool use behind each of Claude Code's tasks. */
  const tasks = new Map<string, string>();
  /** A turn is under way, so a message sent now waits for its next tool round. */
  let turning = false;
  /** Set while a sent message is unread; `after` is the reply a tool result has since closed. */
  let unread: { after: string | null | undefined } | null = null;
  let reply: string | null = null;
  let timer: Timer | null = null;
  let off = false;

  const read = (): void => {
    unread = null;
    timer?.cancel();
    timer = null;
  };

  const moving = (id: string, moved: boolean): void => {
    if (moved) movedCalls.add(id);
    else movedCalls.delete(id);
    deps.moving(id, moved);
  };

  const move = (id: string): void => {
    asked.add(id);
    // Before the answer: the call's result and its task report may come first.
    moving(id, true);
    deps.background(id).then(
      (moved) => {
        asked.delete(id);
        if (moved) calls.delete(id);
        else moving(id, false);
      },
      (error: unknown) => {
        moving(id, false);
        off = true;
        read();
        deps.failed(error);
      },
    );
  };

  const look = (): void => {
    const now = deps.clock.now().getTime();
    for (const [id, call] of calls) {
      if (asked.has(id) || now - call.since < MID_TURN_RECHECK_MS) continue;
      if (deps.mayMove(call.request)) move(id);
    }
    timer = deps.clock.setTimeout(look, MID_TURN_RECHECK_MS);
  };

  return {
    calling(call) {
      if (call.agent_id !== undefined || !MOVABLE.has(call.tool_name)) return;
      const flags = Flags.safeParse(call.tool_input);
      if (!flags.success) return;
      // Already in the background, or outside the sandbox, where a command runs in the foreground only.
      const outside = flags.data['dangerouslyDisableSandbox'];
      if (runsInBackground(flags.data) || runsInBackground({ run_in_background: outside })) return;
      calls.set(call.tool_use_id, {
        since: deps.clock.now().getTime(),
        request: {
          toolName: call.tool_name,
          input: call.tool_input,
          agentId: undefined,
          agentType: call.agent_type,
          toolUseId: call.tool_use_id,
          cwd: call.cwd,
          reportedMode: call.permission_mode === 'auto' ? ReportedMode.Auto : ReportedMode.Other,
        },
      });
    },
    sent(awaited) {
      // With no turn under way the message starts one, so it waits for nothing.
      if (!turning) {
        turning = true;
        return false;
      }
      if (awaited && !off) {
        unread = { after: undefined };
        timer ??= deps.clock.setTimeout(look, MID_TURN_GRACE_MS);
      }
      return true;
    },
    movedTask(taskId) {
      const toolUseId = tasks.get(taskId);
      return toolUseId !== undefined && movedCalls.has(toolUseId);
    },
    heard(msg) {
      if (msg.type === 'system') {
        if (msg.subtype === 'task_started' && msg.tool_use_id !== undefined)
          tasks.set(msg.task_id, msg.tool_use_id);
        return;
      }
      if (msg.type === 'result') {
        turning = false;
        calls.clear();
        read();
        deps.replies.clear();
        return;
      }
      if ((msg.type !== 'assistant' && msg.type !== 'user') || msg.parent_tool_use_id !== null)
        return;
      if (msg.type === 'assistant') {
        turning = true;
        reply = msg.message.id;
        // A new reply after a tool round was written with the message in front of it.
        if (unread !== null && unread.after !== undefined && unread.after !== reply) read();
        deps.replies.reply(reply);
        for (const block of msg.message.content) {
          if (block.type === 'tool_use') deps.replies.acted();
          const said = Said.safeParse(block);
          if (said.success && said.data.text.trim() !== '') deps.replies.spoke();
        }
        return;
      }
      const content = msg.message.content;
      if (!Array.isArray(content)) return;
      for (const block of content) {
        const result = Reply.safeParse(block);
        if (!result.success) continue;
        calls.delete(result.data.tool_use_id);
        if (unread !== null) unread.after = reply;
        deps.replies.roundClosed();
      }
    },
    interrupted() {
      read();
      deps.replies.clear();
    },
    stop() {
      off = true;
      calls.clear();
      read();
      deps.replies.clear();
    },
  };
}
