import {
  ConversationItemBody,
  ConversationItemKind,
  ConversationOwnerKind,
  ToolCallKind,
  ToolCallStatus,
  type TaskId,
} from '@10db/contracts';
import { basename } from 'node:path';
import { conversationOf, listItems, type DbReader } from '@10db/db';
import { parseShell } from '../guard';

const SHELLS: ReadonlySet<string> = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);

// What the setup session did, read from the calls its lane recorded, never from the model's word: each Bash
// call the lane's judge let run, in order, with the exit code its tool result gave.

/** One Bash call of the session that ran. */
export interface RanCommand {
  readonly command: string;
  /** Null where the agent gave no code (a stop, a timeout). */
  readonly exitCode: number | null;
}

/** What Codex records a command under (`harnessTool`); Claude Code records `Bash`. */
const CODEX_COMMAND = 'command';

/**
 * The script inside a shell invocation (`/bin/zsh -lc '<script>'`), which is how Codex can record a command:
 * only when 10db's own shell parser reads the whole command as exactly `<shell> -c <one literal word>`, else
 * the command as it is.
 */
export function unwrapShell(command: string): string {
  const { segments, certain } = parseShell(command);
  const [only] = segments;
  if (!certain || segments.length !== 1 || only === undefined) return command;
  const [shell, flag, script, ...rest] = only.words;
  if (
    shell === undefined ||
    flag === undefined ||
    script === undefined ||
    rest.length > 0 ||
    only.nested.length > 0 ||
    only.separator !== '' ||
    !SHELLS.has(basename(shell)) ||
    !/^-[a-z]*c[a-z]*$/.test(flag) ||
    only.dynamicWords[2] === true
  )
    return command;
  return script;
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
    const { command, harnessTool, exitCode } = call.data;
    return [{ command: harnessTool === CODEX_COMMAND ? unwrapShell(command) : command, exitCode }];
  });
}
