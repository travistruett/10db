import {
  BatchState,
  endedOnBranch,
  FIX_ATTEMPT_LIMIT,
  INSTALL_REPAIRED_NOTICE_KEY,
  LEFT_OUT_NOTICE_KEY,
  PARKED_NOTICE_KEY,
  PullRequestChecks,
  PullRequestState,
  QueueWaitKind,
  retryTargetAfterRejection,
  REVERT_COMMIT_LINE,
  REVERTED_NOTICE_KEY,
  RunStopState,
  StepRole,
  TaskStatus,
  WorkspaceMode,
  WorkstreamFailure,
  WorkstreamState,
  type BatchDto,
  type WorkstreamStep,
  type ShippedAtLimit,
  type Notice,
  type QueueWait,
  type RunStop,
  type TaskDto,
  type WorkstreamSummaryDto,
} from '@10db/contracts';
import type { MantineColor } from '@mantine/core';
import type { RunWithSteps } from '../../daemon/run-steps';
import { clockTime } from '../../shell/relative';
import { joinNames } from '../inbox/route-line';
import { canClose, canRetry } from '../factory/workstream-state';
import { FAILURE_LABELS } from './batch-labels';
import { ciLine, ciStoppedFor, passUnshipped, type CiLink } from './ci-line';
import { ordinal } from './queue-place';

const S = WorkstreamState;

/** A task's state as the board says it: one plain line and the DESIGN.md status color. */
export interface TaskState {
  readonly line: string;
  readonly color: MantineColor;
  /** Where the line's CI result lives: a job's page or the pull request's checks. */
  readonly link?: CiLink | null;
  /** A failure's raw reason, behind the plain line: the card's tooltip. */
  readonly detail?: string | null;
  /** The card keeps its plain border: the line and its dot say the state, because nothing is asked of the builder. */
  readonly plainBorder?: boolean;
}

/** "The gate failed" reads mid-sentence as "the gate failed"; an acronym keeps its capitals. */
function lowerFirst(text: string): string {
  const [first = '', second = ''] = text;
  return second === second.toLowerCase() ? first.toLowerCase() + text.slice(1) : text;
}

/** How long ago, in the largest whole unit: "12m", "3h", "2d". */
export function elapsedWords(since: string, now: number = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - new Date(since).getTime()) / 60_000));
  if (minutes >= 24 * 60) return `${String(Math.floor(minutes / (24 * 60)))}d`;
  if (minutes >= 60) return `${String(Math.floor(minutes / 60))}h`;
  return `${String(minutes)}m`;
}

/** A step as a failure line names it. */
const STEP_NAME: Readonly<Record<StepRole, string>> = {
  [StepRole.Plan]: 'plan',
  [StepRole.PlanReview]: 'plan review',
  [StepRole.Implement]: 'build',
  [StepRole.Review]: 'review',
  [StepRole.Qa]: 'QA',
};

/**
 * What happened, by the failure kind the daemon recorded. `step` names the step the run failed on, or
 * is null for a run with no step plan. A kind this build doesn't know, or none, gets the generic line.
 */
function whatHappened(kind: string | null, step: string | null): string {
  switch (kind) {
    case WorkstreamFailure.NoResult:
      return `The ${step ? `${step} ` : ''}session stopped without reporting a result.`;
    case WorkstreamFailure.GateFailed:
      return `The checks kept failing and the ${step ?? 'run'}${step ? ' step' : ''} ran out of fix attempts.`;
    case WorkstreamFailure.SessionFailed:
      return `The ${step ? `${step} ` : ''}session kept crashing or could not start.`;
    case WorkstreamFailure.Blocked:
      return `The ${step ? `${step} ` : ''}session stopped and said why it couldn’t go on.`;
    case WorkstreamFailure.HandoffLoop:
      return `The ${step ? `${step} ` : ''}sessions kept handing off without changing anything.`;
    case WorkstreamFailure.RetryLimit:
      return `The ${step ? `${step} step` : 'run'} ran out of fix attempts.`;
    case WorkstreamFailure.RejectedAtLimit:
      return `The ${step ? `${step} step` : 'review'} rejected the work with no fix attempts left.`;
    case WorkstreamFailure.NothingBuilt:
      return `The ${step ? `${step} step` : 'review'} rejected the work, and the run made no changes to ship.`;
    case WorkstreamFailure.InstallBroken:
      return 'The copy’s installed packages are broken, so the checks could not start. Nothing in the task’s code was at fault.';
    case WorkstreamFailure.NoPnpm:
      return 'The copy’s installed packages are broken and 10db found no trustworthy pnpm to install them, so the checks could not start. Nothing in the task’s code was at fault.';
    case WorkstreamFailure.LandingRefused:
      return 'The work passed its checks but could not land on the base branch, so it stays on its lane branch.';
    case WorkstreamFailure.BaseNotMerged:
      return '10db couldn’t bring the base into the branch, so the run stopped instead of going on without it.';
    case null:
    default:
      return `The ${step ? `${step} step` : 'run'} failed.`;
  }
}

