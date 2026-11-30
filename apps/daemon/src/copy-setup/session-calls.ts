import {
  ConversationItemBody,
  ConversationItemKind,
  ConversationOwnerKind,
  ToolCallKind,
  ToolCallStatus,
  type TaskId,
} from '@10db/contracts';
import { conversationOf, listItems, type DbReader } from '@10db/db';

// What the setup session did, read from the calls its lane recorded, never from the model's word: each Bash
// call the lane's judge let run, in order, with the exit code its tool result gave.

/** One Bash call of the session that ran. */
export interface RanCommand {
  readonly command: string;
  /** Null where the agent gave no code (a stop, a timeout). */
  readonly exitCode: number | null;
}

/**
 * The script inside a shell invocation (`/bin/zsh -lc '<script>'`), which is how Codex can record a command,
 * else the command as it is. Only a plain one-quoted or double-quoted script is unwrapped.
 */
export function unwrapShell(command: string): string {
  const wrapped = /^(?:\S*\/)?(?:ba|z|da|k)?sh\s+-[a-z]*c[a-z]*\s+(['"])([\s\S]*)\1\s*$/.exec(
    command.trim(),
  );
  if (wrapped === null) return command;
  const [, quote, script] = wrapped;
  if (script === undefined) return command;
  return quote === "'" ? script.replace(/'\\''/g, "'") : script.replace(/\\(["\\$`])/g, '$1');
}

/** The session's Bash calls that ran (not denied, not still running), oldest first. */
export function ranCommands(db: DbReader, taskId: TaskId): RanCommand[] {
  const conversation = conversationOf(db, { kind: ConversationOwnerKind.Task, id: taskId });
  if (conversation === null) return [];
  return listItems(db, conversation.id).flatMap((item) => {
    if (item.kind !== ConversationItemKind.ToolCall) return [];
    // The item's body is JSON read back from the database: a boundary, so parse it.
    const call = ConversationItemBody.tool_call.safeParse(item.body);
    if (!call.success || call.data.kind !== ToolCallKind.Command) return [];
    if (call.data.status === ToolCallStatus.Denied || call.data.status === ToolCallStatus.Running)
      return [];
    return [{ command: unwrapShell(call.data.command), exitCode: call.data.exitCode }];
  });
}
