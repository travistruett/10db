import { ChatToolName, ChatToolResult, type ToolCallView } from '@10db/contracts';
import { createElement } from 'react';
import type { ConversationEntry } from '../../conversation';
import { FiledTasks, TaskRow, type FiledTask, type TaskRowContext } from './task-row';

// A chat's builder tools come back as `mcp` calls on 10db's own server. A call whose result
// reads as what the tool should return is a row of its own, with Undo; any other stays the kit's tool row.

/** 10db's own server, as the adapters name it. */
const TENDB_SERVER = '10db';

/** The result each drawn tool must return; a call whose result is another kind stays a plain row. */
const RESULT_OF_TOOL: Readonly<Partial<Record<string, ChatToolResult['kind']>>> = {
  [ChatToolName.CreateTask]: 'task',
  [ChatToolName.EditTask]: 'task_edit',
  [ChatToolName.StartTask]: 'start',
  [ChatToolName.SetTitle]: 'title',
  [ChatToolName.OfferTaskActions]: 'task_offer',
  [ChatToolName.SuggestCriteria]: 'task_criteria',
};

/** The result a chat tool call carries, or null when it is not one, or its result does not parse. */
export function chatToolResult(call: ToolCallView): ChatToolResult | null {
  if (call.kind !== 'mcp' || call.server !== TENDB_SERVER || call.resultTail === null) return null;
  const wanted = RESULT_OF_TOOL[call.tool];
  if (wanted === undefined) return null;
  let json: unknown;
  try {
    json = JSON.parse(call.resultTail);
  } catch {
    return null;
  }
  const result = ChatToolResult.safeParse(json);
  return result.success && result.data.kind === wanted ? result.data : null;
}

/**
 * The entries with each chat tool call that has a drawn result turned into its own row, and tasks filed one
 * after another into one. The shared row keeps the first call's id, so it stays put as more are filed.
 */
export function chatEntries(
  entries: readonly ConversationEntry[],
  context: TaskRowContext,
): readonly ConversationEntry[] {
  const out: ConversationEntry[] = [];
  let filed: FiledTask[] = [];
  const row = (rowId: string, result: ChatToolResult): ConversationEntry => ({
    kind: 'custom',
    id: rowId,
    render: () => createElement(TaskRow, { rowId, result, context }),
  });
  const close = (): void => {
    const [first] = filed;
    if (first === undefined) return;
    const tasks = filed;
    out.push(
      tasks.length === 1
        ? row(first.rowId, first.result)
        : {
            kind: 'custom',
            id: first.rowId,
            render: () => createElement(FiledTasks, { tasks, context }),
          },
    );
    filed = [];
  };
  for (const entry of entries) {
    const result = entry.kind === 'tool' ? chatToolResult(entry.call) : null;
    if (result?.kind === 'task') {
      filed.push({ rowId: entry.id, result });
      continue;
    }
    close();
    out.push(result === null ? entry : row(entry.id, result));
  }
  close();
  return out;
}