/** What to do before a Retry when no trustworthy pnpm was found: a Retry would meet the same refusal. */
const FIX_PNPM_LINE =
  'Fix pnpm on the login shell’s PATH before you Retry: until then a Retry meets the same refusal. If you change PATH, restart 10db so it reads the new one.';

/**
 * What Retry will do, read from the same rules `retryWorkstream` follows: after a reviewer's rejection
 * it sends the work back to the step the rejection goes to, otherwise it restarts the failed step, and
 * either way it starts the fix attempts over.
 */
function whatRetryDoes(
  kind: string | null,
  steps: readonly WorkstreamStep[],
  stepIndex: number,
  step: string | null,
  notice: Notice | null,
  revertTold: boolean,
): string {
  // The packages can't be installed until pnpm is fixed, whatever step the Retry would run.
  if (kind === WorkstreamFailure.NoPnpm) return FIX_PNPM_LINE;
  const target = retryTargetAfterRejection(steps, stepIndex);
  const rework = target === null ? undefined : steps[target];
  if (step && rework)
    return `Retry sends the work back to the ${STEP_NAME[rework.role]} step with the ${step} findings, and the ${step} runs after it.`;
  if (!step) return 'Retry runs it again.';
  // A run whose commits were reverted is told so at the step that can commit, so Retry goes there
  // before a read-only step (`retryWorkstream`). A retried run is told again only if it has not
  // committed since, which the notice does not say. A run whose notice is not the `left-out` one is
  // told by the note its session was given, which the run records (`revertTold`): a joined run holds
  // no notice at all. A `left-out` notice that names no revert says none is on the branch, whatever
  // an older note says.
  const revertNamed = notice?.body.includes(REVERT_COMMIT_LINE) ?? false;
  const retold = notice?.key !== LEFT_OUT_NOTICE_KEY && (revertNamed || revertTold);
  const failed = steps[stepIndex];
  const canRedo =
    failed !== undefined &&
    failed.role !== StepRole.Implement &&
    failed.role !== StepRole.Plan &&
    steps.slice(0, stepIndex).some((s) => s.role === StepRole.Implement);
  if (canRedo && revertNamed && notice?.key === LEFT_OUT_NOTICE_KEY)
    return `Retry sends the work back to the build step and tells it its commits were reverted, and the ${step} runs after it.`;
  if (canRedo && retold)
    return `Retry sends the work back to the build step and tells it its commits were reverted, unless the run has committed since: then it runs the ${step} step again.`;
  switch (kind) {
    case WorkstreamFailure.GateFailed:
    case WorkstreamFailure.RetryLimit:
      return `Retry runs the ${step} step again with its fix attempts reset.`;
    case WorkstreamFailure.SessionFailed:
    case WorkstreamFailure.Blocked:
    case WorkstreamFailure.HandoffLoop:
      return `Retry runs the ${step} step again in a new session.`;
    case WorkstreamFailure.InstallBroken:
      return `Retry installs the packages again, then runs the ${step} step again.`;
    case null:
    default:
      return `Retry runs the ${step} step again.`;
  }
}

/**
 * A failed run in plain words: what happened, then what Retry will do. The Board card, the task drawer
 * and Factory's rows all say this line; the raw `failureReason` stays beside it. `retryable` is
 * whether `retryWorkstream` would accept a retry (`canRetryRun`): when it would refuse, the line says
 * only what happened and never promises a Retry.
 */
