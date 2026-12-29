import {
  BatchFailure,
  BatchState,
  CiStopped,
  Delivery,
  endedOnBranch,
  PullRequestState,
  TaskStatus,
  WorkspaceMode,
  WorkstreamFailure,
  WorkstreamState,
  type BlockedReason,
  type NextAction,
  type PassId,
} from '@10db/contracts';
import { leftOutOfPullRequest } from './left-out-run';

/** What the reason of a Blocked task is read from: the task, its latest run and that run's batch. */
export interface BlockedInput {
  readonly taskStatus: TaskStatus;
  /** Set while the task is parked in a column of the builder's own. */
  readonly parked: boolean;
  readonly workspaceMode: WorkspaceMode;
  readonly delivery: Delivery;
  readonly run: {
    readonly state: WorkstreamState;
    readonly nextAction: NextAction;
    readonly pausedUntil: string | null;
    readonly failureKind: WorkstreamFailure | null;
    /** The reason recorded when the run was last held; null when none was. */
    readonly holdReason: string | null;
    /** The title of the live card a run held on its branch waits on; null when it has none. */
    readonly heldTitle: string | null;
    /** The key of the run's notice; null when it has none. */
    readonly noticeKey: string | null;
  };
  readonly batch: {
    readonly state: BatchState;
    readonly failure: BatchFailure | null;
    readonly branch: string | null;
    readonly worktreePath: string | null;
    readonly passId: PassId | null;
    readonly prUrl: string | null;
    readonly prState: PullRequestState | null;
    readonly ciStopped: CiStopped | null;
  } | null;
}

type Run = BlockedInput['run'];
type Batch = NonNullable<BlockedInput['batch']>;

const NOT_SHIPPED: Readonly<Record<BatchFailure, string>> = {
  [BatchFailure.WrongBranch]: 'the checkout is not on the batch branch',
  [BatchFailure.DirtyCheckout]: 'the checkout has uncommitted changes',
  [BatchFailure.GateFailed]: 'the gate failed',
  [BatchFailure.GateTimedOut]: 'the gate timed out',
  [BatchFailure.BaseConflict]: 'the base branch conflicts with the batch',
  [BatchFailure.InstallBroken]: "the install in the batch's copy is broken",
  [BatchFailure.PushRejected]: 'git push was rejected',
  [BatchFailure.GhUnavailable]: 'gh is missing or signed out',
  [BatchFailure.Network]: 'a network step failed',
  [BatchFailure.InterruptedLanding]: 'a landing in your folder was interrupted',
  [BatchFailure.LockfileInCopy]: "the copy's work changed a lockfile",
  [BatchFailure.GateChangedCopy]: 'the gate changed the copy while it ran',
  [BatchFailure.GitFilters]: "your folder's git filters would rewrite what the landing writes",
};

const FAILED: Readonly<Record<WorkstreamFailure, string>> = {
  [WorkstreamFailure.NoResult]: 'Its session stopped without reporting a result',
  [WorkstreamFailure.GateFailed]: 'Its checks kept failing after each fix',
  [WorkstreamFailure.SessionFailed]: 'Its session kept crashing or could not start',
  [WorkstreamFailure.Blocked]: 'Its session stopped and said why it could not go on',
  [WorkstreamFailure.HandoffLoop]:
    'Its sessions kept handing off on their context without changing a file',
  [WorkstreamFailure.RetryLimit]: 'It kept failing after each try',
  [WorkstreamFailure.RejectedAtLimit]: 'A reviewer still rejects the work after each fix',
  [WorkstreamFailure.NothingBuilt]: 'A reviewer rejected the work and there is nothing to ship',
  [WorkstreamFailure.InstallBroken]: "Its copy's installed packages are broken",
  [WorkstreamFailure.NoPnpm]: '10db found no trustworthy pnpm to install its packages',
  [WorkstreamFailure.LandingRefused]: 'Its work could not land on the base branch',
  [WorkstreamFailure.BaseNotMerged]: "10db couldn't bring the base into its branch",
};

const CI_STOPPED: Readonly<Record<CiStopped, string>> = {
  [CiStopped.Limit]: 'CI still fails after each fix',
  [CiStopped.NoChange]: 'CI still fails and the last fix changed nothing',
  [CiStopped.NoLog]: 'CI fails and no failed check has a log to read',
  [CiStopped.NoCut]: 'CI fails and 10db could not start a fix',
};

