import { McpToolName, ToolCallKind, ToolCallStatus, type ToolCallView } from '@10db/contracts';
import { TENDB_MCP_SERVER } from '../sessions';

/** The context sizes a workstream's crossing of is recorded, once each, with its cost so far. */
export const HANDOFF_CROSSING_LINES = [200_000, 300_000, 400_000] as const;

/** A window smaller than this holds no band of those lines, so its lane keeps the percent arm. */
export const BAND_MIN_WINDOW_TOKENS = 800_000;

/** The lines a context of `totalTokens` reaches that the workstream has not crossed before. */
export function linesNewlyCrossed(totalTokens: number, crossed: ReadonlySet<number>): number[] {
  return HANDOFF_CROSSING_LINES.filter((line) => totalTokens >= line && !crossed.has(line));
}

/** The 10db tools whose call ends a continuation's re-orientation, as an edit does. */
const REORIENT_TOOLS: ReadonlySet<string> = new Set([McpToolName.Commit, McpToolName.CompleteStep]);

/**
 * Whether the session's own call is real work on the task: an edit, a commit or a recorded step that
 * was not refused. The calls a continuation makes before its first such call re-orient it. A nested
 * call is a subagent's where the agent has subagents, and otherwise the session's own, made inside
 * a code-mode script.
 */
export function isReorientAct(call: ToolCallView, agent: { readonly subagents: boolean }): boolean {
  if (call.parentId !== null && agent.subagents) return false;
  if (call.status === ToolCallStatus.Denied) return false;
  if (call.kind === ToolCallKind.Edit) return true;
  return (
    call.kind === ToolCallKind.Mcp &&
    call.server === TENDB_MCP_SERVER &&
    REORIENT_TOOLS.has(call.tool)
  );
}