export function failureLine(
  workstream: Pick<RunWithSteps, 'steps' | 'stepIndex'> & {
    readonly failureKind: string | null;
    readonly notice?: Notice | null;
    readonly revertTold?: boolean;
    readonly stopped?: RunStop | null;
  },
  retryable: boolean,
): string {
  if (workstream.stopped?.state === RunStopState.Working)
    return 'It stopped. 10db is working out why, and goes on by itself.';
  const failed = workstream.steps[workstream.stepIndex];
  const step = failed ? STEP_NAME[failed.role] : null;
  const why = workstream.stopped?.why ?? null;
  const happened =
    why === null ? whatHappened(workstream.failureKind, step) : `10db couldn't finish it: ${why}`;
  if (!retryable) return happened;
  return `${happened} ${whatRetryDoes(workstream.failureKind, workstream.steps, workstream.stepIndex, step, workstream.notice ?? null, workstream.revertTold ?? false)}`;
}

/** What Retry Turn does on a failed Workbench turn: it answers the turn's flag. */
const RETRY_TURN_LINE = 'Retry Turn sends your last message again.';

/**
 * A failed Workbench turn's line: what happened, in a run's words, and what Retry Turn does. A pass
 * lane never fails as a run does: its failed turn waits on a flag whose one answer is Retry Turn.
 */
export function passTurnFailureLine(failureKind: string | null): string {
  const happened = failureKind === null ? 'The turn failed.' : whatHappened(failureKind, null);
  return `${happened} ${RETRY_TURN_LINE}`;
}

/**
 * What a run under way is held for: its next session or gate waits for an overloaded Mac or a waiting
 * update, or its first session for its before picture, which the run's wait names with the time it first
 * waited. Null when it is held by none.
 */
export function heldWords(
  wait: Pick<QueueWait, 'kind' | 'since'> | null | undefined,
  now: number = Date.now(),
): string | null {
  if (wait === null || wait === undefined) return null;
  const since = elapsedWords(wait.since, now);
  if (wait.kind === QueueWaitKind.Machine) return `Held: the Mac is overloaded · ${since}`;
  if (wait.kind === QueueWaitKind.Before) return `Taking the before picture · ${since}`;
  if (wait.kind === QueueWaitKind.Update)
    return `Held: an update is waiting to install · ${since} · Install Now ends it`;
  return null;
}

function heldState(workstream: RunWithSteps): TaskState | null {
  const line = heldWords(workstream.wait);
  return line === null ? null : { line, color: 'orange' };
}

function building(workstream: RunWithSteps): string {
  const total = workstream.steps.length;
  return total > 0
    ? `Building · step ${String(workstream.stepIndex + 1)} of ${String(total)}`
    : 'Building';
}

const CHECKS_LINE: Readonly<Record<PullRequestChecks, TaskState | null>> = {
  [PullRequestChecks.Pending]: { line: ' · checks pending', color: 'blue' },
  [PullRequestChecks.Passing]: { line: ' · checks passing', color: 'green' },
  [PullRequestChecks.Failing]: { line: ' · checks failing', color: 'red' },
  [PullRequestChecks.None]: { line: ' · no checks', color: 'gray' },
  [PullRequestChecks.Unknown]: { line: ' · checks unknown', color: 'orange' },
};

/**
 * What a shipped pull request says about its tasks: for one with required checks, where CI stands
 * (CI-decides spec §5, `ciLine`, which also says "Merged · CI passed"); else open with its checks,
 * closed without merging, or unreadable. Null before the batch has a pull request, and once one with
 * no required checks has merged (the task is then in Done and has nothing to say). `batches` is every
 * batch of the project, for a CI fix batch to find the root that holds the required checks.
 */
