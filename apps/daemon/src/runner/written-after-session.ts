import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { McpToolName, ToolCallKind, ToolCallStatus, type ToolCallView } from '@10db/contracts';
import { TENDB_MCP_SERVER } from '../sessions';

/**
 * The 10db tools a session calls that never write a file in its checkout. A commit writes git's
 * objects and index, never the working tree. Any other tool, 10db's own included, may write.
 */
const NON_WRITING_TENDB_TOOLS: ReadonlySet<string> = new Set([
  McpToolName.Commit,
  McpToolName.CompleteStep,
  McpToolName.WriteHandoff,
  McpToolName.ReportDeviation,
  McpToolName.RecordEvidence,
  McpToolName.GetContext,
  McpToolName.FindKnowledge,
  McpToolName.RecordDecision,
  McpToolName.FileFollowUp,
  McpToolName.Propose,
]);

/**
 * Whether a session's call may write a file: anything but a denied call, a read, a search, a web
 * fetch or one of 10db's tools that writes none. A call of a kind not named here counts as writing,
 * so a new kind of call only ever moves the cut-off later.
 */
export function mayWriteFiles(call: ToolCallView): boolean {
  if (call.status === ToolCallStatus.Denied) return false;
  switch (call.kind) {
    case ToolCallKind.Read:
    case ToolCallKind.Search:
    case ToolCallKind.Web:
      return false;
    case ToolCallKind.Mcp:
      return !(call.server === TENDB_MCP_SERVER && NON_WRITING_TENDB_TOOLS.has(call.tool));
    case ToolCallKind.Command:
    case ToolCallKind.Edit:
    case ToolCallKind.Subagent:
    case ToolCallKind.Other:
      return true;
  }
}

/**
 * Splits changed `paths` by when they were last written, against the moment after which no session
 * of the run wrote a file (`cutoffMs`). A path whose modification time is later is another writer's.
 * A path that is gone, or that lstat can't read, is counted as the run's own: with no time to compare
 * there is no telling, and it is charged as it always was. lstat never opens the file or follows a
 * link, so a pipe an agent left behind can't stall it. Only the modification time is read: the
 * change time moves with extended attributes the system writes.
 */
export function splitWrittenAfter(
  checkout: string,
  paths: readonly string[],
  cutoffMs: number,
): { own: string[]; after: { path: string; writtenMs: number }[] } {
  const own: string[] = [];
  const after: { path: string; writtenMs: number }[] = [];
  for (const path of paths) {
    let writtenMs: number | null;
    try {
      writtenMs = lstatSync(join(checkout, path), { throwIfNoEntry: false })?.mtimeMs ?? null;
    } catch {
      writtenMs = null;
    }
    if (writtenMs !== null && writtenMs > cutoffMs) after.push({ path, writtenMs });
    else own.push(path);
  }
  return { own, after };
}
