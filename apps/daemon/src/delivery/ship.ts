import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  BatchFailure,
  phasesOf,
  BatchState,
  ConflictError,
  endedOnBranch,
  INSTALL_NOW_ENDS_WAIT,
  NotFoundError,
  COPY_NEEDS_REVIEW,
  EvidenceKind,
  InvalidError,
  isTerminal,
  LANE_STATES,
  latestPerTask,
  McpToolName,
  McpToolOutputs,
  EventType,
  shipReadiness,
  ShipReadiness,
  StepRole,
  StepStatus,
  TaskStatus,
  WorkstreamState,
  WorkspaceMode,
  type BatchDto,
  type BatchId,
  type Notice,
  type ProjectDto,
  type ProjectId,
  type TaskDto,
  type InboxItemId,
  type WorkstreamDto,
  type WorkstreamId,
  type TaskId,
} from '@10db/contracts';
import {
  getLocalCopy,
  getPullRequestCopy,
  isLivePromoting,
  isLocalCopy,
  listOpenLocalCopies,
  clearBatchNotice,
  clearLease,
  findOpenByFoldKey,
  getBatch,
  getProject,
  getTask,
  insertTask,
  getWorkstream,
  getWorkstreamRow,
  listBatches,
  listEvidence,
  listPermissionRules,
  listToolOpResults,
  listWorkstreams,
  openItemsForWorkstream,
  patchBatch,
  patchWorkstream,
  releaseClaims,
  reopenPullRequestCopy,
  setBatchNotice,
  setTaskStatus,
  setWorkstreamNotice,
  transitionBatch,
  transitionWorkstream,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import { pause as waitFor, type Clock } from '../clock';
import {
  comparablePath,
  existsAsEntry,
  GitNetworkError,
  GitNetworkFailure,
  samePath,
} from '../git';
import { gateNote as overloadNote, type LoadGuard } from '../load';
import {
  GhError,
  GhFailure,
  MergeBlocked,
  PrMergeable,
  PrState,
  refusedForMovedHead,
  type PullRequest,
  type PullRequestStatus,
  type RequiredChecks,
} from '../github';
import type { Judge } from '../judge';
import { askOwnershipShadow } from '../ownership';
import {
  commitAdaptsMerge,
  insertPlannedWorkstream,
  isStopDue,
  planForStart,
  revertOfRun,
} from '../team';
import { raiseGateHostCards, withdrawCard, type GateCrashes } from '../inbox';
import { takeFoundHostsReading } from '../registries';
import { BlockedRun, gateTimeoutFor, type GateResult, type GateRunner } from '../verify';
import { hasLocalBase } from './base-ref';
import { gateNote, type BaseUpdate, type BaseUpdates } from './base-update';
import { BATCH_CARD_DETAIL, type KeptRevert } from './batch-card';
import { leaveOutByReviewCard } from './left-out-by-review';
import {
  committed,
  leavesOutBySelf,
  leftOut,
  members,
  replacementRefused,
  superseded,
} from './batch-members';
import { settleBranch } from './branch-cleanup';
import { copyIdForBatch } from './copy-id';
import { startConflictResolve, type ResolveStart } from './conflict-resolve';
import { endSupersededResolves } from './conflict-resolve-end';
import {
  markResolveCarded,
  readConflictResolve,
  resolveAttempt,
  resolveFailure,
  resolveStanding,
  ResolveStanding,
} from './conflict-resolve-state';
import { fixesOf, resolvesOf } from './ci-stop';
import { setAsideCopyEdits, type CopySetAside } from './copy-edits';
import { createCopyLanding } from './copy-landing';
import { retireCopy } from './copy-retire';
import { parkFailedCopy, stopCopyStack, wakeCopyStack } from './copy-stack-park';
import { heldCopyStop } from './held-copy';
import { copyLandingCards, withdrawWaitCards } from './copy-landing-cards';
import { resetCopyJournal } from './copy-reset';
import {
  autoMergeOffKey,
  autoMergeRefusedKey,
  detailOf,
  leftOutCards,
  LEFT_OUT_HELD_DETAIL,
  leftOutFoldKey,
  type LeftOutAttempt,
  nothingToWaitFor,
  preCheckOnlyKey,
  prCardKey,
  prCards,
  shipCards,
  shipFailureFoldKey,
  wrongBranchCard,
  type CatchUpStop,
  type Card,
  type ShipCheckName,
  type ShipFailure,
} from './cards';
import { allCheckouts, projectAtCheckout } from './checkout';
import { returnCheckout } from './checkout-return';
import { tellRevertedRun } from './carried-run';
import {
  keptRevertOf,
  settleLeftOutCards,
  settleRetriedLeftOutCard,
  stillStopped,
} from './left-out-settle';
import { resolveShipCards } from './stale-cards';
import {
  ghCall,
  hideNotices,
  networkCall,
  post,
  pushCall,
  raise,
  showNotice,
  withdraw,
  withdrawIn,
  type DeliveryContext,
  type DeliveryLimits,
} from './context';
import { failedTestsOf, fileFlakyTests, rerunFlaky, type FlakyTest } from './flaky-tests';
import { passesUnderQuarantine, quarantinedFiles } from './quarantine';
import { gateFailureAction, failureSignature } from './gate-failure-action';
import { gateBlame, type GateBlame, type GateFacts, type GateFactsInput } from './gate-blame';
import { withLoggedCrash } from './gate-crash-logs';
import { infraLineOf } from './gate-infra-lines';
import { createShipGateReleases } from './ship-gate-release';
import { filesOfRanges, runCommits } from './run-commits';
import { GATE_FILES_POLL_MS, INFRA_RERUN_MS } from './unowned-fix';
import {
  failureReasons,
  readGateFailures,
  readStepLog,
  touchedBy,
  type GateStepFailure,
} from './gate-failures';
import {
  clearGateFix,
  clearShipCheck,
  grantMore,
  readGateFix,
  recordFix,
  recordShipCheck,
  recordShipCheckQuarantined,
  recordShipCheckFlakes,
} from './gate-fix';
import {
  GATE_FIX_TITLE_PREFIX,
  gateFixCriterion,
  gateFixDescription,
  gateFixTitle,
} from './gate-fix-text';
import { guardrailHoldCardKey, raiseGuardrailHold } from './guardrail-hold-card';
import {
  holdRootOf,
  pullRequestBase,
  readGuardrailHold,
  type GuardrailReading,
} from './guardrail-hold';
import { jobKey, JobQueue } from './jobs';
import {
  releaseFinishedCopy,
  releaseKeptBranch,
  takeBackKeptBranch,
  type KeptWorktree,
} from './kept-worktree-branch';
import { shipCheck, type LocalCheck } from './local-check';
import {
  gateNotices,
  keptRunNotices,
  heldLeftOutNotices,
  leftOutNotices,
  mergeNotices,
  migrationNotices,
  NOTICE_KEY,
  supersededNotices,
  updateNotices,
  worktreeNotices,
} from './notices';
import { measurementsOfRuns } from './pr-measurements';
import { readPrScopes, scopeOf } from './pr-scopes';
import { watchpointsOfRuns } from './pr-watchpoints';
import type { RetryMergeOptions } from './pr-watch';
import {
  bodyWithForYou,
  bodyWithMeasurements,
  bodyWithTestBudget,
  forYouSection,
  prBody,
  prSubject,
  prTitle,
  testBudgetLines,
  titlePrefix,
  type MeasuredCriterion,
} from './pr-text';
import { readPrTemplate } from './pr-template';
import { autoTestBudgetLine, TEST_BUDGET_SCRIPT } from './test-budget-reason';
import type { LineBranchCheck } from './landing-line';
import { ensureHeldCards, watchpointHoldOf } from './watchpoint-hold';
import { removeComposeStacks } from './compose-stack-removal';
import { FINISHED, retireWorktree } from './worktree-cleanup';
import { madeWorktreeRoot, worktreePathFor } from './worktree-path';
import { ensureWorktreeWhole, reopenWorktreeBatch } from './worktree-repair';

/**
 * How long a pull request 10db failed to catch up waits before 10db tries it again at the same
 * head: the base may have changed, or the builder fixed what kept it out. A new head tries at once.
 */
const CATCH_UP_RETRY_MS = 30 * 60_000;

/** How the message of a Ship without it's revert commit opens; `undoneOnBranch` finds them by it. */
const LEFT_OUT_SUBJECT = 'revert: leave out ';

/** How long a merge GitHub refused waits before 10db asks again while the pull request stays clean. */
const MERGE_RETRY_MS = 10 * 60_000;

/** A conflict the catch-up leaves for a session: the pull request's head and the files. */
interface ResolveWanted {
  readonly head: string;
  readonly paths: readonly string[];
  /** The batch's own worktree that holds the branch and stays, for the session to be given it. */
  readonly kept: KeptWorktree | null;
}

/** Batch states whose work runs, and ends by itself: its worktree goes when it does. */
const RUNNING_BATCH: readonly BatchState[] = [
  BatchState.Cutting,
  BatchState.Open,
  BatchState.Shipping,
];

/** True when GitHub says the open pull request conflicts with its base. */
const conflicting = (status: PullRequestStatus): boolean =>
  status.mergeBlocked === MergeBlocked.Conflicts || status.mergeable === PrMergeable.Conflicting;

/**
 * True when the open pull request's head has no check at all while GitHub waits for a required one:
 * the workflows never started. A head with any check, running or finished, is never this.
 */
const checksNeverStarted = (status: PullRequestStatus): boolean =>
  status.state === PrState.Open &&
  status.checks === 'none' &&
  status.blockedOnChecks &&
  !conflicting(status);

/**
 * Why 10db merges the base into a shipped pull request: it conflicts, its head never got its checks,
 * or its required checks failed the way the base's did and the base passes them again.
 */
type CatchUpCause = 'conflict' | 'checks' | 'base';

export interface ShipperDeps extends DeliveryContext {
  readonly gate: GateRunner;
  /** The daemon's one set of base updates, shared with the runner, so a batch's gates run in turn. */
  readonly baseUpdates: BaseUpdates;
  readonly clock: Clock;
  readonly dataDir: string;
  /**
   * Asks the ownership test's questions of each root batch's pull request, in shadow: nothing it answers is
   * read to arm, hold or move a pull request. Absent, nothing is asked.
   */
  readonly judge?: Judge;
  /** The gate runs in the session environment, as a task's gate does. */
  sessionEnv(project: ProjectDto): Readonly<Record<string, string>>;
  identifyProcess?(pid: number): Promise<string | null>;
  /** True while a runner holds the workstream (its lane is live). */
  isRunning(id: WorkstreamId): boolean;
  /** Says whether the Mac was overloaded while a gate ran, so a failed gate's card can say so. */
  readonly load?: Pick<LoadGuard, 'overloadedSince'>;
  /**
   * True while a waiting update drains the factory: no ship and no catch-up begins, and one under way
   * runs on. A batch whose work is done stays open and `checkOpenBatches` ships it once this is false
   * again; a ship the builder asks for is refused, as the pull request watch's catch-up is left for
   * its next round.
   */
  readonly holdShips?: () => boolean;
  /**
   * Lets go of a held run's claims once nothing uncommitted sits under them (`yieldClaimsWhileWaiting`):
   * asked for each run a leave-out reverted, so the dirty-tree rule decides what it keeps.
   */
  readonly yieldHeldClaims?: (id: WorkstreamId, inboxId: InboxItemId) => Promise<unknown>;
  /**
   * Resolves what a failed ship gate in the project's own folder names and who can settle it, which
   * `gateBlame` reads. Absent, every failure there is read as the batch's own, as a failure in a
   * copy is unless it lies outside the batch.
   */
  readonly gateFacts?: (input: GateFactsInput) => Promise<GateFacts>;
  /** Told when a ship gate keeps crashing the same way, so the project's gate-crash card counts the batch. */
  readonly crashes?: GateCrashes;
  /**
   * Starts the task of a test file that flaked again, as the Board's Start does; absent, it waits on
   * the Board.
   */
  readonly startFlakyFix?: (taskId: TaskId) => void;
}

export interface Shipper {
  checkBatch(batchId: BatchId): void;
  checkOpenBatches(): void;
  /**
   * Checks the open batches that still hold an attempt its task started over from: one waits for the
   * replacement's cut (`members`), so each time a cut ends they are looked at again.
   */
  checkSupersededBatches(): void;
  resume(batchId: BatchId): void;
  /**
   * Run Gate Again on a project's gate-crash card: ends the wait of each ship gate of the project that is held on
   * another task's files or a crash's rerun, so the gate runs again now. A ship that was stopped or cancelled is
   * left alone. Returns how many were released.
   */
  releaseHeldGates(projectId: ProjectId): number;
  /** Rechecks every separate copy whose landing waits; the daemon's minute timer calls it. */
  recheckCopies(): void;
  /** A task drawer on the Board: Ship anyway from OPEN, or Retry from FAILED, which reopens unfinished work. */
  ship(batchId: BatchId): BatchDto;
  /** A failed member's card: ships an open or failed batch whose work is settled, and never reopens one. */
  shipAnyway(batchId: BatchId): BatchDto;
  /**
   * A failed member's card: reverts the commits of that run's task, and of every other member that
   * failed, on the batch's branch in one commit that names them, marks those runs as left out of the
   * pull request, and ships the finished tasks. Refused like `shipAnyway` while work is unfinished,
   * and when no task finished. The revert runs in the ship queue: one that conflicts, would bring
   * conflict markers back, or meets uncommitted changes, ships nothing, leaves the branch and the
   * batch as they were, and raises a card naming the files that can answer Ship without it again.
   * `kept` is the revert commit an earlier answer left on the branch, read from the card: the commits
   * it covers are not reverted again, and the notices name it.
   */
  shipWithout(batchId: BatchId, workstreamId: WorkstreamId, kept?: KeptRevert): BatchDto;
  /** Gives up an open or failed batch; `reason` is what its transition records. */
  abandon(batchId: BatchId, reason?: string): BatchDto;
  /**
   * The gate's out-of-moves card, Spend More Attempts: allows `more` fix tasks for the failed batch's gate
   * (`forceInside` files them even for a failure outside the batch), then ships it again as Retry does.
   */
  moreFixes(batchId: BatchId, more: number, forceInside: boolean): BatchDto;
  /**
   * The gate's out-of-moves card, Change the Task: in one write the failed batch reopens with one fix
   * task whose description opens with the builder's `note`, then `failure`; the fix is not counted
   * against the batch's budget.
   */
  fixWithNote(batchId: BatchId, note: string, failure: string): void;
  /**
   * The open pull request of a shipped batch that merges by itself conflicts with its base: merges the
   * base into its branch in a worktree made for it, checks the result as shipping does, pushes it onto
   * the pull request and retires the worktree. A conflict 10db can't settle, or a check that fails,
   * is one card that names the files. Queued in the ship queue; a call for a pull request already
   * queued, or not one 10db lands, does nothing.
   */
  catchUp(batchId: BatchId): void;
  /**
   * The open pull request of a batch that merges by itself has had minutes to get its required
   * checks and its head has none: merges the base into it the same way and pushes it, so GitHub
   * starts its workflows on a new head. Pushes nothing when the head has any check by the time the
   * job runs, when the branch already holds the base, or when the merge or its check fails; none of
   * those raises a card, since the watch's notice says the checks never started.
   */
  restartCi(batchId: BatchId): boolean;
  /**
   * The open pull request failed required checks the base failed too, and the base passes them
   * again: merges the base into it the same way and pushes it, so its checks run on a head that holds
   * the base's fix. Pushes nothing when the branch already holds the base, and, as for a conflict, when
   * the pull request is in the merge queue, a running CI fix holds the branch, or it does not merge by
   * itself. Returns false when the shipper holds the ask (a drain is on) and did nothing.
   */
  catchUpToBase(batchId: BatchId): boolean;
  /**
   * The open pull request merges cleanly: merges it again, or turns auto-merge on again, when GitHub
   * refused that earlier, 10db just pushed to it, or the watch just withdrew the card of a catch-up
   * that stopped (`catchUpCardWasOpen`). Does nothing when no merge is due.
   */
  retryMerge(batchId: BatchId, opts?: RetryMergeOptions): void;
  /**
   * Why the landing line must not move this pull request's branch now, or null when it is free: a
   * catch-up or merge retry is running, a CI fix or resolve step works on it, or a merge 10db wrote
   * is not yet pushed. Reads memory and the database only.
   */
  lineBusyNow(batchId: BatchId): string | null;
  /**
   * `lineBusyNow`, and whether the local branch holds a commit GitHub's head `head` lacks. Asked of
   * the one pull request the line chose, right before it asks GitHub to update it.
   */
  lineBusy(batchId: BatchId, head: string, signal: AbortSignal): Promise<LineBranchCheck>;
  /**
   * The builder answered Merge on a held pull request's card: reads its diff at its head now and turns
   * auto-merge on for the root batch when the approval covers it, or raises the card again for a diff that
   * moved. Queued in the ship queue.
   */
  armApproved(rootId: BatchId, prUrl: string): void;
}

type ConflictedUpdate = Extract<BaseUpdate, { readonly kind: 'conflicted' }>;

/** How many times 10db pushes again by itself after GitHub's server fails a push, before a card. */
const PUSH_SERVER_RETRIES = 2;

/**
 * Why a shipping step threw. The push is the only git network call in shipping that can fail it (the
 * fetch before the gate only leaves the base out): a rejected or timed-out push has its own card, and
 * any other git or gh failure is `network`.
 */
function stepFailure(
  batch: BatchDto,
  step: string,
  error: unknown,
  limits: DeliveryLimits,
): ShipFailure {
  if (!(error instanceof GitNetworkError)) return shipCards.network(batch, step, error);
  switch (error.kind) {
    case GitNetworkFailure.Rejected:
      return shipCards.pushRejected(batch, error.detail);
    case GitNetworkFailure.Declined:
      return shipCards.pushDeclined(batch, error.detail);
    case GitNetworkFailure.ServerError:
      return shipCards.pushServerError(batch, error.detail, PUSH_SERVER_RETRIES);
    case GitNetworkFailure.Timeout:
      return shipCards.pushTimedOut(batch, limits.pushTimeoutMs);
    // Only shutdown aborts a push, and the shipper returns before asking for a card then.
    case GitNetworkFailure.Aborted:
    case GitNetworkFailure.Failed:
      return shipCards.network(batch, step, error);
  }
}

/** What the gate before a push needs: the batch's row to record its process on, and the gate runner. */
export type ShipGateDeps = Pick<
  ShipperDeps,
  | 'state'
  | 'git'
  | 'inbox'
  | 'logger'
  | 'gate'
  | 'limits'
  | 'clock'
  | 'dataDir'
  | 'sessionEnv'
  | 'identifyProcess'
>;

/** What a push of a batch's branch needs. */
export type ShipPushDeps = Pick<ShipperDeps, 'git' | 'logger' | 'clock' | 'limits' | 'networkEnv'>;

/** A shipping gate's result, with the deadline the run had. */
export type ShipGateResult = GateResult & { readonly timeoutMs: number };

/**
 * Runs the check before the push (the pre-check or the gate) on the batch branch, recording its
 * process group for recovery. `beforeStart` runs once it holds its gate slot; a false answer stops
 * it as an abort would.
 */
export async function runGate(
  deps: ShipGateDeps,
  batch: BatchDto,
  project: ProjectDto,
  signal: AbortSignal,
  beforeStart: () => Promise<boolean>,
  /** Run this instead of the project's check: the rerun of a failed check's failing test files. */
  command?: string,
): Promise<ShipGateResult | null> {
  const gateCommand = command ?? shipCheck(project)?.command;
  // The caller skips the gate step for a project without a gate.
  if (gateCommand === undefined) throw new InvalidError('This project has no gate command to run');
  // The deadline the run was started with, the floor until it starts. Kept from there: this run's
  // own record raises what a later read answers if it times out.
  let timeoutMs = deps.limits.gateTimeoutMs;
  let recording: Promise<void> = Promise.resolve();
  // The record a later gate's timeout reads: how long this command takes in this project, and
  // whether it ran past its deadline.
  const emitFinished = (w: WriteContext, ran: GateResult): void => {
    w.emit({
      type: EventType.GateFinished,
      entityType: 'batch',
      entityId: batch.id,
      data: {
        projectId: project.id,
        command: gateCommand,
        exitCode: ran.exitCode,
        durationMs: ran.durationMs,
        aborted: false,
        timedOut: ran.timedOut,
        timeoutMs,
      },
    });
  };
  // Set once the record is written ahead of the slot being freed, so it is written once.
  let recordedEarly = false;
  const logPath = join(
    deps.dataDir,
    'logs',
    'gate',
    `batch-${batch.id}-${String(deps.clock.now().getTime())}.log`,
  );
  const queueBegan = deps.clock.now().getTime();
  let queuedMs: number | null = null;
  let judged: { head: string | null; tree: string | null } | null = null;
  const result = await deps.gate.run({
    // Logged when the process begins: a gate held for load, or waiting for a slot, has not started.
    onStarted: () => {
      // Clamped: a wall clock stepped back must not record a negative wait.
      queuedMs = Math.max(0, deps.clock.now().getTime() - queueBegan);
      deps.logger.info({ batchId: batch.id, command: gateCommand, logPath }, 'gate started');
    },
    project,
    command: gateCommand,
    copyId: copyIdForBatch(deps.state.db, batch.id),
    logPath,
    timeoutMs: () => {
      timeoutMs = gateTimeoutFor(deps.state.db, project.id, gateCommand, deps.limits.gateTimeoutMs);
      return timeoutMs;
    },
    env: deps.sessionEnv(project),
    // The batch spans tasks, so only the project's own hosts and read paths open.
    rules: listPermissionRules(deps.state.db, project.id, null),
    checkouts: allCheckouts(deps.state.db),
    signal,
    beforeStart: async () => {
      if (!(await beforeStart())) return false;
      // What the full check judges is what the checkout holds as the gate starts; a rerun of failing
      // files is not the check, so it leaves the record alone.
      if (command === undefined) {
        const head = await deps.git.head(project.repoPath).catch(() => null);
        judged = {
          head,
          tree:
            head === null ? null : await deps.git.treeOf(project.repoPath, head).catch(() => null),
        };
      }
      return true;
    },
    onWaiting: (ahead) => {
      deps.logger.info(
        { batchId: batch.id, ahead },
        'ship gate is waiting for another gate to finish',
      );
    },
    // A gate that timed out is recorded before its slot is freed: the gate queued behind it reads the
    // raised deadline as it starts, which is before this function's own record below.
    onFinished: (ran) => {
      if (!ran.timedOut || ran.aborted) return;
      deps.state.write((w) => {
        emitFinished(w, ran);
      });
      recordedEarly = true;
    },
    onSpawn: (pid) => {
      recording = (deps.identifyProcess?.(pid) ?? Promise.resolve(null)).then((gatePidStart) => {
        if (gatePidStart !== null)
          deps.state.write((w) => patchBatch(w, batch.id, { gatePid: pid, gatePidStart }));
      });
    },
  });
  await recording.catch(() => undefined);
  deps.logger.info(
    {
      batchId: batch.id,
      exitCode: result.exitCode,
      durationMs: result.durationMs,
      logPath: result.logPath,
      timedOut: result.timedOut,
      aborted: result.aborted,
    },
    'gate finished',
  );
  deps.state.write((w) => {
    patchBatch(w, batch.id, {
      gatePid: null,
      gatePidStart: null,
      ...(result.aborted ? {} : { gateExitCode: result.exitCode, gateLogPath: result.logPath }),
    });
    if (judged !== null && !result.aborted)
      recordShipCheck(w, batch.id, {
        head: judged.head,
        baseTip: null,
        tree: judged.tree,
        durationMs: result.durationMs,
        queuedMs,
        timedOut: result.timedOut,
        phases: phasesOf(result.tail),
        flaky: [],
        quarantined: [],
      });
    if (!result.aborted && !recordedEarly) emitFinished(w, result);
  });
  // Shutdown killed the gate: record nothing; the batch stays SHIPPING and recovery re-runs it.
  if (result.aborted) return null;
  // A host the sandbox blocked is the builder's to allow; the card names it and the gate's tail says so.
  if (result.blockedHosts.length > 0) await takeFoundHostsReading(deps, project.id);
  raiseGateHostCards(deps, {
    projectId: project.id,
    run: BlockedRun.Gate,
    command: gateCommand,
    hosts: result.blockedHosts,
    batchId: batch.id,
  });
  return { ...result, timeoutMs };
}

/** Waits `ms` on the injected clock; a shutdown (the signal) ends the wait early. */
function pause(clock: Clock, ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = clock.setTimeout(done, ms);
    function done(): void {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }
    function onAbort(): void {
      timer.cancel();
      done();
    }
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Logs the push's duration and output, landed or refused, so what git printed is on record. A push
 * GitHub's server fails (`GitNetworkFailure.ServerError`) is pushed again, at most
 * `PUSH_SERVER_RETRIES` more times with a short wait between; the last failure is thrown.
 */
export async function pushBranch(
  deps: ShipPushDeps,
  batch: BatchDto,
  project: ProjectDto,
  branch: string,
  signal: AbortSignal,
): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const run = await deps.git.push(project.repoPath, branch, pushCall(deps, signal));
      deps.logger.info(
        { batchId: batch.id, branch, durationMs: run.durationMs, output: run.output, attempt },
        'git push finished',
      );
      return;
    } catch (error) {
      if (error instanceof GitNetworkError)
        deps.logger.warn(
          {
            batchId: batch.id,
            branch,
            kind: error.kind,
            durationMs: error.durationMs,
            output: error.output,
            attempt,
          },
          'git push failed',
        );
      const retry =
        error instanceof GitNetworkError &&
        error.kind === GitNetworkFailure.ServerError &&
        attempt < PUSH_SERVER_RETRIES &&
        !signal.aborted;
      if (!retry) throw error;
      await pause(deps.clock, deps.limits.pushRetryWaitMs, signal);
    }
  }
}