export function pullRequestState(
  batch: BatchDto | undefined,
  batches: readonly BatchDto[] = batch ? [batch] : [],
): TaskState | null {
  if (batch?.state !== BatchState.Shipped || !batch.prUrl) return null;
  const ci = ciLine(batch, batches);
  if (ci) return ci;
  const pr = batch.pr;
  if (pr === null) return { line: 'Pull request open', color: 'blue' };
  switch (pr.state) {
    case PullRequestState.Merged:
      return null;
    case PullRequestState.Closed:
      return { line: 'Pull request closed without merging', color: 'red' };
    case PullRequestState.Unknown:
      return {
        line: pr.unknownReason
          ? `Pull request status unknown: ${pr.unknownReason}`
          : 'Pull request status unknown',
        color: 'orange',
      };
    case PullRequestState.Open: {
      const checks = CHECKS_LINE[pr.checks];
      const failing = pr.failingChecks[0];
      const named = pr.checks === PullRequestChecks.Failing && failing ? `: ${failing.name}` : '';
      return {
        line: `Pull request open${checks?.line ?? ''}${named}`,
        color: checks?.color ?? 'blue',
      };
    }
  }
}

/** Whether the batch's pull request closed without merging, so its tasks go back to the builder. */
export function pullRequestClosed(batch: BatchDto | undefined): boolean {
  return batch?.state === BatchState.Shipped && batch.pr?.state === PullRequestState.Closed;
}

/** The task fields `retryWorkstream` reads before it accepts a retry. */
export type RetryTask = Pick<
  TaskDto,
  'status' | 'boardColumnId' | 'workstreamId' | 'workspaceMode'
>;

/**
 * Whether the batch lets a retry through: only an open or failed one reopens, and a run with no batch
 * has none to refuse. A run with a batch that is not loaded yet, or failed to, is not known to pass.
 * A retry stays in its batch, so a task set to work somewhere else than its batch does is refused
 * (`refuseMovedRetry`); it is started over instead. A batch works in a copy when it has a worktree.
 */
function batchAllowsRetry(
  task: Pick<TaskDto, 'workspaceMode'> | undefined,
  workstream: WorkstreamSummaryDto,
  batch: BatchDto | undefined,
): boolean {
  if (!batch) return workstream.batchId === null;
  if (task && (batch.worktreePath !== null) !== (task.workspaceMode === WorkspaceMode.Worktree))
    return false;
  return batch.state === BatchState.Open || batch.state === BatchState.Failed;
}

/**
 * Whether `retryWorkstream` would accept a retry of this run: it failed, its task was not closed or
 * parked and has no newer run, and its batch is still open or failed (retry reopens it; a batch shipped
 * anyway never reopens, so that run is run again with a fresh Start instead), and the task is set to
 * work where the batch does (a moved task is started over, not retried). Every line or button that
 * offers Retry asks this, so none promises what the daemon refuses.
 */
export function canRetryRun(
  task: RetryTask,
  workstream: WorkstreamSummaryDto,
  batch: BatchDto | undefined,
): boolean {
  return (
    canRetry(workstream.state) &&
    task.status !== TaskStatus.Cancelled &&
    task.boardColumnId === null &&
    task.workstreamId === workstream.id &&
    batchAllowsRetry(task, workstream, batch)
  );
}

/**
 * Whether a failed run can be started over instead of retried: its batch is still open or failed, so
 * Retry continues in it, and starting over cuts the task a new batch from the base branch. A parked
 * task is never started, as Start says too.
 */
export function canStartOver(
  task: Pick<TaskDto, 'boardColumnId'>,
  workstream: WorkstreamSummaryDto,
  batch: BatchDto | undefined,
): boolean {
  return (
    task.boardColumnId === null &&
    canRetry(workstream.state) &&
    (batch?.state === BatchState.Open || batch?.state === BatchState.Failed)
  );
}

/**
 * Whether a failed run's task can be closed. One shipped anyway is judged by its pull request, as
 * the daemon does: refused while it is open or merged, allowed once it closed without merging.
 */
export function canCloseRun(
  workstream: WorkstreamSummaryDto,
  batch: BatchDto | undefined,
): boolean {
  if (!canClose(workstream.state)) return false;
  return batch?.state !== BatchState.Shipped || !batch.prUrl || pullRequestClosed(batch);
}

/** A failed run shipped anyway whose pull request closed without merging: Start runs it afresh. */
export function shippedAnywayAndClosed(
  workstream: WorkstreamSummaryDto | undefined,
  batch: BatchDto | undefined,
): boolean {
  return workstream?.state === S.Failed && pullRequestClosed(batch);
}

const SENT_BACK_LABEL: Readonly<Record<StepRole, string>> = {
  plan: 'Planner',
  plan_review: 'Plan Review',
  implement: 'Implementer',
  review: 'Review',
  qa: 'QA',
};

