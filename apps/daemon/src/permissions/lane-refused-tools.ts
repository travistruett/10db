/**
 * Claude Code's built-in tools a lane starts without, by step. A denylist, so a tool a later Claude Code
 * adds still reaches lanes (`guard/reviewed-tools.ts` makes each bump review the new names). A listed
 * name leaves the model's context, so its schema costs nothing, and a call to it is refused.
 *
 * A name is listed for a step only where the guard never lets a call to it run on its own word: it
 * refuses the call or sends it to a card. So a lane loses nothing it could use unasked.
 *
 * Never listed: ToolSearch (without it every MCP tool loads up front), Skill, Agent, Bash, Read, Grep,
 * Glob, Monitor and the Task tools, which lanes call every day.
 */

/** Refused on every step: the guard sends every call to a card. */
const ALWAYS_REFUSED = ['Workflow', 'SendMessage', 'ListAgents'] as const;

/** Refused while the project's Web switch is off, when the guard sends every web call to the broker. */
const WEB_TOOLS = ['WebSearch', 'WebFetch'] as const;

/**
 * Refused on a read-only step (review, plan reading), where the guard refuses each: the step changes no
 * file, and its plan goes through 10db's own tool. An edit step keeps the plan-mode tools, which the
 * guard leaves to the classifier there.
 */
const READ_ONLY_REFUSED = [
  'Edit',
  'Write',
  'MultiEdit',
  'NotebookEdit',
  'EnterPlanMode',
  'ExitPlanMode',
] as const;

export interface LaneRefusedToolsInput {
  /** The step's tools are read-only. */
  readonly readOnly: boolean;
  /** The project's Web switch is on. */
  readonly webOn: boolean;
}

export function laneRefusedTools({ readOnly, webOn }: LaneRefusedToolsInput): string[] {
  return [...ALWAYS_REFUSED, ...(webOn ? [] : WEB_TOOLS), ...(readOnly ? READ_ONLY_REFUSED : [])];
}
