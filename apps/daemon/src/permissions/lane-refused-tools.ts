/**
 * Claude Code's built-in tools a lane starts without, by step. A denylist, so a tool a later Claude Code
 * adds still reaches lanes (`guard/reviewed-tools.ts` makes each bump review the new names). A listed
 * name leaves the model's context, so its schema costs nothing, and a call to it is refused.
 *
 * Never listed: ToolSearch (without it every MCP tool loads up front), Skill, Agent, Bash, Read, Grep,
 * Glob, Monitor and the Task tools, which lanes call every day.
 */

/** Refused on every step: a lane that waits for plan approval is a bug, and the guard asks about the rest. */
const ALWAYS_REFUSED = [
  'EnterPlanMode',
  'ExitPlanMode',
  'Workflow',
  'SendMessage',
  'ListAgents',
] as const;

/** Refused while the project's Web switch is off, when the guard sends every web call to the broker. */
const WEB_TOOLS = ['WebSearch', 'WebFetch'] as const;

/** Refused on a read-only step (review, plan reading), which changes no file. */
const WRITE_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'] as const;

export interface LaneRefusedToolsInput {
  /** The step's tools are read-only. */
  readonly readOnly: boolean;
  /** The project's Web switch is on. */
  readonly webOn: boolean;
}

export function laneRefusedTools({ readOnly, webOn }: LaneRefusedToolsInput): string[] {
  return [...ALWAYS_REFUSED, ...(webOn ? [] : WEB_TOOLS), ...(readOnly ? WRITE_TOOLS : [])];
}