/**
 * How often each reviewing step sent the work back, against the rounds its rigor allowed when the step was
 * written (a step stored without them counts against the limit gate failures share); null when none did, or a
 * retry has started the count over.
 */
export function reviewSentBackLine(
  workstream: Pick<RunWithSteps, 'steps'> | undefined,
): string | null {
  const lines = (workstream?.steps ?? []).flatMap((step) =>
    step.sentBack > 0
      ? [
          `${SENT_BACK_LABEL[step.role]} sent back ${String(step.sentBack)} of ${String(step.reviewRounds ?? FIX_ATTEMPT_LIMIT)}`,
        ]
      : [],
  );
  return lines.length > 0 ? lines.join('; ') : null;
}

/**
 * The follow-up tasks filed when the work shipped with its review rounds used up and findings still open, in
 * step order: one per step that rejected past the limit (a review, then the QA after it). Empty
 * otherwise.
 */
export function shippedAtLimit(
  workstream: Pick<RunWithSteps, 'steps'> | undefined,
): ShippedAtLimit[] {
  return (workstream?.steps ?? []).flatMap((s) => (s.shippedAtLimit ? [s.shippedAtLimit] : []));
}

/** The sentence a card and the drawer say of work that shipped when its review rounds ran out; null when it did not. */
export function shippedAtLimitLine(
  workstream: Pick<RunWithSteps, 'steps'> | undefined,
): string | null {
  const shipped = shippedAtLimit(workstream);
  if (shipped.length === 0) return null;
  const titles = shipped.map((s) => s.followUpTitle).join('; ');
  return `Shipped when its review rounds ran out with open findings. ${shipped.length === 1 ? 'Follow-up task' : 'Follow-up tasks'}: ${titles}`;
}

/**
 * Whether what a batch stands for is still going: not ended without shipping, and a shipped one not
 * yet merged or closed. Only then do its notices still say something true.
 */
function batchStands(batch: BatchDto): boolean {
  switch (batch.state) {
    case BatchState.Abandoned:
    case BatchState.Closed:
      return false;
    case BatchState.Shipped:
      return (
        batch.pr?.state !== PullRequestState.Merged && batch.pr?.state !== PullRequestState.Closed
      );
    case BatchState.Cutting:
    case BatchState.Open:
    case BatchState.Shipping:
    case BatchState.Failed:
      return true;
  }
}

/**
 * The notices a task's card and drawer show besides its state: what its run waits for, such as another
 * task's hazard, then what its batch stands in, such as a conflict with its base. These ask the builder
 * nothing, so none is an Inbox card. None for a cancelled or failed run, which have their own say, but
 * a run the builder parked keeps the question they answered and what they said, and a failed run the
 * batch shipped without keeps the notice that it was left out of the pull request.
 */
export function taskNotices(
  workstream: WorkstreamSummaryDto | undefined,
  batch: BatchDto | undefined,
): Notice[] {
  if (!workstream) return [];
  if (workstream.state === S.Cancelled)
    return workstream.notice?.key === PARKED_NOTICE_KEY ? [workstream.notice] : [];
  // A failed run has its own say, except where the builder shipped the batch without it, and the
  // warning a retried run keeps while its commits stay reverted, which a second failure does not undo.
  if (workstream.state === S.Failed)
    return workstream.notice?.key === LEFT_OUT_NOTICE_KEY ||
      workstream.notice?.key === REVERTED_NOTICE_KEY
      ? [workstream.notice]
      : [];
  return [
    ...(workstream.notice ? [workstream.notice] : []),
    ...(batch && batchStands(batch) ? batch.notices : []),
  ];
}

/**
 * What a task's drawer still says of its batch after `taskNotices` stops: that an install was
 * repaired, and when. That is history, not a wait, so it stays after the run failed or the batch
 * closed, was abandoned or had its pull request merged. Empty where `taskNotices` already lists it.
 * The card's state line does not use it.
 */
export function taskHistory(
  workstream: WorkstreamSummaryDto | undefined,
  batch: BatchDto | undefined,
): Notice[] {
  if (!workstream || !batch) return [];
  const shown = taskNotices(workstream, batch);
  return batch.notices.filter(
    (n) => n.key === INSTALL_REPAIRED_NOTICE_KEY && !shown.some((s) => s.key === n.key),
  );
}

