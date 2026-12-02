import {
  LinearEventKind,
  LinearPostState,
  LinearStatusType,
  LinearTransition,
  ToolCallStatus,
  WorkstreamState,
  type LinearPostDto,
  type LinearStatusConvention,
  type LinearStatusStep,
  type LinearTeamStatus,
  type ToolCallView,
} from '@10db/contracts';
import { z } from 'zod';
import { linearCalls } from './reporter-reach';

// Which Linear status, and which label, an update moves its issue to: the project's convention when it names
// the update's transition, else a default picked from the team's own statuses by type and position, with the
// name only breaking a tie. Pure: it reads nothing, and it is the one place the moves are decided:
// `report_linear_post` answers the reporter the move it picks, and the reporter's guard lets only that status
// and that label be set.

type TeamStatus = LinearTeamStatus;

/** The state change an update tells, or null when it moves no status: a verdict, or a run that ended done. */
export function transitionOf(post: {
  readonly event: LinearEventKind;
  readonly detail: Readonly<Record<string, unknown>>;
}): LinearTransition | null {
  switch (post.event) {
    case LinearEventKind.RunStarted:
      return LinearTransition.Started;
    case LinearEventKind.Waiting:
      return LinearTransition.Waiting;
    case LinearEventKind.PrOpened:
      return LinearTransition.Review;
    case LinearEventKind.PrMerged:
    case LinearEventKind.Landed:
      return LinearTransition.Landed;
    case LinearEventKind.Ended: {
      const to = post.detail['to'];
      if (to === WorkstreamState.Failed) return LinearTransition.Failed;
      if (to === WorkstreamState.Cancelled) return LinearTransition.Cancelled;
      return null;
    }
    case LinearEventKind.Verdict:
      return null;
    case LinearEventKind.Reconcile: {
      // The daily check names the transition its task's state gives; a detail that names none moves nothing.
      const named = z.enum(LinearTransition).safeParse(post.detail['transition']);
      return named.success ? named.data : null;
    }
  }
}

/** The default moves in words, the one wording the reporter's brief carries; null where the default is none. */
const DEFAULT_MOVE_TEXT: Readonly<Record<LinearTransition, string | null>> = {
  [LinearTransition.Started]:
    "the team's first started-type status (the one whose name says progress; Linear lists no order), only when the issue is in a triage, backlog or unstarted type; no move when the team's names don't say which that is",
  [LinearTransition.Review]:
    "the team's review-like started-type status (the one whose name says review), only when the issue is not already at or past it; no move when the team has no such status",
  [LinearTransition.Landed]:
    "the team's review-like started-type status (the one whose name says review), only when the issue is not already at or past it; no move when the team has no such status",
  [LinearTransition.Failed]:
    "the team's first unstarted-type status, only when the issue is in a started status 10db set",
  [LinearTransition.Cancelled]:
    "the team's first unstarted-type status, only when the issue is in a started status 10db set",
  [LinearTransition.Waiting]: null,
};

/**
 * Whether an update of this transition can move the issue at all: its step names a status or a label, or, with
 * no step, the transition has a default. What can't is told "none" in the brief and needs no read of the
 * issue's statuses.
 */
export function canMove(transition: LinearTransition, step: LinearStatusStep | undefined): boolean {
  if (step === undefined) return DEFAULT_MOVE_TEXT[transition] !== null;
  return step.state !== null || step.label !== null;
}

/**
 * An update's status move in words for the reporter's brief: the convention's step, the default, or none. A
 * landing in a loop project moves to Done when the issue's whole chain landed verified and to the review status
 * otherwise; 10db reads the chain and answers which in `report_linear_post`.
 */
export function moveText(
  transition: LinearTransition | null,
  step: LinearStatusStep | undefined,
  loop = false,
): string {
  if (loop && transition === LinearTransition.Landed)
    return "to the team's Done status (the completed-type one) when the issue's whole chain landed verified, else to its review status; 10db decides and answers in `next`";
  if (transition === null || !canMove(transition, step)) return 'none';
  if (step === undefined) return `to ${DEFAULT_MOVE_TEXT[transition] ?? ''}`;
  const parts = [
    step.state === null ? null : `to the status named ${step.state}`,
    step.label === null ? null : `adding the label ${step.label}`,
  ].filter((p) => p !== null);
  return parts.length === 0 ? 'none' : `${parts.join(', ')} (the project's convention)`;
}

