import {
  BatchFailure,
  BatchState,
  BoardStatus,
  blockingFindings,
  DependencyHold,
  endedOnBranch,
  EvalCoverageState,
  PullRequestChecks,
  PullRequestState,
  QueueWaitKind,
  RunStopState,
  StepRole,
  TaskStatus,
  WorkstreamFailure,
  WorkstreamState,
  type BatchDto,
  type EvalMarkerDto,
  type TaskDto,
  type TaskId,
  type UnmetDependency,
  andList,
} from '@10db/contracts';
import type { MantineColor } from '@mantine/core';
import type { RunWithSteps } from '../../daemon/run-steps';
import { comingTime } from '../../shell/relative';
import { autoStartLine } from './auto-started';
import { ciWords, passFailure } from './ci-line';
import { MAYBE_DONE_LINE, maybeDoneBy } from './merged-elsewhere';
import { ordinal } from './queue-place';
import type { StartNote } from './start-note';
import { taskNotices } from './task-state';

/** What a card's line is about; the card draws an icon for each. */
export const CardLineKind = {
  Asks: 'asks',
  Problem: 'problem',
  Running: 'running',
  Paused: 'paused',
  Waits: 'waits',
  PullRequest: 'pull_request',
  Passed: 'passed',
} as const;
export type CardLineKind = (typeof CardLineKind)[keyof typeof CardLineKind];

/** The one line a card says under its title, in a few words; the drawer says it whole. */
export interface CardLine {
  readonly kind: CardLineKind;
  readonly text: string;
  readonly color: MantineColor;
  /** When what it says began, for a line that counts up. */
  readonly since?: string;
  /** 10db is already putting it right, so a warning about the same trouble does not take its place. */
  readonly handled?: true;
}

export interface CardLineInput {
  readonly task: TaskDto;
  readonly run: RunWithSteps | undefined;
  readonly batch: BatchDto | undefined;
  readonly batches: readonly BatchDto[];
  readonly startNote: StartNote | null;
  /** A queued run's place in line, counting from 1. */
  readonly place: number | undefined;
  readonly autoStart: boolean;
  /** What each task is called on its card. */
  readonly names: ReadonlyMap<TaskId, string>;
  /** The eval suites the task's change touched, with where each stands. */
  readonly evals: readonly EvalMarkerDto[];
}

const asks = (text: string): CardLine => ({ kind: CardLineKind.Asks, text, color: 'yellow' });
const problem = (text: string, color: MantineColor = 'red'): CardLine => ({
  kind: CardLineKind.Problem,
  text,
  color,
});
const running = (text: string, since?: string | null): CardLine => ({
  kind: CardLineKind.Running,
  text,
  color: 'blue',
  ...(since == null ? {} : { since }),
});
const paused = (text: string): CardLine => ({ kind: CardLineKind.Paused, text, color: 'orange' });
const waits = (text: string, color: MantineColor = 'gray'): CardLine => ({
  kind: CardLineKind.Waits,
  text,
  color,
});

const NOTE_LINE = { starting: running, refused: problem, unanswered: asks } as const;

export const STEP_DOING: Readonly<Record<StepRole, string>> = {
  [StepRole.Plan]: 'Planning',
  [StepRole.PlanReview]: 'Reviewing the plan',
  [StepRole.Implement]: 'Building',
  [StepRole.Review]: 'Reviewing',
  [StepRole.Qa]: 'Testing',
};

/** Why a batch did not ship, short enough for a card. */
const NOT_SHIPPED: Readonly<Record<BatchFailure, string>> = {
  [BatchFailure.WrongBranch]: 'your folder is on another branch',
  [BatchFailure.DirtyCheckout]: 'your folder has uncommitted changes',
  [BatchFailure.GateFailed]: 'checks failed',
  [BatchFailure.GateTimedOut]: 'checks timed out',
  [BatchFailure.BaseConflict]: 'conflicts with the base branch',
  [BatchFailure.InstallBroken]: 'its packages are broken',
  [BatchFailure.PushRejected]: 'the push was rejected',
  [BatchFailure.GhUnavailable]: 'gh is missing or signed out',
  [BatchFailure.Network]: 'the network failed',
  [BatchFailure.InterruptedLanding]: 'the landing was interrupted',
  [BatchFailure.LockfileInCopy]: 'it changed a lockfile',
  [BatchFailure.GateChangedCopy]: 'the checks changed its files',
  [BatchFailure.GitFilters]: 'your git filters would rewrite it',
};