/**
 * The colors that say nothing needs the builder yet: a notice's warning turns them orange, and a
 * pass's failing checks turn them red.
 */
const CALM: ReadonlySet<MantineColor> = new Set(['blue', 'gray', 'green']);

/**
 * A page of a pass whose pull request is open before its batch ships: its own state, then where the
 * required checks stand. Failing checks lead where the page asks nothing of the builder, so the
 * card's two lines name the check.
 */
function withPassChecks(
  state: TaskState | null,
  workstream: RunWithSteps | undefined,
  batch: BatchDto | undefined,
  batches: readonly BatchDto[] = batch ? [batch] : [],
): TaskState | null {
  // A cancelled run is a page taken out of its pass.
  const holds = workstream?.state !== S.Cancelled && batch !== undefined && passUnshipped(batch);
  const ci = holds ? ciLine(batch, batches) : null;
  if (ci === null) return state;
  if (state === null) return ci;
  if (ci.color === 'red' && CALM.has(state.color))
    return { ...ci, line: `${ci.line} · ${state.line}` };
  return {
    ...state,
    line: `${state.line} · ${ci.line}`,
    color: state.color === 'gray' ? ci.color : state.color,
  };
}

/**
 * What a task is doing right now, from its latest workstream and the batch it ships in, with the
 * notices that stand beside it. Null when there is nothing to say: no run, a cancelled one, or finished
 * work that is not being shipped and has no notice. A failed run says what Retry will do only when
 * `retryWorkstream` would accept it; pass `task` so a closed, parked or replaced run is judged too
 * (without it only the batch is).
 */
export function taskState(
  workstream: RunWithSteps | undefined,
  batch: BatchDto | undefined,
  gateCommand: string | null,
  place?: number,
  batches?: readonly BatchDto[],
  task?: RetryTask & Pick<TaskDto, 'blocked'>,
): TaskState | null {
  const state = withPassChecks(
    blockedState(
      stateOf(workstream, batch, gateCommand, place, batches, task),
      workstream,
      batch,
      task,
      batches,
    ),
    workstream,
    batch,
    batches,
  );
  const notices = taskNotices(workstream, batch);
  if (notices.length === 0) return state;
  const text = notices.map((n) => n.line).join(' · ');
  const warns = notices.some((n) => n.tone === 'warning');
  if (!state) return { line: text, color: warns ? 'orange' : 'blue' };
  return {
    ...state,
    line: `${state.line} · ${text}`,
    color: warns && CALM.has(state.color) ? 'orange' : state.color,
  };
}

/**
 * The state of a task in Blocked, which always says why it is there and what moves it (the daemon's
 * `blocked`). A state that already says why in more words (a failed run's, a question out in Slack, a
 * stopped CI's, with its link) keeps them and adds what moves it; a Retry it promises already does.
 */
function blockedState(
  state: TaskState | null,
  workstream: RunWithSteps | undefined,
  batch: BatchDto | undefined,
  task: (RetryTask & Pick<TaskDto, 'blocked'>) | undefined,
  batches: readonly BatchDto[] = batch ? [batch] : [],
): TaskState | null {
  const blocked = task?.blocked;
  if (!task || !blocked) return state;
  const next =
    blocked.until === undefined ? blocked.next : `${blocked.next}, at ${clockTime(blocked.until)}`;
  const said = `${blocked.why}. ${next}`;
  if (!state) return { line: said, color: 'gray' };
  const shipped = batch?.state === BatchState.Shipped && Boolean(batch.prUrl);
  if (workstream?.state === S.Failed && !shipped)
    return canRetryRun(task, workstream, batch)
      ? state
      : { ...state, line: `${state.line} ${next}.` };
  const slack = workstream?.state === S.WaitingHuman && Boolean(workstream.waitingOn);
  const ciStopped =
    shipped &&
    ciStoppedFor(batch, batches) !== null &&
    batch.pr?.state !== PullRequestState.Closed &&
    batch.pr?.state !== PullRequestState.Merged;
  if (ciStopped) return { ...state, line: `${state.line}. Fix the checks to merge` };
  // A run whose work was left out of a pull request that merged is stopped, whatever the pull request says.
  const color =
    workstream?.state === S.Failed && state.color === 'green'
      ? workstream.stopped === null
        ? 'red'
        : 'gray'
      : state.color;
  return { ...state, color, line: slack ? `${state.line}. ${next}` : said };
}