export function createShipper(deps: ShipperDeps): Shipper {
  const db = deps.state.db;
  const releases = createShipGateReleases();

  function resume(batchId: BatchId, settled?: () => void): void {
    deps.jobs.run(jobKey(getBatch(db, batchId), JobQueue.Ship), async (signal) => {
      try {
        // One operation: the checkout's git dirs are read once for the ship, not once per git call.
        await deps.git.operation(() => shipSteps(batchId, signal));
        // A ship that failed, whichever step failed it, keeps its copy but not the copy's containers.
        await parkFailedCopy(deps, batchId);
      } finally {
        settled?.();
      }
    });
  }

  function fail(batch: BatchDto, outcome: ShipFailure): void {
    // The reason stored is a statement of what happened, never the card's title, which can be a question.
    failWith(
      batch,
      outcome.failure,
      outcome.card.brief?.happened ?? outcome.card.title,
      outcome.card,
    );
  }

  /** SHIPPING → FAILED; `card` is null when the step that refused raised its own. */
  function failWith(
    batch: BatchDto,
    failure: BatchFailure,
    reason: string,
    card: Card | null,
  ): void {
    // A separate copy's landing that may have written the builder's folder fails as interrupted, with
    // its journal kept, whatever else went wrong.
    const copy = getLocalCopy(db, batch.id);
    if (copy !== null && isLivePromoting(copy) && failure !== BatchFailure.InterruptedLanding) {
      const interrupted = copyLandingCards.interruptedLanding(batch, [], batch.baseBranch);
      failure = interrupted.failure;
      card = interrupted.card;
    }
    const moved = deps.state.write((w) => {
      if (getBatch(w.tx, batch.id).state !== BatchState.Shipping) return false;
      settleLeftOutCards(
        w,
        transitionBatch(w, batch.id, { to: BatchState.Failed, patch: { failure }, reason }),
      );
      resetCopyJournal(w, batch.id);
      return true;
    });
    if (!moved) return;
    if (copy !== null) withdrawWaitCards(deps, batch.projectId, batch.id);
    deps.logger.warn({ batchId: batch.id, failure, title: reason }, 'batch not shipped');
    // A later ship of the batch that succeeds makes the card stale.
    if (!card) return;
    // A resolve step's card says first which files it was to resolve and what it tried.
    const attempt = resolveAttempt(db, batch.id);
    raise(
      deps.inbox,
      batch.projectId,
      attempt === null ? card : { ...card, body: `${attempt}\n\n${card.body}` },
    );
    if (attempt !== null)
      deps.state.write((w) => {
        markResolveCarded(w, batch.id);
      });
  }

  /**
   * The base merge before the shipping gate left git's conflict markers in `update.paths`, or an
   * earlier gate's markers are still there: no gate ran and nothing was pushed. The batch's last
   * finished task runs again as a session that resolves them, as a task's own gate would send it
   * (`decisions/2026-11-01-a-session-resolves-the-conflicts-of-the-base-merge.md`): in one write
   * the batch goes SHIPPING → FAILED → OPEN (a fix task reopens it the same way), the task opens
   * again and gets a workstream of one implement step whose next action is `merge`. No card is
   * raised; the session asks the builder (ask_human) only for a resolution that changes what a
   * side does, and the batch ships itself once the task is done and the markers are gone. When no
   * task can take them, one card names the files and why.
   */
  function sendToMerge(batch: BatchDto, update: ConflictedUpdate): void {
    const outcome = deps.state.write((w): { readonly why: string } | 'moved' | 'sent' => {
      if (getBatch(w.tx, batch.id).state !== BatchState.Shipping) return 'moved';
      const [last] = members(w.tx, batch.id)
        .filter((m) => m.state === WorkstreamState.Done)
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
      if (!last) return { why: 'this work has no finished task to send them to' };
      const task = getTask(w.tx, last.taskId);
      if (task.status !== TaskStatus.Done)
        return {
          why: `its last task, "${task.title}", ${task.status === TaskStatus.Cancelled ? 'was closed' : `is ${task.status}`}`,
        };
      const implement = last.steps.filter((s) => s.role === StepRole.Implement).at(-1);
      if (!implement) return { why: `its last task, "${task.title}", ran no implement step` };
      const reason = `conflict markers in ${String(update.paths.length)} file(s) from the merge of the base`;
      transitionBatch(w, batch.id, {
        to: BatchState.Failed,
        patch: { failure: BatchFailure.BaseConflict },
        reason,
      });
      settleLeftOutCards(
        w,
        transitionBatch(w, batch.id, {
          to: BatchState.Open,
          patch: { failure: null },
          reason: 'a session resolves the merge',
        }),
      );
      resetCopyJournal(w, batch.id);
      setTaskStatus(w, task.id, TaskStatus.Open);
      const next = insertPlannedWorkstream(
        w,
        task.id,
        {
          rigor: null,
          overBudget: [],
          steps: [
            {
              role: implement.role,
              personaId: implement.personaId,
              personaName: implement.personaName,
              tools: implement.tools,
              profileId: implement.profileId,
              model: implement.model,
              effort: implement.effort,
              need: implement.need,
              reason: implement.reason,
              overBudget: implement.overBudget,
              pinned: implement.pinned,
              status: StepStatus.Pending,
              attempts: 0,
              startedAt: null,
              sessionFloor: 0,
              result: null,
              earlier: [],
              sentBack: 0,
              setting: null,
              chosenByBuilder: false,
            },
          ],
        },
        batch.id,
      );
      patchWorkstream(w, next.id, null, {
        nextAction: {
          kind: 'merge',
          // A local base is named by its branch alone.
          base: hasLocalBase(w.tx, batch.id) ? batch.baseBranch : `origin/${batch.baseBranch}`,
          paths: [...update.paths],
        },
      });
      return 'sent';
    });
    if (outcome === 'moved') return;
    if (outcome === 'sent') {
      deps.logger.info(
        { batchId: batch.id, files: update.paths },
        'shipping gate found the base merge conflicted; the last task resolves it',
      );
      deps.onWorkQueued();
      return;
    }
    fail(batch, shipCards.baseConflict(batch, update.paths, outcome.why));
  }

  /** One fix task in the batch, beside its `tasks` (`first` gives its landing), with a queued workstream. */
  function insertFixTask(
    w: WriteContext,
    batch: BatchDto,
    first: TaskDto,
    tasks: readonly TaskDto[],
    text: { readonly title: string; readonly description: string; readonly check: ShipCheckName },
  ): TaskId {
    const task = insertTask(
      w,
      batch.projectId,
      {
        title: text.title,
        description: text.description,
        acceptanceCriteria: [gateFixCriterion(text.check)],
        areas: [...new Set(tasks.flatMap((t) => t.areas))],
        landing: first.landing,
      },
      {
        workspaceMode: batch.worktreePath === null ? WorkspaceMode.Shared : WorkspaceMode.Worktree,
        reason: 'works in its batch',
      },
    );
    const plan = planForStart(w.tx, task.id);
    // A copy lands only reviewed work, as a start into one is refused without a review step; the
    // write rolls back and the gate's card is raised instead.
    if (isLocalCopy(w.tx, batch.id) && !plan.steps.some((step) => step.role === StepRole.Review))
      throw new InvalidError(COPY_NEEDS_REVIEW);
    // 10db filed this task and starts it itself: every session of it counts against the daily ceiling.
    insertPlannedWorkstream(w, task.id, plan, batch.id, { selfStarted: true });
    return task.id;
  }

  /**
   * The ship check failed and the batch is the one to fix it (its own change, or files nobody owns):
   * in one write the batch goes SHIPPING → FAILED →
   * OPEN, one fix task joins it with a queued workstream, the fix is counted against the batch's
   * budget under `signature`, and the batch's ship card is withdrawn. The batch ships itself once the
   * fix task is done. When no task can be filed, the gate's card is raised as before.
   */
  async function sendToFix(
    batch: BatchDto,
    steps: readonly GateStepFailure[],
    gate: GateResult,
    signature: string | null,
    check: ShipCheckName,
    note: string | null,
    reran: boolean,
  ): Promise<void> {
    const reasons = new Map<string, string>();
    for (const step of steps) {
      const log = (await readStepLog(step)) ?? '';
      for (const [key, reason] of failureReasons(log))
        if (!reasons.has(key)) reasons.set(key, reason);
    }
    const write = (): { readonly why: string } | 'moved' | { readonly sent: TaskId } =>
      deps.state.write((w) => {
        if (getBatch(w.tx, batch.id).state !== BatchState.Shipping) return 'moved';
        const tasks = members(w.tx, batch.id).map((m) => getTask(w.tx, m.taskId));
        const [first] = tasks;
        if (!first) return { why: 'this work has no task to work beside' };
        const reason = `the ${check} failed; a fix task joins the batch`;
        transitionBatch(w, batch.id, {
          to: BatchState.Failed,
          patch: { failure: BatchFailure.GateFailed },
          reason,
        });
        settleLeftOutCards(
          w,
          transitionBatch(w, batch.id, {
            to: BatchState.Open,
            patch: { failure: null },
            reason: 'a fix task works on the failure',
          }),
        );
        resetCopyJournal(w, batch.id);
        const task = insertFixTask(w, batch, first, tasks, {
          title: gateFixTitle(check, steps, batch.title),
          description: gateFixDescription({
            check,
            note,
            steps,
            reasons,
            gate,
            earlier: tasks
              .filter((t) => t.title.startsWith(GATE_FIX_TITLE_PREFIX))
              .map((t) => ({ title: t.title, status: t.status })),
          }),
          check,
        });
        recordFix(w, batch.id, signature, deps.limits.maxFixAttempts);
        withdrawIn(w, batch.projectId, [shipFailureFoldKey(batch.id)]);
        return { sent: task };
      });
    let outcome: ReturnType<typeof write>;
    try {
      outcome = write();
    } catch (error) {
      // The write rolled back, so the batch is still SHIPPING and the card below fails it.
      if (!(error instanceof InvalidError || error instanceof ConflictError)) throw error;
      outcome = { why: error.message };
    }
    if (outcome === 'moved') return;
    if ('sent' in outcome) {
      deps.logger.info(
        {
          batchId: batch.id,
          taskId: outcome.sent,
          count: readGateFix(db, batch.id, deps.limits.maxFixAttempts).count,
        },
        `ship ${check} failed; a fix task joins the batch`,
      );
      deps.onWorkQueued();
      return;
    }
    deps.logger.warn({ batchId: batch.id, why: outcome.why }, 'no fix task filed for the gate');
    fail(batch, shipCards.gateFailed(batch, gate, note, steps, reran, check));
  }

  /**
   * A shipped or closed batch's worktree goes, in the ship queue, after the state is recorded, so a
   * crash between the two leaves recovery a finished batch to clean up rather than a half-shipped one.
   * A pull-request copy's teardown runs first (`retireCopy`), which raises its own card.
   */
  async function retire(batchId: BatchId, signal: AbortSignal): Promise<void> {
    if (getPullRequestCopy(deps.state.db, batchId) !== null) {
      await retireCopy(deps, batchId, signal);
      return;
    }
    await retireWorktree(deps, batchId).catch((error: unknown) => {
      deps.logger.warn(
        { batchId, err: error instanceof Error ? error.message : String(error) },
        'batch worktree not removed',
      );
    });
  }

  /**
   * After a batch ends, in its project's ship queue: a worktree batch's worktree goes, and a shared
   * batch's checkout is switched back to where the cut found it and its branch settled, which a
   * worktree batch's removal does itself.
   */
  async function afterEnd(
    batchId: BatchId,
    worktreePath: string | null,
    signal: AbortSignal,
  ): Promise<void> {
    deps.state.write((w) => {
      clearShipCheck(w, batchId);
    });
    if (worktreePath !== null) {
      await retire(batchId, signal);
      return;
    }
    // A shared batch has no worktree to retire, but its lanes' compose projects are as finished.
    await removeComposeStacks(deps, getBatch(deps.state.db, batchId));
    // 'busy': the folder is a terminal's, or 10db is stopping; the branch is settled when it is tried again.
    if ((await returnCheckout(deps, batchId, { signal })) === 'busy') return;
    await settleBranch(deps, batchId).catch((error: unknown) => {
      deps.logger.warn(
        { batchId, err: error instanceof Error ? error.message : String(error) },
        'batch branch not settled',
      );
    });
  }

  /**
   * A gate that failed only in tests which passed when their files were rerun: the flakes are a notice
   * on the batch's tasks and one task per test file (`fileFlakyTests`), filed against the batch's
   * newest task. A task that left the Icebox for flaking again is started once this ship's job ends.
   */
  function recordFlakes(batch: BatchDto, tests: readonly FlakyTest[]): void {
    deps.logger.info(
      { batchId: batch.id, tests: tests.map((t) => `${t.file} > ${t.name ?? ''}`) },
      'ship gate failed only in tests that passed when rerun; going on',
    );
    const again = deps.state.write((w) => {
      recordShipCheckFlakes(w, batch.id, [...new Set(tests.map((t) => t.file))]);
      const [newest] = members(w.tx, batch.id).sort((a, b) =>
        a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0,
      );
      return newest ? fileFlakyTests(w, newest.taskId, tests) : [];
    });
    showNotice(deps.state, batch.id, gateNotices.flakyPassed(tests));
    // Queued behind this ship: nothing starts in Your folder while its batch is shipping.
    for (const taskId of again)
      deps.jobs.run(jobKey(batch, JobQueue.Ship), (signal) => {
        if (!signal.aborted) deps.startFlakyFix?.(taskId);
        return Promise.resolve();
      });
  }

  /**
   * Whether a failed gate failed only in tests the batch couldn't have caused: every failing step
   * named failing tests, none of them is in a file the batch changed since its base, and each of the
   * batch's done tasks passed its own last gate. Anything 10db can't read counts as the batch's.
   */
  async function outsideTheBatch(
    batchId: BatchId,
    checkout: string,
    steps: readonly GateStepFailure[],
  ): Promise<boolean> {
    if (steps.length === 0 || steps.some((s) => s.tests.length === 0)) return false;
    const done = members(db, batchId).filter((m) => m.state === WorkstreamState.Done);
    if (done.length === 0) return false;
    const ownGatesPassed = done.every(
      (m) =>
        listEvidence(db, m.id)
          .filter((e) => e.kind === EvidenceKind.Gate)
          .at(-1)?.exitCode === 0,
    );
    if (!ownGatesPassed) return false;
    // The base the branch holds now: a merge before the gate moved it, and its files aren't the batch's.
    const base = getBatch(db, batchId).baseSha;
    if (base === null) return false;
    try {
      const changed = await deps.git.filesChangedBetween(
        checkout,
        base,
        await deps.git.head(checkout),
      );
      return steps.every((s) => s.tests.every((t) => !touchedBy(t.file, changed)));
    } catch (error) {
      deps.logger.warn(
        { batchId, err: error instanceof Error ? error.message : String(error) },
        "batch's changed files not read",
      );
      return false;
    }
  }

  /**
   * Whom a failed ship gate is charged to. In the project's own folder `gateBlame` reads the facts of
   * the failure (`deps.gateFacts`). In a worktree or copy, where other tasks' files arrive only through
   * the base, a crash is read by the same table, since the tests it fails say nothing of who broke
   * them; any other failure outside the batch's change is the base's, and the rest is the batch's own.
   */
  async function shipBlame(
    batch: BatchDto,
    checkout: string,
    steps: readonly GateStepFailure[],
    gate: { readonly tail: string; readonly timedOut: boolean },
    command: string,
    crashRerun: boolean,
  ): Promise<GateBlame> {
    const inFolder = batch.worktreePath === null;
    const crashed = infraLineOf(gate.tail);
    // Without the facts a crash still runs once more before it is charged.
    const crashedAlone = (): GateBlame | null =>
      crashed === null
        ? null
        : crashRerun
          ? { kind: 'own', why: 'the check crashed again' }
          : { kind: 'infra', line: crashed, rerun: 'once' };
    if ((inFolder || crashed !== null) && deps.gateFacts !== undefined) {
      try {
        const own = await ownWorkOfBatch(batch.id, checkout);
        const [first] = own.taskIds;
        if (first === undefined) return { kind: 'own', why: 'the batch has no task' };
        return gateBlame(
          await deps.gateFacts({
            row: { projectId: batch.projectId, taskId: first },
            ownTaskIds: own.taskIds,
            checkout,
            scope: inFolder ? 'folder' : 'copy',
            startHead: own.startHead,
            command,
            tail: gate.tail,
            steps,
            timedOut: gate.timedOut,
            ownFiles: own.files,
            ownShas: own.shas,
            baseChanged: [],
            rerunUsed: crashRerun,
            heldClaims: [],
          }),
        );
      } catch (error) {
        deps.logger.warn(
          { batchId: batch.id, err: error instanceof Error ? error.message : String(error) },
          'ship gate failure not attributed; counting it as the batch’s own',
        );
        return crashedAlone() ?? { kind: 'own', why: 'the facts of the failure could not be read' };
      }
    }
    const alone = crashedAlone();
    if (alone !== null) return alone;
    if (await outsideTheBatch(batch.id, checkout, steps)) return { kind: 'base', paths: [] };
    return { kind: 'own', why: 'the failure is inside the batch’s change' };
  }

  /** What a batch's done tasks changed and committed, which a failed gate's output is read against. */
  async function ownWorkOfBatch(
    batchId: BatchId,
    checkout: string,
  ): Promise<{
    readonly taskIds: TaskId[];
    readonly files: string[];
    readonly shas: string[];
    readonly startHead: string | null;
  }> {
    const head = await deps.git.head(checkout);
    const taskIds: TaskId[] = [];
    const files = new Set<string>();
    const shas: string[] = [];
    let startHead: string | null = null;
    for (const member of members(db, batchId)) {
      taskIds.push(member.taskId);
      const row = getWorkstreamRow(db, member.id);
      startHead ??= row.baseHead;
      const run = await runCommits(
        { db, git: deps.git },
        row,
        checkout,
        row.baseHead ?? head,
        head,
      );
      shas.push(...run.commits);
      for (const file of await filesOfRanges(deps.git, checkout, run.ranges)) files.add(file);
    }
    return { taskIds, files: [...files], shas, startHead };
  }

  /**
   * The one scope the repo's `.10db/pr-scopes.json` at the batch's base gives every file the batch
   * committed, or null. The list is read from the base, which the builder's branch holds, not from
   * commits a lane made. The scope only labels the title, so a git failure here leaves it off rather
   * than failing the ship.
   */
  async function scopeFor(
    batch: BatchDto,
    target: { readonly checkout: string; readonly baseSha: string },
    sha: string,
  ): Promise<string | null> {
    try {
      const [paths, scopes] = await Promise.all([
        deps.git.filesChangedBetween(target.checkout, target.baseSha, sha),
        readPrScopes(deps.git, target.checkout, target.baseSha, deps.logger),
      ]);
      return scopeOf(paths, scopes);
    } catch (error) {
      deps.logger.warn(
        { batchId: batch.id, err: error instanceof Error ? error.message : String(error) },
        'pr scope not read',
      );
      return null;
    }
  }

  /**
   * The `Test-budget:` lines the batch's commits carry, so the body clears CI's unit-test budget
   * when a lane said why it adds more. Merges are left out: their messages are 10db's own. With
   * none, a batch over the budget whose every new test has a value card naming a core area or an
   * escaped bug gets one summing those up, in a project that has the budget check. A git failure
   * leaves them out rather than failing the ship.
   */
  async function testBudgetFor(
    batch: BatchDto,
    target: { readonly checkout: string; readonly baseSha: string },
    sha: string,
  ): Promise<string[]> {
    try {
      const commits = await deps.git.commitMessagesSince(target.checkout, target.baseSha, sha);
      const lines = testBudgetLines(
        commits.filter((commit) => commit.parents.length <= 1).map((commit) => commit.message),
      );
      if (lines.length > 0) return lines;
      const script = await deps.git.fileAt(target.checkout, sha, TEST_BUDGET_SCRIPT, 64 * 1024);
      if (script.kind !== 'file') return [];
      const line = await autoTestBudgetLine(deps.git, target.checkout, target.baseSha, sha);
      return line === null ? [] : [line];
    } catch (error) {
      deps.logger.warn(
        { batchId: batch.id, err: error instanceof Error ? error.message : String(error) },
        'test budget lines not read',
      );
      return [];
    }
  }

  /**
   * Adds the batch's `Test-budget:` lines the open pull request's body lacks, which is how a CI fix
   * or a later push clears the budget check of a pull request opened without them. The body is
   * otherwise left as it is. Best effort: a pull request whose body can't be read or edited is
   * still shipped.
   */
  async function addTestBudgetTo(
    batch: BatchDto,
    target: {
      readonly repo: string;
      readonly url: string;
      readonly baseSha: string;
      readonly checkout: string;
    },
    signal: AbortSignal,
  ): Promise<void> {
    try {
      const call = ghCall(deps, signal);
      const sha = await deps.git.head(target.checkout);
      const lines = await testBudgetFor(batch, target, sha);
      if (lines.length === 0) return;
      const current = await deps.gh.prBody({ repo: target.repo, ref: target.url }, call);
      if (current === null) return;
      const body = bodyWithTestBudget(current, lines);
      if (body === null) return;
      const file = join(deps.dataDir, 'delivery', `${batch.id}-pr-body.md`);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, body);
      await deps.gh.prEditBody({ repo: target.repo, url: target.url, bodyFile: file }, call);
    } catch (error) {
      deps.logger.warn(
        { batchId: batch.id, err: error instanceof Error ? error.message : String(error) },
        'test budget lines not added to the pull request',
      );
    }
  }

  /**
   * The criteria that ask for a measurement of every task in the pull request `batch` ships into, its fixes'
   * included, so a later fix never takes an earlier task's numbers out of the body.
   */
  function measurementsFor(batch: BatchDto): MeasuredCriterion[] {
    return measurementsOfRuns(db, pullRequestRunsOf(batch));
  }

  /** The runs whose work is in the pull request `batch` ships into: its own and its fixes'. */
  function pullRequestRunsOf(batch: BatchDto): WorkstreamId[] {
    const root = getBatch(db, holdRootOf(batch));
    return [root, ...fixesOf(db, root)]
      .flatMap((b) => members(db, b.id))
      .filter((w) => !leftOut(w))
      .map((w) => w.id);
  }

  /**
   * Brings the open pull request's body up to date with the batch's records, so a task that ships into a pull
   * request later joins it: the text between the For you markers (a body whose markers someone removed is left
   * alone there) and the Measurements section. Best effort, like the test budget lines.
   */
  async function addRecordsTo(
    batch: BatchDto,
    target: { readonly repo: string; readonly url: string },
    signal: AbortSignal,
  ): Promise<void> {
    try {
      const hits = watchpointsOfRuns(db, pullRequestRunsOf(batch));
      const section = forYouSection(hits);
      const measured = measurementsFor(batch);
      const call = ghCall(deps, signal);
      const current = await deps.gh.prBody({ repo: target.repo, ref: target.url }, call);
      if (current === null) return;
      const watched = bodyWithForYou(current, section) ?? current;
      const body = bodyWithMeasurements(watched, measured) ?? watched;
      if (body === current) return;
      const file = join(deps.dataDir, 'delivery', `${batch.id}-pr-body.md`);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, body);
      await deps.gh.prEditBody({ repo: target.repo, url: target.url, bodyFile: file }, call);
    } catch (error) {
      deps.logger.warn(
        { batchId: batch.id, err: error instanceof Error ? error.message : String(error) },
        'watchpoints and measurements not updated in the pull request',
      );
    }
  }

  /**
   * The project's title prefix when it sets one; otherwise the type from the tasks whose work shipped
   * (every task when none finished) and the batch's scope.
   */
  async function prefixFor(
    batch: BatchDto,
    project: ProjectDto,
    tasks: readonly { readonly title: string; readonly state: WorkstreamState }[],
    target: { readonly checkout: string; readonly baseSha: string },
    sha: string,
  ): Promise<string> {
    if (project.prTitlePrefix !== null) return project.prTitlePrefix;
    const done = tasks.filter((task) => task.state === WorkstreamState.Done);
    return titlePrefix(done.length > 0 ? done : tasks, await scopeFor(batch, target, sha));
  }

  /**
   * `target` is the batch's repo, branch and base, which step 0 checked are set; `checkout` is where
   * it was built.
   */
  async function createPr(
    batch: BatchDto,
    project: ProjectDto,
    target: {
      readonly repo: string;
      readonly branch: string;
      readonly baseSha: string;
      readonly checkout: string;
    },
    signal: AbortSignal,
  ): Promise<string> {
    const tasks = [];
    const subjects = [];
    const current = members(db, batch.id);
    for (const w of latestPerTask(listWorkstreams(db, { batchId: batch.id }))) {
      const member = current.some((m) => m.id === w.id);
      const task = getTask(db, w.taskId);
      // A retried run whose commits are still reverted has no work in the branch, so the body must
      // not list its task as finished.
      const out = leftOut(w) || (await revertedAway(batch.id, w, target));
      // A task that left the batch may still name it, whether or not its run stayed a member (a
      // superseded attempt stays one until its replacement is cut, and closing a task leaves its failed
      // run in place). A failed run that is still a member ships only through Ship anyway, which puts
      // in the commits it made, so one with none has no work in the pull request either. Its work is
      // in the pull request only if a run of it has commits on the branch.
      const left =
        !member ||
        w.state === WorkstreamState.Failed ||
        superseded(db, w) ||
        w.state === WorkstreamState.Cancelled ||
        task.status === TaskStatus.Cancelled;
      // Read once for a run that did not finish or left the batch: both the title and the body need it.
      const hasCommits =
        !out &&
        (left || w.state !== WorkstreamState.Done) &&
        (await commitsOf(batch.id, w, target.checkout, target.branch)).length > 0;
      const noWork = out || (left && !hasCommits);
      subjects.push({ title: w.taskTitle, state: w.state, noWork });
      if (member)
        tasks.push({
          title: w.taskTitle,
          description: task.description,
          acceptanceCriteria: task.acceptanceCriteria,
          state: w.state,
          leftOut: out,
          commitsIn: hasCommits,
        });
    }
    const sha = await deps.git.head(target.checkout);
    const file = join(deps.dataDir, 'delivery', `${batch.id}-pr-body.md`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(
      file,
      prBody({
        batch,
        tasks,
        gate: {
          command: project.gateCommand,
          precheck: shipCheck(project)?.kind === 'precheck' ? project.precheckCommand : null,
        },
        ci: { repo: target.repo, sha },
        template: await readPrTemplate(deps.git, target.checkout, sha, deps.logger),
        testBudget: await testBudgetFor(batch, target, sha),
        watchpoints: watchpointsOfRuns(db, pullRequestRunsOf(batch)),
        measurements: measurementsFor(batch),
      }),
    );
    const prUrl = await deps.gh.prCreate(
      {
        repo: target.repo,
        base: batch.baseBranch,
        head: target.branch,
        title: prTitle(
          await prefixFor(
            batch,
            project,
            tasks.filter((t) => !t.leftOut),
            target,
            sha,
          ),
          prSubject(batch.title, subjects),
        ),
        bodyFile: file,
      },
      ghCall(deps, signal),
    );
    deps.logger.info(
      {
        batchId: batch.id,
        repo: target.repo,
        baseBranch: batch.baseBranch,
        branch: target.branch,
        prUrl,
      },
      'gh pr create finished',
    );
    return prUrl;
  }

  /**
   * Shows on the batch's tasks why its pull request waits for the builder, or clears that with null once
   * it is set to merge (or merged). The cards an earlier build raised for it close too: the batch's
   * refusal card and its pre-check-only card always, and the project's auto-merge-is-off card once a
   * pull request was set to merge, which shows the setting is on.
   */
  function tellMerge(batch: BatchDto, notice: Notice | null): void {
    if (notice === null) hideNotices(deps.state, batch.id, [NOTICE_KEY.merge]);
    else showNotice(deps.state, batch.id, notice);
    withdraw(deps.state, deps.inbox, batch.projectId, [
      autoMergeRefusedKey(batch.id),
      preCheckOnlyKey(batch.id),
      ...(notice === null ? [autoMergeOffKey(batch.projectId)] : []),
    ]);
  }

  /**
   * Queues the ownership test's shadow questions for a root batch's pull request, in a job of their own: the ship
   * never waits for them, and nothing they answer is read to arm, hold or move it. The range is resolved here and
   * read from the project's repository, since the shipped worktree may be gone when the job runs.
   */
  function shadowOwnership(
    batch: BatchDto,
    repo: string,
    head: string | null,
    guardrailHits: number | null,
  ): void {
    const judge = deps.judge;
    if (judge === undefined || head === null) return;
    deps.jobs.run(`ownership-shadow:${batch.id}`, async (signal) => {
      const root = getBatch(db, holdRootOf(batch));
      const base = await pullRequestBase(deps.git, repo, root, head);
      if (base === null) return;
      await askOwnershipShadow(
        { judge, git: deps.git, state: deps.state, logger: deps.logger },
        { root, repo, base, head, guardrailHits },
        signal,
      );
    });
  }

  /**
   * Reads whether the root's pull request is held for the builder at `head`: the path list over the
   * pull request's whole change, never the shipping batch's own range. No judge answer is read.
   */
  function readHold(
    batch: BatchDto,
    checkout: string,
    head: string | null,
  ): Promise<GuardrailReading> {
    return readGuardrailHold(
      { git: deps.git, db },
      { checkout, root: getBatch(db, holdRootOf(batch)), head },
    );
  }

  /**
   * What a read of a held pull request leaves behind: the card for the diff held now when it holds, and
   * no card of an earlier diff when it does not.
   */
  function showHold(batch: BatchDto, prUrl: string, reading: GuardrailReading): void {
    const root = getBatch(db, holdRootOf(batch));
    if (reading.action === 'hold') raiseGuardrailHold(deps, root, prUrl, reading);
    else withdraw(deps.state, deps.inbox, root.projectId, [guardrailHoldCardKey(root.id)]);
  }

  /**
   * Whether anything keeps the root's pull request from being armed or merged until the builder answers: the
   * guardrail list over its whole change, or a watchpoint set to Hold that a task of it hit and no Merge released.
   * The one place the two meet; every site that arms, merges or pushes to a pull request reads it, and none
   * reads either hold alone to decide. The watchpoint hold is derived from stored readings and answered cards, so
   * a ship, a catch-up, a retry or a restart reads the same answer.
   */
  async function heldForBuilder(
    batch: BatchDto,
    checkout: string,
    head: string | null,
  ): Promise<{
    guardrail: GuardrailReading;
    watchpoints: ReturnType<typeof watchpointHoldOf>;
    held: boolean;
  }> {
    const guardrail = await readHold(batch, checkout, head);
    const watchpoints = watchpointHoldOf(db, getBatch(db, holdRootOf(batch)));
    return { guardrail, watchpoints, held: guardrail.action === 'hold' || watchpoints.held };
  }

  /**
   * Gives every task waiting on a watchpoint hold its open Look card with the pull request's URL, and takes the
   * card from a task that no longer waits: held always means a card is open, a restart included.
   */
  function ensureHeldCard(batch: BatchDto, prUrl: string | null): void {
    const root = getBatch(db, holdRootOf(batch));
    deps.state.write((w) => {
      ensureHeldCards(w, root, prUrl);
    });
  }

  /**
   * Turns auto-merge off before a push to a pull request that is held, every time and whatever this run
   * remembers of arming it: a restart forgets that, and a push onto an armed pull request could merge a
   * diff the builder has not seen. GitHub refusing stops the push.
   */
  async function disarmBeforePush(
    batch: BatchDto,
    repo: string,
    prUrl: string,
    signal: AbortSignal,
  ): Promise<void> {
    await deps.gh.prDisableAutoMerge({ repo, url: prUrl }, ghCall(deps, signal));
    autoMergeArmed.delete(batch.id);
    autoMergeArmed.delete(holdRootOf(batch));
  }

  /**
   * The head GitHub has for the pull request, fetched when this checkout lacks it; the branch's own tip
   * when GitHub names none. `open` is false for a pull request that merged or closed meanwhile.
   */
  async function pullRequestHeadOf(
    batch: BatchDto,
    repo: string,
    prUrl: string,
    checkout: string,
    signal: AbortSignal,
  ): Promise<{ readonly head: string | null; readonly open: boolean }> {
    const status = await deps.gh.prStatus({ repo, ref: prUrl }, ghCall(deps, signal));
    const head =
      status?.headSha ??
      (batch.branch === null ? null : await deps.git.branchTip(checkout, batch.branch));
    if (head !== null && !(await deps.git.hasCommit(checkout, head)))
      await deps.git.fetchCommit(checkout, head, networkCall(deps, signal));
    return { head, open: status?.state === PrState.Open };
  }

  /**
   * The builder answered Merge: reads the root's pull request at its head now and, when the approval
   * covers that diff, turns auto-merge on as the ship would have (merging at once where it is
   * unavailable). A head that moved holds again, with a card for the new diff.
   */
  function armApproved(rootId: BatchId, prUrl: string): void {
    const root = getBatch(db, rootId);
    const project = getProject(db, root.projectId);
    deps.jobs.run(jobKey(root, JobQueue.Ship), async (signal) => {
      // A function, so the check in the catch below is not narrowed away by this one.
      const stopped = (): boolean => signal.aborted;
      const now = getBatch(db, rootId);
      const { repo } = now;
      if (stopped() || repo === null) return;
      try {
        const { head, open } = await pullRequestHeadOf(now, repo, prUrl, project.repoPath, signal);
        if (!open) return;
        const { guardrail, held } = await heldForBuilder(now, project.repoPath, head);
        showHold(now, prUrl, guardrail);
        ensureHeldCard(now, prUrl);
        if (held) return;
        await turnOnAutoMerge(now, repo, prUrl, signal, shipCheck(project)?.kind === 'precheck');
      } catch (error) {
        if (stopped()) return;
        deps.logger.warn(
          { batchId: rootId, prUrl, err: detailOf(error) },
          'approved pull request not armed',
        );
        tellMerge(now, mergeNotices.refused(prUrl, error));
      }
    });
  }

  /**
   * Has GitHub merge the batch's pull request by itself once its required checks pass, when the
   * batch asked for that. The pull request is open either way, so a repository that doesn't allow
   * auto-merge, or a refusal from GitHub, is a notice on the batch's tasks and the pull request waits for
   * the builder (no Inbox card: it asks nothing, and the tasks' cards say what they wait for); only a
   * shutdown stops the ship.
   */
  async function turnOnAutoMerge(
    batch: BatchDto,
    repo: string,
    prUrl: string,
    signal: AbortSignal,
    precheckOnly: boolean,
    rearm = false,
  ): Promise<void> {
    const call = ghCall(deps, signal);
    try {
      if (!(await deps.gh.repoAllowsAutoMerge(repo, call))) {
        deps.logger.info(
          { batchId: batch.id, repo, prUrl },
          'repository does not allow auto-merge',
        );
        autoMergeArmed.delete(batch.id);
        tellMerge(batch, mergeNotices.notAllowed(repo, prUrl));
        return;
      }
      await deps.gh.prAutoMerge({ repo, url: prUrl }, call);
      autoMergeArmed.add(batch.id);
      tellMerge(batch, null);
      deps.logger.info({ batchId: batch.id, repo, prUrl }, 'auto-merge turned on');
    } catch (error) {
      if (signal.aborted) throw error;
      if (nothingToWaitFor(error)) {
        autoMergeArmed.delete(batch.id);
        if (precheckOnly) await mergeIfRequiredChecksPassed(batch, repo, prUrl, signal);
        else await mergeNow(batch, repo, prUrl, signal);
        return;
      }
      if (rearm) {
        // A fix batch re-arms a pull request whose auto-merge is probably on already, and gh's answer
        // to that is not known (~/Agents/notes/10db/research/spike-15-gh-ci-checks.md): any error
        // counts as armed, never as the refused card.
        deps.logger.info(
          { batchId: batch.id, prUrl, err: error instanceof Error ? error.message : String(error) },
          'auto-merge answered an error on a re-arm; treated as armed',
        );
        tellMerge(batch, null);
        return;
      }
      autoMergeArmed.delete(batch.id);
      deps.logger.warn(
        { batchId: batch.id, prUrl, err: error instanceof Error ? error.message : String(error) },
        'auto-merge not turned on',
      );
      tellMerge(batch, mergeNotices.refused(prUrl, error));
    }
  }

  /**
   * GitHub said the pull request has nothing to wait for, and only the pre-check ran on the Mac, so
   * merging on that answer alone could land work nothing but the pre-check checked. It says the same
   * when the base has no required checks and when they already passed on this head, so read them:
   * passing merges at once; none leaves the pull request open with a notice; anything else (pending,
   * cancelled, failing, a read that failed) merges nothing and raises nothing, and the pull request watch takes over.
   */
  async function mergeIfRequiredChecksPassed(
    batch: BatchDto,
    repo: string,
    prUrl: string,
    signal: AbortSignal,
  ): Promise<void> {
    let required: RequiredChecks;
    let head: string;
    try {
      // The head is read before the checks, so the merge never lands a commit the checks did not see.
      head = await openHeadOf(batch, repo, prUrl, signal);
      required = await deps.gh.prRequiredChecks({ repo, url: prUrl }, ghCall(deps, signal));
    } catch (error) {
      if (signal.aborted) throw error;
      deps.logger.warn(
        { batchId: batch.id, prUrl, err: error instanceof Error ? error.message : String(error) },
        'required checks not read; pull request not merged at once',
      );
      return;
    }
    deps.logger.info(
      { batchId: batch.id, prUrl, required: required.state },
      'only the pre-check ran; required checks read',
    );
    switch (required.state) {
      case 'passing':
        await mergeNow(batch, repo, prUrl, signal, head);
        return;
      case 'none':
        tellMerge(batch, mergeNotices.preCheckOnly(batch, prUrl));
        return;
      case 'pending':
      case 'cancelled':
      case 'failing':
        return;
    }
  }

  /**
   * The commit the open pull request's branch is at on GitHub, for a merge to pin; the batch's own
   * branch tip when GitHub names none.
   */
  async function openHeadOf(
    batch: BatchDto,
    repo: string,
    prUrl: string,
    signal: AbortSignal,
  ): Promise<string> {
    const status = await deps.gh.prStatus({ repo, ref: prUrl }, ghCall(deps, signal));
    if (status?.state !== PrState.Open)
      throw new GhError(GhFailure.Failed, `${prUrl} is not open, so it is not merged`);
    const head =
      status.headSha ??
      (batch.branch === null
        ? null
        : await deps.git.branchTip(getProject(db, batch.projectId).repoPath, batch.branch));
    if (head === null)
      throw new GhError(
        GhFailure.Failed,
        `GitHub named no head commit for ${prUrl}, so there is nothing to pin a merge to`,
      );
    return head;
  }

  /**
   * GitHub said the pull request has nothing to wait for (its base has no required checks), so
   * auto-merge has no use: squash-merge it now, as auto-merge would have. The pull request watch
   * reads the merge next, which is what puts its tasks in Done. A refusal is a notice on its tasks.
   * The merge is pinned to `checkedHead`, the commit whose checks were read (read here when the
   * caller read none), so GitHub refuses it if the branch moved since. That refusal is no failure:
   * the next round reads the new head and decides again.
   */
  async function mergeNow(
    batch: BatchDto,
    repo: string,
    prUrl: string,
    signal: AbortSignal,
    checkedHead?: string,
  ): Promise<void> {
    try {
      const headSha = checkedHead ?? (await openHeadOf(batch, repo, prUrl, signal));
      await deps.gh.prMerge({ repo, url: prUrl, headSha }, ghCall(deps, signal));
      tellMerge(batch, null);
      deps.logger.info({ batchId: batch.id, repo, prUrl, headSha }, 'pull request merged at once');
    } catch (error) {
      if (signal.aborted) throw error;
      if (refusedForMovedHead(error)) {
        deps.logger.info(
          { batchId: batch.id, prUrl },
          'pull request moved before it merged; the next round reads its new head',
        );
        return;
      }
      deps.logger.warn(
        { batchId: batch.id, prUrl, err: error instanceof Error ? error.message : String(error) },
        'pull request not merged at once',
      );
      tellMerge(batch, mergeNotices.mergeRefused(batch, prUrl, error));
    }
  }

  /**
   * The check before a ship (the gate, or the pre-check in its place) on the batch's copy, in the batch's
   * gate slot, with the base brought in first. Resolves true when it passed; false when it stopped, or a
   * failure was recorded, or the batch was sent to merge. `afterBase` runs once the base update is done
   * and before the gate starts; false stops the gate, and the caller says why.
   */
  async function runShipCheck(
    batch: BatchDto,
    project: ProjectDto,
    checkout: string,
    check: LocalCheck,
    signal: AbortSignal,
    afterBase?: (update: BaseUpdate) => Promise<boolean>,
  ): Promise<boolean> {
    const batchId = batch.id;
    // A function, so a check after an await is not narrowed away by the one before it.
    const stopped = (): boolean => signal.aborted;
    const name: ShipCheckName = check.kind === 'precheck' ? 'pre-check' : 'gate';
    // A notice from an earlier ship attempt's rerun says nothing of this one's gate.
    hideNotices(deps.state, batchId, [NOTICE_KEY.gateRerun, NOTICE_KEY.gateFlaky]);
    // Once the gate holds its slot and no other gate of the batch runs, so no other gate's
    // merge changes the tree under it.
    const gateOnce = async (): Promise<{
      gate: ShipGateResult;
      note: string | null;
      /** When the gate got to start, after any wait for a slot or for the Mac to calm down. */
      startedAt: Date;
    } | null> => {
      const before: { update: BaseUpdate | null; startedAt: Date } = {
        update: null,
        startedAt: deps.clock.now(),
      };
      const gate = await deps.baseUpdates.gate(batchId, signal, () =>
        runGate(deps, batch, projectAtCheckout(project, checkout), signal, async () => {
          before.startedAt = deps.clock.now();
          // The batch's last task is the session to send when the base's conflicts need one.
          const update = await deps.baseUpdates.beforeGate(batchId, signal, {
            inSession: true,
            raisesUncarried: true,
          });
          before.update = update;
          // Markers in the branch fail any gate, and the stale branch isn't what would merge. A
          // broken install fails every tool of the gate, whatever the batch's code is. A lost
          // custom migration fails none of them, which is why it stops the gate here. A separate
          // copy never gates without the base, since only what the base holds can land.
          if (
            update.kind === 'aborted' ||
            update.kind === 'conflicted' ||
            update.kind === 'install_broken' ||
            update.kind === 'uncarried' ||
            (afterBase !== undefined && update.kind === 'not_merged')
          )
            return false;
          return afterBase === undefined || (await afterBase(update));
        }),
      );
      if (gate === null) {
        if (before.update?.kind === 'not_merged' && afterBase !== undefined && !stopped())
          fail(
            batch,
            shipCards.baseConflict(batch, before.update.held?.paths ?? [], before.update.note),
          );
        if (before.update?.kind === 'conflicted' && !stopped()) sendToMerge(batch, before.update);
        if (before.update?.kind === 'install_broken' && !stopped())
          fail(
            batch,
            shipCards.installBroken(
              batch,
              before.update.note,
              before.update.noPnpm === true,
              before.update.noNode === true,
            ),
          );
        if (before.update?.kind === 'uncarried' && !stopped())
          fail(batch, shipCards.migrationsLost(batch, before.update));
        return null;
      }
      return {
        // Read while the step logs are this run's: everything after reads a crash from the output.
        gate:
          gate.exitCode === 0 || gate.timedOut
            ? gate
            : { ...gate, tail: await withLoggedCrash(checkout, gate.tail) },
        note: gateNote(before.update ?? { kind: 'up_to_date', note: null }),
        startedAt: before.startedAt,
      };
    };
    // A failed gate's card says so when the Mac was overloaded at any time while the gate ran.
    const cardNote = (run: { note: string | null; startedAt: Date }): string | null => {
      const load = deps.load?.overloadedSince(run.startedAt);
      if (!load) return run.note;
      return run.note === null ? overloadNote(load) : `${run.note}\n\n${overloadNote(load)}`;
    };
    const first = await gateOnce();
    if (first === null) return false;
    if (first.gate.timedOut) {
      fail(
        batch,
        shipCards.gateTimedOut(
          batch,
          first.gate.timeoutMs,
          first.gate.logPath,
          cardNote(first),
          name,
        ),
      );
      return false;
    }
    // A check that failed only in tests is run again on just the failing files, once, before any
    // card. A pass lets the batch ship with the flakes on record; a fail is the failure it was.
    let flakesPassed = false;
    // Under the project's flake policy, a check red only in test files every member allows set aside
    // passes with no rerun: a file one member's task fixes is out of the set for the whole batch.
    let setAside: string[] = [];
    if (first.gate.exitCode !== 0) {
      const failing = await failedTestsOf(checkout, first.gate.tail);
      if (failing !== null) {
        // The files the batch changed since its base are never set aside; unreadable means all of them.
        const base = getBatch(db, batchId).baseSha;
        const changed =
          base === null
            ? null
            : await deps.git
                .filesChangedBetween(checkout, base, await deps.git.head(checkout))
                .catch(() => null);
        const sets = members(db, batchId).map((m) =>
          quarantinedFiles(db, project, getWorkstreamRow(db, m.id), changed),
        );
        const common = sets.reduce<ReadonlySet<string>>(
          (a, b) => new Set([...a].filter((f) => b.has(f))),
          sets[0] ?? new Set(),
        );
        if (passesUnderQuarantine(failing, common)) {
          setAside = [...new Set(failing.map((t) => t.file))];
          flakesPassed = true;
          deps.state.write((w) => {
            recordShipCheckQuarantined(w, batchId, setAside);
          });
          showNotice(deps.state, batchId, gateNotices.quarantinedPassed(setAside));
        }
      }
    }
    if (first.gate.exitCode !== 0 && !flakesPassed) {
      const flaky = await rerunFlaky({
        checkout,
        output: first.gate.tail,
        run: async (rerun) =>
          deps.baseUpdates.gate(batchId, signal, () =>
            runGate(
              deps,
              batch,
              projectAtCheckout(project, checkout),
              signal,
              () => Promise.resolve(true),
              rerun,
            ),
          ),
      });
      if (flaky.kind === 'stopped') return false;
      if (flaky.kind === 'flaky') {
        flakesPassed = true;
        recordFlakes(batch, flaky.tests);
      }
    }
    if (first.gate.exitCode !== 0 && !flakesPassed) {
      // A separate copy gates before its landing writes the folder, so reopening it for a fix task
      // loses nothing. A pass's batch never gates here: ship, `checkBatch` and recovery all pass it by,
      // and its close gates the pass's tip itself, where a failure in the pass's pages starts their fix
      // (`pass/close.ts`). Were one to reach here, a fix task in its batch could never ship it, so the
      // card stays its guard.
      type Run = NonNullable<Awaited<ReturnType<typeof gateOnce>>>;
      // What a failed run leads to: one more run, a fix task in the batch, or the card.
      const decide = async (
        run: Run,
        steps: readonly GateStepFailure[],
        reran: boolean,
        crashRerun: boolean,
      ): Promise<boolean> => {
        const blame = await shipBlame(batch, checkout, steps, run.gate, check.command, crashRerun);
        const signature = failureSignature(steps, run.gate.tail);
        const action = gateFailureAction({
          blame: blame.kind,
          reran,
          signature,
          fix: readGateFix(db, batchId, deps.limits.maxFixAttempts),
        });
        if (batch.passId != null && (action.kind === 'fix' || action.kind === 'out_of_moves')) {
          fail(batch, shipCards.gateFailed(batch, run.gate, cardNote(run), steps, reran, name));
          return false;
        }
        // The gate runs once more after a hold or a crash, and the table is read afresh. A crash's
        // rerun is not the base's: a crash followed by a failure outside the batch still gets the
        // base's own rerun.
        const runAgain = async (reranNow: boolean, crashRerunNow: boolean): Promise<boolean> => {
          const next = await gateOnce();
          if (next === null) return false;
          if (next.gate.timedOut) {
            fail(
              batch,
              shipCards.gateTimedOut(
                batch,
                next.gate.timeoutMs,
                next.gate.logPath,
                cardNote(next),
                name,
              ),
            );
            return false;
          }
          if (next.gate.exitCode === 0) return true;
          return decide(
            next,
            await readGateFailures(checkout, next.gate.tail),
            reranNow,
            crashRerunNow,
          );
        };
        switch (action.kind) {
          case 'hold': {
            if (blame.kind !== 'foreign') return false;
            showNotice(
              deps.state,
              batchId,
              gateNotices.heldOnFiles(blame.owner.title, blame.paths),
            );
            deps.logger.info(
              { batchId, paths: blame.paths, on: blame.owner.workstreamId },
              'ship gate failed only on another task’s files; waiting for it to settle them',
            );
            // Reread until no run is left that can settle the files, as a lane's gate does.
            const settled = await releases.hold(batch, signal, async (held) => {
              for (;;) {
                if (!(await waitFor(deps.clock, GATE_FILES_POLL_MS, held))) return false;
                const now = await shipBlame(
                  batch,
                  checkout,
                  steps,
                  run.gate,
                  check.command,
                  crashRerun,
                );
                if (now.kind !== 'foreign') return true;
              }
            });
            return settled ? runAgain(reran, crashRerun) : false;
          }
          case 'infra_rerun': {
            if (blame.kind !== 'infra') return false;
            const timed = blame.rerun === 'timed';
            showNotice(
              deps.state,
              batchId,
              gateNotices.crashed(blame.line.label, timed ? INFRA_RERUN_MS / 60_000 : null),
            );
            if (timed)
              deps.crashes?.crashed({
                projectId: batch.projectId,
                key: batchId,
                line: `Batch "${batch.title}": ${blame.line.label}`,
                label: blame.line.label,
                peers: blame.peers,
              });
            if (
              timed &&
              !(await releases.hold(batch, signal, (held) =>
                waitFor(deps.clock, INFRA_RERUN_MS, held),
              ))
            )
              return false;
            return runAgain(reran, true);
          }
          case 'rerun': {
            // Every failing test is one the batch couldn't have caused: one more run, by itself,
            // before anything else.
            deps.logger.info(
              { batchId, tests: steps.flatMap((s) => s.tests).length },
              'ship gate failed only in tests the batch did not change; running it again',
            );
            const second = await gateOnce();
            if (second === null) return false;
            if (second.gate.timedOut) {
              fail(
                batch,
                shipCards.gateTimedOut(
                  batch,
                  second.gate.timeoutMs,
                  second.gate.logPath,
                  cardNote(second),
                  name,
                ),
              );
              return false;
            }
            if (second.gate.exitCode === 0) {
              showNotice(deps.state, batchId, gateNotices.rerunPassed(steps));
              return true;
            }
            return decide(
              second,
              await readGateFailures(checkout, second.gate.tail),
              true,
              crashRerun,
            );
          }
          case 'fix':
            await sendToFix(batch, steps, run.gate, signature, name, cardNote(run), reran);
            return false;
          case 'out_of_moves':
            fail(
              batch,
              shipCards.outOfMoves(
                batch,
                action.reason,
                steps,
                readGateFix(db, batchId, deps.limits.maxFixAttempts),
                cardNote(run),
                name,
                deps.limits.maxFixAttempts,
              ),
            );
            return false;
        }
      };
      return decide(first, await readGateFailures(checkout, first.gate.tail), false, false);
    }
    return true;
  }

  /**
   * Batch delivery spec §6, steps 0–5, in the batch's worktree when it has one (made whole first) and
   * in the project's checkout otherwise; the push always runs in the project's checkout, whose pin
   * holds the origin the builder trusted. Each step is safe to repeat, so a restart runs them all again.
   */
  async function shipSteps(batchId: BatchId, signal: AbortSignal): Promise<void> {
    const batch = getBatch(db, batchId);
    // A function, so the check in the catch below is not narrowed away by this one.
    const stopped = (): boolean => signal.aborted;
    // Queued before shutdown: leave it SHIPPING for recovery.
    if (stopped() || batch.state !== BatchState.Shipping) return;
    const project = getProject(db, batch.projectId);
    const { branch, baseSha, repo, worktreePath } = batch;
    const checkout = worktreePath ?? project.repoPath;
    let step = 'making the worktree whole';
    try {
      // A worktree that is missing, half made or switched away is made whole from the branch first.
      if (worktreePath !== null) {
        const whole = await ensureWorktreeWhole(deps, batch, signal);
        if (stopped()) return;
        if (whole === 'refused') {
          failWith(batch, BatchFailure.WrongBranch, 'its worktree could not be made whole', null);
          return;
        }
        // Containers an earlier failed check had stopped are up again before this one runs.
        await wakeCopyStack(deps, { kind: 'batch', batchId }, signal);
        if (stopped()) return;
      }
      // A separate copy has no origin: its landing owns the branch check and every step after it.
      if (isLocalCopy(db, batchId)) {
        step = 'landing in your folder';
        await landing.land(batchId, signal);
        return;
      }
      // 0. The branch and a clean checkout.
      step = 'checking the branch';
      const current = await deps.git.currentBranch(checkout);
      if (branch === null || baseSha === null || repo === null || current !== branch) {
        fail(batch, {
          failure: BatchFailure.WrongBranch,
          card: wrongBranchCard(batch, current, checkout, 'not_shipped'),
        });
        return;
      }
      // Before anything can close the batch and remove its worktree: uncommitted work is never
      // thrown away. The batch's own copy sets it aside under the kept folder and ships what its runs
      // committed; Your folder, or a copy whose files can't be set aside, fails here with its card.
      const dirty = await deps.git.changedPaths(checkout);
      const aside: CopySetAside | null =
        dirty.length === 0
          ? null
          : worktreePath === null
            ? { cleared: false, dirty, reverted: false }
            : await setAsideCopyEdits(deps, batch, worktreePath, dirty);
      if (aside !== null && !aside.cleared) {
        fail(batch, shipCards.dirtyCheckout(batch, aside.dirty, worktreePath ?? undefined, aside));
        return;
      }
      // 0b. A CI fix batch pushes to a pull request that already exists, so it reads the pull request
      // first: one that merged or closed meanwhile, or a fix that wrote nothing, ends the batch with
      // nothing pushed.
      let fixPr: PullRequest | null = null;
      const resolve = readConflictResolve(db, batchId);
      if (batch.ciFixHead !== null) {
        step = 'gh pr view';
        const status = await deps.gh.prStatus({ repo, ref: branch }, ghCall(deps, signal));
        if (status === null)
          throw new Error(`GitHub has no pull request for ${branch} to push the fix to`);
        // In the merge queue: a push would take it out. Read here, not trusted from the watch's read.
        step = 'checking the merge queue';
        const queued =
          status.state === PrState.Open &&
          (await deps.gh.prInMergeQueue({ repo, url: status.url }, ghCall(deps, signal)));
        step = 'checking the fix for commits';
        // A resolve step's work is the merge itself, which is no commit of its own: it wrote nothing
        // only when no run of it finished or the branch still stands at the head it was made for.
        const wrote = async (head: string): Promise<boolean> =>
          resolve === null
            ? (await deps.git.ownCommitsSince(checkout, head, `refs/heads/${branch}`)).length > 0
            : members(db, batchId).some((m) => m.state === WorkstreamState.Done) &&
              (await deps.git.branchTip(checkout, branch)) !== head;
        const empty = status.state === PrState.Open && !queued && !(await wrote(batch.ciFixHead));
        if (status.state !== PrState.Open || queued || empty) {
          let reason = `its pull request is ${status.state.toLowerCase()}`;
          if (queued)
            reason = 'its pull request is in the merge queue, where a push would remove it';
          else if (status.state === PrState.Open) reason = 'the fix made no commits of its own';
          deps.state.write((w) => transitionBatch(w, batchId, { to: BatchState.Closed, reason }));
          deps.logger.info({ batchId, reason, prUrl: status.url }, 'fix batch closed');
          await afterEnd(batchId, worktreePath, signal);
          return;
        }
        fixPr = {
          url: status.url,
          state: status.state,
          isDraft: status.isDraft,
          baseRef: status.baseRef,
        };
      }
      // 1. Nothing beyond the base: nothing to push. (A fix batch's own commits were counted above.)
      if (
        batch.ciFixHead === null &&
        (await deps.git.commitsSince(checkout, baseSha, `refs/heads/${branch}`)).length === 0
      ) {
        const reason = 'no commits beyond the base';
        deps.state.write((w) => transitionBatch(w, batchId, { to: BatchState.Closed, reason }));
        deps.logger.info({ batchId, reason }, 'batch closed');
        await afterEnd(batchId, worktreePath, signal);
        return;
      }
      // 2. The gate, or the pre-check in its place when the project sets one, on the branch as it
      // will be pushed: a worktree batch's with its base as origin has it now merged in, so it tests
      // what the pull request would merge. A project with no gate was checked by the builder, task by
      // task, as it was, so neither runs.
      const check = shipCheck(project);
      if (check !== null) {
        const name: ShipCheckName = check.kind === 'precheck' ? 'pre-check' : 'gate';
        step = `the ${name}`;
        // A resolve step is never pushed without its base: the push would resolve nothing.
        const needsBase = resolve === null ? undefined : () => Promise.resolve(true);
        if (!(await runShipCheck(batch, project, checkout, check, signal, needsBase))) return;
      } else if (resolve !== null) {
        // No gate brings the base in here, and a resolve step is never pushed without it, nor with
        // the markers its session left.
        step = 'merging the base';
        const brought = await deps.baseUpdates.gate(batchId, signal, () =>
          deps.baseUpdates.beforeGate(batchId, signal, { inSession: true, raisesUncarried: true }),
        );
        if (brought === null || brought.kind === 'aborted') return;
        if (brought.kind === 'conflicted') {
          sendToMerge(batch, brought);
          return;
        }
        if (brought.kind === 'uncarried') {
          fail(batch, shipCards.migrationsLost(batch, brought));
          return;
        }
        if (brought.kind === 'install_broken') {
          fail(
            batch,
            shipCards.installBroken(
              batch,
              brought.note,
              brought.noPnpm === true,
              brought.noNode === true,
            ),
          );
          return;
        }
        if (brought.kind === 'not_merged') {
          fail(batch, shipCards.baseConflict(batch, brought.held?.paths ?? [], brought.note));
          return;
        }
      } else {
        // No gate brings the base in here, but a lane's launch may have, and lost a migration.
        const standing = await deps.baseUpdates.beforeGate(batchId, signal, {
          standingOnly: true,
        });
        if (standing.kind === 'aborted') return;
        if (standing.kind === 'uncarried') {
          fail(batch, shipCards.migrationsLost(batch, standing));
          return;
        }
      }
      // Any PR for the branch, in any state, read before the push: a push never creates one, and a
      // pull request that exists may be armed already, which a held one must not be when it is pushed to.
      step = 'gh pr view';
      const existing = fixPr ?? (await deps.gh.prView({ repo, ref: branch }, ghCall(deps, signal)));
      // Whether the pull request's whole change touches a guardrail path, read for the head about to go.
      step = 'reading the pull request for guardrail changes';
      const head = await deps.git.branchTip(checkout, branch);
      const { guardrail: hold, held } = await heldForBuilder(batch, checkout, head);
      if (held && existing?.state === PrState.Open) {
        step = 'gh pr merge --disable-auto';
        await disarmBeforePush(batch, repo, existing.url, signal);
      }
      // 3. Push, never forced.
      step = 'git push';
      await pushBranch(deps, batch, project, branch, signal);
      // 4. Create a PR only when there is none.
      step = 'gh pr create';
      // The base the branch holds now: a merge before the gate moved it.
      const base = getBatch(db, batchId).baseSha ?? baseSha;
      const prUrl =
        existing?.url ??
        (await createPr(batch, project, { repo, branch, baseSha: base, checkout }, signal));
      if (existing !== null && existing.state === PrState.Open) {
        step = 'gh pr edit';
        await addTestBudgetTo(batch, { repo, url: existing.url, baseSha: base, checkout }, signal);
        await addRecordsTo(batch, { repo, url: existing.url }, signal);
      }
      // 4b. A pull request the batch wants merged by itself, unless an earlier run already closed
      // or merged it.
      if (existing === null || existing.state === PrState.Open) {
        // A pull request that touches a guardrail path is armed and merged only by the builder's answer.
        step = 'raising the guardrail card';
        showHold(batch, prUrl, hold);
        ensureHeldCard(batch, prUrl);
        // The watchpoints' hold read again: a Merge answered while this ship ran releases the pull request.
        if (
          batch.autoMerge &&
          hold.action !== 'hold' &&
          !watchpointHoldOf(db, getBatch(db, holdRootOf(batch))).held
        ) {
          step = 'gh pr merge --auto';
          await turnOnAutoMerge(
            batch,
            repo,
            prUrl,
            signal,
            check?.kind === 'precheck',
            fixPr !== null,
          );
        }
      }
      // 5. Record it.
      deps.state.write((w) => {
        transitionBatch(w, batchId, {
          to: BatchState.Shipped,
          patch: { prUrl },
          reason: 'pull request open',
        });
        clearGateFix(w, batchId);
      });
      deps.logger.info({ batchId, branch, prUrl }, 'batch shipped');
      resolveShipCards(db, deps.inbox, getBatch(db, batchId));
      if (resolve !== null) sayResolved(resolve.rootId, resolve.paths);
      // A CI fix pushes to a pull request its root already asked about.
      if (fixPr === null && batch.ciFixOf === null)
        shadowOwnership(batch, project.repoPath, head, hold.hits?.length ?? null);
      await afterEnd(batchId, worktreePath, signal);
    } catch (error) {
      // Shutdown: leave SHIPPING; recovery re-runs from step 0.
      if (stopped()) return;
      fail(batch, stepFailure(batch, step, error, deps.limits));
    }
  }

  function toShipping(batchId: BatchId, reason: string): BatchDto {
    return deps.state.write((w) =>
      transitionBatch(w, batchId, { to: BatchState.Shipping, patch: { failure: null }, reason }),
    );
  }

  /** The batch, or null when it is gone: a check that follows an event may run after its batch was deleted. */
  function batchOrNull(reader: DbReader, batchId: BatchId): BatchDto | null {
    try {
      return getBatch(reader, batchId);
    } catch (error) {
      if (error instanceof NotFoundError) return null;
      throw error;
    }
  }

  function checkBatch(batchId: BatchId): void {
    considerShipping(batchId, true);
  }

  /**
   * A batch whose every run was cancelled ships nothing: the builder stopped the work, so what the
   * runs left is theirs to go on from or give up. The batch stays open with a notice saying where it
   * is, unless the runs left nothing, which closes it as any batch with no commits. A fix batch, a
   * pass's batch and a separate copy keep their own endings.
   */
  async function keepCancelledWork(batchId: BatchId, signal: AbortSignal): Promise<void> {
    const batch = getBatch(db, batchId);
    if (signal.aborted || batch.state !== BatchState.Open) return;
    const { branch, baseSha, worktreePath } = batch;
    const checkout = worktreePath ?? getProject(db, batch.projectId).repoPath;
    // Anything git can't read here (a worktree gone, the folder on another branch) is the ship's to
    // find and say, as it always was.
    const kept = await (async () => {
      if (branch === null || baseSha === null) return null;
      if (worktreePath === null && (await deps.git.currentBranch(checkout)) !== branch) return null;
      return {
        paths: await deps.git.changedPaths(checkout),
        commits: (await deps.git.commitsSince(checkout, baseSha, `refs/heads/${branch}`)).length,
      };
    })().catch((): null => null);
    if (kept !== null && (kept.paths.length > 0 || kept.commits > 0)) {
      const notice = keptRunNotices.kept(batch, {
        where: worktreePath ?? 'your folder',
        ...kept,
      });
      deps.state.write((w) => {
        if (getBatch(w.tx, batchId).state === BatchState.Open) setBatchNotice(w, batchId, notice);
      });
      deps.logger.info(
        { batchId, paths: kept.paths.length, commits: kept.commits },
        'every run of the batch was cancelled; its work is kept and the batch is not shipped',
      );
      return;
    }
    considerShipping(batchId, false);
  }

  function considerShipping(batchId: BatchId, keepCancelled: boolean): void {
    // The batch stays open; the check that follows the drain ships it.
    if (deps.holdShips?.()) return;
    const found: { cancelled: boolean; leaving: WorkstreamId[] } = {
      cancelled: false,
      leaving: [],
    };
    const moved = deps.state.write((w) => {
      const batch = batchOrNull(w.tx, batchId);
      if (batch?.state !== BatchState.Open) return false;
      // A pass's batch ships only when the pass closes: signing off its last page lands a commit and
      // nothing more (Workbench spec §5.5).
      if (batch.passId != null) return false;
      const current = members(w.tx, batchId);
      const left = current
        .filter((m) => superseded(w.tx, m) && committed(w.tx, m) && !leftOut(m))
        .map((m) => m.taskTitle);
      // Commits on the branch are the heavier warning, so they take the notice's one slot.
      const refused = current
        .filter((m) => superseded(w.tx, m) && !committed(w.tx, m) && replacementRefused(w.tx, m))
        .map((m) => m.taskTitle);
      if (left.length > 0) setBatchNotice(w, batchId, supersededNotices.committed(batch, left));
      else if (refused.length > 0)
        setBatchNotice(w, batchId, supersededNotices.refusedStart(refused));
      else clearBatchNotice(w, batchId, NOTICE_KEY.supersededAttempt);
      // The builder chose to ship without a left-out run, and its commits are gone: it holds nothing up.
      // A run 10db could not finish holds nothing up either: the batch leaves it out on its own.
      const held = current
        .filter((m) => !leftOut(m) && !leavesOutBySelf(w.tx, m))
        .map((m) => m.state);
      if (shipReadiness(held) !== ShipReadiness.Ready) return false;
      if (current.some((m) => !leftOut(m) && leavesOutBySelf(w.tx, m))) {
        found.leaving = leavingBySelf(w.tx, batchId);
        return false;
      }
      if (
        keepCancelled &&
        held.length > 0 &&
        held.every((state) => state === WorkstreamState.Cancelled) &&
        batch.ciFixHead === null &&
        !isLocalCopy(w.tx, batchId)
      ) {
        found.cancelled = true;
        return false;
      }
      transitionBatch(w, batchId, {
        to: BatchState.Shipping,
        reason: 'every workstream is done or cancelled',
      });
      return true;
    });
    if (moved) resume(batchId);
    else if (found.leaving.length > 0) leaveOutBySelf(batchId, found.leaving);
    else if (found.cancelled)
      deps.jobs.run(jobKey(getBatch(db, batchId), JobQueue.Ship), (signal) =>
        deps.git.operation(() => keepCancelledWork(batchId, signal)),
      );
  }

  /**
   * The runs a review stopped, or that ended held on their branch, that the batch leaves out on its own now:
   * it is open, everything else has settled, one run is Done, and no left-out card holds it for the builder
   * (a revert that conflicted, would bring markers back, met uncommitted changes or stopped after it was
   * made). Empty when any of it fails. With `failedShip` a failed run may remain, as Ship anyway ships it.
   */
  function leavingBySelf(reader: DbReader, batchId: BatchId, failedShip = false): WorkstreamId[] {
    const batch = batchOrNull(reader, batchId);
    if (batch?.state !== BatchState.Open || batch.passId != null) return [];
    const current = members(reader, batchId);
    const rest = current.filter((m) => !leftOut(m) && !leavesOutBySelf(reader, m));
    // Ship anyway ships a failed run's work with the batch, so its leave-out waits only on what is unsettled.
    const readiness = shipReadiness(rest.map((m) => m.state));
    if (
      readiness === ShipReadiness.Blocked ||
      (readiness === ShipReadiness.ShipAnyway && !failedShip)
    )
      return [];
    const ships = (m: WorkstreamDto): boolean =>
      m.state === WorkstreamState.Done || (failedShip && m.state === WorkstreamState.Failed);
    if (!current.some(ships)) return [];
    const stopped = findOpenByFoldKey(reader, batch.projectId, leftOutFoldKey(batchId));
    if (stopped?.detail?.[LEFT_OUT_HELD_DETAIL] === true) return [];
    return current.filter((m) => !leftOut(m) && leavesOutBySelf(reader, m)).map((m) => m.id);
  }

  /** Batches whose leave-out of review-stopped runs is queued or running, so one job is queued at a time. */
  const leavingOut = new Set<BatchId>();

  /** Queues the leave-out of the runs a review stopped, in the ship queue, as the builder's answer would. */
  function leaveOutBySelf(batchId: BatchId, runs: readonly WorkstreamId[]): void {
    if (leavingOut.has(batchId)) return;
    leavingOut.add(batchId);
    deps.jobs.run(jobKey(getBatch(db, batchId), JobQueue.Ship), async (signal) => {
      try {
        await deps.git.operation(() => leaveOut(batchId, runs, null, signal, new Set(runs)));
      } finally {
        leavingOut.delete(batchId);
      }
    });
  }

  /** The refusal while a member still runs, waits or is queued; null once every member settled or failed. */
  function unfinishedWork(batch: BatchDto): ConflictError | null {
    // A run the batch leaves out on its own is not unfinished work.
    const current = members(db, batch.id).filter((m) => !leavesOutBySelf(db, m));
    if (shipReadiness(current.map((m) => m.state)) !== ShipReadiness.Blocked) return null;
    const blockers = current
      .filter((m) => !isTerminal(m.state))
      .map((m) => `${m.taskTitle} (${m.state.toLowerCase()})`);
    return new ConflictError(
      `Batch "${batch.title}" still has unfinished work: ${blockers.join(', ')}`,
    );
  }

  /** A separate copy whose landing may have written the builder's folder takes no new run until it settles. */
  function refuseWhileLanding(batch: BatchDto): void {
    const copy = getLocalCopy(db, batch.id);
    if (copy === null || !isLivePromoting(copy)) return;
    if (batch.state === BatchState.Failed && batch.failure === BatchFailure.InterruptedLanding) {
      // Retry settles it: it runs the classifier again, so only a run with unfinished work is refused.
      if (unfinishedWork(batch) === null) return;
    }
    throw new ConflictError(
      `Batch "${batch.title}": a landing is settling in your folder. Wait for it, or press Retry on its card.`,
    );
  }

  /** A ship the builder asked for begins nothing while an update drains the factory. */
  function refuseWhileHeld(batch: BatchDto): void {
    if (deps.holdShips?.())
      throw new ConflictError(
        `Batch "${batch.title}" can't ship yet: a waiting update has paused new ships until it installs. Ship it after the restart. ${INSTALL_NOW_ENDS_WAIT}.`,
      );
  }

  /**
   * A pass's batch ships when its pass closes and ends with its pass's own Abandon, never by a ship
   * or an Abandon of the batch itself.
   */
  function refusePassBatch(batch: BatchDto): void {
    if (batch.passId != null)
      throw new ConflictError(
        `Batch "${batch.title}" is a UI Workbench pass's; it ships when the pass closes and is abandoned with the pass`,
      );
  }

  /**
   * A separate copy whose landing may have written the builder's folder keeps its journal until it
   * settles, so it takes no fix task that would reopen it; any other failed copy does.
   */
  function refuseLocalCopyFix(batch: BatchDto): void {
    const copy = getLocalCopy(db, batch.id);
    if (copy !== null && isLivePromoting(copy))
      throw new ConflictError(
        `Batch "${batch.title}": a landing is settling in your folder; press Retry on its card to settle it first`,
      );
  }

  function refuseUnlessFailed(batch: BatchDto): void {
    if (batch.state !== BatchState.Failed)
      throw new ConflictError(
        `Batch "${batch.title}" is ${batch.state.toLowerCase()}; only a failed batch gets more attempts`,
      );
  }

  /**
   * Every ship the builder asks for (the Board's and a failed card's) waits while 10db decides what to do about a
   * run its review stopped, so none ships that work, or leaves it out, just before 10db tries it again.
   */
  function refuseWhileStopDue(batch: BatchDto): void {
    const due = members(db, batch.id).filter((m) => !leftOut(m) && isStopDue(db, m.id));
    if (due.length === 0) return;
    throw new ConflictError(
      `Batch "${batch.title}": 10db is working out why ${due.map((m) => `"${m.taskTitle}"`).join(', ')} stopped and may try it again; ship once it has`,
    );
  }

  /** The runs held on their branch that the batch leaves out rather than ships. */
  function heldToLeave(batchId: BatchId): WorkstreamId[] {
    return members(db, batchId)
      .filter((m) => !leftOut(m) && endedOnBranch(m) && leavesOutBySelf(db, m))
      .map((m) => m.id);
  }

  function ship(batchId: BatchId): BatchDto {
    const batch = getBatch(db, batchId);
    refusePassBatch(batch);
    const unfinished = unfinishedWork(batch);
    const held = heldToLeave(batchId);
    switch (batch.state) {
      case BatchState.Open: {
        if (unfinished) throw unfinished;
        refuseWhileStopDue(batch);
        refuseWhileHeld(batch);
        // A run held on its branch is no part of what is shipped: it is left out first, its card
        // staying, and the leave-out then ships the batch.
        if (held.length > 0) {
          deps.jobs.run(jobKey(batch, JobQueue.Ship), (signal) =>
            deps.git.operation(() => leaveOut(batchId, held, null, signal, new Set(held), true)),
          );
          return batch;
        }
        const shipping = toShipping(batchId, 'shipped anyway by the builder');
        resume(batchId);
        return shipping;
      }
      case BatchState.Failed: {
        refuseWhileLanding(batch);
        if (unfinished || held.length > 0) {
          // Never ship unfinished work, nor a held run's commits: resume it; the batch ships itself when it settles. A
          // worktree batch reopens once its worktree is whole, in the cut queue.
          if (batch.worktreePath !== null) {
            reopenWorktreeBatch(deps, batchId, 'retried with unfinished work');
            return batch;
          }
          const reopened = deps.state.write((w) =>
            transitionBatch(w, batchId, {
              to: BatchState.Open,
              patch: { failure: null },
              reason: 'retried with unfinished work',
            }),
          );
          deps.onWorkQueued();
          // Only held runs stood in the way: the reopened batch leaves them out and ships itself.
          if (!unfinished) checkBatch(batchId);
          return reopened;
        }
        refuseWhileStopDue(batch);
        refuseWhileHeld(batch);
        const shipping = toShipping(batchId, 'retried by the builder');
        resume(batchId);
        return shipping;
      }
      case BatchState.Cutting:
      case BatchState.Shipping:
      case BatchState.Shipped:
      case BatchState.Closed:
      case BatchState.Abandoned:
        throw new ConflictError(
          `Batch "${batch.title}" is ${batch.state.toLowerCase()}; only an open or failed batch ships`,
        );
    }
  }

  /** Every run of the task of `member` in the batch, oldest first. */
  function runsOf(batchId: BatchId, member: WorkstreamDto): WorkstreamDto[] {
    return listWorkstreams(db, { batchId }).filter((run) => run.taskId === member.taskId);
  }

  /**
   * Every commit `runs` made through the commit tool, in the order recorded. With `redoing`, the ones
   * that resolved conflict markers of a base merge, or were made fixing a failed gate, are left out.
   */
  function commitsMadeBy(
    runs: readonly WorkstreamDto[],
    options: { readonly redoing?: boolean } = {},
  ): string[] {
    const made: string[] = [];
    for (const run of runs)
      for (const result of listToolOpResults(db, run.id, McpToolName.Commit)) {
        if (options.redoing === true && commitAdaptsMerge(result)) continue;
        const parsed = McpToolOutputs.commit.safeParse(result);
        if (parsed.success && !made.includes(parsed.data.sha)) made.push(parsed.data.sha);
      }
    return made;
  }

  /**
   * Whether a task run again after Ship without it has none of its work on the branch: one of its runs
   * was left out or retried after that, and no run that was told of the revert made a commit it does
   * not cover. The revert undid every earlier commit of the task, and 10db never undoes a revert, so it
   * is taken to be on the branch. A retry tells its session, and so does a start that joins the batch
   * (`insertJoinedWorkstream`). Only a run that was told counts: the shipping gate sends a merge run to
   * a task that finished, and its commit resolves the base's conflicts without bringing any of the work
   * back. The same goes for a told run's own commit that resolved conflict markers of its gate's base
   * merge, or that was made fixing a failed gate: the commit tool records those, and they do not count.
   */
  async function revertedAway(
    batchId: BatchId,
    member: WorkstreamDto,
    target: { readonly checkout: string; readonly branch: string },
  ): Promise<boolean> {
    // The notes the sessions were given are the record: a wait may have replaced a run's notice, and a
    // merge run has neither. A run left out and never retried has only its notice, which names the same
    // revert. A run left out again holds a later revert than its own note, and `revertOfRun` reads that
    // one. A later run started from the revert before it, so the last record is the latest.
    const records = runsOf(batchId, member).flatMap((run) => {
      const record = revertOfRun({ notice: run.notice, evidence: listEvidence(db, run.id) });
      return record === null ? [] : [{ run, ...record }];
    });
    const revert = records.at(-1)?.revert;
    if (revert === undefined) return false;
    const told = records.filter((r) => r.told);
    for (const sha of commitsMadeBy(
      told.map((t) => t.run),
      { redoing: true },
    ))
      if (
        (await deps.git.hasCommit(target.checkout, sha)) &&
        (await deps.git.isAncestor(target.checkout, sha, `refs/heads/${target.branch}`)) &&
        !(await deps.git.isAncestor(target.checkout, sha, revert))
      )
        return false;
    return true;
  }

  /**
   * The commits a failed run's task made through the commit tool that are still on the batch's
   * branch, oldest first. Commits on a shared branch mix in other lanes', so the task's own tool-op
   * records are what say which are its. They are read for every run of the task in the batch, because
   * a finished task the shipping gate sends to merge gets a second run there, and a failure of that
   * one is a failure of all of the task's work.
   */
  async function commitsOf(
    batchId: BatchId,
    member: WorkstreamDto,
    checkout: string,
    branch: string,
  ): Promise<string[]> {
    const made = commitsMadeBy(runsOf(batchId, member));
    const kept: string[] = [];
    for (const sha of made)
      if (
        (await deps.git.hasCommit(checkout, sha)) &&
        (await deps.git.isAncestor(checkout, sha, `refs/heads/${branch}`))
      )
        kept.push(sha);
    return kept;
  }

  /**
   * The revert that undid each commit, read from the branch: every Ship without it's revert commit
   * lists what it undid as `- <sha> (<title>)`. A card or a notice can be missing after a failed write,
   * and an ancestor of a revert is not a commit it undid, so the branch itself is what says. Where
   * several reverts list a commit the newest is kept, and `order` ranks the reverts oldest first.
   * A listed commit that is not in the revert's own history, or not in the repository at all, is
   * ignored, and so is any commit a session made: only a revert 10db wrote counts, so a message saying
   * a commit was reverted cannot get it shipped under a notice saying the same.
   */
  async function undoneOnBranch(
    checkout: string,
    branch: string,
  ): Promise<{ readonly by: Map<string, string>; readonly order: Map<string, number> }> {
    const by = new Map<string, string>();
    const order = new Map<string, number>();
    const reverts = await deps.git.ownCommitsWithSubject(checkout, branch, LEFT_OUT_SUBJECT);
    for (const [index, revert] of reverts.entries()) {
      order.set(revert.sha, index);
      for (const line of revert.message.split('\n')) {
        const sha = /^- ([0-9a-f]{40}) \(/.exec(line)?.[1];
        if (
          sha !== undefined &&
          (await deps.git.hasCommit(checkout, sha)) &&
          (await deps.git.isAncestor(checkout, sha, revert.sha))
        )
          by.set(sha, revert.sha);
      }
    }
    return { by, order };
  }

  /**
   * Ship without a failed run (`Shipper.shipWithout`), in the ship queue. The commits of every member
   * that failed are undone in one commit, so one stopped revert leaves the branch whole and no other
   * failed task's commits ride along with the finished work. Each run gets its notice and the batch
   * moves to shipping in one write, which also closes the other runs' failed cards, and the ship then
   * runs as any other. Nothing moves until the revert has worked; a revert that cannot is a card and
   * the batch stays as it was.
   *
   * `given` is the revert the answered card names, with the runs it covers: one an answer before this
   * left on the branch without getting as far as the notices. Another card of the batch may be the
   * one answered (a task started
   * into the batch later failed), and its detail names none, so the batch's open left-out card, which
   * holds the revert, is read as well. Which commits an earlier revert undid is read from the branch
   * (`undoneOnBranch`), not from either card: those are not asked of git again, because undoing
   * commits that built on each other once more conflicts with the tip that no longer has them. They
   * count as this answer's, under the revert that undid them, and a run's notice counts all of them.
   * A commit no revert listed is reverted as usual, whether or not it is an ancestor of a revert.
   * A card's revert still only decides what the cards this answer raises say it left on the branch,
   * and with none, so does a revert on the branch whose notices no run's record names. A revert a
   * record names is finished business: the cards stay the ordinary ones, because this answer's own
   * commits are not in it.
   */
  async function leaveOut(
    batchId: BatchId,
    runs: readonly WorkstreamId[],
    given: KeptRevert | null,
    signal: AbortSignal,
    cardsStayFor: ReadonlySet<WorkstreamId>,
    failedShip = false,
  ): Promise<void> {
    // The runs a review stopped, or held on their branch, left out with no answer from the builder. The
    // job runs after it was queued, so what qualified then is read again, and a job that no longer does
    // says nothing.
    const bySelf = cardsStayFor.size > 0;
    const leaving = bySelf ? leavingBySelf(db, batchId, failedShip) : runs;
    const [workstreamId] = leaving;
    // The builder's Ship anyway (`failedShip`) is answered like any answer: a refusal raises its card.
    const silent = bySelf && !failedShip;
    if (workstreamId === undefined || (silent && (signal.aborted || deps.holdShips?.()))) return;
    // The builder's Ship without it on a failed run leaves out the held runs too: their cards stay.
    const heldOut = bySelf
      ? []
      : members(db, batchId)
          .filter((m) => !leftOut(m) && endedOnBranch(m) && leavesOutBySelf(db, m))
          .map((m) => m.id);
    const stay: ReadonlySet<WorkstreamId> = bySelf ? new Set(leaving) : new Set(heldOut);
    const batch = getBatch(db, batchId);
    const earlier = given ?? keptRevertOf(db, batch);
    const member = getWorkstream(db, workstreamId);
    // A function, so a check after an await is not narrowed away by the one before it.
    const stopped = (): boolean => signal.aborted;
    const failed = members(db, batchId).filter(
      (m) =>
        (m.state === WorkstreamState.Failed || endedOnBranch(m)) &&
        !leftOut(m) &&
        (bySelf ? stay.has(m.id) : m.state === WorkstreamState.Failed || stay.has(m.id)),
    );
    // An earlier Ship without it may have left the answered run out already; its gate failed since.
    const titles = failed.length > 0 ? failed.map((m) => m.taskTitle) : [member.taskTitle];
    const named = titles.map((t) => `"${t}"`).join(', ');
    // `titles` is what this answer tries; `covers` stays what the revert undid unless it makes one.
    let attempt: LeftOutAttempt = {
      workstreamId,
      titles,
      revert: earlier?.revert ?? null,
      covers: earlier?.covers ?? [],
    };
    // The revert commit this answer made, once there is one.
    let revert: string | null = null;
    // Any revert on the branch: from then on a stop must not leave the branch unexplained.
    const kept = (): string | null => revert ?? attempt.revert ?? null;
    /** The card for a batch that moved on while the job ran, which offers nothing it would refuse. */
    const overtaken = (state: BatchState): Card => {
      const reverted = kept();
      return reverted !== null
        ? leftOutCards.revertKept(
            batch,
            attempt,
            reverted,
            `The work became ${state.toLowerCase()} while the answer ran, so its notices were not written.`,
            state,
          )
        : leftOutCards.notStarted(
            { ...batch, state },
            attempt,
            `the work is ${state.toLowerCase()}`,
            false,
          );
    };
    /** Null when the state cannot be read: a stopping daemon may have closed the database. */
    const stateNow = (): BatchState | null => {
      try {
        return getBatch(db, batchId).state;
      } catch {
        return null;
      }
    };
    const stopWith = (stop: Card): void => {
      // `abandon` does not wait for this job, and nothing closes a card raised after it: a card with
      // answers is rewritten here, so it can't offer one the abandoned batch refuses.
      const offers = (stop.options?.length ?? 0) > 0;
      let card =
        offers && stateNow() === BatchState.Abandoned ? overtaken(BatchState.Abandoned) : stop;
      try {
        // Nor does a Retry wait for this job: with the run it meant to leave out running again, there is
        // nothing to ask, and it says so as a job that began after the Retry would. Another failed run
        // keeps its own card. A card naming a revert stays answerable, as the only record of it.
        const run = getWorkstream(db, workstreamId);
        if (offers && kept() === null && !stillStopped(run)) {
          if (silent) return;
          card = leftOutCards.notStarted(
            batch,
            attempt,
            `${run.taskTitle} is ${run.state.toLowerCase()}, not failed`,
            false,
          );
        }
        deps.logger.warn(
          { batchId, workstreamId, title: card.title },
          'ship without a run stopped',
        );
        raise(deps.inbox, batch.projectId, card);
        deps.state.write((w) => {
          settleRetriedLeftOutCard(w, batch);
        });
      } catch (error) {
        // A daemon that is stopping may have closed the database: the log is all that is left.
        deps.logger.error(
          { batchId, workstreamId, err: detailOf(error) },
          'ship without a run could not raise its card',
        );
      }
    };
    // The failed card is resolved already, so a stop that leaves nothing would be a silent answer.
    const notStarted = (why: string, answerable = true): void => {
      stopWith(leftOutCards.notStarted(batch, attempt, why, answerable));
    };
    // A second answer, queued before the first job moved the batch on: nothing is left to leave out, so
    // the answer has been carried out and a card saying it was not would be false.
    const carriedOut = (state: BatchState): boolean =>
      failed.length === 0 && leftOut(member) && state !== BatchState.Abandoned;
    const answerable = batch.state === BatchState.Open || batch.state === BatchState.Failed;
    if (!answerable && carriedOut(batch.state)) return;
    // Whatever changed since the card was answered, the answer no longer fits: nothing moves, and a card says why.
    const unfinished = unfinishedWork(batch);
    const refusal: { readonly why: string; readonly answerable: boolean } | null = !answerable
      ? { why: `the work is ${batch.state.toLowerCase()}`, answerable: false }
      : member.state !== WorkstreamState.Failed && !endedOnBranch(member)
        ? {
            why: `${member.taskTitle} is ${member.state.toLowerCase()}, not failed`,
            answerable: false,
          }
        : stopped()
          ? { why: '10db was stopping', answerable: true }
          : unfinished
            ? { why: unfinished.message, answerable: true }
            : deps.holdShips?.()
              ? {
                  why: 'a waiting update has paused new ships until it installs',
                  answerable: true,
                }
              : null;
    if (refusal) {
      if (silent) return;
      notStarted(refusal.why, refusal.answerable);
      return;
    }
    try {
      const { branch } = batch;
      const checkout = batch.worktreePath ?? getProject(db, batch.projectId).repoPath;
      if (batch.worktreePath !== null) {
        const whole = await ensureWorktreeWhole(deps, batch, signal);
        if (stopped()) {
          notStarted('10db was stopping');
          return;
        }
        if (whole === 'refused') {
          stopWith(leftOutCards.failed(batch, attempt, 'the worktree could not be made whole'));
          return;
        }
      }
      const current = await deps.git.currentBranch(checkout);
      if (branch === null || current !== branch) {
        stopWith(
          leftOutCards.failed(
            batch,
            attempt,
            `The checkout is on ${current ?? 'a detached HEAD'}, the work's branch is ${branch ?? '(not cut)'}`,
          ),
        );
        return;
      }
      const standing =
        earlier !== null &&
        (await deps.git.hasCommit(checkout, earlier.revert)) &&
        (await deps.git.isAncestor(checkout, earlier.revert, `refs/heads/${branch}`))
          ? earlier.revert
          : null;
      if (standing === null) attempt = { ...attempt, revert: null, covers: [] };
      // What the branch says earlier reverts undid, whichever card was answered and whether or not a
      // card or notice names the revert.
      const undone = await undoneOnBranch(checkout, branch);
      const commits: {
        readonly run: WorkstreamDto;
        /** Its commits this answer reverts. */
        readonly shas: readonly string[];
        /** How many of its commits an earlier revert undid. */
        readonly covered: number;
        /** The newest earlier revert that undid one of them. */
        readonly coveredBy: string | null;
        /** The reverts its run records name. */
        readonly recorded: readonly string[];
        /** The revert of an earlier answer that its record names and the branch still holds. */
        readonly prior: string | null;
      }[] = [];
      for (const run of failed) {
        const left: string[] = [];
        let covered = 0;
        let coveredBy: string | null = null;
        for (const sha of await commitsOf(batchId, run, checkout, branch)) {
          const by = undone.by.get(sha);
          if (by === undefined) {
            left.push(sha);
            continue;
          }
          covered += 1;
          if (
            coveredBy === null ||
            (undone.order.get(by) ?? 0) > (undone.order.get(coveredBy) ?? 0)
          )
            coveredBy = by;
        }
        // A run left out before and retried keeps its revert on the branch. If this answer reverts
        // nothing of it, as when the retry committed nothing, its notice still names that revert, so
        // the next Retry tells the session.
        const recorded = runsOf(batchId, run).flatMap((r) => {
          const found = revertOfRun({ notice: r.notice, evidence: listEvidence(db, r.id) });
          return found === null ? [] : [found.revert];
        });
        const record = recorded.at(-1);
        const prior =
          record !== undefined &&
          (await deps.git.hasCommit(checkout, record)) &&
          (await deps.git.isAncestor(checkout, record, `refs/heads/${branch}`))
            ? record
            : null;
        commits.push({ run, shas: left, covered, coveredBy, recorded, prior });
      }
      // A revert on the branch that no card and no run's record names lost its notices, so it stands
      // for the cards this answer raises. A run's newest revert is the one to ask about: a record holds
      // the latest only, and a notice for it counted what the reverts before it undid.
      if (standing === null) {
        const recorded = new Set(commits.flatMap((c) => c.recorded));
        const unrecorded = commits.filter(
          (c) => c.coveredBy !== null && !recorded.has(c.coveredBy),
        );
        let newest: string | null = null;
        for (const { coveredBy } of unrecorded)
          if (
            coveredBy !== null &&
            (newest === null ||
              (undone.order.get(coveredBy) ?? 0) > (undone.order.get(newest) ?? 0))
          )
            newest = coveredBy;
        if (newest !== null)
          attempt = { ...attempt, revert: newest, covers: unrecorded.map((c) => c.run.id) };
      }
      // A held run its builder's answer moved meanwhile is no longer left out: nothing is reverted, and
      // the batch is looked at again by the answer's own change.
      if (failed.some((m) => endedOnBranch(m) && !endedOnBranch(getWorkstream(db, m.id)))) {
        if (!silent) notStarted('a held run was answered while this ran', true);
        return;
      }
      const shas = commits.flatMap((c) => c.shas);
      if (shas.length > 0) {
        const reverted = await deps.git.revertCommits({
          repo: checkout,
          branch,
          shas,
          message: [
            `revert: leave out ${named}`,
            `10db reverted ${String(shas.length)} commit${shas.length === 1 ? '' : 's'} of ${named}, which ${failed.every(endedOnBranch) ? 'is held on its branch' : 'failed'} in this batch, because ${bySelf ? (failed.every(endedOnBranch) ? 'the rest of the batch was ready and its card waits on the builder' : 'a reviewer rejected it twice or it waits on the builder') : 'the builder chose Ship without it'}:`,
            commits.flatMap((c) => c.shas.map((sha) => `- ${sha} (${c.run.taskTitle})`)).join('\n'),
          ].join('\n\n'),
        });
        // Only a revert that committed must go on whatever the signal says; a stop leaves the rest unchanged.
        if (reverted.kind === 'reverted') {
          revert = reverted.head;
          // This revert stands on the earlier one, so it covers each failed run with commits undone.
          // A run that has not failed since keeps the revert it was told of, on its own record.
          attempt = {
            ...attempt,
            covers: commits.filter((c) => c.shas.length + c.covered > 0).map((c) => c.run.id),
          };
        } else if (stopped()) {
          notStarted('10db was stopping');
          return;
        }
        if (reverted.kind === 'conflict') {
          stopWith(leftOutCards.conflict(batch, attempt, reverted.paths));
          return;
        }
        if (reverted.kind === 'markers') {
          stopWith(leftOutCards.markers(batch, attempt, reverted.paths));
          return;
        }
        if (reverted.kind === 'blocked') {
          stopWith(leftOutCards.blocked(batch, attempt, reverted.changed));
          return;
        }
      }
      // From here a stop of the daemon changes nothing: the revert commit is on the branch, so the
      // notice and the move are written whatever the signal says. The ship itself is what a stopping
      // daemon leaves queued, and a restart resumes a SHIPPING batch.
      const stays = kept();
      const moved = deps.state.write((w) => {
        const now = getBatch(w.tx, batchId);
        if (now.state !== BatchState.Open && now.state !== BatchState.Failed) return false;
        // Re-read inside the write: a held run answered since the check above is not marked left out.
        const gone = new Set(
          failed
            .filter((m) => endedOnBranch(m) && !endedOnBranch(getWorkstream(w.tx, m.id)))
            .map((m) => m.id),
        );
        for (const { run, shas: own, covered, coveredBy, prior } of commits) {
          if (gone.has(run.id)) {
            // Answered while its commits were reverted: it goes on without them, and is told.
            if (revert !== null && own.length > 0) tellRevertedRun(w, run.id, revert);
            continue;
          }
          const says = endedOnBranch(run) ? heldLeftOutNotices : leftOutNotices;
          setWorkstreamNotice(
            w,
            run.id,
            revert !== null && own.length > 0
              ? says.reverted(own.length + covered, revert)
              : coveredBy !== null
                ? says.reverted(covered, coveredBy)
                : prior !== null
                  ? says.alreadyReverted(prior)
                  : says.nothingToRevert(),
          );
        }
        // Every failed member's commits are gone now, so no attempt's are left for its notice to warn of.
        clearBatchNotice(w, batchId, NOTICE_KEY.supersededAttempt);
        // A run answered meanwhile had its commits reverted but is no longer left out: the card says so.
        if (gone.size > 0) return false;
        for (const run of failed.filter((m) => !endedOnBranch(m)))
          for (const item of openItemsForWorkstream(w.tx, run.id)) {
            if (item.detail?.[BATCH_CARD_DETAIL] === undefined) continue;
            if (stay.has(run.id)) leaveOutByReviewCard(w, item, batch, stays);
            else withdrawCard(w, item.id);
          }
        // The notices hold the revert now. Left open, this card would outlive them until the batch
        // shipped, naming an older revert than the one a later answer writes.
        withdrawIn(w, batch.projectId, [leftOutFoldKey(batchId)]);
        transitionBatch(w, batchId, {
          to: BatchState.Shipping,
          patch: { failure: null },
          reason: bySelf
            ? failed.every(endedOnBranch)
              ? `shipped without ${named}: held on its branch for the builder's answer`
              : `shipped without ${named}: a reviewer rejected it twice or it is held`
            : `shipped without ${named} by the builder`,
        });
        return true;
      });
      if (moved) {
        // Its commits are reverted, so the claims go unless an uncommitted edit still sits under them.
        for (const run of failed) {
          const card = endedOnBranch(run) ? run.nextAction : null;
          if (deps.yieldHeldClaims !== undefined && card !== null && 'inboxId' in card)
            void deps.yieldHeldClaims(run.id, card.inboxId).catch((error: unknown) => {
              deps.logger.warn(
                { batchId, workstreamId: run.id, err: detailOf(error) },
                'could not let go of the claims of a run left out of its batch',
              );
            });
        }
        if (!stopped()) resume(batchId);
        return;
      }
      const { state } = getBatch(db, batchId);
      if (revert === null && carriedOut(state)) return;
      stopWith(overtaken(state));
    } catch (error) {
      const reverted = kept();
      if (reverted !== null) {
        // The write that threw held the withdrawal of the other failed tasks' cards. With the batch
        // still answerable they are withdrawn on their own; the answered run's card is the one this
        // card folds into, and the card offers the same answer.
        let state: BatchState | null = null;
        try {
          state = getBatch(db, batchId).state;
          if (state === BatchState.Open || state === BatchState.Failed)
            deps.state.write((w) => {
              for (const run of failed)
                if (run.id !== workstreamId)
                  for (const item of openItemsForWorkstream(w.tx, run.id))
                    if (item.detail?.[BATCH_CARD_DETAIL] !== undefined) withdrawCard(w, item.id);
            });
        } catch (again) {
          deps.logger.warn(
            { batchId, workstreamId, err: detailOf(again) },
            'ship without a run could not withdraw the other failed cards',
          );
        }
        stopWith(leftOutCards.revertKept(batch, attempt, reverted, detailOf(error), state));
        return;
      }
      if (stopped()) notStarted('10db was stopping');
      else stopWith(leftOutCards.failed(batch, attempt, detailOf(error)));
    }
  }

  /**
   * A shipped batch whose pull request 10db keeps landing: the one that opened it (not a CI fix), set
   * to merge by itself. A pull request held for the builder is the builder's to update.
   */
  function landsItself(batch: BatchDto): boolean {
    return (
      batch.state === BatchState.Shipped &&
      batch.ciFixOf === null &&
      batch.autoMerge &&
      batch.prUrl !== null &&
      batch.branch !== null &&
      batch.repo !== null
    );
  }

  /** Pull requests being caught up or merged again, so a watch round that meets one again queues nothing twice. */
  const catchingUp = new Set<BatchId>();
  const retrying = new Set<BatchId>();
  /** Each pull request's last catch-up: the head it conflicted at, and when it ran. */
  const lastCatchUp = new Map<BatchId, { readonly head: string | null; readonly at: number }>();
  /**
   * Each pull request's merge a catch-up wrote, did not push, and could not put back: the one tip
   * ahead of GitHub's head a later catch-up may rewind. In memory: after a restart that tip gets the card.
   */
  const unpushedHead = new Map<BatchId, string>();
  /**
   * Pull requests 10db pushed to, or could not update, whose merge is asked for again once GitHub says
   * they are clean. In memory: a restart forgets it. What a restart keeps: a refused merge's notice,
   * and, once a catch-up stopped and hid that notice, its card, which the watch reports as it withdraws it.
   */
  const mergeAgain = new Set<BatchId>();
  /**
   * Pull requests whose auto-merge GitHub accepted in this run. In memory: a restart forgets it, and
   * a retry then reports an error as the refused notice rather than assuming auto-merge is on.
   */
  const autoMergeArmed = new Set<BatchId>();
  const lastMergeRetry = new Map<BatchId, number>();

  /**
   * Brings the base into a shipped batch's conflicting pull request, in a worktree made for it from
   * the branch: the merge, the install and the generators of a gate's base update, the pre-check or the
   * gate on the result, then the push. A worktree made here goes again at the end, whatever happened.
   */
  async function catchUpSteps(
    batchId: BatchId,
    signal: AbortSignal,
    cause: CatchUpCause,
  ): Promise<ResolveWanted | undefined> {
    // A function, so a check after an await is not narrowed away by the one before it.
    const stopped = (): boolean => signal.aborted;
    const batch = getBatch(db, batchId);
    const { branch, repo, prUrl } = batch;
    if (stopped() || !landsItself(batch) || branch === null || repo === null || prUrl === null)
      return;
    const project = getProject(db, batch.projectId);
    const main = project.repoPath;
    let status: PullRequestStatus | null;
    let queued: boolean;
    try {
      status = await deps.gh.prStatus({ repo, ref: prUrl }, ghCall(deps, signal));
      // A push takes the pull request out of its base's merge queue, and the watch read it a round
      // ago: ask again just before. A queue that cannot be read is no answer, so nothing is pushed.
      queued =
        status?.state === PrState.Open
          ? await deps.gh.prInMergeQueue({ repo, url: prUrl }, ghCall(deps, signal))
          : false;
    } catch (error) {
      if (!stopped())
        deps.logger.warn({ batchId, err: detailOf(error) }, 'pull request not read to catch it up');
      return;
    }
    if (status?.state !== PrState.Open) return;
    if (queued) {
      deps.logger.info({ batchId, prUrl }, 'pull request is in the merge queue: not caught up');
      return;
    }
    // The watch saw this a round ago: a check that has appeared since, running or finished, is
    // never pushed over.
    if (
      cause === 'checks'
        ? !checksNeverStarted(status)
        : cause === 'base'
          ? conflicting(status)
          : !conflicting(status)
    )
      return;
    // A session that failed on a commit the pull request has moved past no longer holds the branch.
    if (status.headSha !== null) await endSupersededResolves(deps, batch, status.headSha, signal);
    if (cause === 'conflict') {
      // A session already made for this head says how the catch-up stands: nothing is merged again.
      const made = resolvesOf(db, batch).find((fix) => fix.ciFixHead === status.headSha);
      if (made !== undefined) {
        followResolve(batch, made);
        return;
      }
      const startedAt = deps.clock.now().getTime();
      const last = lastCatchUp.get(batchId);
      // Once per head until the retry time: a failure that raised its card is not tried every round.
      if (last?.head === status.headSha && startedAt - last.at < CATCH_UP_RETRY_MS) return;
      lastCatchUp.set(batchId, { head: status.headSha, at: startedAt });
    }
    /** Raises the one card; neither notice says the same thing as well. */
    const stop = (why: CatchUpStop): void => {
      if (cause !== 'conflict') {
        // Not a conflict: the watch's notice says why it is waiting, and a conflict card would not fit.
        deps.logger.warn({ batchId, prUrl, stop: why.kind }, 'checks not started again');
        return;
      }
      raise(deps.inbox, batch.projectId, prCards.catchUpStopped(getBatch(db, batchId), why));
      hideNotices(deps.state, batchId, [NOTICE_KEY.baseConflict, NOTICE_KEY.merge]);
      mergeAgain.add(batchId);
      deps.logger.warn({ batchId, prUrl, stop: why.kind }, 'pull request not caught up');
    };
    let made = false;
    let before: string | null = null;
    /** The head the base update wrote (its merge, then the generators' commit); null while none has. */
    let wrote: string | null = null;
    let pushed = false;
    let keptAt: string | null = null;
    /** The copy whose check failed, whose containers are stopped once its worktree is dealt with. */
    let failedAt: string | null = null;
    try {
      let holder = await deps.git.branchInUse(main, branch);
      const own = batch.worktreePath;
      // The batch's own worktree, kept after it shipped for a file 10db didn't seed: merged there, and kept.
      let kept =
        holder !== null && own !== null && samePath(comparablePath(holder), comparablePath(own));
      /** Leaves the catch-up to a later round, once the fix that has the branch has ended. */
      const waitForFix = (): void => {
        if (cause !== 'conflict') return;
        lastCatchUp.delete(batchId);
        showWaiting(batchId);
      };
      // A fix being cut takes the branch from the kept worktree, so nothing is merged there meanwhile.
      if (kept && fixesOf(db, batch).some(fixStillRuns)) {
        waitForFix();
        return;
      }
      if (holder !== null && !kept) {
        // A CI fix of this pull request that still runs lets go of the branch when it ends: asked
        // again next round. Until then the pull request says it conflicts, as no card does yet.
        const fix = fixHolding(batch, holder);
        if (fix !== undefined && fixStillRuns(fix)) {
          waitForFix();
          return;
        }
        // An ended fix's clean kept copy gives the branch up. Any other checkout keeps it, with a card.
        if ((await releaseFinishedCopy(deps, batch, holder)) !== 'released') {
          // The card for an ended fix's copy still names what conflicts, and says why it is there.
          const ended = fix !== undefined && FINISHED.includes(fix.state);
          if (ended && cause === 'conflict' && status.headSha !== null) {
            const held = { fix, path: holder, head: status.headSha };
            stop(await heldCopyStop(deps, batch, held, signal));
            return;
          }
          stop({
            kind: 'other',
            why: `${branch} is checked out at ${holder}, so 10db can't merge ${batch.baseBranch} into it. Close that checkout, or update the pull request on GitHub.`,
          });
          return;
        }
        holder = null;
      }
      if (own !== null && existsAsEntry(own)) {
        // Undefined when git can't read the worktree, which making it whole below answers.
        const current = await deps.git.currentBranch(own).catch(() => undefined);
        // A kept worktree a session was given the branch from takes it back first: making it whole
        // would replace it, and what it was kept for would go with it.
        if (current !== undefined && current !== branch) {
          // A fix on its way to the branch has it next.
          if (fixesOf(db, batch).some(fixStillRuns)) {
            waitForFix();
            return;
          }
          const why = await takeBackKeptBranch(deps.git, {
            main,
            path: own,
            branch,
            current,
            holder,
          });
          if (why !== null) {
            stop({ kind: 'other', why });
            return;
          }
          kept = true;
        }
      }
      // The branch as GitHub has it: a fix, or Update branch, may have moved it past the local one.
      const head = status.headSha;
      const tip = await deps.git.branchTip(main, branch);
      if (head === null) {
        if (tip === null) {
          stop({
            kind: 'other',
            why: `10db has no local branch ${branch} and GitHub did not say where the pull request's branch is.`,
          });
          return;
        }
      } else if (tip !== head) {
        if (!(await deps.git.hasCommit(main, head)))
          await deps.git.fetchCommit(main, head, networkCall(deps, signal));
        if (tip === null || (await deps.git.isAncestor(main, tip, head))) {
          // A checked-out branch can't be moved under its files: the kept worktree takes it as a merge.
          if (kept && batch.worktreePath !== null)
            await deps.git.mergeIntoBranch({
              repo: batch.worktreePath,
              branch,
              from: head,
              message: `Merge the pull request's branch ${branch} from GitHub`,
            });
          else await deps.git.fastForwardBranch(main, branch, head);
        } else if (await deps.git.isAncestor(main, head, tip)) {
          // Only the merge an earlier catch-up of this run wrote, and neither pushed nor put back, goes:
          // this one starts from the head. Anything else, a merge the builder made included, stays.
          const recorded = unpushedHead.get(batchId);
          if (recorded !== tip) {
            // When the tip descends from the merge 10db left unpushed, that merge is 10db's, not a
            // commit to push: only the commits after it are named.
            const ownMerge =
              recorded !== undefined && (await deps.git.isAncestor(main, recorded, tip))
                ? recorded
                : null;
            const extra = (await deps.git.commitsSince(main, ownMerge ?? head, tip)).reverse();
            const shown = extra.slice(0, 5).map((sha) => sha.slice(0, 7));
            const one = extra.length === 1;
            const them = one ? 'it' : 'them';
            // Pushing commits that sit on 10db's merge would push the merge too: they move onto the head first.
            const action =
              ownMerge === null
                ? ` Push ${them} to the pull request, or drop ${them} from the local branch.`
                : ` ${one ? 'It sits' : 'They sit'} on 10db's own unpushed merge ${ownMerge.slice(0, 7)}, which was not gated: pushing ${them} as ${one ? 'it is' : 'they are'} would push that merge too. Move ${them} onto the pull request's head with \`git rebase --onto ${head.slice(0, 7)} ${ownMerge.slice(0, 7)} ${branch}\` and push, or drop ${them} from the local branch.`;
            stop({
              kind: 'other',
              why: `${branch} here has ${one ? 'a commit' : `${String(extra.length)} commits`} the pull request's branch on GitHub lacks that 10db did not write (${shown.join(', ')}${extra.length > shown.length ? ', …' : ''}), so 10db left it alone.${action}`,
            });
            return;
          }
          unpushedHead.delete(batchId);
          await deps.git.rewindBranch(
            kept && batch.worktreePath !== null ? batch.worktreePath : main,
            branch,
            tip,
            head,
          );
        } else {
          stop({
            kind: 'other',
            why: `${branch} here and the pull request's branch on GitHub each have commits the other lacks, so 10db can't tell which is current.`,
          });
          return;
        }
      }
      // Where the branch stands before 10db merges into it: where it goes back to unless the merge is pushed.
      before = await deps.git.branchTip(main, branch);
      if (kept) keptAt = batch.worktreePath;
      let path = batch.worktreePath ?? '';
      if (!kept) {
        path = worktreePathFor(madeWorktreeRoot(deps.worktreeRoot), project, branch);
        // The catch-up's install, generators and gate run in the copy again, so it is torn down again.
        deps.state.write((w) => {
          patchBatch(w, batchId, { worktreePath: path });
          reopenPullRequestCopy(w, batchId);
        });
        made = true;
      }
      // Its own card says why when it refuses.
      if ((await ensureWorktreeWhole(deps, getBatch(db, batchId), signal)) === 'refused') return;
      if (stopped()) return;
      const check = shipCheck(project);
      let update: BaseUpdate | null = null;
      const bringBaseIn = async (): Promise<boolean> => {
        update = await deps.baseUpdates.beforeGate(batchId, signal, { forPullRequest: true });
        // The head 10db wrote, the generators' commit included: read from the answer, not the branch,
        // since the install and the generators run long enough for the builder to commit meanwhile.
        if (
          update.kind === 'merged' ||
          update.kind === 'uncarried' ||
          update.kind === 'unregenerated'
        )
          wrote = update.head;
        // A broken install still left its merge on the branch: it goes back with the others.
        else if (update.kind === 'install_broken' && update.head !== undefined) wrote = update.head;
        // A stop after the merge left it unpushed: it goes back too, and no later catch-up finds a
        // commit it takes for someone else's.
        else if (update.kind === 'aborted' && update.head !== undefined) wrote = update.head;
        return update.kind === 'merged';
      };
      if (check !== null) await wakeCopyStack(deps, { kind: 'batch', batchId }, signal);
      const gate = await deps.baseUpdates.gate(batchId, signal, async () => {
        if (check === null) {
          await bringBaseIn();
          return null;
        }
        return runGate(
          deps,
          getBatch(db, batchId),
          projectAtCheckout(project, path),
          signal,
          bringBaseIn,
        );
      });
      const brought = update as BaseUpdate | null;
      if (brought === null || brought.kind === 'aborted' || stopped()) return;
      if (brought.kind === 'not_merged') {
        if (brought.held?.reason !== 'conflict') {
          stop({ kind: 'other', why: brought.note });
          return;
        }
        const paths = brought.held.paths;
        // A session resolves it, once this job has let go of the branch.
        if (cause === 'conflict' && head !== null)
          return { head, paths, kept: keptAt === null ? null : { path: keptAt, branch } };
        stop({ kind: 'conflict', paths });
        return;
      }
      if (brought.kind === 'install_broken') {
        // Answered only for a merge this update made. The packages do not resolve, so no check could
        // start and the generators did not run: the merge is not pushed, and goes back.
        const left = brought.unregenerated ?? [];
        stop({
          kind: 'other',
          why: `${brought.note}\n\nNo ${check === null ? 'check' : check.kind === 'precheck' ? 'pre-check' : 'gate'} ran and nothing was pushed.${left.length === 0 ? '' : ` The merge's generated directories ${left.join(', ')} could not be regenerated.`}`,
        });
        return;
      }
      if (brought.kind === 'up_to_date') {
        // GitHub says conflict, the branch holds the base: its answer is stale, or the base moved again.
        deps.logger.info(
          { batchId, prUrl },
          'pull request conflicts but its branch holds the base',
        );
        return;
      }
      if (brought.kind === 'uncarried') {
        stop({ kind: 'other', why: `10db pushed nothing. ${brought.note}` });
        return;
      }
      if (brought.kind === 'unregenerated') {
        // The merge has the base's generated directories, without the batch's changes in them: with
        // or without a check, it is not pushed, and goes back with the others. The card says nothing
        // of that: it is raised before the rewind, which leaves a merge under a builder's commit.
        stop({
          kind: 'other',
          why: `${brought.note}\n\nNo ${check === null ? 'check' : check.kind === 'precheck' ? 'pre-check' : 'gate'} ran and nothing was pushed.`,
        });
        return;
      }
      if (check !== null) {
        if (gate === null) return;
        if (gate.timedOut || gate.exitCode !== 0) {
          failedAt = path;
          stop({
            kind: 'gate',
            name: check.kind === 'precheck' ? 'pre-check' : 'gate',
            logPath: gate.logPath,
            settled: (brought.kind === 'merged' ? (brought.resolved ?? []) : []).map((r) => r.path),
          });
          return;
        }
      }
      // A pull request that touches a guardrail path is never left armed under a push: auto-merge goes off
      // first, whatever this run remembers, and a refusal from GitHub stops the push.
      const { guardrail: hold, held } = await heldForBuilder(
        batch,
        main,
        await deps.git.branchTip(main, branch),
      );
      if (held) {
        try {
          await disarmBeforePush(batch, repo, prUrl, signal);
        } catch (error) {
          if (stopped()) return;
          stop({
            kind: 'other',
            why: `10db could not turn auto-merge off for this pull request, which is held for you, so it pushed nothing: ${detailOf(error)}`,
          });
          return;
        }
      }
      await pushBranch(deps, getBatch(db, batchId), project, branch, signal);
      pushed = true;
      showHold(batch, prUrl, hold);
      ensureHeldCard(batch, prUrl);
      const resolved = brought.kind === 'merged' ? (brought.resolved ?? []) : [];
      // The base update left this to the push: a merge put back renumbered nothing the batch holds.
      const renumbered = brought.kind === 'merged' ? (brought.renumbered ?? []) : [];
      if (renumbered.length > 0)
        showNotice(
          deps.state,
          batchId,
          migrationNotices.renumbered(
            getBatch(db, batchId).notices.find((n) => n.key === NOTICE_KEY.migrationsRenumbered),
            renumbered,
          ),
        );
      showNotice(
        deps.state,
        batchId,
        cause === 'checks'
          ? updateNotices.restarted(getBatch(db, batchId), resolved)
          : cause === 'base'
            ? updateNotices.baseRecovered(getBatch(db, batchId), resolved)
            : updateNotices.merged(getBatch(db, batchId), resolved),
      );
      hideNotices(deps.state, batchId, [NOTICE_KEY.baseConflict]);
      withdraw(deps.state, deps.inbox, batch.projectId, [prCardKey.catchUp(batchId)]);
      // A held pull request is not armed again: only the builder's Merge does that.
      if (!held) mergeAgain.add(batchId);
      deps.logger.info(
        { batchId, prUrl, files: resolved.map((r) => r.path) },
        'base merged into the pull request',
      );
    } catch (error) {
      if (stopped()) return;
      stop({
        kind: 'other',
        why: `10db hit an error while it merged ${batch.baseBranch} into the pull request: ${detailOf(error)}`,
      });
    } finally {
      if (made) await retire(batchId, signal);
      // After the retirement, whose teardown may need them.
      if (failedAt !== null) await stopCopyStack(deps, { kind: 'batch', batchId }, failedAt);
      // A merge that was not pushed is not kept: the next catch-up would find the branch ahead of
      // GitHub's, and, once the builder updates the pull request there, apart from it.
      if (pushed) unpushedHead.delete(batchId);
      else if (before !== null) {
        // The worktree it made may have stayed, for a stop or a failed teardown: the branch is
        // checked out there, so only there can it be put back.
        const at = keptAt ?? (made ? getBatch(db, batchId).worktreePath : null);
        await rewind(batchId, main, branch, before, wrote, at);
      }
    }
    return undefined;
  }

  /**
   * Puts a branch 10db merged into, and did not push, back where it was; a failure is logged. Only
   * the head the base update wrote (`wrote`) goes: a tip past it holds a commit the builder made
   * meanwhile, and a tip with no head written (a stop before the update answered) is not known to be
   * 10db's, so either stays, and the next catch-up's card names the commits.
   */
  async function rewind(
    batchId: BatchId,
    main: string,
    branch: string,
    to: string,
    wrote: string | null,
    /** The worktree that holds the branch; null when none does. */
    at: string | null,
  ): Promise<void> {
    let tip: string | null = null;
    try {
      tip = await deps.git.branchTip(main, branch);
      if (tip === null || tip === to) return;
      if (tip !== wrote) {
        deps.logger.warn(
          { batchId, branch, tip, wrote },
          'branch left as it is after a catch-up that was not pushed: it holds more than 10db wrote',
        );
        return;
      }
      await deps.git.rewindBranch(at ?? main, branch, tip, to);
      unpushedHead.delete(batchId);
    } catch (error) {
      // The merge stays on the branch: the next catch-up of this run may take it back from GitHub's head.
      if (tip !== null && tip !== to) unpushedHead.set(batchId, tip);
      deps.logger.warn(
        { batchId, branch, err: detailOf(error) },
        'branch not put back after a catch-up that was not pushed',
      );
    }
  }

  /**
   * Whether a CI fix or a resolve step still works, and so lets go of the branch by itself. A resolve
   * step's batch stays open after its session failed, so its run says whether it does.
   */
  function fixStillRuns(fix: BatchDto): boolean {
    return readConflictResolve(db, fix.id) !== null
      ? resolveStanding(db, fix) === ResolveStanding.Running
      : RUNNING_BATCH.includes(fix.state);
  }

  /**
   * The CI fix or resolve step of this batch's pull request whose worktree is `holder`. Only one
   * that still runs lets go of the branch by itself, so waiting for any other, such as one that failed
   * and kept its worktree, would hide that the pull request conflicts.
   */
  function fixHolding(batch: BatchDto, holder: string): BatchDto | undefined {
    const where = comparablePath(holder);
    return fixesOf(db, batch).find(
      (fix) => fix.worktreePath !== null && samePath(comparablePath(fix.worktreePath), where),
    );
  }

  /** Returns false when a drain holds it and nothing was queued; the watch must ask again. */
  function queueCatchUp(batchId: BatchId, cause: CatchUpCause): boolean {
    // A catch-up runs the shipping gate, so none begins during a drain.
    if (deps.holdShips?.()) return false;
    const batch = getBatch(db, batchId);
    if (!landsItself(batch) || catchingUp.has(batchId)) return true;
    catchingUp.add(batchId);
    deps.jobs.run(jobKey(batch, JobQueue.Ship), async (signal) => {
      try {
        await deps.git.operation(async () => {
          const wanted = await catchUpSteps(batchId, signal, cause);
          if (wanted !== undefined && !signal.aborted) await resolveConflict(batchId, wanted);
        });
      } finally {
        catchingUp.delete(batchId);
      }
    });
    return true;
  }

  /** Says the catch-up waits for what holds the branch: a session resolving it, or a CI fix. */
  function showWaiting(batchId: BatchId): void {
    const batch = getBatch(db, batchId);
    const resolving = resolvesOf(db, batch).some(
      (fix) => resolveStanding(db, fix) === ResolveStanding.Running,
    );
    showNotice(
      deps.state,
      batchId,
      resolving ? updateNotices.resolving(batch) : updateNotices.waiting(batch),
    );
  }

  /** Raises the catch-up's one card for a conflict; the notices that say the same go. */
  function cardConflict(batchId: BatchId, stop: CatchUpStop): void {
    const batch = getBatch(db, batchId);
    raise(deps.inbox, batch.projectId, prCards.catchUpStopped(batch, stop));
    hideNotices(deps.state, batchId, [NOTICE_KEY.baseConflict, NOTICE_KEY.merge]);
    mergeAgain.add(batchId);
    deps.logger.warn(
      { batchId, prUrl: batch.prUrl, stop: stop.kind },
      'pull request not caught up',
    );
  }

  /**
   * What the catch-up does once a session was made for the pull request's head: while it works, the
   * tasks say so; once it has failed, the one card, unless its own run or ship raised one already.
   */
  function followResolve(batch: BatchDto, fix: BatchDto): void {
    const standing = resolveStanding(db, fix);
    const resolve = readConflictResolve(db, fix.id);
    if (standing === ResolveStanding.Shipped || resolve === null) return;
    if (standing === ResolveStanding.Running) {
      hideNotices(deps.state, batch.id, [NOTICE_KEY.merge]);
      showNotice(deps.state, batch.id, updateNotices.resolving(getBatch(db, batch.id)));
      mergeAgain.add(batch.id);
      return;
    }
    if (resolve.carded) {
      hideNotices(deps.state, batch.id, [NOTICE_KEY.baseConflict]);
      return;
    }
    cardConflict(batch.id, {
      kind: 'resolve',
      paths: resolve.paths,
      why: resolveFailure(db, fix),
    });
    deps.state.write((w) => {
      markResolveCarded(w, fix.id);
    });
  }

  /** Starts the session that resolves the conflict, or says on a card why none could be. */
  async function resolveConflict(batchId: BatchId, wanted: ResolveWanted): Promise<void> {
    let start: ResolveStart;
    const { head, paths, kept } = wanted;
    try {
      start = await startConflictResolve({
        ctx: deps,
        root: getBatch(db, batchId),
        head,
        paths,
        letGo: async () => {
          if (kept === null) return null;
          const why = await releaseKeptBranch(deps.git, kept);
          // Said as soon as it is detached: it stays so whatever becomes of the session.
          if (why === null) {
            const { projectId } = getBatch(db, batchId);
            const notice = worktreeNotices.detached(kept.path, kept.branch, head, true);
            post(deps.inbox, projectId, notice);
          }
          return why;
        },
      });
    } catch (error) {
      start = { kind: 'refused', why: `10db could not start a session: ${detailOf(error)}` };
    }
    switch (start.kind) {
      case 'started':
        hideNotices(deps.state, batchId, [NOTICE_KEY.merge]);
        showNotice(deps.state, batchId, updateNotices.resolving(getBatch(db, batchId)));
        withdraw(deps.state, deps.inbox, getBatch(db, batchId).projectId, [
          prCardKey.catchUp(batchId),
        ]);
        mergeAgain.add(batchId);
        return;
      case 'wait':
        lastCatchUp.delete(batchId);
        showWaiting(batchId);
        return;
      case 'refused':
        cardConflict(batchId, { kind: 'conflict', paths: wanted.paths, reasons: start.why });
        return;
    }
  }

  /** A session resolved the conflict and its work is on the pull request: its tasks say so. */
  function sayResolved(rootId: BatchId, paths: readonly string[]): void {
    const root = getBatch(db, rootId);
    hideNotices(deps.state, rootId, [NOTICE_KEY.baseConflict]);
    showNotice(deps.state, rootId, updateNotices.resolved(root, paths));
    withdraw(deps.state, deps.inbox, root.projectId, [prCardKey.catchUp(rootId)]);
    mergeAgain.add(rootId);
  }

  const catchUp = (batchId: BatchId): void => {
    queueCatchUp(batchId, 'conflict');
  };
  const restartCi = (batchId: BatchId): boolean => queueCatchUp(batchId, 'checks');
  const catchUpToBase = (batchId: BatchId): boolean => queueCatchUp(batchId, 'base');

  function lineBusyNow(batchId: BatchId): string | null {
    if (catchingUp.has(batchId)) return 'a catch-up is running';
    if (retrying.has(batchId)) return 'a merge is being retried';
    if (unpushedHead.has(batchId)) return 'a merge 10db wrote is not pushed';
    const batch = getBatch(db, batchId);
    if (fixesOf(db, batch).some(fixStillRuns)) return 'a CI fix is running';
    return null;
  }

  async function lineBusy(
    batchId: BatchId,
    head: string,
    signal: AbortSignal,
  ): Promise<LineBranchCheck> {
    const busy = lineBusyNow(batchId);
    if (busy !== null) return { kind: 'busy', why: busy };
    const batch = getBatch(db, batchId);
    if (batch.branch === null) return { kind: 'free' };
    const main = getProject(db, batch.projectId).repoPath;
    try {
      const tip = await deps.git.branchTip(main, batch.branch);
      if (tip === null || tip === head) return { kind: 'free' };
      if (!(await deps.git.hasCommit(main, head)))
        await deps.git.fetchCommit(main, head, networkCall(deps, signal));
      // A local tip GitHub's head holds is behind it; one it doesn't hold has work GitHub hasn't seen.
      return (await deps.git.isAncestor(main, tip, head))
        ? { kind: 'free' }
        : { kind: 'not_free', why: "the local branch has commits GitHub's head lacks" };
    } catch (error) {
      return {
        kind: 'unchecked',
        why: `the local branch could not be checked: ${detailOf(error)}`,
      };
    }
  }

  function retryMerge(batchId: BatchId, opts: RetryMergeOptions = {}): void {
    const batch = getBatch(db, batchId);
    const again = mergeAgain.has(batchId) || opts.catchUpCardWasOpen === true;
    if (!landsItself(batch) || catchingUp.has(batchId) || retrying.has(batchId)) return;
    if (!again && !batch.notices.some((n) => n.key === NOTICE_KEY.merge)) return;
    const startedAt = deps.clock.now().getTime();
    const last = lastMergeRetry.get(batchId);
    if (!again && last !== undefined && startedAt - last < MERGE_RETRY_MS) return;
    lastMergeRetry.set(batchId, startedAt);
    retrying.add(batchId);
    const project = getProject(db, batch.projectId);
    deps.jobs.run(jobKey(batch, JobQueue.Ship), async (signal) => {
      // A function, so the check in the catch below is not narrowed away by this one.
      const stopped = (): boolean => signal.aborted;
      try {
        const now = getBatch(db, batchId);
        const { repo, prUrl } = now;
        if (stopped() || !landsItself(now) || repo === null || prUrl === null) return;
        mergeAgain.delete(batchId);
        // Never armed or merged here while the pull request touches a guardrail the builder has not merged.
        let hold: Awaited<ReturnType<typeof heldForBuilder>>;
        try {
          const { head, open } = await pullRequestHeadOf(
            now,
            repo,
            prUrl,
            project.repoPath,
            signal,
          );
          if (!open) return;
          hold = await heldForBuilder(now, project.repoPath, head);
        } catch (error) {
          if (stopped()) return;
          // Nothing says the pull request is clear of guardrails, so it is asked again once GitHub answers.
          mergeAgain.add(batchId);
          deps.logger.warn(
            { batchId, prUrl, err: detailOf(error) },
            'pull request not read for guardrail changes; merge not retried',
          );
          return;
        }
        showHold(now, prUrl, hold.guardrail);
        ensureHeldCard(now, prUrl);
        if (hold.held) {
          deps.logger.info({ batchId, prUrl }, 'pull request held for you: merge not retried');
          return;
        }
        await turnOnAutoMerge(
          now,
          repo,
          prUrl,
          signal,
          shipCheck(project)?.kind === 'precheck',
          // A re-arm only for a pull request known to have been armed; otherwise an error is the refused notice.
          again && autoMergeArmed.has(batchId),
        );
      } finally {
        retrying.delete(batchId);
      }
    });
  }

  const landing = createCopyLanding({
    ctx: deps,
    ...(deps.holdShips ? { holdShips: deps.holdShips } : {}),
    check: (batch, project, checkout, check, signal, afterBase) =>
      runShipCheck(batch, project, checkout, check, signal, afterBase),
    fail,
    resume,
  });

  return {
    recheckCopies() {
      const projects = new Set(
        listOpenLocalCopies(db).map((copy) => getBatch(db, copy.batchId).projectId),
      );
      for (const projectId of projects) landing.recheck(projectId);
    },
    catchUp,
    restartCi,
    catchUpToBase,
    retryMerge,
    lineBusyNow,
    lineBusy,
    armApproved,
    checkBatch,
    checkOpenBatches() {
      for (const batch of listBatches(db, { states: [BatchState.Open] })) checkBatch(batch.id);
    },
    checkSupersededBatches() {
      for (const batch of listBatches(db, { states: [BatchState.Open] })) {
        if (listWorkstreams(db, { batchId: batch.id }).some((m) => superseded(db, m)))
          checkBatch(batch.id);
      }
    },
    resume,
    releaseHeldGates: (projectId) => releases.release(projectId),
    ship,
    shipAnyway(batchId) {
      const batch = getBatch(db, batchId);
      const unfinished = unfinishedWork(batch);
      if (unfinished) throw unfinished;
      return ship(batchId);
    },
    shipWithout(batchId, workstreamId, kept) {
      const batch = getBatch(db, batchId);
      refusePassBatch(batch);
      if (batch.state !== BatchState.Open && batch.state !== BatchState.Failed)
        throw new ConflictError(
          `Batch "${batch.title}" is ${batch.state.toLowerCase()}; only an open or failed batch ships`,
        );
      const all = members(db, batchId);
      const left = all.find((m) => m.id === workstreamId);
      if (left?.state !== WorkstreamState.Failed)
        throw new ConflictError(`That run did not fail in batch "${batch.title}"`);
      const unfinished = unfinishedWork(batch);
      if (unfinished) throw unfinished;
      refuseWhileStopDue(batch);
      if (!all.some((m) => m.state === WorkstreamState.Done))
        throw new ConflictError(
          `Nothing would be left to ship: no other task in batch "${batch.title}" finished`,
        );
      refuseWhileHeld(batch);
      deps.jobs.run(jobKey(batch, JobQueue.Ship), (signal) =>
        deps.git.operation(() =>
          leaveOut(batchId, [workstreamId], kept ?? null, signal, new Set()),
        ),
      );
      return batch;
    },
    moreFixes(batchId, more, forceInside) {
      const batch = getBatch(db, batchId);
      refusePassBatch(batch);
      refuseLocalCopyFix(batch);
      deps.state.write((w) => {
        refuseUnlessFailed(getBatch(w.tx, batchId));
        grantMore(w, batchId, more, forceInside);
      });
      return ship(batchId);
    },
    fixWithNote(batchId, note, failure) {
      const batch = getBatch(db, batchId);
      refusePassBatch(batch);
      refuseLocalCopyFix(batch);
      deps.state.write((w) => {
        refuseUnlessFailed(getBatch(w.tx, batchId));
        const tasks = members(w.tx, batchId).map((m) => getTask(w.tx, m.taskId));
        const [first] = tasks;
        if (!first) throw new ConflictError(`Batch "${batch.title}" has no task to work beside`);
        settleLeftOutCards(
          w,
          transitionBatch(w, batchId, {
            to: BatchState.Open,
            patch: { failure: null },
            reason: "a fix task works on the builder's note",
          }),
        );
        resetCopyJournal(w, batchId);
        // One more allowed and one more filed: the builder's fix leaves the budget as it was.
        grantMore(w, batchId, 1, false);
        recordFix(w, batchId, null, deps.limits.maxFixAttempts);
        insertFixTask(w, batch, first, tasks, {
          title: gateFixTitle('gate', [], batch.title),
          description: `${note}\n\n${failure}`,
          check: 'gate',
        });
        // The card this answers closes with the answer, so it is not withdrawn here.
      });
      // The fix works in the copy, so what was stopped there starts again.
      deps.jobs.run(jobKey(batch, JobQueue.Ship), async (signal) => {
        await wakeCopyStack(deps, { kind: 'batch', batchId }, signal);
      });
      deps.onWorkQueued();
    },
    abandon(batchId, reason = 'abandoned by the builder') {
      const batch = getBatch(db, batchId);
      refusePassBatch(batch);
      const copy = getLocalCopy(db, batchId);
      // A landing that waits (nothing written in the folder) can be given up; one that may have written
      // it is settled first.
      const waiting = batch.state === BatchState.Shipping && copy !== null && copy.wait !== null;
      if (batch.state !== BatchState.Open && batch.state !== BatchState.Failed && !waiting)
        throw new ConflictError(
          `Batch "${batch.title}" is ${batch.state.toLowerCase()}; only an open or failed batch can be abandoned`,
        );
      if (copy !== null && isLivePromoting(copy))
        throw new ConflictError(
          `Batch "${batch.title}": a landing is settling in your folder; press Retry on its card to settle it first`,
        );
      const all = listWorkstreams(db, { batchId });
      const running = all.filter(
        (w) =>
          LANE_STATES.includes(w.state) ||
          (w.state === WorkstreamState.WaitingHuman && w.currentSessionId !== null) ||
          deps.isRunning(w.id),
      );
      if (running.length > 0)
        throw new ConflictError(
          `${String(running.length)} workstream(s) in batch "${batch.title}" are running: ${running.map((w) => w.taskTitle).join(', ')}. Cancel them first.`,
        );
      const toCancel = all.filter((w) => !isTerminal(w.state));
      const abandoned = deps.state.write((w) => {
        for (const ws of toCancel) {
          transitionWorkstream(w, ws.id, {
            to: WorkstreamState.Cancelled,
            fence: null,
            patch: { currentSessionId: null },
            reason: 'batch abandoned',
          });
          releaseClaims(w, ws.id);
          clearLease(w, ws.id);
        }
        if (batch.state === BatchState.Shipping) {
          transitionBatch(w, batchId, { to: BatchState.Failed, reason: 'abandoned while waiting' });
          resetCopyJournal(w, batchId);
        }
        const moved = transitionBatch(w, batchId, {
          to: BatchState.Abandoned,
          reason,
        });
        settleLeftOutCards(w, moved);
        clearGateFix(w, batchId);
        return moved;
      });
      for (const ws of toCancel) deps.inbox.cancelForWorkstream(ws.id);
      if (copy !== null) withdrawWaitCards(deps, batch.projectId, batchId);
      deps.jobs.run(jobKey(abandoned, JobQueue.Ship), async (signal) => {
        if (copy !== null) await retireCopy(deps, batchId, signal);
        else await afterEnd(batchId, abandoned.worktreePath, signal);
      });
      return abandoned;
    },
  };
}
