// Workbench spec ~/Agents/notes/10db/specs/2026-11-09-10db-workbench-design.md §10: a before shows the page
// before the task's first edit. It is asked only while the task has started nothing and has no kept work:
// - a pass page: no task of its pass has taken a turn, and none has had work put back, and the pass's tasks
//   always take pictures, whatever the judge said;
// - a copy task: no session, and the judge's answer (`need`) is pictures, or there is none yet (no answer, or
//   the judge off) and today's rule (`ruleSaysPictures`) says so; it is shot in its own copy's app, and its
//   first session waits for the shot, without the launch's 20 s cap when the copy runs its own app (a copy
//   that runs none is shot from the shared app, under the cap);
// - a task in Your folder: no session, today's rule, unless the judge said `none`.
// A finished before is kept only when
// the task recorded no call that may write at or before the shot's end. A harness that reports a call only
// after it ran (`reportsWriteTools` false) may have a session that began by then and wrote with nothing reported
// yet, so its session starts count as writes.

import { PicturesNeed } from '@10db/contracts';

/** What the before rule reads of a task. */
export interface BeforeFacts {
  readonly inPass: boolean;
  /** Whether it works in a local or pull-request copy that is pictured, outside a pass. */
  readonly inCopy: boolean;
  /** Its pass turns, on any run. */
  readonly turns: number;
  /** Its sessions, on any run. */
  readonly sessions: number;
  /** Work a take-out kept for it; null with none. */
  readonly keptWorkSha: string | null;
  /** The pass turns of every task in its pass; 0 outside a pass. */
  readonly passTurns: number;
  /** Whether any task in its pass has work a take-out put back. */
  readonly passKeptWork: boolean;
  /** The judge's answer for the task; null until it has one, and with the judge off. */
  readonly need: PicturesNeed | null;
  /** Whether its project's copies run an app of their own. */
  readonly copyRunsApp: boolean;
  /** Whether `takesPictures` says the task takes pictures. */
  readonly ruleSaysPictures: boolean;
}

/** A tool call a session of the task reported, and when. */
export interface ToolCall {
  readonly tool: string;
  readonly at: string;
}

/** What a task's sessions did, as the before rule reads it. */
export interface TaskActivity {
  readonly calls: readonly ToolCall[];
  /** When each of the task's sessions on a harness that reports a call only after it ran started. */
  readonly unreportedStarts: readonly string[];
}

/**
 * The tools that may change a file, by the `harnessTool` a tool call carries: Claude Code's writers
 * and any Bash call, and Codex's commands (whatever card they show as) and patches.
 */
const WRITING_TOOLS: readonly string[] = [
  'Write',
  'Edit',
  'MultiEdit',
  'NotebookEdit',
  'Bash',
  'command',
  'apply_patch',
];

/** Whether a before may still be asked for the task. */
export function beforeAllowed(facts: BeforeFacts): boolean {
  if (facts.keptWorkSha !== null) return false;
  if (facts.inPass) return facts.passTurns === 0 && !facts.passKeptWork;
  if (facts.sessions !== 0 || facts.need === PicturesNeed.None) return false;
  if (facts.inCopy && facts.need !== null) return true;
  return facts.ruleSaysPictures;
}

/** Whether the task's first session waits for its before with no cap: a copy task's, shot in its own copy's app. */
export function beforeHoldsSession(facts: BeforeFacts): boolean {
  return facts.inCopy && facts.copyRunsApp && !facts.inPass && beforeAllowed(facts);
}

/** Whether the task may have written before a shot that ended at `shotEnd`: its before is then dropped. */
export function wroteBefore(activity: TaskActivity, shotEnd: string): boolean {
  const end = Date.parse(shotEnd);
  return (
    activity.calls.some((c) => WRITING_TOOLS.includes(c.tool) && Date.parse(c.at) <= end) ||
    activity.unreportedStarts.some((at) => Date.parse(at) <= end)
  );
}