/**
 * A pass's queued page, said in two parts so the drawer can set the hint beside the state: it is not
 * in the line, and starts a turn when the builder writes to it in the UI Workbench.
 */
export const PASS_PAGE_QUEUED = {
  state: 'In the UI Workbench',
  hint: 'runs when you write to it there',
} as const;

function stateOf(
  workstream: RunWithSteps | undefined,
  batch: BatchDto | undefined,
  gateCommand: string | null,
  place?: number,
  batches?: readonly BatchDto[],
  task?: RetryTask,
): TaskState | null {
  if (!workstream) return null;
  switch (workstream.state) {
    case S.Queued: {
      if (batch?.passId != null)
        return { line: `${PASS_PAGE_QUEUED.state} · ${PASS_PAGE_QUEUED.hint}`, color: 'gray' };
      const queued =
        place === undefined
          ? 'Queued'
          : place === 1
            ? 'Queued · next in line'
            : `Queued · ${ordinal(place)} in line`;
      // A notice says what the run waits for in more words; the wait is the line when there is none.
      const wait = workstream.notice ? null : (workstream.wait ?? null);
      if (wait === null) return { line: queued, color: 'gray' };
      return {
        line: `${queued} · Waiting ${wait.line}`,
        color: wait.endless ? 'orange' : 'gray',
      };
    }
    case S.Held:
      // A run held on its branch waits on its card; one the builder held is only out of the queue.
      return endedOnBranch(workstream)
        ? { line: 'Waits on you: answer its card in the Inbox', color: 'orange' }
        : { line: 'Held: not in the queue', color: 'gray' };
    case S.Starting:
    case S.Running:
      return heldState(workstream) ?? { line: building(workstream), color: 'blue' };
    case S.Verifying:
      return (
        heldState(workstream) ?? {
          line: gateCommand ? `Checking: ${gateCommand}` : 'Checking',
          color: 'blue',
        }
      );
    case S.WaitingHuman:
      // A question out with someone else needs nothing from the builder: a line and a dot, no yellow border.
      if (workstream.waitingOn)
        return {
          line: `Waiting on ${joinNames(workstream.waitingOn.names)} in Slack · ${elapsedWords(workstream.waitingOn.since)}`,
          color: 'yellow',
          plainBorder: true,
        };
      // A run held on a red base branch moves by itself when the base does; it asks nothing of the builder.
      if (workstream.nextAction.kind === 'base_red')
        return {
          line: `Held: ${workstream.nextAction.branch} is red, waits for it to change`,
          color: 'yellow',
          plainBorder: true,
        };
      // A pass's page is answered and signed off in the Workbench.
      return batch?.passId == null
        ? { line: 'Waiting on you: answer in Inbox', color: 'yellow' }
        : { line: 'Waiting on you in the UI Workbench', color: 'yellow' };
    case S.PausedLimit:
      return { line: 'Paused: usage limit', color: 'orange' };
    case S.Failed:
      // A failed run the builder shipped anyway is judged by its pull request.
      if (batch?.state === BatchState.Shipped && batch.prUrl)
        return pullRequestState(batch, batches);
      return {
        line: failureLine(
          workstream,
          task
            ? canRetryRun(task, workstream, batch)
            : batchAllowsRetry(undefined, workstream, batch),
        ),
        color:
          workstream.stopped === null
            ? 'red'
            : workstream.stopped.state === RunStopState.Working
              ? 'blue'
              : 'gray',
        detail: workstream.failureReason,
      };
    case S.Done:
      if (batch?.state === BatchState.Failed) {
        return {
          line: batch.failure
            ? `Not shipped: ${lowerFirst(FAILURE_LABELS[batch.failure])}`
            : 'Not shipped',
          color: 'red',
        };
      }
      if (batch?.state === BatchState.Shipping) return { line: 'Shipping', color: 'blue' };
      return pullRequestState(batch, batches);
    case S.Cancelled:
      return null;
  }
}