const CLOSE = 'Close Task (also if the work landed another way)';

/** A GitHub pull request's short identity, on any GitHub host, else the generic name for an unreadable URL. */
function pullRequestName(url: string): string {
  try {
    const parsed = new URL(url);
    const match = /^\/[^/]+\/[^/]+\/pull\/(\d+)(?:\/|$)/.exec(parsed.pathname);
    if (match?.[1]) return `PR #${match[1]}`;
  } catch {
    // The stored URL still identifies the pull request to its watcher; the action stays useful without a number.
  }
  return 'the pull request';
}

/** The reason a shipped pull request blocks its task; null when the pull request is not why. */
function pullRequestReason(input: BlockedInput, batch: Batch): BlockedReason | null {
  if (batch.state !== BatchState.Shipped || !batch.prUrl) return null;
  const done = input.taskStatus === TaskStatus.Done;
  if (!done && input.run.state !== WorkstreamState.Failed) return null;
  // The pull request holds none of a left-out run's work: its state is not why the task is Blocked.
  if (!done && leftOutOfPullRequest(input.run)) return null;
  if (batch.prState === PullRequestState.Closed)
    return {
      why: 'Its pull request was closed without merging',
      // A finished task is reopened; a failed run shipped anyway is started afresh.
      next: `${done ? 'Reopen it' : 'Start it again'}, or ${CLOSE}`,
    };
  if (batch.ciStopped === null || batch.prState === PullRequestState.Merged) return null;
  return {
    why: CI_STOPPED[batch.ciStopped],
    next: `Fix the failing checks on ${pullRequestName(batch.prUrl)}. This task moves to Done on merge`,
  };
}

function notShippedReason(batch: Batch): BlockedReason {
  const why = batch.failure === null ? 'Not shipped' : `Not shipped: ${NOT_SHIPPED[batch.failure]}`;
  if (batch.passId !== null)
    return { why, next: 'Open the UI Workbench; it ships when you finish there' };
  const retry = 'then Retry from the task, or Abandon its batch';
  switch (batch.failure) {
    case BatchFailure.WrongBranch:
      return {
        why,
        next: `Switch the folder back to ${batch.branch ?? 'its branch'} and it resumes by itself; if it stays, Retry from the task, or Abandon its batch`,
      };
    case BatchFailure.DirtyCheckout:
      return { why, next: `Commit or discard the changes, ${retry}` };
    case BatchFailure.InterruptedLanding:
      return { why, next: 'Check your folder, then Retry from the task' };
    case BatchFailure.LockfileInCopy:
      return { why, next: 'Add a Fix Task from the task, or Abandon its batch' };
    case BatchFailure.GateFailed:
    case BatchFailure.GateTimedOut:
    case BatchFailure.BaseConflict:
    case BatchFailure.InstallBroken:
    case BatchFailure.PushRejected:
    case BatchFailure.GhUnavailable:
    case BatchFailure.Network:
    case BatchFailure.GateChangedCopy:
    case BatchFailure.GitFilters:
    case null:
      return { why, next: `Fix the cause, ${retry}` };
  }
}

function waitingReason(run: Run, batch: Batch | null): BlockedReason {
  const inbox = 'Answer its card in the Inbox';
  const action = run.nextAction;
  if (action.kind !== 'base_red' && batch !== null && batch.passId !== null)
    return { why: 'Waiting on you in the UI Workbench', next: 'Open its page there and answer' };
  switch (action.kind) {
    case 'base_red':
      return {
        why: `Held: ${action.branch} is red`,
        next: `It moves by itself once ${action.branch} changes`,
      };
    case 'pass_review':
      return { why: 'Waiting on you in the UI Workbench', next: 'Open its page there and answer' };
    case 'builder_review':
      return { why: 'Waiting for you to approve the work', next: inbox };
    case 'plan_approval':
      return { why: 'Waiting for you to approve its plan', next: inbox };
    case 'held':
      return { why: 'Held on a question only you can answer', next: inbox };
    case 'start':
    case 'continue_from_handoff':
    case 'resume':
    case 'answer':
    case 'fix':
    case 'feedback':
    case 'uncommitted':
    case 'merge':
    case 'verify':
    case 'revise':
      return { why: 'Waiting on your answer', next: inbox };
  }
}

