import { HandoffCause, type HandoffDto } from '@10db/contracts';
import type { handoffsOfStep } from '@10db/db';

/** What the runner knows at a turn end with a handoff recorded. */
export interface HandoffFacts {
  /** 10db asked for the handoff: its context or account nudge, or a tool's answer. */
  readonly asked: boolean;
  readonly readOnly: boolean;
  /** The read-only step recorded its result in this session. */
  readonly resultRecorded: boolean;
  /** The handoff names work left (`workLeftIn`). */
  readonly leftNamed: boolean;
  /** Changes in the step's claims are uncommitted. */
  readonly uncommitted: boolean;
}

/**
 * Whether the handoff starts a fresh session on the step. One 10db asked for always does: the session was told
 * to commit first and name what is left. One nobody asked for does only while the step's work is outstanding:
 * work it names as left, or, in an edit step, changes left uncommitted; a read-only step that recorded its result
 * has none. Otherwise the session is saying it finished, and the step ends as ending the turn would.
 */
export function handoffStands(facts: HandoffFacts): boolean {
  if (facts.asked) return true;
  if (facts.readOnly) return !facts.resultRecorded && facts.leftNamed;
  return facts.leftNamed || facts.uncommitted;
}

/** The work a handoff says is left: what it names as not done, and what blocks it. */
export function workLeftIn(handoff: HandoffDto): readonly string[] {
  return [...handoff.content.progress.notDone, ...handoff.content.continuity.blockers];
}

/** How many handoffs in a row, nobody asking and no commit between them, end a step. */
export const UNASKED_HANDOFF_LIMIT = 3;

/** A step's run of handoffs nobody asked for, at one commit. */
export interface UnaskedRun {
  readonly gitHead: string;
  readonly count: number;
}

/**
 * The run once one more handoff nobody asked for is written at `gitHead`, and whether it reached
 * `UNASKED_HANDOFF_LIMIT`: a session handing off instead of working, which another session would repeat.
 */
export function nextUnaskedRun(
  run: UnaskedRun | null,
  gitHead: string,
): { readonly run: UnaskedRun; readonly atLimit: boolean } {
  const count = run !== null && run.gitHead === gitHead ? run.count + 1 : 1;
  return { run: { gitHead, count }, atLimit: count >= UNASKED_HANDOFF_LIMIT };
}

/** Context or unasked hand-offs in a row with no changed file and no commit before the run's line is raised once. */
export const NO_PROGRESS_HANDOFF_LIMIT = 3;

/** What a recorded handoff says about progress. */
export interface HandoffProgress {
  readonly cause: HandoffCause | null;
  readonly gitChangedFiles: readonly string[];
  readonly gitCommits: readonly string[];
}

export const NoProgressMove = { GoOn: 'go_on', Relax: 'relax', Stop: 'stop' } as const;
export type NoProgressMove = (typeof NoProgressMove)[keyof typeof NoProgressMove];

/** Whether a handoff moved the work on from the one before it: a commit it adds, or a different set of changed files. */
function progressed(handoff: HandoffProgress, previous: HandoffProgress | null): boolean {
  // A handoff lists the run's commits and changed files since its base, so only a change from the
  // handoff before it is progress; a base merge moves the head and fills neither list.
  const knownCommits = new Set(previous?.gitCommits ?? []);
  if (handoff.gitCommits.some((commit) => !knownCommits.has(commit))) return true;
  const known = new Set(previous?.gitChangedFiles ?? []);
  const now = new Set(handoff.gitChangedFiles);
  return known.size !== now.size || [...now].some((path) => !known.has(path));
}

/**
 * The context or unasked hand-offs at the end of `stepHandoffs` (oldest first) since the last one that moved
 * the work on, measured against the handoff before it; `before` is the last handoff before the step. The
 * other causes (a band checkpoint, an account, a park, a compaction, a conflict) are 10db's own asks: they
 * are left out and do not end the run.
 */
export function noProgressRun<T extends HandoffProgress>(
  stepHandoffs: readonly T[],
  before: HandoffProgress | null = null,
): readonly T[] {
  let run: T[] = [];
  let previous = before;
  for (const handoff of stepHandoffs) {
    if (progressed(handoff, previous)) run = [];
    else if (handoff.cause === HandoffCause.Context || handoff.cause === HandoffCause.Unasked)
      run.push(handoff);
    previous = handoff;
  }
  return run;
}

/** What the step's hand-offs so far, oldest first, call for. */
export function noProgressMove(
  stepHandoffs: readonly HandoffProgress[],
  before: HandoffProgress | null = null,
): NoProgressMove {
  const count = noProgressRun(stepHandoffs, before).length;
  if (count > NO_PROGRESS_HANDOFF_LIMIT) return NoProgressMove.Stop;
  return count === NO_PROGRESS_HANDOFF_LIMIT ? NoProgressMove.Relax : NoProgressMove.GoOn;
}

/** Why a step that kept handing off on its context with nothing changed stops. */
export function handoffLoopMessage(
  role: string,
  { before, inStep }: ReturnType<typeof handoffsOfStep>,
): string {
  const run = noProgressRun(inStep, before);
  const peaks = run.flatMap((h) =>
    h.peakContextTokens === null ? [] : [Math.round(h.peakContextTokens / 1000)],
  );
  const used =
    peaks.length === 0
      ? 'a session has too little room'
      : `each session used ${String(Math.min(...peaks))}-${String(Math.max(...peaks))}k tokens`;
  // The run holds only context and unasked hand-offs; the measured share says how near the line each was.
  const unasked = run.filter((h) => h.cause === HandoffCause.Unasked).length;
  const shares = run.flatMap((h) => (h.contextPct === null ? [] : [Math.round(h.contextPct)]));
  const share =
    shares.length === 0 ? '' : `, at most ${String(Math.max(...shares))}% of the context`;
  if (unasked === run.length)
    return `The ${role} step handed off ${String(run.length)} times without changing a file or committing, though 10db never asked it to${peaks.length === 0 ? '' : ` (${used}${share})`}. Each session stopped on its own; its handoff says what stopped it.`;
  if (unasked > 0)
    return `The ${role} step handed off ${String(run.length)} times without changing a file or committing, ${String(run.length - unasked)} on its context line (raised once) and ${String(unasked)} with nobody asking: ${used}${share}. Its handoffs say what stopped the sessions; where the line did, split the task or trim what it reads first.`;
  return `The ${role} step handed off ${String(run.length)} times on its context line without changing a file or committing, even with the line raised once: ${used}. The task likely needs more reading than a session has room for: split it or trim what it reads first.`;
}
