import {
  ConversationItemBody,
  ConversationItemKind,
  ConversationOwnerKind,
  ToolCallKind,
  type PassId,
  type TaskId,
} from '@10db/contracts';
import { conversationOf, lastItems, openCopySetupTasks, type DbReader } from '@10db/db';
import { maskedProse } from '../pictures';
import { toolCallTarget } from '../sessions';
import { unwrapShell } from './session-calls';

/** How many of the setup session's last steps are shown. */
const SHOWN_STEPS = 20;
/** Items read for them: some are not steps (reasoning, notices), so more than are shown. */
const READ_ITEMS = 80;
/** A step longer than this is cut. */
const STEP_CHARS = 160;

/** Masked first, then cut, so a cut never leaves half of a secret the masker would have caught. */
const stepLine = (text: string): string => {
  const line = maskedProse(text.trim().split(/\r?\n/)[0] ?? '');
  return line.length > STEP_CHARS ? `${line.slice(0, STEP_CHARS)}…` : line;
};

/** A transcript item as stored: its kind and its JSON body, a boundary until parsed. */
export interface StepItem {
  readonly kind: string;
  readonly body: unknown;
}

/**
 * One line a step, oldest first, for the items that are steps. A command shows only its tool and its
 * first word past any variables (what the Workbench's live line shows), never its arguments, where a
 * password or key would be; any other call shows its subject; an agent's message its first line.
 */
export function stepLines(items: readonly StepItem[]): string[] {
  const lines = items.flatMap((item): string[] => {
    if (item.kind === ConversationItemKind.ToolCall) {
      const parsed = ConversationItemBody.tool_call.safeParse(item.body);
      if (!parsed.success) return [];
      const call = parsed.data;
      if (call.kind !== ToolCallKind.Command)
        return [stepLine(`${call.harnessTool}: ${call.title}`)];
      // Codex records `/bin/zsh -lc '<script>'`: the script is the command.
      const { target } = toolCallTarget({ ...call, command: unwrapShell(call.command) });
      return [stepLine(`${call.harnessTool}: ${target ?? ''}`)];
    }
    if (item.kind === ConversationItemKind.AgentMessage) {
      const parsed = ConversationItemBody.agent_message.safeParse(item.body);
      return parsed.success ? [stepLine(parsed.data.text)] : [];
    }
    return [];
  });
  return lines.filter((line) => line !== '').slice(-SHOWN_STEPS);
}

/**
 * What a setup session (a pass copy's, or an onboarding repair's) has been doing, one line a step, masked
 * (`stepLines`). Read from the task's own transcript; empty when it has done nothing yet.
 */
export function sessionSteps(db: DbReader, taskId: TaskId): string[] {
  const conversation = conversationOf(db, { kind: ConversationOwnerKind.Task, id: taskId });
  if (conversation === null) return [];
  return stepLines(lastItems(db, conversation.id, READ_ITEMS));
}

/**
 * What the pass's copy-setup agent has been doing, one line a step, masked (`stepLines`). Read from the
 * open setup task's own transcript, so it is that pass's session alone; empty when none is running or it
 * has done nothing yet.
 */
export function setupSessionSteps(db: DbReader, passId: PassId): string {
  const [taskId] = openCopySetupTasks(db, passId);
  return taskId === undefined ? '' : sessionSteps(db, taskId).join('\n');
}