/** What an update sets on the issue: a status of its team, a label to add, or both. */
export interface StatusMove {
  readonly state: string | null;
  readonly label: string | null;
}

const BEFORE_STARTED: ReadonlySet<string> = new Set([
  LinearStatusType.Triage,
  LinearStatusType.Backlog,
  LinearStatusType.Unstarted,
]);

/** The types 10db moves an issue from: a closed issue, or one of a type Linear adds later, stays where it is. */
const MOVABLE: ReadonlySet<string> = new Set([...BEFORE_STARTED, LinearStatusType.Started]);

const REVIEW_NAME = /review/i;
const PROGRESS_NAME = /progress/i;

const isStarted = (s: TeamStatus): boolean => s.type === LinearStatusType.Started;
const sameStatus = (a: TeamStatus, b: TeamStatus): boolean => a.name === b.name;

/** Whether `a` sits before `b`; null when either shows no position, so their order is unknown. */
const sitsBefore = (a: TeamStatus, b: TeamStatus): boolean | null =>
  a.position === undefined || b.position === undefined ? null : a.position < b.position;

const byPosition = (a: TeamStatus, b: TeamStatus): number => (a.position ?? 0) - (b.position ?? 0);

/** Every status shows its position. Linear's MCP server shows none, in no fixed order. */
const positioned = (statuses: readonly TeamStatus[]): boolean =>
  statuses.every((s) => s.position !== undefined);

function firstStarted(statuses: readonly TeamStatus[]): TeamStatus | null {
  const started = statuses.filter(isStarted);
  if (started.length === 0) return null;
  // The lowest position. Statuses that share it, or a list with no positions, are a tie the name breaks: the
  // name that says progress wins, then the only one that doesn't say review. A tie the names leave open picks
  // nothing: any of them would be a guess.
  const lowest = positioned(started) ? Math.min(...started.map((s) => s.position ?? 0)) : null;
  const tied = lowest === null ? started : started.filter((s) => s.position === lowest);
  const progress = tied.find((s) => PROGRESS_NAME.test(s.name));
  if (progress !== undefined) return progress;
  const notReview = tied.filter((s) => !REVIEW_NAME.test(s.name));
  const only = notReview.length === 1 ? notReview[0] : tied.length === 1 ? tied[0] : undefined;
  return only ?? null;
}

function reviewLike(current: TeamStatus, statuses: readonly TeamStatus[]): TeamStatus | null {
  const first = firstStarted(statuses);
  if (first === null) return null;
  const started = statuses.filter(isStarted);
  const known = positioned(started);
  const candidates = started
    .filter((s) => !sameStatus(s, first) && (sitsBefore(first, s) ?? true))
    .sort(byPosition);
  // With no positions only the name can say which status a review sits in.
  const target =
    candidates.find((s) => REVIEW_NAME.test(s.name)) ?? (known ? candidates[0] : undefined);
  if (target === undefined) return null;
  // The review status is the team's, not the issue's: an issue already at or past it stays where it is.
  if (BEFORE_STARTED.has(current.type)) return target;
  if (!isStarted(current) || sameStatus(current, target)) return null;
  return sameStatus(current, first) || sitsBefore(current, target) === true ? target : null;
}

/** The team's first unstarted-type status: the lowest position, or the only one when none shows a position. */
function firstUnstarted(statuses: readonly TeamStatus[]): TeamStatus | null {
  const unstarted = statuses.filter((s) => s.type === LinearStatusType.Unstarted);
  if (positioned(unstarted)) return [...unstarted].sort(byPosition)[0] ?? null;
  return unstarted.length === 1 ? (unstarted[0] ?? null) : null;
}

/**
 * The team's Done status, the one a verified loop issue moves to: the completed-type status with the lowest
 * position; with no positions, the one named done (in any case), else the only completed one. Null when several
 * unnamed completed statuses leave it a guess.
 */
export function doneStatus(statuses: readonly TeamStatus[]): TeamStatus | null {
  const completed = statuses.filter((s) => s.type === LinearStatusType.Completed);
  if (completed.length === 0) return null;
  if (positioned(completed)) return [...completed].sort(byPosition)[0] ?? null;
  const named = completed.find((s) => s.name.toLowerCase() === 'done');
  if (named !== undefined) return named;
  return completed.length === 1 ? (completed[0] ?? null) : null;
}

