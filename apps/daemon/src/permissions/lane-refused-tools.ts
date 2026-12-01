/**
 * Claude Code's built-in tools a lane starts without, by step. A denylist, so a tool a later Claude Code
 * adds still reaches lanes (`guard/reviewed-tools.ts` makes each bump review the new names). A listed
 * name leaves the model's context, so its schema costs nothing, and a call to it is refused.
 *
 * A name is listed for a session only where no call to it could run, so a session loses no tool it
 * uses. The guard refuses it outright; or the guard sends it to a card, and the session is a lane
 * nobody watches, which skips the card, and the builder has approved no skipped call of that tool. A
 * session someone answers cards in (a pass) keeps the card tools, and a lane keeps the tool of a
 * skipped call the builder approved, so the call can run when the lane starts again.
 *
 * Never listed: ToolSearch (without it every MCP tool loads up front), Skill, Agent, Bash, Read, Grep,
 * Glob, Monitor and the Task tools, which lanes call every day.
 */

/** The guard sends every call to a card on every step. */
const CARD_TOOLS = ['Workflow', 'SendMessage', 'ListAgents'] as const;

/** The guard sends every web call to a card while the project's Web switch is off. */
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
  /** Someone answers the session's cards, so a card can let a call run. */
  readonly attended: boolean;
  /** The tools of the skipped calls the builder approved for this task, which the lane runs. */
  readonly approvedTools: Iterable<string>;
}

export function laneRefusedTools({
  readOnly,
  webOn,
  attended,
  approvedTools,
}: LaneRefusedToolsInput): string[] {
  const approved = new Set(approvedTools);
  const carded = attended
    ? []
    : [...CARD_TOOLS, ...(webOn ? [] : WEB_TOOLS)].filter((name) => !approved.has(name));
  return [...carded, ...(readOnly ? READ_ONLY_REFUSED : [])];
}
