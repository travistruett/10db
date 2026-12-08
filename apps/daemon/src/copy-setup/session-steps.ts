import {
  ConversationItemBody,
  ConversationItemKind,
  ConversationOwnerKind,
  type PassId,
} from '@10db/contracts';
import { conversationOf, listItems, openCopySetupTasks, type DbReader } from '@10db/db';
import { maskedProse } from '../pictures';

/** How many of the setup session's last steps are shown. */
const SHOWN_STEPS = 20;
/** A step longer than this is cut. */
const STEP_CHARS = 160;

const oneLine = (text: string): string => {
  const line = text.trim().split(/\r?\n/)[0] ?? '';
  return line.length > STEP_CHARS ? `${line.slice(0, STEP_CHARS)}…` : line;
};

/**
 * What the pass's copy-setup agent has been doing, one line a step, masked: its last tool calls (the
 * tool and the subject its view carries, never the call's output) and its messages. Read from the open
 * setup task's own transcript, so it is that pass's session alone; empty when none is running or it has
 * done nothing yet.
 */
export function setupSessionSteps(db: DbReader, passId: PassId): string {
  const [taskId] = openCopySetupTasks(db, passId);
  if (taskId === undefined) return '';
  const conversation = conversationOf(db, { kind: ConversationOwnerKind.Task, id: taskId });
  if (conversation === null) return '';
  const lines = listItems(db, conversation.id).flatMap((item): string[] => {
    // The item's body is JSON read back from the database: a boundary, so parse it.
    if (item.kind === ConversationItemKind.ToolCall) {
      const call = ConversationItemBody.tool_call.safeParse(item.body);
      return call.success ? [oneLine(`${call.data.harnessTool}: ${call.data.title}`)] : [];
    }
    if (item.kind === ConversationItemKind.AgentMessage) {
      const message = ConversationItemBody.agent_message.safeParse(item.body);
      return message.success ? [oneLine(message.data.text)] : [];
    }
    return [];
  });
  return lines
    .filter((line) => line !== '')
    .slice(-SHOWN_STEPS)
    .map(maskedProse)
    .join('\n');
}