/** What went wrong with a failed run; a kind this build doesn't know gets the last line. */
function failureWords(run: RunWithSteps): string {
  switch (run.failureKind) {
    case WorkstreamFailure.NoResult:
      return 'Its session gave no result';
    case WorkstreamFailure.GateFailed:
      return 'Checks keep failing';
    case WorkstreamFailure.SessionFailed:
      return 'Its session keeps crashing';
    case WorkstreamFailure.Blocked:
      return "Its session couldn't go on";
    case WorkstreamFailure.HandoffLoop:
      return 'Went round without a change';
    case WorkstreamFailure.RetryLimit:
      return 'Out of fix attempts';
    case WorkstreamFailure.RejectedAtLimit: {
      const result = run.steps[run.stepIndex]?.result;
      const found = result ? blockingFindings(result).length : 0;
      if (found === 0) return 'Review rejected the work';
      return `${String(found)} review ${found === 1 ? 'problem' : 'problems'}`;
    }
    case WorkstreamFailure.NothingBuilt:
      return 'Nothing was built';
    case WorkstreamFailure.InstallBroken:
      return 'Its packages are broken';
    case WorkstreamFailure.NoPnpm:
      return 'pnpm needs fixing';
    case WorkstreamFailure.LandingRefused:
      return "Couldn't land";
    case WorkstreamFailure.BaseNotMerged:
      return "Couldn't take in the base branch";
    case null:
    default:
      return 'Stopped with a problem';
  }
}

/** A dependency that ended without bringing what the task waits for, so waiting will not fix it. */
export function endedHold(unmet: readonly UnmetDependency[]): UnmetDependency | undefined {
  return unmet.find(
    ({ hold }) => hold !== DependencyHold.Unfinished && hold !== DependencyHold.Unlanded,
  );
}

/** The dependency that holds a task up the most: one that ended before one on its way. */
export function firstHold(unmet: readonly UnmetDependency[]): UnmetDependency | undefined {
  return endedHold(unmet) ?? unmet[0];
}

function dependencyLine(
  unmet: readonly UnmetDependency[],
  names: ReadonlyMap<TaskId, string>,
): CardLine | null {
  const first = firstHold(unmet);
  if (first === undefined) return null;
  const name = names.get(first.taskId) ?? first.title;
  const more = unmet.length > 1 ? ` and ${String(unmet.length - 1)} more` : '';
  switch (first.hold) {
    case DependencyHold.Unfinished:
      return waits(`After ${name}${more}`);
    case DependencyHold.Unlanded:
      return waits(`After ${name}${more} ${more === '' ? 'lands' : 'land'}`);
    case DependencyHold.Cancelled:
      return waits('Waits on a cancelled task', 'orange');
    case DependencyHold.Failed:
      return waits('Waits on a failed task', 'orange');
    case DependencyHold.Unmerged:
      return waits('Waits on an unmerged task', 'orange');
  }
}

/** Where a shipped batch's pull request stands; null once it merged, when the column says it all. */
function pullRequestLine(batch: BatchDto, batches: readonly BatchDto[]): CardLine | null {
  const line = (text: string, color: MantineColor): CardLine => ({
    kind:
      color === 'green'
        ? CardLineKind.Passed
        : color === 'red' || color === 'orange'
          ? CardLineKind.Problem
          : CardLineKind.PullRequest,
    text,
    color,
  });
  if (!batch.prUrl || batch.pr?.state === PullRequestState.Merged) return null;
  const ci = ciWords(batch, batches);
  if (ci !== null)
    return { ...line(ci.text, ci.color), ...(ci.fixing === true ? { handled: true } : {}) };
  const { pr } = batch;
  if (pr === null) return line('Pull request open', 'gray');
  if (pr.state === PullRequestState.Closed) return line('Pull request closed', 'red');
  if (pr.state === PullRequestState.Unknown) return line("Can't read its status", 'orange');
  switch (pr.checks) {
    case PullRequestChecks.Pending:
      return line('Checks running', 'gray');
    case PullRequestChecks.Passing:
      return line('Checks passed', 'green');
    case PullRequestChecks.Failing: {
      const failed = pr.failingChecks.length;
      return line(failed > 1 ? `${String(failed)} checks failed` : '1 check failed', 'red');
    }
    case PullRequestChecks.None:
    case PullRequestChecks.Unknown:
      return line('Pull request open', 'gray');
  }
}

/** What a queued run waits for where the daemon's own words run past a card's width; the drawer says them whole. */
export const WAITING_FOR: Partial<Readonly<Record<QueueWaitKind, string>>> = {
  [QueueWaitKind.Account]: 'Waiting for its account',
  [QueueWaitKind.Machine]: 'Held while the Mac is busy',
  [QueueWaitKind.Update]: 'Held for an update to install',
  [QueueWaitKind.Folder]: 'Waiting for Your folder',
  [QueueWaitKind.Ceiling]: 'Daily limit reached',
};

function runningLine(run: RunWithSteps): CardLine {
  const held = run.wait?.kind;
  if (held === QueueWaitKind.Machine) return paused('Held while the Mac is busy');
  if (held === QueueWaitKind.Update) return paused('Held for an update to install');
  if (held === QueueWaitKind.Before) return running('Taking a before picture', run.wait?.since);
  if (run.state === WorkstreamState.Verifying) return running('Running checks');
  if (run.handingOff) return running('Handing off');
  const step = run.steps[run.stepIndex];
  return step === undefined ? running('Working') : running(STEP_DOING[step.role], step.startedAt);
}