/**
 * A failed run with no batch in a project that now delivers by pull request: the daemon refuses every
 * Retry of it (`retryWorkstream`), as pull-request work launches only in a batch.
 */
function ranBeforePullRequests({ run, batch, delivery }: BlockedInput): boolean {
  return (
    run.state === WorkstreamState.Failed && batch === null && delivery === Delivery.PullRequest
  );
}

/** What moves a failed run, naming only an action the daemon accepts for it. */
function afterFailure(input: BlockedInput): string {
  const { batch } = input;
  if (ranBeforePullRequests(input))
    return input.parked
      ? 'Move it to Backlog or Ready to start it again, or Close Task'
      : 'Start it from the Board to run it in a new batch, or Close Task';
  if (input.parked) return 'Move it to Backlog or Ready to retry it, or Close Task';
  const reopens =
    batch === null || batch.state === BatchState.Open || batch.state === BatchState.Failed;
  // A shipped batch refuses Retry for a run it left out: starting the task again puts it in a new
  // batch. Close is refused while that batch's pull request is open or merged, so it is not offered.
  if (batch?.state === BatchState.Shipped && leftOutOfPullRequest(input.run))
    return 'Start the task again from its drawer to run it in a new batch';
  if (!reopens)
    return batch.state === BatchState.Shipping
      ? 'Retry waits for its batch to finish shipping; Close Task if you do not want it'
      : 'Close Task, and add it again if the work is still wanted';
  // A retry stays in its batch, so a task set to work elsewhere is started over instead.
  if (
    batch !== null &&
    (batch.worktreePath !== null) !== (input.workspaceMode === WorkspaceMode.Worktree)
  )
    return 'Start Over from the task, or Close Task';
  return input.run.failureKind === WorkstreamFailure.NoPnpm
    ? "Fix pnpm on your login shell's PATH, then Retry, or Close Task"
    : 'Retry it from its card, or Close Task';
}

function reasonOf(input: BlockedInput): BlockedReason {
  const { run, batch } = input;
  if (batch !== null) {
    const pullRequest = pullRequestReason(input, batch);
    if (pullRequest !== null) return pullRequest;
    if (input.taskStatus === TaskStatus.Done && batch.state === BatchState.Failed)
      return notShippedReason(batch);
  }
  switch (run.state) {
    case WorkstreamState.WaitingHuman:
      return waitingReason(run, batch);
    case WorkstreamState.PausedLimit:
      return {
        why: 'Paused at a usage limit',
        ...(run.pausedUntil === null
          ? { next: 'It moves by itself when the limit resets; no reset time is known' }
          : { next: 'It moves by itself when the limit resets', until: run.pausedUntil }),
      };
    case WorkstreamState.Held: {
      const reason = run.holdReason;
      // A run held on its branch moves by its one card, not by Start, which refuses it.
      if (endedOnBranch(run))
        return {
          why:
            run.nextAction.kind === 'builder_review'
              ? 'Waiting for you to approve the work'
              : run.heldTitle === null
                ? 'Held on its branch, waiting on your answer'
                : `Waiting on your answer to "${run.heldTitle}"`,
          next: 'Answer its card in the Inbox',
        };
      return {
        why:
          reason === null
            ? 'Held; no reason was recorded'
            : reason.charAt(0).toUpperCase() + reason.slice(1),
        next: 'Start it from its card',
      };
    }
    case WorkstreamState.Failed:
      return {
        why: run.failureKind === null ? 'Its run failed' : FAILED[run.failureKind],
        next: afterFailure(input),
      };
    case WorkstreamState.Queued:
    case WorkstreamState.Starting:
    case WorkstreamState.Running:
    case WorkstreamState.Verifying:
    case WorkstreamState.Done:
    case WorkstreamState.Cancelled:
      // No task in one of these derives as Blocked.
      return { why: 'Its run is stopped', next: 'Open the task to see what it waits on' };
  }
}

/** Why a task that derives as Blocked is there, and what moves it. */
export function blockedReason(input: BlockedInput): BlockedReason {
  const reason = reasonOf(input);
  return ranBeforePullRequests(input) ? { ...reason, startAgain: true } : reason;
}