/**
 * The step a landing takes in a loop project, in place of the convention's landed step: Done when the issue's
 * whole chain landed verified, else the review status, so an unread, unproven or open chain never reads as
 * finished. With no Done status to name, a verified landing moves nothing.
 */
export function loopLandedStep(input: {
  readonly verified: boolean;
  readonly statuses: readonly TeamStatus[];
  readonly review: LinearStatusStep | undefined;
}): LinearStatusStep | undefined {
  if (!input.verified) return input.review;
  return { state: doneStatus(input.statuses)?.name ?? null, label: null };
}

/** What the recorded updates say of the issue: where 10db left it, and how recent the newest of them is. */
export interface LastStatusSet {
  /** The status of the row recorded last among those that set one: where 10db left the issue. Null when none did. */
  readonly name: string | null;
  /**
   * When the newest recorded update that could move the issue happened (its `createdAt`): an older update is
   * behind the issue.
   */
  readonly updateAt: string;
}

/**
 * What the recorded rows say of the issue; null when none of them set a status or could move it. A row could
 * move the issue when it set a status, or when its transition can move by the project's convention
 * (`canMove`), whatever it set: a start that found the issue in progress already set nothing, and an older
 * update reported after it is still behind it. A row that can move nothing (a verdict, a run that ended done,
 * a wait the convention names no step for) puts nothing behind it.
 */
export function lastStatusSet(
  rows: readonly Pick<
    LinearPostDto,
    'event' | 'detail' | 'state' | 'statusSet' | 'recordedAt' | 'createdAt'
  >[],
  convention: LinearStatusConvention | undefined,
): LastStatusSet | null {
  let newest: { name: string; at: string } | null = null;
  let updateAt: string | null = null;
  for (const row of rows) {
    if (row.state !== LinearPostState.Recorded) continue;
    if (row.statusSet !== null) {
      const at = row.recordedAt ?? '';
      if (newest === null || at >= newest.at) newest = { name: row.statusSet, at };
    }
    const transition = transitionOf(row);
    const couldMove =
      row.statusSet !== null ||
      (transition !== null && canMove(transition, convention?.[transition]));
    if (couldMove && (updateAt === null || row.createdAt > updateAt)) updateAt = row.createdAt;
  }
  return updateAt === null ? null : { name: newest?.name ?? null, updateAt };
}

const SaveIssueArguments = z.object({ state: z.string() });

/**
 * The statuses Linear took in a run: the `state` of each `save_issue` on one of the run's Linear servers that
 * came back done. A call that failed, was refused or never returned set nothing, whatever the guard allowed.
 */
export function appliedStatuses(
  runCalls: readonly ToolCallView[],
  linearPrefixes: readonly string[],
): ReadonlySet<string> {
  const applied = new Set<string>();
  for (const call of linearCalls(runCalls, linearPrefixes)) {
    if (call.tool !== 'save_issue' || call.status !== ToolCallStatus.Done) continue;
    try {
      // A view's own preview of the call's arguments, as JSON; one cut short names no status.
      const parsed = SaveIssueArguments.safeParse(JSON.parse(call.argumentsPreview));
      if (parsed.success) applied.add(parsed.data.state);
    } catch {
      // Not JSON: the preview was cut, so the call shows no status.
    }
  }
  return applied;
}

const AddLabelsArguments = z.object({ addLabels: z.array(z.string()) });

/** The labels Linear took in a run: the `addLabels` of each `save_issue` that came back done, as `appliedStatuses`. */
export function appliedLabels(
  runCalls: readonly ToolCallView[],
  linearPrefixes: readonly string[],
): ReadonlySet<string> {
  const applied = new Set<string>();
  for (const call of linearCalls(runCalls, linearPrefixes)) {
    if (call.tool !== 'save_issue' || call.status !== ToolCallStatus.Done) continue;
    try {
      const parsed = AddLabelsArguments.safeParse(JSON.parse(call.argumentsPreview));
      if (parsed.success) for (const label of parsed.data.addLabels) applied.add(label);
    } catch {
      // Not JSON: the preview was cut, so the call shows no label.
    }
  }
  return applied;
}