function queuedLine(input: CardLineInput, run: RunWithSteps): CardLine {
  const { task, batch, place, names } = input;
  if (batch?.passId != null) return waits('In the UI Workbench');
  const dependency = dependencyLine(task.unmetDependencies ?? [], names);
  if (dependency !== null) return dependency;
  if (run.notice !== null)
    return waits(run.notice.line, run.notice.tone === 'warning' ? 'orange' : 'gray');
  if (run.wait !== null && (run.wait.endless || run.wait.kind !== QueueWaitKind.Lane))
    return waits(
      WAITING_FOR[run.wait.kind] ?? `Waiting ${run.wait.line}`,
      run.wait.endless ? 'orange' : 'gray',
    );
  if (place === undefined) return waits('In line');
  return waits(place === 1 ? 'Next in line' : `${ordinal(place)} in line`);
}

/** A question out with other people, which asks nothing of the builder; null when it is the builder's own. */
function askedElsewhere(run: RunWithSteps): CardLine | null {
  return run.waitingOn === null ? null : waits(`Asked ${andList(run.waitingOn.names)} in Slack`);
}

/** What the builder is asked for, by what the run does once they answer. */
function askLine(run: RunWithSteps, batch: BatchDto | undefined): CardLine {
  const { nextAction } = run;
  if (nextAction.kind === 'base_red') return waits(`Waiting for ${nextAction.branch} to be fixed`);
  if (batch?.passId != null) return asks('Waiting in the UI Workbench');
  if (nextAction.kind === 'plan_approval') return asks('Approve its plan');
  if (nextAction.kind === 'builder_review') return asks('Approve the work');
  return asks('Asks you a question');
}

function runLine(input: CardLineInput, run: RunWithSteps): CardLine | null {
  const { batch, batches } = input;
  const shipped = batch?.state === BatchState.Shipped && Boolean(batch.prUrl);
  switch (run.state) {
    case WorkstreamState.Queued:
      return queuedLine(input, run);
    case WorkstreamState.Held:
      if (!endedOnBranch(run)) return waits('On hold');
      return askedElsewhere(run) ?? askLine(run, batch);
    case WorkstreamState.Starting:
    case WorkstreamState.Running:
    case WorkstreamState.Verifying:
      return runningLine(run);
    case WorkstreamState.WaitingHuman:
      return askedElsewhere(run) ?? askLine(run, batch);
    case WorkstreamState.PausedLimit:
      return paused(
        run.pausedUntil === null
          ? 'Paused at a usage limit'
          : `Paused until ${comingTime(run.pausedUntil)}`,
      );
    case WorkstreamState.Failed:
      // A failed run the builder shipped anyway is judged by its pull request.
      if (shipped) return pullRequestLine(batch, batches);
      if (run.stopped?.state === RunStopState.Working) return running('10db is looking into it');
      return problem(failureWords(run));
    case WorkstreamState.Done:
      if (batch?.state === BatchState.Failed)
        return problem(
          batch.failure === null ? "Didn't ship" : `Didn't ship: ${NOT_SHIPPED[batch.failure]}`,
        );
      if (batch?.state === BatchState.Shipping) return running('Shipping');
      return shipped ? pullRequestLine(batch, batches) : null;
    case WorkstreamState.Cancelled:
      return null;
  }
}

/** The colors that ask nothing of the builder, so a standing warning may take the line. */
const CALM: ReadonlySet<MantineColor> = new Set(['blue', 'gray', 'green']);

/**
 * The one line a card says about its task, or null when its column already says everything. It is the thing
 * the builder would act on or wait for, in a few words: a start's own note, then what the run or its pull
 * request stands at, then what holds an unstarted task up. A warning that stands beside a calm state takes
 * its place.
 */
export function cardLine(input: CardLineInput): CardLine | null {
  const { task, run, batch, startNote } = input;
  if (startNote !== null) return NOTE_LINE[startNote.kind](startNote.line.replace(/…$/, ''));
  if (task.status === TaskStatus.Cancelled) return waits('Cancelled');
  // Another pull request did it, so what became of its own run and batch no longer matters.
  if (task.status === TaskStatus.Done && task.doneByPr !== undefined) return null;
  if (maybeDoneBy(task, run) !== null) return waits(MAYBE_DONE_LINE, 'orange');
  const line = run === undefined ? null : runLine(input, run);
  if (line === null || (CALM.has(line.color) && line.handled !== true)) {
    const warning = taskNotices(run, batch).find((notice) => notice.tone === 'warning');
    if (warning !== undefined) return problem(warning.line, 'orange');
    if (input.evals.some((e) => e.state === EvalCoverageState.Regressed))
      return problem('An eval got worse');
    if (input.evals.some((e) => e.state === EvalCoverageState.Failing))
      return problem('An eval fails');
    const stopped = passFailure(batch, input.batches);
    if (stopped !== null) return problem(stopped.text);
  }
  if (line !== null) return line;
  if (task.boardStatus === BoardStatus.Blocked && task.blocked) return waits(task.blocked.why);
  if (task.status !== TaskStatus.Open || run !== undefined) return null;
  const dependency = dependencyLine(task.unmetDependencies ?? [], input.names);
  if (dependency !== null) return dependency;
  return autoStartLine(input.autoStart, task) === null ? null : waits('Auto-start skips it');
}
