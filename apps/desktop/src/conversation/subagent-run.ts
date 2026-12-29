import { SubagentRunStatus, ToolCallStatus, type ToolCallView } from '@10db/contracts';
import type { ConversationEntry, ToolEntry } from './entry';

// A subagent as it stands on screen: what its stored call says, corrected by what the session says runs
// now, and the calls it made itself.

/**
 * The call with a run that nothing backs read as stopped. `live` is the task ids the session says run
 * now, or null while the stored runs are to be trusted (a turn is running, or the screen doesn't know).
 */
export function standingCall(call: ToolCallView, live: ReadonlySet<string> | null): ToolCallView {
  if (
    live === null ||
    call.kind !== 'subagent' ||
    call.run?.status !== SubagentRunStatus.Running ||
    call.status === ToolCallStatus.Running ||
    live.has(call.run.taskId)
  )
    return call;
  return { ...call, run: { ...call.run, status: SubagentRunStatus.Stopped } };
}

/** Whether the call still works: by its own run where it has one, which outlasts the call. */
export function isRunning(call: ToolCallView): boolean {
  return call.kind === 'subagent' && call.run !== null
    ? call.run.status === SubagentRunStatus.Running
    : call.status === ToolCallStatus.Running;
}

/** The calls made under the subagent call `callId`, at any depth, in the order they were made. */
export function descendantsOf(
  entries: readonly ConversationEntry[],
  callId: string,
): readonly ToolEntry[] {
  const under = new Set([callId]);
  return entries.filter((entry): entry is ToolEntry => {
    if (entry.kind !== 'tool' || entry.call.parentId === null || !under.has(entry.call.parentId))
      return false;
    under.add(entry.call.id);
    return true;
  });
}