/**
 * A move without the label the issue already has (names compared in any case); null when nothing is left. The
 * daily check uses it, so an issue already in its task's step is not changed and not counted as moved.
 */
export function withoutHeldLabel(move: StatusMove, labels: readonly string[]): StatusMove | null {
  if (move.label === null) return move;
  const wanted = move.label.toLowerCase();
  if (!labels.some((l) => l.toLowerCase() === wanted)) return move;
  return move.state === null ? null : { state: move.state, label: null };
}

/** The default status a transition moves to from `current`, or null to leave it. */
function defaultMove(
  transition: LinearTransition,
  current: TeamStatus,
  statuses: readonly TeamStatus[],
  tenDbSetCurrent: boolean,
): TeamStatus | null {
  switch (transition) {
    case LinearTransition.Started:
      return BEFORE_STARTED.has(current.type) ? firstStarted(statuses) : null;
    case LinearTransition.Review:
    case LinearTransition.Landed:
      return reviewLike(current, statuses);
    case LinearTransition.Failed:
    case LinearTransition.Cancelled:
      // Back to before the work began, only from a started status 10db itself set: a status the builder chose
      // stays theirs.
      return isStarted(current) && tenDbSetCurrent ? firstUnstarted(statuses) : null;
    case LinearTransition.Waiting:
      return null;
  }
}

/**
 * What an update sets on the issue, or null to leave it. `step` is the project's convention for the transition:
 * its status, found by name in any case (a name the team lacks moves nothing), and its label. With no step, the
 * default: never earlier in position or type than the issue's current status, and never to a completed or
 * canceled type. Either way nothing moves from a completed, canceled or any other type past started, or when the
 * builder moved the issue since 10db's last set (`lastSet.name` is the status 10db last set before this run, null
 * when it never has). A status the issue is already in is not set again, so a retry moves nothing twice; its label is
 * still given, since adding a label the issue has changes nothing. A status with no position sits in an unknown
 * order, so only its type and name place it.
 *
 * `runPick` is the status this run already picked for another of its updates. A run reads the issue once, so
 * the `current` its later updates carry is from before that pick: the pick is where the issue is, or is about
 * to be, and the update is measured from it. So a run that owes a start and a landing ends at the review
 * status, and one that reports the landing first never goes back to the first started status.
 */
export function pickStatusMove(input: {
  readonly transition: LinearTransition;
  readonly step?: LinearStatusStep | undefined;
  /** When the update happened: its `createdAt`. */
  readonly happenedAt: string;
  readonly current: TeamStatus;
  readonly statuses: readonly TeamStatus[];
  readonly lastSet: LastStatusSet | null;
  readonly runPick?: string | null;
  /**
   * 10db owns the issue's started statuses (a loop issue): a status the builder set since 10db's last, while the
   * issue is in a started type, is moved anyway. A completed or any other closed type is still left alone.
   */
  readonly ownsStarted?: boolean;
}): StatusMove | null {
  const { transition, step, statuses } = input;
  // An update that happened before the newest recorded one that could move the issue is behind it: a retry of
  // it would send the issue back, so it sets neither a status nor a label.
  if (input.lastSet !== null && input.happenedAt < input.lastSet.updateAt) return null;
  const lastSet = input.lastSet?.name ?? null;
  const picked = statuses.find((s) => s.name === (input.runPick ?? null));
  // A run that already picked a status found the issue where 10db left it; only its first pick asks. A status
  // the builder set since 10db's last is theirs: nothing moves it, and no step's label is added to it.
  const owned = input.ownsStarted === true && isStarted(input.current);
  if (picked === undefined && lastSet !== null && lastSet !== input.current.name && !owned)
    return null;
  const current = picked ?? input.current;
  if (!MOVABLE.has(current.type)) return null;
  if (step === undefined) {
    const target = defaultMove(
      transition,
      current,
      statuses,
      picked !== undefined || lastSet === current.name,
    );
    return target === null || sameStatus(target, current)
      ? null
      : { state: target.name, label: null };
  }
  let state: string | null = null;
  if (step.state !== null) {
    const wanted = step.state.toLowerCase();
    const target = statuses.find((s) => s.name.toLowerCase() === wanted);
    if (target === undefined) return null;
    state = sameStatus(target, current) ? null : target.name;
  }
  return state === null && step.label === null ? null : { state, label: step.label };
}
