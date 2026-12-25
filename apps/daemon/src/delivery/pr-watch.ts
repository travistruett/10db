import {
  EventType,
  PassState,
  PullRequestChecks,
  type FailingCheckDto,
  PullRequestMergeBlocked,
  PullRequestState,
  type BatchDto,
  type BatchId,
  InvalidError,
  isBuilderCard,
  LandingProtection,
  type LandingDetail,
  type ProjectId,
  type PullRequestStatusDto,
  type RequiredCheckJobDto,
  type RequiredChecksDto,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  clearBatchNotice,
  findOpenByFoldKey,
  getBatch,
  getPass,
  listProjects,
  listWatchedPullRequests,
  patchBatch,
  recordPullRequestStatus,
  setBatchNotice,
  type BatchPatch,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import type { Clock, Timer } from '../clock';
import type { EventBus } from '../events';
import { CardTier } from '../inbox';
import {
  GhError,
  GhFailure,
  MergeBlocked,
  BaseCheckState,
  type BaseChecks,
  type BaseStatus,
  type GithubBudget,
  PrMergeable,
  PrState,
  type PullRequestStatus,
  type RequiredChecks,
  type WatchedCompare,
  type WatchedPullRequest,
} from '../github';
import { checksWithBaseFix, fileBaseFix, isBaseFix } from './base-ci-fix';
import { createBaseComparison } from './base-failure-match';
import { prCardKey, prCards, detailOf, type SharedFixOnCard } from './cards';
import { classifyCiFailures } from './ci-failure-class';
import {
  beginChecksSpell,
  endChecksSpell,
  followChecksCard,
  repairsOf,
  type AtCeiling,
  type QueueStalled,
} from './checks-card';
import { startCiFix } from './ci-fix';
import { CHECKS_START_MS, ciRerunStep } from './ci-rerun';
import { queuePassSettle, settleClosedPass } from './pass-settle';
import {
  readMergedPassChecks,
  recordPassPullRequest,
  storePassRequired,
  watchedAsPass,
} from './pass-watch';
import { createRefusedJobs } from './refused-jobs';
import { requiredOf, storedRequired } from './required-record';
import {
  clearBaseBrought,
  clearCiStop,
  deleteCiOutOfMoves,
  endFixesOfEndedPullRequests,
  raiseCiOutOfMovesWhenDue,
  readCiOutOfMoves,
  type FixEnds,
} from './ci-stop';
import { ghCall, postIn, raiseIn, rewriteIn, withdrawIn, type DeliveryContext } from './context';
import { clearGuardrailHold } from './guardrail-hold-card';
import type { LineBranchCheck } from './landing-line';
import { createLandingLineRound, landsItself } from './landing-line-round';
import type { LandingProtections } from './landing-protection';
import { recordLanding } from './landing-record';
import { mergedAwaitingLanding, pullRequestLandingDetails, unlandedRuns } from './pr-landing';
import {
  missingContexts,
  UNREPORTED_CHECK_MS,
  UnreportedCheckState,
  unreportedCheckState,
} from './required-check-missing';
import { endSharedFixWaits, followSharedFix } from './shared-ci-fix';
import { createStalledAutoMerge } from './stalled-auto-merge';
import { withdrawHeldCards } from './watchpoint-hold';
import {
  baseNotices,
  cancelledNoticeHead,
  cancelledNoticeKind,
  cancelledNotices,
  ciNotices,
  EMPTY_NO_RUNNER,
  FailedRerunOutcome,
  failedRerunHead,
  failedRerunNotices,
  failedRerunRecord,
  NOTICE_KEY,
  noRunnerNoticeHead,
  noRunnerNotices,
  noRunnerRecord,
  rerunNoticeHead,
  rerunNotices,
  rerunRecord,
  waitingOnBaseHead,
  waitingOnBaseNotice,
  waitingOnBaseRecord,
  waitingOnFixRecord,
  type CancelledWhy,
  type FailedRerunRecord,
  type NoRunnerRecord,
  type RerunRuns,
  type WaitingOnBaseRecord,
} from './notices';

/** How often the watch reads every followed pull request. */
const PR_WATCH_INTERVAL_MS = 2 * 60_000;

/** GitHub's refusal of `gh run rerun` on a run still in progress ("This workflow is already running"). */
const RUN_STILL_RUNNING = /already running/i;

/**
 * How many times 10db runs a job again that GitHub cancelled for want of a runner, for one head of a
 * pull request. A shortage of macOS runners can last hours; past this the builder is told once.
 */
const MAX_RUNNER_RERUNS = 3;
/** How long a pull request waits on a base that fails its checks before the failure counts as its own. */
const BASE_WAIT_MS = 60 * 60_000;
/**
 * How many reads in a row may leave a pull request's distance behind its base unsaid before the
 * landing line no longer counts as holding it for its turn: about an hour of rounds.
 */
export const UNREAD_BEHIND_MAX_ROUNDS = 30;
/**
 * How long, in minutes, a shortage of runners is given before each rerun, by the reruns made so far,
 * and after the last one before the builder is told. A shortage comes in bursts of hours, so a rerun
 * at once lands inside the same burst.
 */
const RUNNER_BACKOFF_MINUTES = [10, 20, 40, 20] as const;

/** Longest reason kept on a batch: it is shown in the UI. */
const MAX_REASON = 500;

/**
 * Failures of gh itself rather than of one pull request's read: every later read in the round would
 * fail the same way, or wait as long (a connection that times out takes as long for each). One ends
 * the round, so offline costs one wait, not one per pull request. Any other failure (`failed`: an
 * error GitHub answered with, about this pull request or for this read) leaves only its own pull
 * request unknown, and the round goes on.
 */
const GH_DOWN: ReadonlySet<GhFailure> = new Set([
  GhFailure.SignedOut,
  GhFailure.NotInstalled,
  GhFailure.Timeout,
  GhFailure.Unreachable,
  GhFailure.Aborted,
]);

/** The failed required check a removal from the merge queue reads as. */
const QUEUE_REMOVAL = 'Merge queue';

export const ghDown = (error: unknown): boolean =>
  error instanceof GhError && GH_DOWN.has(error.kind);

export interface PrWatch {
  /** Reads every followed pull request now, then every interval. */
  start(): void;
  /** Reads again soon, such as right after a batch shipped. A poke during a round queues one more. */
  poke(): void;
  /**
   * The gh card's Check again: pokes, and the next round that finds gh down raises a fresh gh card
   * if none is open, though every pull request it reads was unknown already. The answered card has
   * closed by then, and without this nothing would say gh still fails.
   */
  recheck(): void;
  /** The refused-jobs card's Try Now: the next round asks for the owner's refused runs again. */
  tryRefusedNow(owner: string): void;
  /** Stops the timer, aborts the gh call in flight and waits for the round to end. */
  stop(): Promise<void>;
  /** Settles once no round is running. */
  idle(): Promise<void>;
}

export interface RetryMergeOptions {
  readonly catchUpCardWasOpen?: boolean;
}

/** What the watch asks of the shipper for a pull request that merges by itself (`Shipper`). */
export interface PullRequestLanding {
  /**
   * The open pull request of a shipped batch that merges by itself conflicts with its base: merges the
   * base into its branch in a worktree made for it, checks the result as shipping does, pushes it onto
   * the pull request and retires the worktree. A conflict 10db can't settle, or a check that fails,
   * is one card that names the files. Queued in the ship queue; a call for a pull request already
   * queued, or not one 10db lands, does nothing.
   */
  catchUp(batchId: BatchId): void;
  /**
   * The open pull request's head has had minutes to get its required checks and has none at all:
   * merges the base into the pull request and pushes it, so GitHub starts its workflows on a new head.
   * Pushes nothing when the head has any check by the time the job runs, when the branch already holds
   * the base, or when the merge or its check fails; none of those raises a card, since the watch's
   * notice says the checks never started. Returns false when the shipper holds the ask (a drain for an
   * update is on) and did nothing: the watch counts it as not asked and asks again.
   */
  restartCi(batchId: BatchId): boolean;
  /**
   * The open pull request failed required checks the base failed too, and the base passes them
   * again: merges the base into it and pushes it, so its checks run on a head that holds the base's
   * fix. Pushes nothing when the branch already holds the base, and, as for a conflict, when the pull
   * request is in the merge queue, a running CI fix holds the branch, or it does not merge by itself.
   * Returns false when the shipper holds the ask (a drain is on): the watch asks again next round.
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
}

/** What a pull request waits on after 10db ran a head's failed checks again. */
interface RerunWait {
  /** The checks that wait: no fix starts while there are any. */
  readonly names: ReadonlySet<string>;
  /**
   * The Actions runs GitHub took the rerun of and has not ended: the checks card leaves out their
   * jobs, by link. Null while it has taken none, and the card then leaves out `names`.
   */
  readonly runs: ReadonlySet<string> | null;
}

const byName = (names: Iterable<string>): RerunWait => ({ names: new Set(names), runs: null });

const STATE_OF: Record<PrState, PullRequestState> = {
  [PrState.Open]: PullRequestState.Open,
  [PrState.Merged]: PullRequestState.Merged,
  [PrState.Closed]: PullRequestState.Closed,
};

/** A read gh gave no answer to; it is stored at the round's end, together with the gh card. */
interface Unanswered {
  readonly batch: BatchDto;
  readonly next: PullRequestStatusDto;
}

/**
 * The shipped batches that share one pull request: the batch that opened it (the root, which has no
 * `ciFixOf`) and the fix batches made for its failing checks. One read of the pull request serves
 * them all; the required checks and merge state are stored on the root alone.
 */
interface PullRequestGroup {
  readonly root: BatchDto;
  readonly members: readonly BatchDto[];
}

/** The watched batches grouped by pull request, in the order each pull request's first batch appears. */
function groupByPullRequest(batches: readonly BatchDto[]): PullRequestGroup[] {
  const byUrl = new Map<string, BatchDto[]>();
  for (const batch of batches) {
    const key = batch.prUrl ?? batch.id;
    byUrl.set(key, [...(byUrl.get(key) ?? []), batch]);
  }
  return [...byUrl.values()].flatMap((members) => {
    const root = members.find((member) => member.ciFixOf === null) ?? members[0];
    return root ? [{ root, members }] : [];
  });
}

const repoOf = (group: PullRequestGroup): string | null =>
  group.members.find((batch) => batch.repo !== null)?.repo ?? null;

/** The groups in watch order, starting after the one holding `after` while it is still watched. */
function startingAfter(
  groups: readonly PullRequestGroup[],
  after: BatchId | null,
): PullRequestGroup[] {
  const at =
    after === null ? -1 : groups.findIndex((g) => g.members.some((batch) => batch.id === after));
  return [...groups.slice(at + 1), ...groups.slice(0, at + 1)];
}

/**
 * Where a pull request's cancelled required check stands, for one head. In memory: a restart starts
 * from the stored rerun notice (the head 10db ran again) and the stored cancelled notice instead.
 */
interface CancelledRun {
  readonly head: string | null;
  /** Reads in a row that listed a cancelled check, before 10db ran it again. */
  streak: number;
  /** 10db ran the cancelled check(s) again, and when. */
  asked: boolean;
  askedAt: number;
  /**
   * The Actions runs GitHub took a rerun of for this head, each with the checks it reran: a refusal
   * of another run never repeats them, and the stored record names only these checks.
   */
  readonly rerun: Map<string, readonly { readonly name: string }[]>;
  /**
   * The stored rerun notice is an older one with no record of its runs: every run of this head
   * counts as run, since 10db can't tell which it took and a head is never run a second time.
   */
  readonly everyRunAsked: boolean;
  /** A read after the rerun listed no cancelled check: the rerun took, so a cancellation now is a second one. */
  active: boolean;
  /**
   * The notice shown, if any. 'stopped': 10db could not run a check, so it asks nothing more until
   * the checks clear. 'again': 10db ran the checks it names, and it still runs one it has not run.
   */
  notice: 'again' | 'stopped' | null;
}

/**
 * Follows the pull request of every shipped batch (decision `2026-10-29-pull-request-watch`): one
 * gh call at a time, on the injected clock, outside the delivery job queues so that ship and cut
 * never wait on it. It records each read on the batch and raises a card only when the stored status
 * changes, in the same write, so a restart or a dismissed card never raises again and a status is
 * never stored without its card. It never rejects.
 */
export function createPrWatch(input: {
  readonly ctx: DeliveryContext;
  readonly clock: Clock;
  readonly intervalMs?: number;
  /**
   * The account's GitHub limits, read after each round: near them, rounds come further apart (a poke
   * still reads at once). Without it every round is an interval after the last.
   */
  readonly budget?: GithubBudget;
  /**
   * Runs at the end of every round, also one that read nothing: the work that follows what the round
   * learned, such as deleting the branch of a pull request that merged. A rejection is logged.
   */
  readonly afterRound?: (signal: AbortSignal) => Promise<void>;
  /**
   * Starts a fix when a pull request's required check fails, putting the failing job's full log in
   * the fix batch's copy for its lane to read. Without it the watch only reads and records.
   */
  readonly ciFix?: true;
  /**
   * Starts the fix task of a base branch that stays red (`fileBaseFix`). Without it no such task is
   * filed, and a failure that outlives the wait on the base is each pull request's own.
   */
  readonly startTask?: (taskId: TaskId) => void;
  /**
   * Ends a fix whose pull request merged or closed while it was OPEN or FAILED: cancels each live
   * member through the runner, then abandons the batch through the shipper. Without it a fix runs on.
   */
  readonly endFixes?: FixEnds;
  /**
   * Lands the pull requests of batches that merge by themselves: brings the base into one that
   * conflicts with it, and merges one again that GitHub refused earlier. Without it a conflict is a
   * notice for the builder to resolve on GitHub.
   */
  readonly landing?: PullRequestLanding;
  /**
   * How each base lands pull requests. With it, and `landing`, a base that requires up-to-date
   * branches has its 10db pull requests moved onto it one at a time (`landing-line.ts`).
   */
  readonly landingLine?: Pick<LandingProtections, 'stored' | 'refreshDue' | 'setInLine'>;
  /**
   * Whether a fix's queued run can't start, so the fix corrects nothing and the builder is asked.
   * Without it a queued run is taken to be on its way.
   */
  readonly queueStalled?: QueueStalled;
  /**
   * Whether the project is at today's ceiling: a fix 10db started itself then waits for tomorrow, and
   * the builder is not asked. Without it no project is.
   */
  readonly atCeiling?: AtCeiling;
}): PrWatch {
  const { ctx, clock, budget, afterRound, ciFix, startTask, endFixes, landing, landingLine } =
    input;
  const queueStalled: QueueStalled = input.queueStalled ?? (() => false);
  const atCeiling: AtCeiling = input.atCeiling ?? (() => false);
  /**
   * Counts the work the watch has started that takes long enough for the shipper to push meanwhile (a
   * merge, a rerun, a job log download, a copy given up). A pull request read before such work is read
   * again before the watch acts on it (`readByRepository`).
   */
  let worked = 0;
  const noteWork = (): void => {
    worked += 1;
  };
  const stalledAutoMerge = createStalledAutoMerge({
    ctx,
    clock,
    isDown: ghDown,
    onWork: noteWork,
  });
  const intervalMs = input.intervalMs ?? PR_WATCH_INTERVAL_MS;
  const logger = ctx.logger.child({ module: 'pr-watch' });
  const controller = new AbortController();
  let timer: Timer | null = null;
  let current: Promise<void> | null = null;
  let again = false;
  let started = false;
  let stopped = false;
  /**
   * The batch whose read ended the last round, which the next round reads last: a pull request
   * whose read always ends a round (one that always times out) can't keep the others unread.
   */
  let resumeAfter: BatchId | null = null;
  /** The merged passes' batches `readMergedPassChecks` has had an answer for. */
  const passChecksAsked = new Set<BatchId>();
  /**
   * Each pull request whose head has no check while GitHub waits for a required one: the head, when
   * the watch first saw it so, and whether the shipper was asked to start CI again. In memory: a
   * restart counts the minutes again.
   */
  const awaitingRuns = new Map<BatchId, { head: string | null; since: number; asked: boolean }>();
  /**
   * Each pull request GitHub holds for a check while every check on its head has finished: the head,
   * since when the watch saw it so, and when it last read the base's rules for it (null: not yet). In
   * memory: a restart counts from the last check's finish time again.
   */
  const unreported = new Map<
    BatchId,
    { readonly head: string | null; readonly since: number; readAt: number | null }
  >();
  /** Whether GitHub cancelled each Actions job (by job id) for want of a runner: a job's record never changes. */
  const noRunnerJobs = new Map<string, boolean>();
  /** Which of a pull request's failing checks the base fails the same way. */
  const compareWithBase = createBaseComparison(ctx, noteWork);
  /**
   * The required checks that failed on a pull request's head, each with the jobs of its name that had
   * passed or were running when it first did: one a later job passes there was flaky.
   */
  const failedOnHead = new Map<
    BatchId,
    { readonly head: string; readonly checks: Map<string, ReadonlySet<string>> }
  >();
  /** When a head's runner shortage was first seen, or last rerun: the backoff counts from it. */
  const noRunnerSince = new Map<BatchId, { readonly head: string; readonly at: number }>();
  /**
   * The open pull requests whose failing required checks are not green on their base either, by root
   * batch: no fix starts for them, and when the base passes again their checks start over.
   */
  const waitingOnBase = new Map<
    BatchId,
    {
      readonly projectId: ProjectId;
      readonly repo: string;
      readonly branch: string;
      readonly prUrl: string;
      readonly checks: BaseChecks;
    }
  >();
  const lineRound =
    landing === undefined || landingLine === undefined
      ? undefined
      : createLandingLineRound({
          ctx,
          clock,
          landing,
          protections: landingLine,
          baseIsRed: (repo, branch) =>
            [...waitingOnBase.values()].some(
              (entry) => entry.repo === repo && entry.branch === branch,
            ),
          isDown: ghDown,
          onWork: noteWork,
        });
  /** Whether 10db's own pull request lands through the line: its base requires up-to-date branches. */
  const lineHolds = (root: BatchDto): boolean =>
    landingLine !== undefined &&
    root.repo !== null &&
    landsItself(root) &&
    landingLine.stored(root.repo, root.baseBranch) === LandingProtection.UpToDate;
  /** How far behind its base each pull request read this round, by root batch: null when it can't be said. */
  const behindNow = new Map<BatchId, number | null>();
  /** How many reads in a row left each open pull request's distance behind its base unsaid. */
  const behindUnread = new Map<BatchId, number>();
  /**
   * Whether the line will move this pull request itself: its base requires up-to-date branches and it
   * reads behind. Otherwise a recovered base is today's catch-up or rerun, never a wait for the line.
   */
  const lineWillMove = (root: BatchDto): boolean =>
    lineHolds(root) && (behindNow.get(root.id) ?? 0) > 0;
  /**
   * Whether the line has left this pull request out at this head. Its notices count too: the line
   * forgets a branch that was not free at the start of each round, to check it again.
   */
  const lineSkipped = (root: BatchDto, head: string): boolean =>
    lineRound?.skipped(root.id, head) === true ||
    getBatch(ctx.state.db, root.id).notices.some(
      (n) =>
        (n.key === NOTICE_KEY.landingLine || n.key === NOTICE_KEY.landingLineBranch) &&
        n.record === head,
    );
  /**
   * Whether this pull request is waiting its turn in the line, so no time bound on a wait ends it: the
   * line will move it, or GitHub has only lately stopped saying how far behind it is, and the line has
   * not left it out.
   */
  const heldForTurn = (root: BatchDto, head: string): boolean => {
    if (!lineHolds(root) || lineSkipped(root, head)) return false;
    const behind = behindNow.get(root.id) ?? null;
    return behind === null
      ? (behindUnread.get(root.id) ?? 0) < UNREAD_BEHIND_MAX_ROUNDS
      : behind > 0;
  };
  /** Each open pull request with a cancelled required check, by its root batch. */
  const cancelledRuns = new Map<BatchId, CancelledRun>();
  /**
   * The head each pull request was in the merge queue at, by root batch. A queue that lets go of a
   * pull request still at that head, with the pull request open, has removed it; one that lets go of
   * a pull request at another head was pushed over. In memory: the stored `queued` mark is what a
   * restart reads, and it has no head, so a pull request with no entry counts as unpushed.
   */
  const queuedAt = new Map<BatchId, string | null>();
  /** The head each pull request the queue removed failed at, by root batch: it reads as a failed required check. */
  const removedAt = new Map<BatchId, string | null>();
  /** Set by `recheck`; the next round to start takes it, so a round already running leaves it. */
  let recheckDue = false;
  /** The owners `tryRefusedNow` named, taken by the next round to start. */
  const tryDue = new Set<string>();

  const now = (): string => clock.now().toISOString();

  /** Asks GitHub to run an Actions run's failed jobs again: work (`noteWork`), whatever it answers. */
  function rerun(repo: string, runId: string, signal: AbortSignal): Promise<void> {
    noteWork();
    return ctx.gh.rerunFailed({ repo, runId }, ghCall(ctx, signal));
  }

  const refusedJobs = createRefusedJobs({
    ctx,
    clock,
    rerun,
    isDown: ghDown,
    stillRunning: (error) => RUN_STILL_RUNNING.test(detailOf(error)),
  });
  const endRefused = (groups: readonly PullRequestGroup[], complete: boolean): void => {
    refusedJobs.endRound(
      groups.map((group) => ({ rootId: group.root.id, repo: repoOf(group) })),
      complete,
    );
  };

  /**
   * A read that could not say where the pull request stands. The last known checks are kept, so a
   * failed read is not a transition: a dismissed failing-checks card stays dismissed when gh
   * answers again with the same checks.
   */
  function unknown(batch: BatchDto, reason: string): PullRequestStatusDto {
    return {
      state: PullRequestState.Unknown,
      checks: batch.pr?.checks ?? PullRequestChecks.Unknown,
      failingChecks: batch.pr?.failingChecks ?? [],
      checkedAt: now(),
      unknownReason: reason.slice(0, MAX_REASON),
    };
  }

  function answer(batch: BatchDto, read: PullRequestStatus | null): PullRequestStatusDto {
    if (read === null)
      return unknown(
        batch,
        `GitHub has no pull request at ${batch.prUrl ?? '(none)'} that gh can see. It, or its repository, may be deleted or closed to gh's account.`,
      );
    // What is stored is what the builder reads; every decision below reads `read` itself.
    const { checks, failingChecks } = read.report ?? read;
    return {
      state: STATE_OF[read.state],
      checks,
      failingChecks,
      checkedAt: now(),
      unknownReason: null,
    };
  }

  /**
   * Stores `next` and acts on the change from what was stored before, in the caller's write. A
   * batch that shares its pull request with its root passes `cards: false`: the root raises the
   * cards, so none is raised twice. The checks card of a failing pull request is `followChecksCard`'s,
   * later in the round.
   */
  function record(
    write: WriteContext,
    batch: BatchDto,
    next: PullRequestStatusDto,
    cards = true,
    /** A later run passed every failure GitHub lists, so none stands even while checks run. */
    recovered = false,
  ): void {
    // A merge is final: a failed or empty read after it never takes the batch back to the watched list.
    if (
      next.state !== PullRequestState.Merged &&
      getBatch(write.tx, batch.id).pr?.state === PullRequestState.Merged
    )
      return;
    recordPullRequestStatus(write, batch.id, next);
    if (!cards) return;
    const wasChecks = batch.pr?.checks ?? null;
    const wasState = batch.pr?.state ?? null;
    if (next.state === PullRequestState.Open && next.checks === PullRequestChecks.Failing) {
      if (wasChecks !== PullRequestChecks.Failing) beginChecksSpell(write, batch.id);
    } else if (next.state !== PullRequestState.Unknown) {
      // An unknown read keeps the last known checks, so it says nothing new about them.
      const ended =
        next.state === PullRequestState.Merged || next.state === PullRequestState.Closed;
      clearBatchNotice(write, batch.id, NOTICE_KEY.checksBeingFixed);
      if (
        ended ||
        next.checks === PullRequestChecks.Passing ||
        recovered ||
        // Right after a push GitHub can list no checks until the new runs appear, so one read of
        // none is not enough to say the failing checks are gone.
        (next.checks === PullRequestChecks.None && wasChecks === PullRequestChecks.None)
      ) {
        withdrawIn(write, batch.projectId, [prCardKey.checks(batch.id)]);
        endChecksSpell(write, batch, ended);
      }
    }
    // The builder's Drop It closed it, so it needs no card saying so.
    if (
      next.state === PullRequestState.Closed &&
      wasState !== PullRequestState.Closed &&
      !readCiOutOfMoves(write.tx, batch.id).dropped
    )
      raiseIn(write, batch.projectId, prCards.closed(batch));
  }

  /**
   * Keeps the batch's conflict notice in step with what GitHub says of the open pull request, in the
   * caller's write: a pull request that merges cleanly has no conflict to show (the builder resolved
   * it, or Update branch did), and one that conflicts says so on its tasks, without a card. A notice
   * the gate wrote already is kept, and GitHub still working it out changes nothing.
   */
  function followConflict(
    write: WriteContext,
    batch: BatchDto,
    read: PullRequestStatus | null,
  ): void {
    if (read?.state !== PrState.Open) return;
    if (read.mergeable === PrMergeable.Mergeable)
      clearBatchNotice(write, batch.id, NOTICE_KEY.baseConflict);
    else if (read.mergeable === PrMergeable.Conflicting) {
      const now = getBatch(write.tx, batch.id);
      // 10db brings the base in itself: it says so, or raises its one card, instead of this notice.
      if (landing !== undefined && now.autoMerge && now.ciFixOf === null) return;
      if (!now.notices.some((n) => n.key === NOTICE_KEY.baseConflict))
        setBatchNotice(write, batch.id, baseNotices.shippedConflict(now));
    }
  }

  /**
   * The projects with an open gh card. It is one card per daemon, but fold keys are per project
   * and the card's project can drop out of the watch (its last pull request merged) while the card
   * is open, so look in every project, not only the ones this round read.
   */
  function ghCardProjects(db: DbReader): ProjectId[] {
    return listProjects(db)
      .map((project) => project.id)
      .filter((id) => findOpenByFoldKey(db, id, prCardKey.ghUnavailable) !== undefined);
  }

  /**
   * Stores the reads gh gave no answer to with what they say about gh, in one write. gh is down
   * when a failure of gh itself ended the round, or when no read in it answered: then an open gh
   * card says how gh fails now, or one is raised in the project of the first pull request this
   * round turned unknown. A round gh answered with nothing down withdraws the card. `recheck`: the
   * builder answered the gh card's Check again, so the first pull request gh gave no answer to raises
   * the card, though it was unknown already.
   */
  function settle(
    unanswered: readonly Unanswered[],
    down: { readonly error: unknown } | null,
    answered: boolean,
    recheck: boolean,
  ): void {
    if (unanswered.length === 0 && (!answered || ghCardProjects(ctx.state.db).length === 0)) return;
    ctx.state.write((write) => {
      for (const { batch, next } of unanswered) record(write, batch, next);
      const open = ghCardProjects(write.tx);
      if (down !== null) {
        const text = prCards.ghUnavailableText(down.error);
        for (const id of open) {
          // A status card that gh now fails on in a way only the builder can fix becomes their ask
          // at once; one already theirs, or a status that stays a status, is only reworded.
          const card = findOpenByFoldKey(write.tx, id, prCardKey.ghUnavailable);
          if (text.tier === CardTier.Ask && card !== undefined && !isBuilderCard(card))
            raiseIn(write, id, text);
          else rewriteIn(write, id, text);
        }
        const first = recheck
          ? unanswered[0]
          : unanswered.find(({ batch }) => batch.pr?.state !== PullRequestState.Unknown);
        if (open.length === 0 && first !== undefined)
          raiseIn(write, first.batch.projectId, prCards.ghUnavailable(first.batch, down.error));
      } else if (answered) {
        for (const id of open) withdrawIn(write, id, [prCardKey.ghUnavailable]);
      }
    });
  }

  /**
   * Stores what the round read of an open pull request's required checks and of why GitHub will not
   * merge it, on the root batch only and only when that changes what the root holds. A merged or closed
   * pull request has no merge to block; its stored required checks stay, for "Merged · CI passed".
   * A required read gh could not answer (`required` null) leaves the stored checks as they were.
   * `queue`: whether the pull request is in the merge queue, null when that read gave no answer
   * (the stored mark then stays). A queued pull request is stored as `queued`, whatever else
   * GitHub says of its merge state.
   */
  function storeRequired(
    write: WriteContext,
    root: BatchDto,
    read: PullRequestStatus,
    required: RequiredChecks | null,
    queue: boolean | null,
  ): void {
    const now = getBatch(write.tx, root.id);
    let blocked: PullRequestMergeBlocked | null = null;
    if (read.state === PrState.Open) {
      const queued =
        queue === true || (queue === null && now.prMergeBlocked === PullRequestMergeBlocked.Queued);
      blocked = queued ? PullRequestMergeBlocked.Queued : read.mergeBlocked;
    }
    const nextRequired =
      required === null ? now.prRequired : storedRequired(required, read.headSha);
    const patch: BatchPatch = {
      ...(JSON.stringify(nextRequired) === JSON.stringify(now.prRequired)
        ? {}
        : { prRequired: nextRequired }),
      ...(blocked === now.prMergeBlocked ? {} : { prMergeBlocked: blocked }),
    };
    if (Object.keys(patch).length > 0) patchBatch(write, root.id, patch);
    // A stop ends when the checks pass or run again (a rerun, or a commit someone pushed), or when
    // the pull request merges or closes. The same write closes its card.
    if (
      now.ciStopped !== null &&
      (read.state !== PrState.Open ||
        required?.state === 'passing' ||
        required?.state === 'pending')
    )
      clearCiStop(write, root.id);
    // Checks that pass end the base's merge for good: a later failure is a new one.
    if (required?.state === 'passing') clearBaseBrought(write, root.id);
  }

  /**
   * Follows an open pull request through its base's merge queue, and returns the required checks the
   * round goes on with. A pull request in the queue is left alone (the caller pushes and starts
   * nothing for it). One the queue let go of while it is open and still at the head it was queued at has
   * been removed, as when its merge group failed: that reads as a failed required check, `Merge queue`,
   * with no job log to read (so 10db stops fixing with its card, and the task is Blocked), for as long
   * as the head is the one that failed. A new head, pushed by anyone, is read as its own checks say.
   * `queue` null: the read gave no answer, and nothing changes.
   */
  function followQueue(
    root: BatchDto,
    read: PullRequestStatus | null,
    required: RequiredChecks | null,
    queue: boolean | null,
  ): RequiredChecks | null {
    if (read?.state !== PrState.Open) {
      queuedAt.delete(root.id);
      removedAt.delete(root.id);
      return required;
    }
    if (queue === null) return required;
    // A removal is remembered in what was stored of the head, so a restart reads it again.
    const known = root.prRequired;
    if (
      known?.head === read.headSha &&
      known.failing.some((job) => job.name === QUEUE_REMOVAL && job.jobId === null)
    )
      removedAt.set(root.id, read.headSha);
    if (queue) {
      queuedAt.set(root.id, read.headSha);
      removedAt.delete(root.id);
      return required;
    }
    const was = root.prMergeBlocked === PullRequestMergeBlocked.Queued || queuedAt.has(root.id);
    const head = queuedAt.has(root.id) ? queuedAt.get(root.id) : read.headSha;
    queuedAt.delete(root.id);
    if (was && head === read.headSha) removedAt.set(root.id, read.headSha);
    else if (removedAt.has(root.id) && removedAt.get(root.id) !== read.headSha)
      removedAt.delete(root.id);
    if (required === null || required.state === 'failing' || !removedAt.has(root.id))
      return required;
    const removal: RequiredChecks['failing'][number] = {
      name: QUEUE_REMOVAL,
      link: root.prUrl,
      jobId: null,
      runId: null,
      description:
        'GitHub removed the pull request from the merge queue, as when the queue’s merge group failed',
    };
    return { ...required, state: 'failing', failing: [removal] };
  }

  /**
   * Follows a pull request whose head has no check at all while GitHub holds it for a required one:
   * its workflows never started, as when GitHub could not build the merge ref at push time and so
   * skipped them. The minutes a head gets for its runs to appear count from when the watch first saw
   * it so. Then it asks the shipper once to start CI again (a merge of the base pushed onto the pull
   * request) and gives the head that comes of it the same minutes; a head still without checks then,
   * or one the shipper may not push to, shows a notice on the batch. A pull request with any check on
   * its head is never asked for anything, and the notice goes when one appears.
   */
  function followMissingRuns(
    root: BatchDto,
    read: PullRequestStatus | null,
    required: RequiredChecks | null,
    queue: boolean | null,
  ): void {
    // A read that gave no answer says nothing: the count and the notice stay as they are.
    if (read === null) return;
    // The count and the notice end only when a check appears on the head, the pull request is no
    // longer open, or it conflicts (the catch-up for conflicts takes over). Or it is in the merge
    // queue (BLOCKED with its checks pending is the queue's waiting, not a head whose runs never
    // started, and a push would take it out of the queue), or the queue read gave no answer.
    const over =
      queue !== false ||
      read.state !== PrState.Open ||
      root.ciFixOf !== null ||
      read.checks !== PullRequestChecks.None ||
      (required !== null && required.state !== 'none') ||
      read.mergeBlocked === MergeBlocked.Conflicts ||
      read.mergeable === PrMergeable.Conflicting;
    // Any other read that is not BLOCKED on checks is ambiguous: GitHub reports UNKNOWN for a while
    // after each push and whenever the base moves. It neither counts nor resets.
    const missing =
      !over && required !== null && read.blockedOnChecks && read.mergeBlocked === null;
    if (!over && !missing) return;
    if (over) {
      awaitingRuns.delete(root.id);
      if (
        getBatch(ctx.state.db, root.id).notices.some((n) => n.key === NOTICE_KEY.checksNeverStarted)
      )
        ctx.state.write((write) => clearBatchNotice(write, root.id, NOTICE_KEY.checksNeverStarted));
      return;
    }
    const at = clock.now().getTime();
    const seen = awaitingRuns.get(root.id);
    const waiting = (seen?.head === read.headSha ? seen : undefined) ?? {
      head: read.headSha,
      since: at,
      asked: seen?.asked ?? false,
    };
    awaitingRuns.set(root.id, waiting);
    if (at - waiting.since < CHECKS_START_MS) return;
    if (!waiting.asked && landing !== undefined && root.autoMerge) {
      // A restart the shipper holds (a drain is on) stays unasked: no count, no notice, and the
      // first round after the hold ends asks it.
      if (landing.restartCi(root.id)) {
        waiting.asked = true;
        waiting.since = at;
      }
      return;
    }
    ctx.state.write((write) => {
      const now = getBatch(write.tx, root.id);
      if (!now.notices.some((n) => n.key === NOTICE_KEY.checksNeverStarted))
        setBatchNotice(write, root.id, ciNotices.neverStarted(now));
    });
  }

  /**
   * Follows a pull request GitHub holds for a required check though every check on its head has
   * finished (`unreportedCheckState`): `UNREPORTED_CHECK_MS` after its last check finished, it reads
   * the base's required contexts (rulesets and classic protection) and, when some reports on no check
   * of the head, shows one notice naming them and the fix; a missing context never reports by itself,
   * so this asks the builder for a change on GitHub. The rules are read again at most every
   * `UNREPORTED_CHECK_MS` while the notice is not up for the head. The notice goes when the pull
   * request stops waiting that way. Throws gh's failure only when gh itself is down.
   */
  async function followUnreported(
    root: BatchDto,
    read: PullRequestStatus,
    required: RequiredChecks | null,
    queue: boolean | null,
    signal: AbortSignal,
  ): Promise<void> {
    const state = unreportedCheckState({ batch: root, read, required, queue });
    if (state === UnreportedCheckState.Unclear) return;
    const stored = getBatch(ctx.state.db, root.id).notices.find(
      (n) => n.key === NOTICE_KEY.requiredCheckMissing,
    );
    const clear = (): void => {
      if (stored !== undefined)
        ctx.state.write((write) =>
          clearBatchNotice(write, root.id, NOTICE_KEY.requiredCheckMissing),
        );
    };
    if (state === UnreportedCheckState.Over) {
      unreported.delete(root.id);
      clear();
      return;
    }
    const head = read.headSha;
    const repo = root.repo;
    const base = read.baseRef ?? root.baseBranch;
    if (head === null || repo === null) return;
    // The notice for this head stands until the pull request stops waiting.
    if (stored?.record === head) return;
    const nowMs = clock.now().getTime();
    const seen = unreported.get(root.id);
    const track = seen?.head === head ? seen : { head, since: nowMs, readAt: null };
    unreported.set(root.id, track);
    if (nowMs - (read.checksFinishedAt ?? track.since) < UNREPORTED_CHECK_MS) return;
    if (track.readAt !== null && nowMs - track.readAt < UNREPORTED_CHECK_MS) return;
    track.readAt = nowMs;
    let contexts: ReadonlySet<string>;
    try {
      contexts = await ctx.gh.baseRequiredContexts({ repo, branch: base }, ghCall(ctx, signal));
    } catch (error) {
      if (controller.signal.aborted || ghDown(error)) throw error;
      logger.warn(
        { batchId: root.id, branch: base, err: detailOf(error) },
        "could not read the base's required checks",
      );
      return;
    }
    const missing = missingContexts(contexts, read.reported);
    if (missing.length === 0) {
      clear();
      return;
    }
    logger.info(
      { batchId: root.id, branch: base, missing },
      'pull request waits for required checks no workflow reports',
    );
    ctx.state.write((write) => {
      const now = getBatch(write.tx, root.id);
      setBatchNotice(write, root.id, ciNotices.requiredMissing(now, base, missing, head));
    });
  }

  /** Shows the cancelled-check notice on the batch, naming each check with its link. */
  function noticeCancelled(
    root: BatchDto,
    checks: RequiredChecks['cancelled'],
    why: CancelledWhy,
    head: string | null,
  ) {
    ctx.state.write((write) => {
      const now = getBatch(write.tx, root.id);
      setBatchNotice(write, root.id, cancelledNotices.stuck(now, checks, why, head));
    });
  }

  function clearCancelledNotice(rootId: BatchId): void {
    if (getBatch(ctx.state.db, rootId).notices.some((n) => n.key === NOTICE_KEY.checksCancelled))
      ctx.state.write((write) => clearBatchNotice(write, rootId, NOTICE_KEY.checksCancelled));
  }

  /**
   * Takes off the batch the notices that say 10db ran a cancelled check again, except the one for
   * `keepHead`. They are the stored record of a rerun, read back after a restart.
   */
  function clearRerunNotices(rootId: BatchId, keepHead: string | null): void {
    const stale = getBatch(ctx.state.db, rootId).notices.filter((n) => {
      const head = rerunNoticeHead(n.key);
      return head !== null && head !== keepHead;
    });
    if (stale.length === 0) return;
    ctx.state.write((write) => {
      for (const n of stale) clearBatchNotice(write, rootId, n.key);
    });
  }

  /**
   * Rewrites the stored rerun notice of `head` to say `state`, when it records runs GitHub took and
   * still leaves one to ask for (not done): the notice names a notice beside it or says what 10db
   * will do, and that stops being true when 10db stops at a check it cannot run, or the check it
   * stopped at clears. A head 10db finished asking for keeps its notice, which says neither.
   */
  function rewriteRerunNotice(
    rootId: BatchId,
    head: string | null,
    runs: RerunRuns,
    state: 'stopped' | 'cleared',
  ): void {
    if (head === null) return;
    const stored = getBatch(ctx.state.db, rootId).notices.find(
      (n) => rerunNoticeHead(n.key) === head,
    );
    if (stored === undefined || (rerunRecord(stored)?.done ?? true)) return;
    ctx.state.write((write) => {
      setBatchNotice(write, rootId, rerunNotices.ran(head, runs, state));
    });
  }

  /**
   * Follows an open pull request's cancelled required checks (a runner problem, say, or a run
   * GitHub stopped). A cancelled check is its own state, never pending: nothing runs for it, and the
   * pull request cannot merge. The second read in a row that lists one (a newer push's run replaces
   * a superseded one within minutes, and rerunning that old run could cancel the new one) runs its
   * Actions run again, once for the head. While another job of that run is still running, GitHub
   * refuses the rerun, so 10db waits for the run to finish before it counts a read. A run is never
   * run a second time: a check cancelled again after it ran (or still cancelled 10 minutes after the
   * rerun) shows a notice naming the check and its link, as does a check with no Actions run to
   * start. A check whose run was not in the rerun gets its own, by the same rule, so a notice that
   * says 10db ran a check is only ever about a run GitHub took. The notice goes when no check is
   * cancelled, also when a required check fails instead. A failing required check with a check still
   * cancelled, a conflict and a pull request that is no longer open leave all of it alone.
   * Throws gh's failure only when gh itself is down, so the next round asks again.
   */
  async function followCancelled(
    root: BatchDto,
    read: PullRequestStatus | null,
    required: RequiredChecks | null,
    queue: boolean | null,
    signal: AbortSignal,
  ): Promise<void> {
    if (read === null || required === null) return;
    if (
      read.state !== PrState.Open ||
      root.ciFixOf !== null ||
      read.mergeBlocked === MergeBlocked.Conflicts ||
      read.mergeable === PrMergeable.Conflicting
    ) {
      cancelledRuns.delete(root.id);
      clearCancelledNotice(root.id);
      clearRerunNotices(root.id, null);
      return;
    }
    // A pull request in the merge queue (or one whose queue read gave no answer) is left as it is: a
    // rerun would start a run on its head while the queue holds it. The count resumes after the queue.
    if (queue !== false) return;
    const cancelled = required.cancelled;
    // A failing check starts a fix, which pushes a new head: a cancelled one beside it is not the
    // question, and nothing is rerun or shown. With none cancelled the read carries on only to correct
    // what is stored (the rerun notice, the cancelled-check notice): it returns before any rerun.
    if (required.state === 'failing' && cancelled.length > 0) return;
    // A cancelled notice stored for another head names that head's checks: it is gone once the pull
    // request moves on, so it neither stops 10db nor stays up for the new head.
    const storedCancelled = getBatch(ctx.state.db, root.id).notices.find(
      (n) => n.key === NOTICE_KEY.checksCancelled,
    );
    // A notice with no head (stored by a daemon from before the record field) is left alone: the
    // batch stores no head of its pull request to compare it with, so it is read as 'stopped' below
    // and goes when the checks clear. Rerunning on a guess could run a head's check twice.
    const storedFor = storedCancelled === undefined ? null : cancelledNoticeHead(storedCancelled);
    if (storedFor !== null && storedFor !== read.headSha) clearCancelledNotice(root.id);
    const storedNotices = getBatch(ctx.state.db, root.id).notices;
    // The rerun is stored on the batch, so a daemon that restarted after it reads the head as asked.
    clearRerunNotices(root.id, read.headSha);
    let seen = cancelledRuns.get(root.id);
    const storedRerun =
      seen === undefined && read.headSha !== null
        ? storedNotices.find((n) => rerunNoticeHead(n.key) === read.headSha)
        : undefined;
    if (storedRerun !== undefined && read.headSha !== null) {
      const record = rerunRecord(storedRerun);
      const partial = record !== null && !record.done;
      const shown = storedNotices.find((n) => n.key === NOTICE_KEY.checksCancelled);
      // The kind is stored with the notice. One stored by an older daemon has none: a partial
      // rerun that shows a notice then stopped at a run GitHub refused outright.
      const shownKind = (shown && cancelledNoticeKind(shown)) ?? (partial ? 'stopped' : 'again');
      seen = {
        head: read.headSha,
        // A rerun that left a run to ask for already counted its reads: the next one asks again.
        streak: partial ? 1 : 0,
        asked: !partial,
        // The time of the rerun isn't stored: the minutes a run gets to start count from this read.
        askedAt: clock.now().getTime(),
        // The runs GitHub took are never run again; a partial record leaves the rest to ask for.
        rerun: record === null ? new Map<string, { name: string }[]>() : record.runs,
        everyRunAsked: record === null,
        active: false,
        notice: shown === undefined ? null : shownKind,
      };
      cancelledRuns.set(root.id, seen);
    }
    const sameHead = seen?.head === read.headSha;
    if (cancelled.length === 0) {
      if (seen !== undefined && sameHead) {
        // Rerun: it took. Not rerun: the cancellation went away by itself (a newer run).
        if (seen.asked) seen.active = true;
        seen.streak = 0;
        // A rerun notice that still left a run to ask for named the notice beside it, or said 10db
        // runs the rest as soon as GitHub allows (the run finished by itself): neither holds now.
        rewriteRerunNotice(root.id, read.headSha, seen.rerun, 'cleared');
        seen.notice = null;
      } else cancelledRuns.delete(root.id);
      clearCancelledNotice(root.id);
      return;
    }
    const stored = getBatch(ctx.state.db, root.id).notices.some(
      (n) => n.key === NOTICE_KEY.checksCancelled,
    );
    let track: CancelledRun;
    if (seen !== undefined && sameHead) track = seen;
    else {
      // A new head starts over. After a restart a stored notice with no rerun record is one 10db
      // stopped at without running anything: it stands, and only a stored rerun record counts as asked.
      if (seen !== undefined) clearCancelledNotice(root.id);
      track = {
        head: read.headSha,
        streak: 0,
        asked: false,
        askedAt: 0,
        rerun: new Map(),
        everyRunAsked: false,
        active: false,
        notice: seen === undefined && stored ? 'stopped' : null,
      };
    }
    cancelledRuns.set(root.id, track);
    // The checks whose run 10db has not run for this head. Only the others may be called cancelled again.
    const notRun = track.everyRunAsked
      ? []
      : cancelled.filter((job) => job.runId === null || !track.rerun.has(job.runId));
    if (track.notice === 'stopped' || (track.notice === 'again' && notRun.length === 0)) return;
    const at = clock.now().getTime();
    if (track.asked && notRun.length === 0) {
      track.streak = 0;
      if (track.active || at - track.askedAt >= CHECKS_START_MS) {
        track.notice = 'again';
        noticeCancelled(root, cancelled, { kind: 'again' }, read.headSha);
      }
      return;
    }
    const runs = [...new Set(notRun.flatMap((job) => (job.runId === null ? [] : [job.runId])))];
    // GitHub refuses to rerun a run that is still in progress (another of its jobs is running), so
    // the cancelled one waits for its run to finish: no read counts, nothing is rerun or shown.
    if (required.pending.some((job) => job.runId !== null && runs.includes(job.runId))) return;
    track.streak += 1;
    if (track.streak < 2) return;
    const repo = root.repo;
    // A check with no Actions run (a commit status from another CI) has nothing 10db can run.
    if (repo === null || notRun.some((job) => job.runId === null)) {
      track.notice = 'stopped';
      // A run refused as still running is not asked for now: the rerun notice stops saying it is.
      rewriteRerunNotice(root.id, read.headSha, track.rerun, 'stopped');
      noticeCancelled(root, notRun, { kind: 'no_run' }, read.headSha);
      return;
    }
    // Stored as soon as GitHub takes each run, before the next call: a daemon killed between two
    // reruns must not run this head a second time. It names only the checks GitHub took, over every
    // round, since a check it took stops being listed as cancelled once it runs.
    const storeRerun = (state: 'asking' | 'refused' | 'done'): void => {
      if (read.headSha === null) return;
      const headSha = read.headSha;
      ctx.state.write((write) => {
        setBatchNotice(write, root.id, rerunNotices.ran(headSha, track.rerun, state));
      });
    };
    // A run GitHub took earlier this head is never in `runs`, whichever run it refused after it.
    for (const runId of runs) {
      try {
        await rerun(repo, runId, signal);
      } catch (error) {
        if (controller.signal.aborted || ghDown(error)) throw error;
        // The run is still going (a job gh doesn't list as required, say): ask again next round.
        if (RUN_STILL_RUNNING.test(detailOf(error))) return;
        logger.warn(
          { batchId: root.id, err: detailOf(error) },
          'could not run a cancelled check again',
        );
        track.notice = 'stopped';
        // The runs GitHub took stay on record as not done, so a restart does not read the head as
        // fully asked, but the notice stops saying 10db will ask for the refused one.
        if (track.rerun.size > 0) storeRerun('refused');
        const notTaken = notRun.filter((job) => job.runId === null || !track.rerun.has(job.runId));
        noticeCancelled(root, notTaken, { kind: 'refused', detail: detailOf(error) }, read.headSha);
        return;
      }
      track.rerun.set(
        runId,
        cancelled.filter((job) => job.runId === runId),
      );
      storeRerun('asking');
    }
    // Every run is asked for: the record says so, so a restart does not ask again.
    storeRerun('done');
    track.asked = true;
    track.askedAt = at;
    track.active = false;
    // A check cancelled from here on starts from its first read, and a notice shown before this
    // rerun names checks it did not run: the minutes after it decide what to say.
    track.streak = 0;
    track.notice = null;
  }

  /** Takes off the notices of runner-shortage reruns for any head but `keepHead`, and the card that went with them. */
  function clearNoRunner(rootId: BatchId, keepHead: string | null): void {
    const root = getBatch(ctx.state.db, rootId);
    const stale = root.notices.filter((n) => {
      const head = noRunnerNoticeHead(n.key);
      return head !== null && head !== keepHead;
    });
    const carded = findOpenByFoldKey(ctx.state.db, root.projectId, prCardKey.noRunner(rootId));
    if (stale.length === 0 && (keepHead !== null || carded === undefined)) return;
    ctx.state.write((write) => {
      for (const n of stale) clearBatchNotice(write, rootId, n.key);
      if (stale.length > 0 || keepHead === null)
        withdrawIn(write, root.projectId, [prCardKey.noRunner(rootId)]);
    });
  }

  /** Whether GitHub cancelled the job for want of a runner. A job's record never changes, so it is read once. */
  async function hadNoRunner(
    repo: string,
    jobId: string,
    rootId: BatchId,
    signal: AbortSignal,
  ): Promise<boolean> {
    const known = noRunnerJobs.get(jobId);
    if (known !== undefined) return known;
    try {
      const answer = await ctx.gh.jobHadNoRunner({ repo, jobId }, ghCall(ctx, signal));
      noRunnerJobs.set(jobId, answer);
      return answer;
    } catch (error) {
      if (controller.signal.aborted || ghDown(error)) throw error;
      // Not read, so the job is an ordinary cancelled check for now and is looked at again next round.
      logger.warn(
        { batchId: rootId, jobId, err: detailOf(error) },
        'could not read a cancelled job',
      );
      return false;
    }
  }

  /**
   * Runs again a required job GitHub cancelled because no hosted runner picked it up (the job has no
   * runner, no steps and the annotation "not acquired by Runner of type hosted"): a shortage of
   * runners, not a failure of the code, so no CI fix starts and no card is raised until the limit.
   * Reruns it after a backoff (`RUNNER_BACKOFF_MINUTES`), up to `MAX_RUNNER_RERUNS` for one head of the pull request; the count is the
   * stored notice's record, so a restart keeps it and a new head starts from zero. Still stuck a
   * last wait after the limit, it raises one card naming the job and the attempts. A cancelled job that had a runner or ran a step,
   * and a run a person cancelled, are no case of this and stay for `followCancelled`. Returns the
   * required checks without the jobs it dealt with. Throws gh's failure only when gh itself is down.
   */
  async function followNoRunner(
    root: BatchDto,
    read: PullRequestStatus | null,
    required: RequiredChecks | null,
    queue: boolean | null,
    signal: AbortSignal,
  ): Promise<RequiredChecks | null> {
    if (read === null) return required;
    if (read.state !== PrState.Open || root.ciFixOf !== null) {
      clearNoRunner(root.id, null);
      return required;
    }
    if (required === null) return required;
    const repo = root.repo;
    const head = read.headSha;
    if (
      repo === null ||
      head === null ||
      queue !== false ||
      required.cancelled.length === 0 ||
      read.mergeBlocked === MergeBlocked.Conflicts ||
      read.mergeable === PrMergeable.Conflicting ||
      // A failing check starts a fix that pushes a new head: a cancelled job beside it is not the question.
      required.state === 'failing'
    ) {
      if (head !== null) clearNoRunner(root.id, head);
      return required;
    }
    clearNoRunner(root.id, head);
    const stored = getBatch(ctx.state.db, root.id).notices.find(
      (n) => noRunnerNoticeHead(n.key) === head,
    );
    const record = (stored && noRunnerRecord(stored)) ?? EMPTY_NO_RUNNER;
    const shortage: RequiredChecks['cancelled'] = [];
    const others: RequiredChecks['cancelled'] = [];
    for (const job of required.cancelled) {
      const isShortage =
        job.jobId !== null &&
        (record.jobs.includes(job.jobId) || (await hadNoRunner(repo, job.jobId, root.id, signal)));
      (isShortage ? shortage : others).push(job);
    }
    if (shortage.length === 0) return required;
    const rest: RequiredChecks = { ...required, cancelled: others };
    const fresh = shortage.filter((job) => job.jobId !== null && !record.jobs.includes(job.jobId));
    if (fresh.length === 0) return rest;
    const names = [...new Set([...record.names, ...fresh.map((job) => job.name)])];
    const nowMs = clock.now().getTime();
    const since = noRunnerSince.get(root.id);
    if (since?.head !== head) {
      noRunnerSince.set(root.id, { head, at: nowMs });
      return rest;
    }
    const wait = RUNNER_BACKOFF_MINUTES[Math.min(record.attempts, MAX_RUNNER_RERUNS)] ?? 0;
    if (nowMs - since.at < wait * 60_000) return rest;
    if (record.attempts >= MAX_RUNNER_RERUNS) {
      if (record.carded) return rest;
      const next: NoRunnerRecord = { ...record, names, carded: true };
      ctx.state.write((write) => {
        const now = getBatch(write.tx, root.id);
        setBatchNotice(
          write,
          root.id,
          noRunnerNotices.of(head, next, 'stopped', MAX_RUNNER_RERUNS),
        );
        raiseIn(write, root.projectId, prCards.noRunner(now, names, record.attempts));
      });
      return rest;
    }
    const runs = [...new Set(fresh.flatMap((job) => (job.runId === null ? [] : [job.runId])))];
    // GitHub refuses to rerun a run another of whose jobs is still going: wait for it to finish.
    if (required.pending.some((job) => job.runId !== null && runs.includes(job.runId))) return rest;
    let done: NoRunnerRecord = record;
    // Stored as soon as GitHub takes each run, before the next call, so a daemon killed between two
    // reruns does not run this head's job a third time. All the runs of one round are one attempt.
    const store = (state: 'ran' | 'refused', detail = ''): void => {
      ctx.state.write((write) => {
        setBatchNotice(
          write,
          root.id,
          noRunnerNotices.of(head, done, state, MAX_RUNNER_RERUNS, detail),
        );
      });
    };
    for (const runId of runs) {
      const ofRun = fresh.filter((job) => job.runId === runId);
      const next = {
        ...done,
        attempts: record.attempts + 1,
        jobs: [...done.jobs, ...ofRun.flatMap((job) => (job.jobId === null ? [] : [job.jobId]))],
        names,
      };
      try {
        await rerun(repo, runId, signal);
      } catch (error) {
        if (controller.signal.aborted || ghDown(error)) throw error;
        // The run is still going (a job gh doesn't list as required, say): ask again next round.
        if (RUN_STILL_RUNNING.test(detailOf(error))) return rest;
        logger.warn(
          { batchId: root.id, err: detailOf(error) },
          'could not rerun a job with no runner',
        );
        // Counted and never asked for again: a refusal that repeated would otherwise ask every round.
        done = next;
        store('refused', detailOf(error));
        continue;
      }
      done = next;
      store('ran');
    }
    noRunnerSince.set(root.id, { head, at: nowMs });
    return rest;
  }

  /**
   * Remembers which required checks failed on the head, and when the same head's checks pass, raises
   * one card per check that failed first, counting how often it did. Cards are per project, so a
   * restart loses only the failure not yet seen to pass.
   */
  function noteFlaky(
    root: BatchDto,
    read: PullRequestStatus | null,
    required: RequiredChecks | null,
  ): void {
    if (read?.state !== PrState.Open || required === null || root.ciFixOf !== null) {
      failedOnHead.delete(root.id);
      return;
    }
    const known = failedOnHead.get(root.id);
    const head = read.headSha;
    if (head === null) return;
    const passed = required.passed ?? [];
    if (required.state === 'failing') {
      const entry =
        known?.head === head ? known : { head, checks: new Map<string, ReadonlySet<string>>() };
      for (const { name } of required.failing) {
        if (entry.checks.has(name)) continue;
        const others = [...passed, ...required.pending].filter((job) => job.name === name);
        entry.checks.set(
          name,
          new Set(others.flatMap((job) => (job.jobId === null ? [] : [job.jobId]))),
        );
      }
      failedOnHead.set(root.id, entry);
      return;
    }
    if (required.state !== 'passing' || known?.head !== head) return;
    // A head whose failed checks 10db ran again is `followFailedRerun`'s: it says which flaked.
    if (getBatch(ctx.state.db, root.id).notices.some((n) => failedRerunHead(n.key) === head)) {
      failedOnHead.delete(root.id);
      return;
    }
    // A check the read leaves out, or lists as skipped, has not passed: it waits for a read that says.
    const flaked = [...known.checks].flatMap(([name, before]) =>
      passed.some((job) => job.name === name && (job.jobId === null || !before.has(job.jobId)))
        ? [name]
        : [],
    );
    if (flaked.length === 0) return;
    for (const name of flaked) known.checks.delete(name);
    if (known.checks.size === 0) failedOnHead.delete(root.id);
    ctx.state.write((write) => {
      for (const name of flaked) countFlaky(write, root, name, head);
    });
  }

  /** Posts the flaky-check notice for `name` in the caller's write: a flake asks nothing of the builder. */
  function countFlaky(write: WriteContext, root: BatchDto, name: string, head: string): void {
    postIn(write, root.projectId, prCards.flakyCheck(name, { head, prUrl: root.prUrl }));
  }

  /** Settles a head's rerun as flaked, in one write with the count: it is counted once. */
  function storeFlaked(
    root: BatchDto,
    head: string,
    record: FailedRerunRecord,
    names: readonly string[],
  ): void {
    ctx.state.write((write) => {
      setBatchNotice(
        write,
        root.id,
        failedRerunNotices.of(head, { ...record, outcome: FailedRerunOutcome.Flaked }),
      );
      for (const name of names) countFlaky(write, root, name, head);
    });
  }

  /**
   * A pull request GitHub merged as soon as the rerun passed: the read that finds it merged is the
   * last one, and its checks may be the first to show the pass. Nothing else is left to settle.
   */
  function followMergedRerun(
    root: BatchDto,
    read: PullRequestStatus | null,
    required: RequiredChecks | null,
  ): void {
    if (read === null || required === null || read.headSha === null) return;
    const head = read.headSha;
    const stored = getBatch(ctx.state.db, root.id).notices.find(
      (n) => failedRerunHead(n.key) === head,
    );
    const record = stored === undefined ? null : failedRerunRecord(stored);
    if (record === null) return;
    const step = ciRerunStep({
      record,
      change: [],
      failing: required.failing,
      pending: required.pending,
      cancelled: required.cancelled,
      passed: required.passed ?? [],
      now: clock.now().getTime(),
    });
    if (step.kind === 'flaked') storeFlaked(root, head, record, step.names);
  }

  /** Takes off the failed-check rerun notices for any head but `keepHead`: a new commit starts over. */
  function clearFailedRerun(rootId: BatchId, keepHead: string): void {
    const stale = getBatch(ctx.state.db, rootId).notices.filter((n) => {
      const head = failedRerunHead(n.key);
      return head !== null && head !== keepHead;
    });
    if (stale.length === 0) return;
    ctx.state.write((write) => {
      for (const n of stale) clearBatchNotice(write, rootId, n.key);
    });
  }

  /**
   * Runs a head's failing required checks again once, before a fix starts or the checks card is
   * raised, when the base does not fail them the same way: a flaky test fails one run and passes the next. A check
   * that fails again on the rerun is the change's, as before; one that passes was flaky, and a card
   * names it with the head. The record is stored on the batch as soon as GitHub takes each run, so a
   * restart never runs the head's checks a second time. Returns what waits on the rerun
   * (`RerunWait`). Only for a pull request 10db fixes: open, not a fix's, out of the merge queue,
   * with no conflict. A check the base
   * failed, which waited on it, is never rerun here: the wait asks for its run itself. Throws gh's
   * failure only when gh itself is down.
   */
  async function followFailedRerun(
    root: BatchDto,
    read: PullRequestStatus | null,
    required: RequiredChecks | null,
    queue: boolean | null,
    reads: Map<string, Promise<BaseStatus | null>>,
    signal: AbortSignal,
  ): Promise<RerunWait> {
    const held = byName([]);
    const repo = root.repo;
    if (
      ciFix === undefined ||
      read?.state !== PrState.Open ||
      root.ciFixOf !== null ||
      required === null ||
      queue !== false ||
      read.mergeBlocked === MergeBlocked.Conflicts ||
      read.mergeable === PrMergeable.Conflicting ||
      repo === null
    )
      return held;
    const head = read.headSha;
    const branch = read.baseRef;
    if (head === null || branch == null) return held;
    clearFailedRerun(root.id, head);
    const notices = getBatch(ctx.state.db, root.id).notices;
    const stored = notices.find((n) => failedRerunHead(n.key) === head);
    const record = stored === undefined ? null : failedRerunRecord(stored);
    // A record that can't be read still says the head was run again: it never is a second time.
    if (stored !== undefined && record === null) return held;
    let change: RequiredCheckJobDto[] = [];
    if (record === null && required.state === 'failing') {
      const waited = notices.find((n) => waitingOnBaseHead(n.key) === head);
      const onBase = new Set(
        waited === undefined ? [] : (waitingOnBaseRecord(waited)?.checks ?? []),
      );
      const status = await readBase(repo, branch, reads, signal);
      const { failing } = requiredOf(required);
      const { checks } = await compareWithBase({ repo, base: status, failing, signal });
      // Only an Actions job is run again: its new job id is what says the rerun failed too.
      change = classifyCiFailures(failing, checks).change.filter(
        (job) => job.runId !== null && job.jobId !== null && !onBase.has(job.name),
      );
    }
    const step = ciRerunStep({
      record,
      change,
      failing: required.failing,
      pending: required.pending,
      cancelled: required.cancelled,
      passed: required.passed ?? [],
      now: clock.now().getTime(),
    });
    const store = (next: FailedRerunRecord, detail?: string): void => {
      ctx.state.write((write) => {
        setBatchNotice(write, root.id, failedRerunNotices.of(head, next, detail));
      });
    };
    switch (step.kind) {
      case 'none':
        return held;
      case 'hold':
        if (record === null) return byName(step.names);
        return {
          names: new Set(step.names),
          // A run whose rerun was cancelled has ended: its other failures are waited on no longer.
          runs: new Set(
            record.runs.filter(
              (run) =>
                !required.cancelled.some(
                  (job) => job.runId === run && record.names.includes(job.name),
                ),
            ),
          ),
        };
      case 'failedAgain':
        if (record !== null) store({ ...record, outcome: FailedRerunOutcome.Failed });
        return held;
      case 'flaked':
        if (record !== null) storeFlaked(root, head, record, step.names);
        return held;
      case 'unconfirmed':
        if (record !== null)
          ctx.state.write((write) => {
            setBatchNotice(
              write,
              root.id,
              failedRerunNotices.unconfirmed(head, record, step.names),
            );
          });
        // These checks are not failing, so holding them would only hold back another check's fix.
        return held;
      case 'rerun':
        break;
    }
    const at = clock.now().getTime();
    const taken: string[] = [];
    const ofTaken = (): FailedRerunRecord => {
      const jobs = change.filter((job) => job.runId !== null && taken.includes(job.runId));
      return {
        runs: [...taken],
        jobs: jobs.flatMap((job) => (job.jobId === null ? [] : [job.jobId])),
        names: [...new Set(jobs.map((job) => job.name))],
        at,
        outcome: FailedRerunOutcome.Rerun,
      };
    };
    for (const runId of step.runs) {
      try {
        await rerun(repo, runId, signal);
      } catch (error) {
        if (controller.signal.aborted || ghDown(error)) throw error;
        // The run is still going (a job gh doesn't list as required, say): ask again next round.
        if (RUN_STILL_RUNNING.test(detailOf(error))) {
          if (taken.length === 0) return byName(change.map((job) => job.name));
          break;
        }
        logger.warn({ batchId: root.id, err: detailOf(error) }, 'could not rerun a failed check');
        // Refused outright: the failure goes on as the change's, and the head is never asked again.
        if (taken.length === 0) {
          store(
            {
              runs: [],
              jobs: [],
              names: [...new Set(change.map((job) => job.name))],
              at,
              outcome: FailedRerunOutcome.Refused,
            },
            detailOf(error),
          );
          return held;
        }
        break;
      }
      taken.push(runId);
      store(ofTaken());
    }
    return { names: new Set(ofTaken().names), runs: new Set(taken) };
  }

  /**
   * The checks not green on a pull request's base, read once a round per branch; null when the read
   * fails (every failing check then counts as the pull request's own).
   */
  function readBase(
    repo: string,
    branch: string,
    reads: Map<string, Promise<BaseStatus | null>>,
    signal: AbortSignal,
  ): Promise<BaseStatus | null> {
    const key = prCardKey.baseRed(repo, branch);
    let read = reads.get(key);
    if (read === undefined) {
      read = ctx.gh
        .baseChecks({ repo, branch }, ghCall(ctx, signal))
        .then((status) => refusedJobs.base(repo, status, signal))
        .catch((error: unknown) => {
          if (ghDown(error)) throw error;
          logger.warn({ repo, branch, err: detailOf(error) }, 'could not read the base checks');
          return null;
        });
      reads.set(key, read);
    }
    return read;
  }

  /**
   * Sorts a pull request's failing required checks into the base's and its own; one the base fails
   * another way (`createBaseComparison`) is its own. Returns the checks a fix is for, or null while the
   * pull request waits: no failing check is green on the base, or the base has passed them and the pull
   * request's checks are being run again on a new head.
   * The wait is stored on the batch (a restart keeps it). A base still failing after `BASE_WAIT_MS`
   * gets one fix task of its own (`fileBaseFix`), which every pull request failing those checks goes
   * on waiting for. A check no fix of the base answers for, one the base only cancelled or still
   * runs included, is then the pull request's own.
   */
  async function followBase(
    root: BatchDto,
    head: string,
    branch: string | null,
    required: RequiredChecksDto,
    reads: Map<string, Promise<BaseStatus | null>>,
    signal: AbortSignal,
  ): Promise<RequiredChecksDto | null> {
    const repo = root.repo;
    // The fix of the base never waits on it: the checks it fails are its own to fix.
    if (repo === null || branch === null || head === '' || isBaseFix(ctx.state.db, root))
      return required;
    clearWaitingNotices(root, head);
    const stored = getBatch(ctx.state.db, root.id).notices.find(
      (n) => waitingOnBaseHead(n.key) === head,
    );
    const was = stored === undefined ? null : waitingOnBaseRecord(stored);
    const now = clock.now().getTime();
    const {
      checks: base,
      differs,
      matched,
    } = await compareWithBase({
      repo,
      base: await readBase(repo, branch, reads, signal),
      failing: required.failing,
      signal,
    });
    const sorted = classifyCiFailures(required.failing, base);
    const names = sorted.base.map((job) => job.name);
    const record: WaitingOnBaseRecord = {
      since: was?.since ?? now,
      checks: was?.checks ?? names,
      asked: was?.asked ?? false,
      fixing: was?.fixing ?? false,
      // With nothing left on the base, the jobs it was waited for stay named.
      matched: names.length > 0 ? matched : (was?.matched ?? []),
    };
    const store = (next: WaitingOnBaseRecord): void => {
      ctx.state.write((write) => {
        setBatchNotice(write, root.id, waitingOnBaseNotice(head, branch, next));
      });
    };
    /** Waits for the base on these checks, and leaves the others to the pull request. */
    const waitOn = (checks: readonly string[]): RequiredChecksDto | null => {
      waitingOnBase.set(root.id, {
        projectId: root.projectId,
        repo,
        branch,
        prUrl: root.prUrl ?? '',
        // A check the base could not be read for is waited on as a failing one.
        checks: new Map(checks.map((name) => [name, base?.get(name) ?? BaseCheckState.Failing])),
      });
      const rest = required.failing.filter((job) => !checks.includes(job.name));
      return rest.length === 0 ? null : { ...required, failing: rest };
    };
    const own = (): RequiredChecksDto => {
      waitingOnBase.delete(root.id);
      return required;
    };
    const fixing = was?.fixing === true;
    // A pull request held for its turn in the line waits for it, however long.
    const outlived =
      was !== null &&
      !fixing &&
      !(was.asked && heldForTurn(root, head)) &&
      now - was.since >= BASE_WAIT_MS;
    if ((fixing || outlived) && sorted.base.length > 0) {
      if (startTask === undefined) return own();
      const filed = await fileBaseFix({
        ctx,
        root,
        repo,
        branch,
        // Only a failure is a task: a run the base cancelled or still runs has nothing to fix.
        failing: sorted.base.filter((job) => base?.get(job.name) === BaseCheckState.Failing),
        now,
        signal,
        onWork: noteWork,
      });
      if (filed === 'later') return waitOn(names);
      if (filed !== null) startTask(filed);
      const fixed = checksWithBaseFix(ctx.state.db, root, branch, now);
      const covered = names.filter((name) => fixed.has(name));
      if (covered.length === 0) return own();
      if (!fixing || was.checks.join() !== covered.join())
        store({ ...record, checks: covered, asked: false, fixing: true });
      return waitOn(covered);
    }
    // The base could not be read: the wait goes on while its fix is still expected.
    if (fixing && base === null) {
      const fixed = checksWithBaseFix(ctx.state.db, root, branch, now);
      return was.checks.every((name) => fixed.has(name)) ? waitOn(was.checks) : own();
    }
    // The base fails a check this head waited on another way: merging the base in would not help it.
    if (names.length === 0 && was?.checks.some((name) => differs.has(name)) === true) {
      clearWaitingNotices(getBatch(ctx.state.db, root.id), null);
      return own();
    }
    // A wait that outlived the bound with no fix of the base is over.
    if (outlived) return own();
    if (sorted.base.length > 0) {
      if (
        was?.checks.join() !== names.join() ||
        JSON.stringify(was.matched) !== JSON.stringify(matched)
      )
        store({ ...record, checks: names });
      return waitOn(names);
    }
    // The base passes what this head waited on, which ran before the base's fix.
    if (was !== null && base !== null) {
      waitingOnBase.delete(root.id);
      if (!was.asked) {
        const asked = await askNewHead(root, required, signal);
        // After a fix of the base, the checks asked for get the whole wait to report.
        if (asked)
          // The wait starts over when the base recovers, so a pull request the line never moves has the whole
          // bound to show its checks pass on the recovered base.
          store({
            ...record,
            since: fixing || lineHolds(root) ? now : record.since,
            asked: true,
            fixing: false,
          });
      }
      return null;
    }
    return own();
  }

  /** Takes the waiting-on-base notices off the batch, except the one for `keepHead`. */
  function clearWaitingNotices(root: BatchDto, keepHead: string | null): void {
    const stale = root.notices.filter((n) => {
      const head = waitingOnBaseHead(n.key);
      return head !== null && head !== keepHead;
    });
    if (stale.length === 0) return;
    ctx.state.write((write) => {
      for (const n of stale) clearBatchNotice(write, root.id, n.key);
    });
  }

  /**
   * Asks for the checks to run on a head that holds the base: the shipper merges the base in and
   * pushes when the batch lands itself; a batch the builder merges has its failed jobs run again.
   * False when something was not asked (a drain holds the shipper, or a run is still going), so the next
   * round asks again.
   */
  async function askNewHead(
    root: BatchDto,
    required: RequiredChecksDto,
    signal: AbortSignal,
  ): Promise<boolean> {
    // On a base that requires up-to-date branches the line moves the pull request in its turn: a catch-up
    // of every waiting one would each push a head that was checked against a base already out of date.
    if (lineWillMove(root)) return true;
    if (landing !== undefined && root.autoMerge) return landing.catchUpToBase(root.id);
    const repo = root.repo;
    if (repo === null) return false;
    const runs = new Set(
      required.failing.flatMap((job) => (job.runId === null ? [] : [job.runId])),
    );
    let stillRunning = false;
    for (const runId of runs) {
      try {
        await rerun(repo, runId, signal);
      } catch (error) {
        if (controller.signal.aborted || ghDown(error)) throw error;
        // GitHub reruns nothing of a run that is still going: the next round asks again.
        if (RUN_STILL_RUNNING.test(detailOf(error))) stillRunning = true;
        else
          logger.warn({ batchId: root.id, err: detailOf(error) }, 'could not rerun after the base');
      }
    }
    return !stillRunning;
  }

  /**
   * Asks the shipper to merge the base into a pull request whose branch lacks it, so GitHub tests a
   * fresh merge (a rerun of a failed job keeps the old one). Resolves whether it was asked: false when
   * the branch holds the base (or GitHub did not say), the pull request is not one 10db lands, or the
   * landing line moves it in its turn.
   */
  async function bringBaseIn(root: BatchDto, signal: AbortSignal): Promise<boolean> {
    const { repo, prUrl, branch } = root;
    if (
      landing === undefined ||
      !root.autoMerge ||
      repo === null ||
      prUrl === null ||
      branch === null ||
      lineWillMove(root)
    )
      return false;
    const reads = await ctx.gh.watchPullRequests(
      {
        repo,
        urls: [prUrl],
        compares: new Map([[prUrl, { base: root.baseBranch, head: branch }]]),
      },
      ghCall(ctx, signal),
    );
    const read = reads.get(prUrl);
    const behind = read === undefined || 'error' in read ? null : read.behindBy;
    return behind !== null && behind > 0 && landing.catchUpToBase(root.id);
  }

  /**
   * One card per base branch that blocks pull requests, naming those that wait on it; withdrawn when
   * none waits any more. A base whose checks are only still running raises none, and an open card
   * then says it is being checked. `seen`: the card key and project of each branch a pull request
   * read this round.
   */
  function syncBaseCards(seen: ReadonlyMap<string, ProjectId>): void {
    const waiting = new Map<
      string,
      { repo: string; branch: string; checks: Map<string, BaseCheckState>; prUrls: string[] }
    >();
    for (const { repo, branch, checks, prUrl } of waitingOnBase.values()) {
      const key = prCardKey.baseRed(repo, branch);
      const entry = waiting.get(key) ?? {
        repo,
        branch,
        checks: new Map<string, BaseCheckState>(),
        prUrls: new Array<string>(),
      };
      for (const [name, state] of checks) entry.checks.set(name, state);
      entry.prUrls.push(prUrl);
      waiting.set(key, entry);
    }
    ctx.state.write((write) => {
      for (const [key, projectId] of seen) {
        const entry = waiting.get(key);
        if (entry === undefined) {
          withdrawIn(write, projectId, [key]);
          continue;
        }
        const card = prCards.baseRed({
          repo: entry.repo,
          branch: entry.branch,
          checks: entry.checks,
          waiting: entry.prUrls.toSorted(),
        });
        if (findOpenByFoldKey(write.tx, projectId, key) !== undefined)
          rewriteIn(write, projectId, card);
        else if ([...entry.checks.values()].some((state) => state !== BaseCheckState.Checking))
          raiseIn(write, projectId, card);
      }
    });
  }

  /**
   * One card per repository and base branch whose pull requests wait on a CI fix another of them
   * carries, naming both; withdrawn when none waits. `groups`: the pull requests the round read.
   */
  function syncSharedFixCards(groups: readonly PullRequestGroup[]): void {
    const branches = new Map<string, { projectId: ProjectId; repo: string; branch: string }>();
    const branchOf = (root: BatchDto, repo: string): string =>
      `${root.projectId}\0${repo}\0${root.baseBranch}`;
    for (const { root } of groups)
      if (root.repo !== null)
        branches.set(branchOf(root, root.repo), {
          projectId: root.projectId,
          repo: root.repo,
          branch: root.baseBranch,
        });
    /** By branch, then by the lead's pull request: the checks left to it and who waits. */
    const waiting = new Map<string, Map<string, SharedFixOnCard>>();
    for (const { root } of groupByPullRequest(listWatchedPullRequests(ctx.state.db))) {
      if (root.repo === null || root.prUrl === null) continue;
      const key = branchOf(root, root.repo);
      for (const wait of waitingOnFixRecord(getBatch(ctx.state.db, root.id).notices).waits) {
        const fix = getBatch(ctx.state.db, wait.lead).prUrl;
        if (fix === null) continue;
        const fixes = waiting.get(key) ?? new Map<string, SharedFixOnCard>();
        const entry = fixes.get(fix) ?? { fix, checks: new Set(), waiting: new Map() };
        entry.checks.add(wait.check);
        entry.waiting.set(root.prUrl, root.autoMerge);
        waiting.set(key, fixes.set(fix, entry));
      }
    }
    ctx.state.write((write) => {
      for (const [key, { projectId, repo, branch }] of branches) {
        const fixes = waiting.get(key);
        if (fixes === undefined) {
          withdrawIn(write, projectId, [prCardKey.sharedFix(repo, branch)]);
          continue;
        }
        const card = prCards.sharedFix({ repo, branch, fixes: [...fixes.values()] });
        if (findOpenByFoldKey(write.tx, projectId, card.foldKey) === undefined)
          raiseIn(write, projectId, card);
        else rewriteIn(write, projectId, card);
      }
    });
  }

  async function round(signal: AbortSignal): Promise<void> {
    await readAll(signal);
    if (!signal.aborted) await readMergedPassChecks(ctx, passChecksAsked, signal);
    // After the reads, so a merge or close this round recorded ends its fixes in the same round.
    if (endFixes !== undefined && !signal.aborted)
      await endFixesOfEndedPullRequests(ctx, endFixes, signal);
  }

  /**
   * Reads a round's pull requests: those of one repository in one query, made when the round reaches
   * the first of them. When the watch has done work since that query (`worked`), the next pull
   * request's turn asks again, for it and the repository's others the round has not reached. Throws as
   * the query did, or with the error GitHub answered about this one.
   */
  function readByRepository(groups: readonly PullRequestGroup[], signal: AbortSignal) {
    // The pull requests of each repository the round has yet to reach.
    const ahead = new Map<string, Set<string>>();
    for (const group of groups) {
      const repo = repoOf(group);
      const url = group.root.prUrl;
      if (repo !== null && url !== null) ahead.set(repo, (ahead.get(repo) ?? new Set()).add(url));
    }
    // Where each of 10db's own pull requests stands against its base, asked in the same query.
    const compares = new Map<string, WatchedCompare>();
    for (const { root } of groups)
      if (
        lineRound !== undefined &&
        landsItself(root) &&
        root.prUrl !== null &&
        root.branch !== null &&
        root.repo !== null &&
        // Only where the line may act: a base known not to need it costs nothing to ask.
        landingLine?.stored(root.repo, root.baseBranch) !== LandingProtection.None &&
        landingLine?.stored(root.repo, root.baseBranch) !== LandingProtection.MergeQueue
      )
        compares.set(root.prUrl, { base: root.baseBranch, head: root.branch });
    const reads = new Map<
      string,
      {
        readonly after: number;
        readonly answer: Promise<ReadonlyMap<string, WatchedPullRequest>>;
      }
    >();
    return async (repo: string, url: string) => {
      const urls = ahead.get(repo) ?? new Set<string>();
      let read = reads.get(repo);
      if (read?.after !== worked) {
        const answer = ctx.gh.watchPullRequests(
          { repo, urls: [...urls], compares },
          ghCall(ctx, signal),
        );
        read = { after: worked, answer };
        reads.set(repo, read);
      }
      urls.delete(url);
      const found = (await read.answer).get(url);
      if (found === undefined)
        throw new GhError(GhFailure.Failed, `the read of ${repo} left out ${url}`);
      if ('error' in found) throw found.error;
      return found;
    };
  }

  /**
   * What a merged pull request records for each finished run that has no landing row, read before the
   * write: it is git's work. Null while the pull request is not merged or GitHub has not named its merge
   * commit, which a later read tries again.
   */
  async function mergedLandings(
    root: BatchDto,
    read: PullRequestStatus | null,
    required: RequiredChecks | null,
  ): Promise<Map<WorkstreamId, LandingDetail> | null> {
    if (read?.state !== PrState.Merged) return null;
    const { headSha, mergeSha, mergedAt } = read;
    if (headSha === null || mergeSha === null || mergedAt === null) return null;
    try {
      const runs = unlandedRuns(ctx.state.db, root);
      if (runs.length === 0) return null;
      return await pullRequestLandingDetails({ db: ctx.state.db, git: ctx.git }, runs, {
        root: getBatch(ctx.state.db, root.id),
        required: required === null ? null : { ...requiredOf(required), head: headSha },
        runs: required?.runs ?? null,
        read: { url: read.url, headSha, mergeSha, mergedAt },
      });
    } catch (error) {
      logger.warn(
        { batchId: root.id, err: detailOf(error) },
        'could not read the runs of a merged pull request for their landing',
      );
      return null;
    }
  }

  async function readAll(signal: AbortSignal): Promise<void> {
    const recheck = recheckDue;
    recheckDue = false;
    for (const owner of tryDue) refusedJobs.tryNow(owner);
    tryDue.clear();
    const watched = listWatchedPullRequests(ctx.state.db);
    // A merged pull request is read again until each of its finished runs has a landing row.
    const known = new Set(watched.map((batch) => batch.id));
    const merged = mergedAwaitingLanding(ctx.state.db, clock.now().getTime()).filter(
      (batch) => !known.has(batch.id),
    );
    // A round that picks up where an ended one stopped has not read every pull request.
    const resumed = resumeAfter !== null;
    const groups = startingAfter(groupByPullRequest([...watched, ...merged]), resumeAfter);
    if (groups.length === 0) {
      endRefused(groups, true);
      return;
    }
    lineRound?.begin();
    behindNow.clear();
    const unanswered: Unanswered[] = [];
    // The failing checks of each base read this round, by repository and branch.
    const baseReads = new Map<string, Promise<BaseStatus | null>>();
    // The base-red card keys of the pull requests read this round, with their project.
    const seenBases = new Map<string, ProjectId>();
    let ended: { readonly error: unknown; readonly at: BatchId } | null = null;
    let failed: { readonly error: unknown } | null = null;
    let answered = false;
    const readPullRequest = readByRepository(groups, signal);
    // One pull request is read once, whoever shares it: a root batch and its fix batches.
    for (const group of groups) {
      const { root, members } = group;
      if (signal.aborted) return;
      if (ended !== null) {
        for (const batch of members)
          unanswered.push({ batch, next: unknown(batch, detailOf(ended.error)) });
        continue;
      }
      const repo = repoOf(group);
      if (repo === null || root.prUrl === null) {
        ctx.state.write((write) => {
          for (const batch of members)
            record(
              write,
              batch,
              unknown(batch, `10db has no repository recorded for "${batch.title}"`),
              batch.id === root.id,
            );
        });
        continue;
      }
      let found: Extract<WatchedPullRequest, { readonly status: unknown }>;
      try {
        found = await refusedJobs.read(root, await readPullRequest(repo, root.prUrl), signal);
      } catch (error) {
        // Stopped: record nothing, the next daemon asks again.
        if (controller.signal.aborted) return;
        logger.warn({ batchId: root.id, err: detailOf(error) }, 'could not read a pull request');
        lineRound?.unread(root);
        if (ghDown(error)) ended = { error, at: root.id };
        else failed ??= { error };
        for (const batch of members)
          unanswered.push({ batch, next: unknown(batch, detailOf(error)) });
        continue;
      }
      const read = found.status;
      behindNow.set(root.id, found.behindBy);
      if (read?.state === PrState.Open && found.behindBy === null)
        behindUnread.set(root.id, (behindUnread.get(root.id) ?? 0) + 1);
      else behindUnread.delete(root.id);
      answered = true;
      const recovered = read?.report !== undefined && read.report.checks !== 'failing';
      // A pass's pull request, while the pass holds its tasks or in a local project, is only
      // recorded: nothing below runs for it.
      const passId = watchedAsPass(ctx.state.db, root);
      if (passId !== null) {
        ctx.state.write((write) => {
          recordPassPullRequest(write, root, passId, answer(root, read), recovered);
          storePassRequired(write, root.id, read, found.required);
        });
        // A local project's settled pass: one stacked on it follows its record's merge or close.
        if (read !== null && getPass(ctx.state.db, passId).state === PassState.Settled)
          queuePassSettle(ctx, passId, settleClosedPass);
        continue;
      }
      // Whether the open pull request waits in its base's merge queue (null: unread, or not open). A
      // push to its branch takes it out of the queue, so while it is queued or unread nothing below
      // pushes to it, starts a watchdog or reruns a check for it.
      const queue = found.queued;
      // The checks GitHub requires of an open pull request's base; null (not open, or unread) leaves
      // what the root holds. A pull request the queue removed reads as a failed required check.
      const required = followQueue(
        root,
        read,
        read?.state === PrState.Open ? found.required : null,
        queue,
      );
      // A merged pull request's checks as the read with the merge found them, for its landing only.
      const mergedRequired = read?.state === PrState.Merged ? found.required : null;
      noteFlaky(root, read, required);
      followMergedRerun(root, read, mergedRequired);
      // The failing checks 10db ran again once and waits on: no fix, and the card asks about none.
      let held = byName([]);
      try {
        held = await followFailedRerun(root, read, required, queue, baseReads, signal);
      } catch (error) {
        if (controller.signal.aborted) return;
        logger.warn({ batchId: root.id, err: detailOf(error) }, 'could not rerun a failed check');
        if (ghDown(error)) {
          ended = { error, at: root.id };
          // Not run yet: the next round runs them, so this one names them on no card.
          held = byName(required?.failing.map((job) => job.name) ?? []);
        }
      }
      // Whether this round withdrew the catch-up card: the stored sign that the merge is still to ask.
      let catchUpCardWasOpen = false;
      // A failure the base has too is the base's card (`prCards.baseRed`), not one per pull request.
      let cardChecks: readonly FailingCheckDto[] | undefined;
      if (
        read?.state === PrState.Open &&
        read.checks === PullRequestChecks.Failing &&
        root.repo !== null &&
        read.baseRef != null &&
        // A fix of the base owns every check it fails, so its card names them all.
        !isBaseFix(ctx.state.db, root)
      ) {
        try {
          const { checks: base } = await compareWithBase({
            repo: root.repo,
            base: await readBase(root.repo, read.baseRef, baseReads, signal),
            failing: required === null ? [] : requiredOf(required).failing,
            signal,
          });
          if (base !== null) {
            // The card's list alone, so it names what the builder is told fails.
            const { failingChecks } = read.report ?? read;
            const own = failingChecks.filter((c) => !base.has(c.name));
            // The base's card covers a failure all the base's only when 10db follows the base for this
            // pull request: a fix-capable watch, a required check, no queue, no conflict.
            const covered =
              ciFix !== undefined &&
              root.ciFixOf === null &&
              queue === false &&
              read.mergeBlocked !== MergeBlocked.Conflicts &&
              read.mergeable !== PrMergeable.Conflicting &&
              required?.state === 'failing' &&
              failingChecks.every((c) => required.failing.some((job) => job.name === c.name));
            cardChecks = own.length > 0 ? own : covered ? [] : failingChecks;
          }
        } catch (error) {
          if (controller.signal.aborted) return;
          if (ghDown(error)) ended = { error, at: root.id };
        }
      }
      const landings = await mergedLandings(root, read, mergedRequired);
      // Whether this round may start a correction of the failing checks, or wait on another's. A pull
      // request that conflicts runs no workflow, so its failing checks are stale.
      const mayCorrect =
        ciFix !== undefined &&
        root.ciFixOf === null &&
        read?.state === PrState.Open &&
        queue === false &&
        read.mergeBlocked !== MergeBlocked.Conflicts &&
        required !== null &&
        required.state === 'failing';
      /** The checks card of a failing pull request, from what is being corrected as of this write. */
      const followCard = (write: WriteContext): void => {
        if (read?.state !== PrState.Open) return;
        const { checks, failingChecks } = read.report ?? read;
        if (checks !== PullRequestChecks.Failing) return;
        followChecksCard(write, {
          rootId: root.id,
          head: read.headSha,
          failing: cardChecks ?? failingChecks,
          midRun: read.midRun ?? [],
          rerunRuns: held.runs ?? new Set(),
          repairs: repairsOf({
            db: write.tx,
            root,
            head: read.headSha,
            // By run once GitHub took the rerun, so another run's job of the same name is asked.
            rerun: held.runs === null ? held.names : new Set(),
            queueStalled,
            atCeiling,
            heldForTurn: heldForTurn(root, read.headSha ?? ''),
          }),
        });
      };
      ctx.state.write((write) => {
        for (const batch of members) {
          record(write, batch, answer(batch, read), batch.id === root.id, recovered);
          followConflict(write, batch, read);
        }
        // With nothing to start, the card is stored with the status it follows from.
        if (!mayCorrect) followCard(write);
        if (read !== null) storeRequired(write, root, read, required, queue);
        // A pass's checks were last stored while its pull request was a draft, which many workflows
        // skip, so the read that finds it merged stores them again.
        if (root.passId != null) storePassRequired(write, root.id, read, mergedRequired);
        if (landings !== null)
          recordLanding(write, [...landings.keys()], (run) => {
            const detail = landings.get(run);
            if (detail === undefined) throw new InvalidError('A landing has no detail for its run');
            return detail;
          });
        // Last, after `record` read `dropped` and `clearCiStop` ran: nothing after it re-creates it.
        if (read !== null && read.state !== PrState.Open) {
          deleteCiOutOfMoves(write, root.id);
          // A merged or closed pull request has nothing left to hold: its card and approval go with it.
          clearGuardrailHold(write, root);
          withdrawHeldCards(write, root);
        }
        // The catch-up card closes when the pull request merges cleanly or is gone. Not while it is
        // behind: the merge below is asked only of a clean one, and the card is what says it is due.
        if (
          read !== null &&
          (read.state !== PrState.Open ||
            (read.mergeable === PrMergeable.Mergeable && read.mergeBlocked === null))
        ) {
          const key = prCardKey.catchUp(root.id);
          catchUpCardWasOpen = findOpenByFoldKey(write.tx, root.projectId, key) !== undefined;
          withdrawIn(write, root.projectId, [key]);
        }
      });
      // A closed pass settles after each read once its pull request has merged.
      if (root.passId != null && read !== null) queuePassSettle(ctx, root.passId, settleClosedPass);
      if (
        landing !== undefined &&
        read?.state === PrState.Open &&
        queue === false &&
        root.ciFixOf === null &&
        root.autoMerge
      ) {
        if (
          read.mergeBlocked === MergeBlocked.Conflicts ||
          read.mergeable === PrMergeable.Conflicting
        )
          landing.catchUp(root.id);
        else if (read.mergeable === PrMergeable.Mergeable && read.mergeBlocked === null)
          landing.retryMerge(root.id, { catchUpCardWasOpen });
      }
      followMissingRuns(root, read, required, queue);
      if (read !== null) {
        try {
          await followUnreported(root, read, required, queue, signal);
        } catch (error) {
          if (controller.signal.aborted) return;
          logger.warn(
            { batchId: root.id, err: detailOf(error) },
            'could not follow a required check that never reported',
          );
          if (ghDown(error)) ended = { error, at: root.id };
        }
        try {
          await stalledAutoMerge.follow(root, { read, required, queue }, signal);
        } catch (error) {
          if (controller.signal.aborted) return;
          logger.warn(
            { batchId: root.id, err: detailOf(error) },
            'could not merge a stalled pull request',
          );
          if (ghDown(error)) ended = { error, at: root.id };
        }
      }
      try {
        // A job GitHub cancelled for want of a runner is dealt with first, and the rest go on.
        const rest = await followNoRunner(root, read, required, queue, signal);
        await followCancelled(root, read, rest, queue, signal);
      } catch (error) {
        if (controller.signal.aborted) return;
        logger.warn(
          { batchId: root.id, err: detailOf(error) },
          'could not follow a cancelled check',
        );
        if (ghDown(error)) ended = { error, at: root.id };
      }
      if (mayCorrect && ended === null) {
        try {
          const own = await followBase(
            root,
            read.headSha ?? '',
            read.baseRef,
            requiredOf(required),
            baseReads,
            signal,
          );
          const waiting = await followSharedFix({
            ctx,
            root,
            head: read.headSha ?? '',
            required: requiredOf(required),
            now: clock.now().getTime(),
            heldForTurn: heldForTurn(root, read.headSha ?? ''),
            askNewHead: () => askNewHead(root, requiredOf(required), signal),
            signal,
          });
          // A check run again once waits for its rerun before any fix.
          if (own !== null && held.names.size === 0)
            await startCiFix({
              ctx,
              root,
              required: own,
              head: read.headSha,
              signal,
              onWork: noteWork,
              now: clock.now().getTime(),
              waiting,
              shares: !isBaseFix(ctx.state.db, root),
              bringBase: bringBaseIn,
              bringingBase: landing !== undefined && landing.lineBusyNow(root.id) !== null,
            });
        } catch (error) {
          if (controller.signal.aborted) return;
          logger.warn({ batchId: root.id, err: detailOf(error) }, 'could not start a CI fix');
          if (ghDown(error)) ended = { error, at: root.id };
        }
      } else {
        waitingOnBase.delete(root.id);
        clearWaitingNotices(root, null);
        // Pending checks keep a wait on a shared fix: they may be the run with the base in it.
        if ((read !== null && read.state !== PrState.Open) || required?.state === 'passing')
          endSharedFixWaits(ctx, root);
      }
      // Decided last, so a correction this round started is not asked of the builder too. A daemon
      // stopped before this asks on its next read (`beginChecksSpell`).
      if (mayCorrect) ctx.state.write(followCard);
      // A stop at the limit or on an unchanged head gets its out-of-moves card once its wait is over.
      if (read?.state === PrState.Open && root.ciFixOf === null) {
        const now = getBatch(ctx.state.db, root.id);
        if (now.ciStopped !== null && now.notices.some((n) => n.key === NOTICE_KEY.ciOutOfMoves))
          ctx.state.write((write) => {
            raiseCiOutOfMovesWhenDue(write, root.id);
          });
      }
      if (root.repo !== null && read?.baseRef != null)
        seenBases.set(prCardKey.baseRed(root.repo, read.baseRef), root.projectId);
      // The line would push to a pull request whose checks GitHub won't start.
      if (read?.state === PrState.Open && !refusedJobs.holds(root.id))
        lineRound?.collect({ root, read, behindBy: found.behindBy, required, queued: queue });
    }
    if (ended === null) {
      // A pull request that left the watch (merged, closed, deleted) waits on nothing.
      const watched = new Set(
        groupByPullRequest(listWatchedPullRequests(ctx.state.db)).map((group) => group.root.id),
      );
      for (const [id, entry] of waitingOnBase) {
        if (watched.has(id)) continue;
        waitingOnBase.delete(id);
        seenBases.set(prCardKey.baseRed(entry.repo, entry.branch), entry.projectId);
      }
      syncBaseCards(seenBases);
      syncSharedFixCards(groups);
    }
    endRefused(groups, ended === null);
    // After the reads, so the base-red waits and the holds this round found are the line's to see.
    if (!signal.aborted) await lineRound?.finish({ full: ended === null && !resumed, signal });
    resumeAfter = ended?.at ?? null;
    settle(unanswered, ended ?? (answered ? null : failed), answered, recheck);
  }

  function arm(): void {
    if (stopped) return;
    timer = clock.setTimeout(
      () => {
        timer = null;
        begin();
      },
      budget?.every(intervalMs, clock.now().getTime()) ?? intervalMs,
    );
  }

  function begin(): void {
    if (stopped) return;
    if (current !== null) {
      again = true;
      return;
    }
    timer?.cancel();
    timer = null;
    current = (async () => {
      try {
        await round(controller.signal);
      } catch (error) {
        logger.error({ err: detailOf(error) }, 'pull request watch round failed');
      }
      // Also after a round that failed: what earlier rounds learned still waits to be acted on, and a
      // pull request that breaks the round must not keep a merged one's branch for ever.
      try {
        await afterRound?.(controller.signal);
      } catch (error) {
        logger.error({ err: detailOf(error) }, 'after-round work failed');
      }
      if (!controller.signal.aborted)
        await budget?.refresh(() => ctx.gh.rateLimits(ghCall(ctx, controller.signal)));
      current = null;
      if (again) {
        again = false;
        begin();
      } else {
        arm();
      }
    })();
  }

  async function idle(): Promise<void> {
    while (current !== null) await current;
  }

  return {
    start() {
      if (started || stopped) return;
      started = true;
      begin();
    },
    poke() {
      if (started) begin();
    },
    recheck() {
      if (!started || stopped) return;
      recheckDue = true;
      begin();
    },
    tryRefusedNow(owner) {
      if (!started || stopped) return;
      tryDue.add(owner);
      begin();
    },
    async stop() {
      stopped = true;
      timer?.cancel();
      timer = null;
      controller.abort();
      await idle();
    },
    idle,
  };
}

/** Reads a batch event that moved a batch to SHIPPED, and pokes the watch so the new pull request is read at once. */
export function subscribePrWatch(bus: EventBus, watch: Pick<PrWatch, 'poke'>): () => void {
  return bus.subscribe((event) => {
    if (event.type === EventType.BatchUpdated && event.data['to'] === 'SHIPPED') watch.poke();
  });
}
