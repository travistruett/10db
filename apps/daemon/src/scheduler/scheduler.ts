import {
  AccountPauseReason,
  BatchState,
  ClaimKind,
  CopyStep,
  Delivery,
  passHeldAreas,
  FOLDER_HOLD_WAIT_NOTICE_KEY,
  FolderAsker,
  FolderHolderKind,
  PassCopyState,
  PassState,
  isTerminal,
  queueOrder,
  PassTurnEnding,
  NOT_CLASSIFIED_YET,
  NotFoundError,
  TakeOutStep,
  WorkstreamState,
  type BatchDto,
  type CriterionMark,
  type BatchId,
  type AccountId,
  type PassDto,
  type PassId,
  type ProjectId,
  type ProjectDto,
  type TaskId,
  type WorkstreamDto,
  type WorkstreamId,
} from '@10db/contracts';
import {
  acquireClaims,
  acquireLease,
  activeClaims,
  claimConflict as readClaimConflict,
  criterionMarksFingerprint,
  criterionMarksOf,
  getClaimHolderRun,
  releaseClaims,
  claimRequestsForTask,
  copyHazardNames,
  FOLDER_CLAIM,
  queuedCopyBatchIds,
  getLocalCopy,
  countLanes,
  getBatch,
  getProject,
  getTask,
  getTaskMessageRow,
  getWorkstreamRow,
  readTaskSizing,
  setCriterionMarks,
  lastTakeOut,
  listBatchesFailedOffBranch,
  listBatchIds,
  listWorkstreamPlaces,
  listWorkstreamRows,
  liveWorkstreamIds,
  latestPassTurn,
  passHoldingTask,
  releaseClaim,
  renewClaimLeases,
  renewLeases,
  setWorkstreamNotice,
  transitionWorkstream,
  passAreasOf,
  passCopyFacts,
  type claimConflict,
  type ClaimHolderRun,
  type QueuedTask,
  type WorkstreamRow,
  type WriteContext,
} from '@10db/db';
import {
  isChecked,
  unready,
  type AccountPreparer,
  type AccountRuntime,
  type AutoCeiling,
  type ModelListWait,
} from '../accounts';
import { CardTier, postNotice, type AutoCeilingCards, type WaitingRun } from '../inbox';
import type { Clock, Timer } from '../clock';
import { measureWork, WorkKind } from '../slow-work';
import {
  batchLaunchVerdict,
  claimScopeOfBatch,
  laneBranchOf,
  LaunchVerdict,
  passCheckout,
  type KeptWorkGate,
} from '../delivery';
import type { StateStore } from '../events';
import { holderWords, type FolderBlocker, type FolderHold } from '../folder-hold';
import { existsAsEntry, GitTrustError } from '../git';
import type { Logger } from '../log';
import { folderCardOpen, folderSeenOn } from '../pass';
import {
  CLAIM_PARK_REPORT_MS,
  clearParks,
  endTurn,
  markParkReported,
  queuingPairs,
  recordTaken,
  turnOver,
  type AwaitedClaim,
} from '../mcp';
import { revalidateMarks } from '../acceptance';
import { createTickReads, type TickReads } from './tick-reads';
import { untakenMessages, type NeededClaim, type ParkContext } from '../runner';
import { createParkSweep, owedPark } from './owed-park';
import { roomForLane } from './lane-room';
import { passLaunch, PassLaunch } from './pass-launch';
import { failedHolderWords, queueWait, type FoundWait, type QueueWaits } from './queue-waits';
import { FREE_SESSION_WAIT_KEY, freeSessionWait, laneToYield, type WarmLane } from './warm-yield';

/** The notice key of a queued task that waits for a claim another task holds. */
const CLAIM_WAIT_NOTICE_KEY = 'claim-wait';
/** The key of the notice a task in Your folder once showed while a pass held the folder. */
const RETIRED_PASS_WAIT_NOTICE_KEY = 'workbench-pass';

/** What a slow tick is logged as: the unit is the scheduler's work, whatever timer or request started it. */
const TICK_UNIT = 'scheduler tick';
const BRANCH_SNAPSHOT_UNIT = 'scheduler branch snapshot';

export interface SchedulerOptions {
  readonly state: StateStore;
  /** Who holds Your folder: a chat's turn or a waiting chat keeps a Your-folder task from starting. */
  readonly folderHold: FolderHold;
  readonly runner: {
    launch(id: WorkstreamId, fence: number): void;
    isRunning(id: WorkstreamId): boolean;
    /** Closes a pass task's warm session, freeing its lane, unless a message waits for it. */
    closeWarm(id: WorkstreamId): Promise<void>;
  };
  readonly accounts: Pick<AccountRuntime, 'blocked' | 'isPaused' | 'pauseOf'> &
    Pick<AccountPreparer, 'prepare'> & {
      /**
       * A session may start on this ready account: its model list is read if it is a day old. Asked once per
       * account per tick; it returns at once and the read goes on behind it.
       */
      readList?(id: AccountId): void;
    };
  /** Whether the Decisions judge can be asked about the project's tasks; the scheduler never imports `judge/`. */
  readonly judgeReady?: (projectId: ProjectId) => Promise<boolean | null>;
  /** Asks the judge again about the task's criteria still "not classified yet" (the launch found the judge ready). */
  readonly askCriteriaAgain?: (taskId: TaskId) => void;
  readonly clock: Clock;
  readonly instanceId: string;
  readonly caps: { readonly global: number };
  readonly leaseMs: number;
  readonly tickMs: number;
  readonly logger: Logger;
  /** Reads a checkout's branch; asked once per tick for each checkout with queued pull-request work. */
  readonly branches: { currentBranch(repo: string): Promise<string | null> };
  /**
   * Why a run's repository or worktree isn't on this Mac yet, as the queued run says it, else null.
   * Its work waits, and nothing of it is read from disk.
   */
  readonly waitingForThisMac?: (repoPath: string, batchId: BatchId | null) => string | null;
  /** An open batch's work waits because its checkout (its worktree, when it has one) is on another branch. */
  readonly onWrongBranch: (batch: BatchDto, current: string | null, checkout: string) => void;
  /**
   * An open batch's checkout is on its branch: once for each batch after start, and again each time it
   * returns from a wrong branch. The cards that waited for it close.
   */
  readonly onBranchReady?: (batch: BatchDto) => void;
  /**
   * A batch that failed because its checkout was off its branch has that branch checked out: once, and
   * again only after the checkout is seen off it. A pass's batch is its pass's to recover.
   */
  readonly onBranchRestored?: (batch: BatchDto) => void;
  /** An open batch's work waits because its worktree is gone. */
  readonly onWorktreeMissing: (batch: BatchDto, path: string) => void;
  /**
   * The workstreams holding a claim that a running task waits for inside request_claim. Such a waiter
   * keeps its lane, so a holder that has to queue for a lane launches over every lane cap; otherwise
   * waiters filling the lanes would keep it, and so themselves, waiting for ever.
   */
  readonly awaitedHolders?: () => ReadonlySet<WorkstreamId>;
  /**
   * Whether a held gate waits on this queued run while a gate-held run keeps Your Folder. The held run
   * writes nothing and cannot finish first, so this one works beside it: it asks for no folder claim, and
   * its first start gives way to no chat that only waits for the folder, which waits for the held run.
   */
  readonly joinsHeldFolder?: (id: WorkstreamId) => boolean;
  /**
   * The claims running tasks wait for inside request_claim. After each tick's launches, a holder that is
   * queued or paused and did not launch gives the claim up, so a run that is not running never keeps a
   * running one waiting; its next launch takes it again.
   */
  readonly awaitedClaims?: () => readonly AwaitedClaim[];
  /**
   * True while the Mac is overloaded: no queued work launches, awaited holders included, and it
   * launches again on the first tick after this answers false.
   */
  readonly held?: () => boolean;
  /**
   * True while the Mac's load is the only thing `held` answers for. Then work the builder watches in the
   * UI Workbench (a pass's pages and its copy's setup) still launches, one lane per pass; a low disk, memory
   * pressure or an update's drain hold everything.
   */
  readonly heldOnlyForLoad?: () => boolean;
  /**
   * While a waiting update holds new work, what it waits on in words ('' when nothing runs); null
   * otherwise. A queued run's wait then names the update, not the Mac. It holds nothing itself:
   * `held` does.
   */
  readonly updateHold?: () => string | null;
  /**
   * The account whose browser sign-in is under way. It replaces the login sessions run on, so nothing
   * starts on it until the sign-in is over.
   */
  readonly connecting?: () => { readonly accountId: AccountId } | null;
  /** Accounts with no model profile yet: their queued work is left alone, not claimed and given back each tick. */
  readonly modelWait?: Pick<ModelListWait, 'holds'>;
  /**
   * Whether a run may launch as far as its task's saved Workbench work goes (call 33): false while a
   * park is moving a run's work of the task out of Your folder. It writes nothing: the work goes back
   * only once the run holds its lane and claims. Asked last, of a run every other check would launch now.
   */
  readonly keptWork: Pick<KeptWorkGate, 'ready'>;
  /**
   * What the park sweep runs with. A lane run's claims cover its files in Your folder, so a run that
   * is not running and holds claims it owes a park for (failed, cancelled, waiting, or needed by a
   * waiting run) has its work moved onto its lane before the claims go. Without it nothing is parked.
   */
  readonly parks?: {
    readonly ctx: ParkContext;
    readonly gate: Pick<KeptWorkGate, 'parking' | 'isParking'>;
  };
  /**
   * Cuts the waiting copies that fit under their projects' caps. The tick asks it whenever admission
   * is not held and a copy waits, so a hold that clears with no batch or run event still ends the wait.
   */
  readonly advanceCopyQueue?: () => void;
  /** Where each tick records what every queued run it passed over waits for. */
  readonly waits?: QueueWaits;
  /**
   * The daily ceiling of the runs 10db started by itself: one of a project that has reached it is passed over
   * and named on the project's one card. Without it nothing is held.
   */
  readonly ceiling?: Pick<AutoCeiling, 'reached'> &
    Pick<AutoCeilingCards, 'raise' | 'closeEarlierDays'>;
  /** Runs after each tick's launches, so a lane it finds free has nothing queued for it. */
  readonly pull?: () => void;
}

export interface Scheduler {
  requestTick(): void;
  /** Launches what fits now; resolves to how many were launched. Ticks run one at a time. */
  tick(): Promise<number>;
  /** Settles once every tick requested or running now has finished; tests await it. */
  idle(): Promise<void>;
  /**
   * Whether a queued run waits, itself or behind queued holders, for a claim that no run at work will
   * free: the builder has to act, or the holder is stalled. Read from the rows, so it holds before the
   * first tick.
   */
  waitsOnBuilder(id: WorkstreamId): boolean;
  start(): void;
  stop(): void;
}

/** A launch's claims were refused while it took over a finished run's: nothing it wrote stands. */
class TakeOverRefusedError extends Error {
  override readonly name = 'TakeOverRefusedError';
  /** The claim a run that is not the asker's to take over still holds. */
  readonly conflict: NonNullable<ReturnType<typeof claimConflict>>;
  constructor(id: WorkstreamId, conflict: NonNullable<ReturnType<typeof claimConflict>>) {
    super(`run ${id} could not take its claims`);
    this.conflict = conflict;
  }
}

/** What one tick read: each checkout's branch, and the worktrees that were not on disk. */
interface CheckoutSnapshot {
  readonly branches: ReadonlyMap<string, string | null>;
  readonly missing: ReadonlySet<string>;
  /** The batches that failed off their branch, each with the checkout that was read for it. */
  readonly offBranch: readonly { readonly batch: BatchDto; readonly checkout: string }[];
  /** Whether the Decisions judge is ready, for each project with a run about to start for the first time. */
  readonly judgeReady: ReadonlyMap<ProjectId, boolean | null>;
}

/** How long a project's judge readiness is kept before the judge is asked again. */
const READINESS_KEPT_MS = 60_000;

/** A run about to start for the first time, when its task's criteria marks are checked once more. */
const startsFirstTime = (ws: WorkstreamRow): boolean =>
  ws.stepIndex === 0 && ws.nextAction.kind === 'start';

export function createScheduler(opts: SchedulerOptions): Scheduler {
  const db = opts.state.db;
  let timer: Timer | null = null;
  let pending = false;
  let started = false;
  /** Set by `stop()`, cleared by `start()`: a tick that was reading branches launches nothing. */
  let halted = false;
  const sweep = opts.parks
    ? createParkSweep({
        db,
        ctx: opts.parks.ctx,
        gate: opts.parks.gate,
        isRunning: (id) => opts.runner.isRunning(id),
        now: () => opts.clock.now().getTime(),
        logger: opts.logger,
      })
    : null;
  /** What each holder's waiters need from it, collected over one tick for the park sweep. */
  let needs = new Map<WorkstreamId, NeededClaim[]>();
  const needClaim = (holder: WorkstreamId, need: NeededClaim): void => {
    const known = needs.get(holder) ?? [];
    if (
      !known.some((n) => n.waiter === need.waiter && n.kind === need.kind && n.name === need.name)
    )
      needs.set(holder, [...known, need]);
  };
  // Batches whose work is waiting for its branch and already reported, so a tick doesn't repeat the card.
  const warned = new Set<BatchId>();
  /** The batches whose checkout was seen on its branch since it was last seen off it. */
  const branchReady = new Set<BatchId>();
  // Batches whose work is waiting for a missing worktree and already reported.
  const warnedMissing = new Set<BatchId>();
  // Failed batches already reported as back on their branch. An id leaves only when its checkout is seen
  // off the branch, so a retry that fails again with the branch checked out is not retried for ever.
  const restored = new Set<BatchId>();

  function reportRestored(snapshot: CheckoutSnapshot): void {
    for (const { batch, checkout } of snapshot.offBranch) {
      if (!snapshot.branches.has(checkout)) continue;
      if (snapshot.branches.get(checkout) !== batch.branch) restored.delete(batch.id);
      else if (!restored.has(batch.id)) {
        restored.add(batch.id);
        opts.onBranchRestored?.(batch);
      }
    }
  }

  /** Forgets a reported batch once it is no longer OPEN, so one that reopens is reported again. */
  function pruneWarned(): void {
    if (warned.size === 0 && warnedMissing.size === 0) return;
    const open = new Set(listBatchIds(db, [BatchState.Open]));
    for (const id of warned) if (!open.has(id)) warned.delete(id);
    for (const id of warnedMissing) if (!open.has(id)) warnedMissing.delete(id);
  }

  // A runner can write PAUSED_LIMIT after the pause's reset timer already fired, so the timer
  // found nothing to re-queue; work paused for an account that is no longer paused is re-queued here.
  function requeueExpiredPauses(): void {
    for (const ws of listWorkstreamPlaces(db, { states: [WorkstreamState.PausedLimit] })) {
      if (opts.runner.isRunning(ws.id)) continue;
      if (opts.accounts.isPaused(getProject(db, ws.projectId).accountId)) continue;
      // Asking can resume an account whose pause ended unnoticed, which re-queues this row itself.
      if (getWorkstreamRow(db, ws.id).state !== WorkstreamState.PausedLimit) continue;
      opts.state.write((ctx) => {
        transitionWorkstream(ctx, ws.id, {
          to: WorkstreamState.Queued,
          fence: null,
          patch: { pausedUntil: null },
          reason: 'the account resumed',
        });
      });
    }
  }

  /**
   * Whether a queued page of the pass has a turn to run now (Workbench spec §5.5): read from its rows
   * and from this tick's read of Your folder's branch, never from its next action.
   */
  function passPageRuns(
    ws: WorkstreamRow,
    task: QueuedTask,
    pass: PassDto,
    snapshot: CheckoutSnapshot,
    folderHeld: Set<PassId>,
  ): boolean {
    const takeOut = lastTakeOut(db, task.id);
    const copy = passCheckout(db, pass);
    const read = snapshot.branches.has(copy);
    const latest = latestPassTurn(db, task.id);
    const untaken = untakenMessages(db, task.id);
    const stoppedAt = latest?.ending === PassTurnEnding.Stopped ? latest.endedAt : null;
    const verdict = passLaunch({
      passState: pass.state,
      takingOut: takeOut?.passId === pass.id && takeOut.step < TakeOutStep.Done,
      untaken: untaken.length > 0,
      stopped: stoppedAt !== null,
      writtenSinceStop:
        stoppedAt !== null &&
        untaken.some((messageId) => getTaskMessageRow(db, messageId).createdAt > stoppedAt),
      turnUnsettled: latest?.settledAt === null,
      copyState: pass.copy.state,
      folderOn: read ? snapshot.branches.get(copy) === getBatch(db, pass.batchId).branch : null,
    });
    if (verdict !== PassLaunch.Launch)
      opts.logger.debug({ workstreamId: ws.id, passId: pass.id, verdict }, 'pass page held');
    // A page with a turn to run that Your folder holds back: the pass's card says why.
    if (verdict === PassLaunch.FolderOff && read) folderHeld.add(pass.id);
    return verdict === PassLaunch.Launch;
  }

  /**
   * Each open pass's folder card by this tick's read of Your folder (Workbench spec §5.1, §12): raised
   * once for a pass whose page has a turn to run and the folder off the pass's branch, and withdrawn
   * once the folder is back on it, whatever its pages wait for. A folder this tick did not read
   * changes nothing.
   */
  function showPassFolders(
    reads: TickReads,
    snapshot: CheckoutSnapshot,
    folderHeld: ReadonlySet<PassId>,
  ): void {
    for (const { pass } of reads.openPasses()) {
      const copy = passCheckout(db, pass);
      if (pass.state !== PassState.Open || !snapshot.branches.has(copy)) continue;
      const found = snapshot.branches.get(copy) ?? null;
      const on = found === getBatch(db, pass.batchId).branch;
      if (on || folderHeld.has(pass.id) || folderCardOpen(db, pass))
        folderSeenOn(opts, pass, found);
    }
  }

  /** A pass task's sessions open between turns, each holding a lane, with when its turn ended. */
  function warmLanes(): WarmLane[] {
    return listWorkstreamRows(db, { states: [WorkstreamState.WaitingHuman] }).flatMap((ws) => {
      if (ws.currentSessionId === null || ws.nextAction.kind !== 'pass_review') return [];
      if (!opts.runner.isRunning(ws.id)) return [];
      const pass = passHoldingTask(db, getTask(db, ws.taskId));
      if (!pass) return [];
      return [
        {
          id: ws.id,
          passId: pass.id,
          accountId: getProject(db, ws.projectId).accountId,
          idleSince: latestPassTurn(db, ws.taskId)?.readyAt ?? ws.updatedAt,
        },
      ];
    });
  }

  /** Shows on a page that it waits for a session to free up; never over another notice. */
  function waitForSession(id: WorkstreamId, working: number): void {
    const notice = getWorkstreamRow(db, id).notice;
    if (notice !== null && notice.key !== FREE_SESSION_WAIT_KEY) return;
    const next = freeSessionWait(working);
    if (notice?.line === next.line) return;
    opts.state.write((ctx) => {
      setWorkstreamNotice(ctx, id, next);
    });
  }

  /**
   * Shows on a queued task which task holds the area or hazard it needs; never over another notice, and
   * logged once per change of holder.
   */
  function waitForClaim(
    reads: TickReads,
    id: WorkstreamId,
    projectId: ProjectId,
    notice: WorkstreamDto['notice'],
    conflict: NonNullable<ReturnType<typeof claimConflict>>,
  ): void {
    if (notice !== null && notice.key !== CLAIM_WAIT_NOTICE_KEY) return;
    const holder = reads.holder(conflict.heldBy);
    const card = reads.holderCard(projectId, holder);
    const folder = conflict.kind === ClaimKind.Folder;
    const what = folder ? 'Your Folder' : conflict.name;
    const line =
      card !== null
        ? `Waits for ${what}, still held by ${failedHolderWords(holder.title, card)}`
        : folder
          ? `Waits for ${holder.title} in Your Folder`
          : `Waits for ${holder.title} to finish with ${conflict.name}`;
    if (notice?.line === line) return;
    opts.state.write((ctx) => {
      setWorkstreamNotice(ctx, id, {
        key: CLAIM_WAIT_NOTICE_KEY,
        tone: 'info',
        line,
        body: folder
          ? 'Another task is working in Your Folder. This task starts once that task finishes or gives the folder up.'
          : `Another task holds the ${conflict.name} ${conflict.kind === ClaimKind.Hazard ? 'hazard' : 'area'}. This task starts once that task finishes.`,
      });
    });
    opts.logger.info(
      { component: 'scheduler', workstreamId: id, heldBy: conflict.heldBy, claim: conflict.name },
      'queued task waits for a claim',
    );
  }

  /**
   * The chats, 10db's git work and takeovers that keep a Your-folder task from starting; a running task
   * shares the folder with another.
   */
  function chatHolders(projectId: ProjectId): FolderBlocker[] {
    return opts.folderHold.blockers(projectId, { kind: FolderAsker.LaneStart });
  }

  /** The holders among `chats` that keep this run's first start out of Your folder. */
  function keepsFirstStartOut(
    id: WorkstreamId,
    chats: readonly FolderBlocker[],
  ): readonly FolderBlocker[] {
    if (!(opts.joinsHeldFolder?.(id) ?? false)) return chats;
    return chats.filter((b) => b.holder.kind !== FolderHolderKind.WaitingChat);
  }

  /** Shows on a task that it waits for a chat's turn to finish with Your folder, naming the holder. */
  function waitForFolder(
    id: WorkstreamId,
    noticeNow: WorkstreamDto['notice'],
    blockers: readonly FolderBlocker[],
  ): void {
    // 10db's own git work is over in moments, and says nothing the builder acts on.
    if (blockers.every((b) => b.holder.kind === FolderHolderKind.GitWork)) return;
    const words = blockers.map((b) => holderWords(b.holder));
    const line = `Waits for ${words.join(' and ')} to finish with Your folder`;
    const stale = (notice: WorkstreamRow['notice']): boolean =>
      notice === null || (notice.key === FOLDER_HOLD_WAIT_NOTICE_KEY && notice.line !== line);
    if (!stale(noticeNow)) return;
    opts.state.write((ctx) => {
      if (!stale(getWorkstreamRow(ctx.tx, id).notice)) return;
      setWorkstreamNotice(ctx, id, {
        key: FOLDER_HOLD_WAIT_NOTICE_KEY,
        tone: 'info',
        line,
        body: 'This task starts once the chat is done in Your folder. A message the chat sends meanwhile waits for it too.',
      });
    });
  }

  /** Takes down the folder wait once the run no longer waits for it; any other notice stays. */
  function endFolderWait(id: WorkstreamId): void {
    opts.state.write((ctx) => {
      if (getWorkstreamRow(ctx.tx, id).notice?.key === FOLDER_HOLD_WAIT_NOTICE_KEY)
        setWorkstreamNotice(ctx, id, null);
    });
  }

  /**
   * Takes down the wait a run of an earlier version was left holding for a pass in Your folder, which
   * nothing waits for now; any other notice stays.
   */
  function endPassWait(id: WorkstreamId): void {
    opts.state.write((ctx) => {
      if (getWorkstreamRow(ctx.tx, id).notice?.key === RETIRED_PASS_WAIT_NOTICE_KEY)
        setWorkstreamNotice(ctx, id, null);
    });
  }

  /** What a run would ask to claim at its launch. */
  function claimAskOf(
    reads: TickReads,
    ws: WorkstreamRow,
    task: QueuedTask,
    project: ProjectDto,
    inPass: PassDto | null,
  ) {
    const areaScope = claimScopeOfBatch(reads.batch(ws.batchId));
    // A page holds its pass's areas for its life; one that waited at the open for a page another
    // task held claims it at its launch, and runs only once it has it.
    const requests = inPass
      ? passHeldAreas(passAreasOf(db, inPass.id), task).map((name) => ({
          kind: ClaimKind.Area,
          name,
        }))
      : claimRequestsForTask(task, project);
    // A run parked on a claim takes it with its areas, so it starts again holding what it waited for.
    const parked = reads.parks(ws.id).map((park) => ({ kind: park.kind, name: park.name }));
    // A run in the project's own folder takes its turn there first, so two folder tasks that also share an
    // area conflict on the folder, and the wait line names the folder. One a held gate waits on takes no
    // turn behind the held run (`joinsHeldFolder`).
    const inFolder =
      areaScope === undefined &&
      inPass === null &&
      task.setsUpPass === null &&
      !(opts.joinsHeldFolder?.(ws.id) ?? false);
    // Saved work comes back with the claims that own its files, which may be none of the task's areas.
    return {
      projectId: project.id,
      workstreamId: ws.id,
      requests: [...(inFolder ? [FOLDER_CLAIM] : []), ...requests, ...parked, ...task.keptClaims],
      copyHazards: copyHazardNames(project),
      ...(areaScope ? { areaScope } : {}),
    };
  }

  /**
   * Whether a claim holder is a finished run of the asker's own task that nothing is parking: its
   * claims are the new run's to take at its launch, held park or none. While a park of the task is in
   * flight it counts as a holder, so the launch waits for the park to finish.
   */
  function takenOver(
    holder: Pick<ClaimHolderRun, 'taskId' | 'state'>,
    ws: Pick<WorkstreamRow, 'taskId'>,
  ): boolean {
    return (
      holder.taskId === ws.taskId &&
      (holder.state === WorkstreamState.Failed || holder.state === WorkstreamState.Cancelled) &&
      !(opts.parks?.gate.isParking(ws.taskId) ?? false)
    );
  }

  /**
   * One Inbox line for each claim a run has been parked on for over an hour, naming the run, the claim and
   * who holds it; the park is marked so later ticks say nothing more.
   */
  function reportLongParks(
    reads: TickReads,
    ws: WorkstreamRow,
    ask: ReturnType<typeof claimAskOf>,
  ) {
    const now = opts.clock.now().getTime();
    for (const park of reads.parks(ws.id)) {
      if (park.reported || now - Date.parse(park.since) < CLAIM_PARK_REPORT_MS) continue;
      const claim = { kind: park.kind, name: park.name };
      const conflict = reads.claimConflict({ ...ask, requests: [claim] }, (id) =>
        takenOver(reads.holder(id), ws),
      );
      if (conflict === null) continue;
      const waiter = reads.holder(ws.id);
      const holder = reads.holder(conflict.heldBy);
      opts.state.write((ctx) => {
        postNotice(ctx, {
          tier: CardTier.Notice,
          projectId: ws.projectId,
          taskId: ws.taskId,
          key: `claim-park:${ws.id}:${park.kind}:${park.name}`,
          tone: 'warning',
          line: `"${waiter.title}" has waited over an hour for ${park.kind} ${park.name}, which "${holder.title}" holds`,
          body: `Task "${waiter.title}" asked for ${park.kind} ${park.name} and waits in the queue, holding no session, since ${park.since}. Task "${holder.title}" holds it; "${waiter.title}" starts again once it frees.`,
        });
        markParkReported(ctx, ws.id, claim);
      });
    }
  }

  /**
   * Takes each claim a running task waits for from a holder that is queued or paused and did not launch this
   * tick, so a run that is not running never keeps a running one waiting (its next launch takes the claim
   * again). A lane holder is not released here: its park is owed and the sweep releases it. The holder's card says what it gave up; when its own launch needs a claim the waiter holds, the
   * two were deadlocked, and one Inbox line names both runs and the claim.
   */
  function freeAwaitedClaims(launchedIds: ReadonlySet<WorkstreamId>): void {
    const awaited = opts.awaitedClaims?.() ?? [];
    for (const want of awaited) {
      if (launchedIds.has(want.holder) || opts.runner.isRunning(want.holder)) continue;
      opts.state.write((ctx) => {
        const holder = getWorkstreamRow(ctx.tx, want.holder);
        if (holder.state !== WorkstreamState.Queued && holder.state !== WorkstreamState.PausedLimit)
          return;
        // A holder about to be verified keeps what the verification reads.
        if (holder.nextAction.kind === 'verify') return;
        const row = activeClaims(ctx.tx, want.holder).find(
          (c) => c.kind === want.kind && c.name === want.name,
        );
        if (row === undefined) return;
        // A lane holder's claims cover its files in Your folder: the park sweep puts them out and
        // releases, recording the take.
        if (laneBranchOf(holder) !== null) {
          needClaim(want.holder, { waiter: want.waiter, kind: want.kind, name: want.name });
          return;
        }
        const waiterHolds = activeClaims(ctx.tx, want.waiter);
        const needs = claimRequestsForTask(
          getTask(ctx.tx, holder.taskId),
          getProject(ctx.tx, holder.projectId),
        );
        const cycle = needs.find((r) =>
          waiterHolds.some((c) => c.kind === r.kind && c.name === r.name),
        );
        const claim = { kind: want.kind, name: want.name };
        releaseClaim(ctx, row.id);
        recordTaken(ctx, { from: want.holder, to: want.waiter, claim });
        const holderTitle = getTask(ctx.tx, holder.taskId).title;
        const waiter = getWorkstreamRow(ctx.tx, want.waiter);
        const waiterTitle = getTask(ctx.tx, waiter.taskId).title;
        setWorkstreamNotice(ctx, want.holder, {
          key: CLAIM_WAIT_NOTICE_KEY,
          tone: 'info',
          line: `Gave up ${want.kind} ${want.name} to "${waiterTitle}"; takes it again at its next start`,
          body: `Task "${waiterTitle}" is running and asked for ${want.kind} ${want.name}, which this task held while it was not running. 10db gave it to "${waiterTitle}"; this task takes it again when it next starts.`,
        });
        if (cycle === undefined) return;
        postNotice(ctx, {
          tier: CardTier.Notice,
          projectId: holder.projectId,
          taskId: holder.taskId,
          key: `claim-cycle:${want.holder}:${want.waiter}:${want.kind}:${want.name}`,
          tone: 'info',
          line: `"${holderTitle}" gave up ${want.kind} ${want.name} to "${waiterTitle}" to end a claim wait cycle`,
          body: `Task "${waiterTitle}" was running and waited for ${want.kind} ${want.name}, which "${holderTitle}" held while queued; "${holderTitle}" waited for ${cycle.kind} ${cycle.name}, which "${waiterTitle}" holds. "${holderTitle}" gave up ${want.kind} ${want.name} and starts again, taking it back, once "${waiterTitle}" frees ${cycle.kind} ${cycle.name}.`,
        });
      });
    }
  }

  function claimWait(
    reads: TickReads,
    projectId: ProjectId,
    conflict: NonNullable<ReturnType<typeof claimConflict>>,
  ): FoundWait {
    const holder = reads.holder(conflict.heldBy);
    return queueWait.claim({
      kind: conflict.kind,
      name: conflict.name,
      holderTitle: holder.title,
      holder: { taskId: holder.taskId, workstreamId: holder.workstreamId },
      holderState: holder.state,
      card: reads.holderCard(projectId, holder),
      parkHeld: sweep?.held(holder.workstreamId) ?? null,
      parkOwed:
        isTerminal(holder.state) &&
        owedPark(
          db,
          getWorkstreamRow(db, holder.workstreamId),
          (id) => opts.runner.isRunning(id),
          new Map(),
        ) !== null,
    });
  }

  function waitsOnBuilder(id: WorkstreamId): boolean {
    const reads = createTickReads(db);
    const queued = new Map(reads.runs.map((ws) => [ws.id, ws]));
    const seen = new Set<WorkstreamId>();
    let ws = queued.get(id);
    while (ws !== undefined && !seen.has(ws.id)) {
      seen.add(ws.id);
      const run = ws;
      const task = reads.task(run.taskId);
      const conflict = reads.claimConflict(
        claimAskOf(reads, run, task, reads.project(run.projectId), reads.passOf(task) ?? null),
        (holderId) => takenOver(reads.holder(holderId), run),
      );
      if (conflict === null) return false;
      const holder = reads.holder(conflict.heldBy);
      if (
        claimWait(reads, run.projectId, conflict).endless ||
        // A failed holder whose card is open.
        reads.holderCard(run.projectId, holder) !== null ||
        (sweep?.held(holder.workstreamId) ?? null) !== null ||
        holder.state === WorkstreamState.WaitingHuman ||
        holder.state === WorkstreamState.Held ||
        holder.state === WorkstreamState.PausedLimit
      )
        return true;
      // A queued holder may wait for a claim of its own.
      ws = queued.get(conflict.heldBy);
    }
    return false;
  }

  /** Whether the batch's copy waits its turn: no cut has begun for it. */
  function copyInLine(batch: BatchDto | null): batch is BatchDto {
    return batch !== null && getLocalCopy(db, batch.id)?.step === CopyStep.Queued;
  }

  /** Why a run's batch is not open: its copy waits for one of the project's copies to finish, or is being cut. */
  function copyWait(reads: TickReads, batch: BatchDto | null): FoundWait {
    return queueWait.copy(
      batch,
      copyInLine(batch) ? reads.copySlots(batch.projectId).holders : undefined,
    );
  }

  /**
   * The wait of a queued run that can't end by itself, if it has one: a dependency that ended or
   * waits for this run, a batch that is over, or a claim a finished run still holds.
   */
  function endlessWait(reads: TickReads, ws: WorkstreamRow): FoundWait | null {
    const dependency = queueWait.dependency(reads.dependencyWaits(ws.taskId), ws.batchId, (id) =>
      reads.carded(ws.projectId, id),
    );
    if (dependency?.endless) return dependency;
    const copy = queueWait.copy(reads.batch(ws.batchId));
    if (copy.endless) return copy;
    const task = reads.task(ws.taskId);
    const project = reads.project(ws.projectId);
    const conflict = reads.claimConflict(
      claimAskOf(reads, ws, task, project, reads.passOf(task) ?? null),
      (id) => takenOver(reads.holder(id), ws),
    );
    if (conflict === null) return null;
    const claim = claimWait(reads, ws.projectId, conflict);
    return claim.endless ? claim : null;
  }

  /**
   * Records what each queued run waits for, then forgets the runs no longer queued and tells the app
   * what changed. A run whose runner is still unwinding keeps the wait it had.
   */
  function launchQueued(snapshot: CheckoutSnapshot): number {
    const launchedIds = new Set<WorkstreamId>();
    needs = new Map();
    // A throw here must never stop the lane launches below.
    try {
      if (opts.advanceCopyQueue && !opts.held?.() && queuedCopyBatchIds(db).length > 0)
        opts.advanceCopyQueue();
    } catch (error) {
      opts.logger.error({ err: error }, 'could not advance the copy queue');
    }
    const launched = launchAndRecord(snapshot, launchedIds);
    freeAwaitedClaims(launchedIds);
    void sweep?.run(needs);
    return launched;
  }

  /**
   * A run's first launch checks who reads each criterion of its task against what the project can do now: marks
   * made while no judge was ready, or that never got one, change here, with one notice listing them. It never
   * stops a launch. True when the judge is ready and a criterion still waits for it, so the launch asks again.
   */
  function reviseMarks(ctx: WriteContext, ws: WorkstreamRow, reads: TickReads): boolean {
    try {
      const task = readTaskSizing(ctx.tx, ws.taskId);
      if (task === null) return false;
      const caps = reads.verifierCaps(ws.projectId);
      // A judge that could not answer just now leaves the marks as they are.
      if (caps === null) return false;
      const before = criterionMarksOf(ctx.tx, ws.taskId);
      const { marks, changed } = revalidateMarks(before, task.acceptanceCriteria, caps);
      // One savepoint: a throw takes back the new marks and the notice together.
      ctx.tx.transaction((tx) => {
        const inner = { ...ctx, tx };
        if (changed.length > 0 || marks.length !== before.length) {
          setCriterionMarks(
            inner,
            ws.taskId,
            marks,
            criterionMarksFingerprint(tx, ws.taskId) ?? 'admission',
          );
        }
        if (changed.length > 0) postMarksChanged(inner, ws, before, changed);
      });
      return caps.judgeReady && marks.some((m) => m.why === NOT_CLASSIFIED_YET);
    } catch (error) {
      opts.logger.error(
        { err: error, taskId: ws.taskId },
        "could not revalidate a task's criteria marks",
      );
      return false;
    }
  }

  /** One notice on the task: each criterion whose checker changed, with the old and the new. */
  function postMarksChanged(
    ctx: WriteContext,
    ws: WorkstreamRow,
    before: readonly CriterionMark[],
    changed: readonly CriterionMark[],
  ): void {
    const was = new Map(before.map((m) => [m.criterion, m.verifier]));
    const words = (verifier: string): string => verifier.replaceAll('_', ' ');
    const lines = changed
      .filter((m) => was.get(m.criterion) !== m.verifier)
      .map((m) => {
        const old = was.get(m.criterion);
        return `${m.criterion}: ${old === undefined ? 'was not marked' : words(old)} -> ${words(m.verifier)}`;
      });
    if (lines.length === 0) return;
    postNotice(ctx, {
      tier: CardTier.Notice,
      projectId: ws.projectId,
      taskId: ws.taskId,
      key: `criteria-marks:${ws.taskId}`,
      tone: 'info',
      line: `Who checks ${String(lines.length)} ${lines.length === 1 ? 'criterion' : 'criteria'} changed since the task was written`,
      body: lines.join('\n'),
    });
  }

  function launchAndRecord(snapshot: CheckoutSnapshot, launchedIds: Set<WorkstreamId>): number {
    const reads = createTickReads(db, (id) => snapshot.judgeReady.get(id) ?? null);
    const queued = reads.runs;
    const byId = new Map(queued.map((ws) => [ws.id, ws]));
    // A wait that can't end is the one to say, whichever check passed the run over first: a full lane
    // or a busy Mac would otherwise hide it on some ticks and show it on others.
    const found = (id: WorkstreamId, wait: FoundWait): void => {
      if (!opts.waits) return;
      const ws = byId.get(id);
      opts.waits.record(id, wait.endless || !ws ? wait : (endlessWait(reads, ws) ?? wait));
    };
    try {
      const held = opts.held?.() === true;
      // Held for load alone, only the work the builder is watching in the UI Workbench starts (a pass's
      // pages and its copy's setup), as far as the lane caps allow: one lane of a pass. Any other hold
      // stops every launch.
      if (held && opts.heldOnlyForLoad?.() !== true) {
        const waitsOn = opts.updateHold?.() ?? null;
        const wait = waitsOn === null ? queueWait.machine() : queueWait.update(waitsOn);
        for (const ws of queued) if (!opts.runner.isRunning(ws.id)) found(ws.id, wait);
        return 0;
      }
      return launchLine(reads, snapshot, found, launchedIds, held);
    } finally {
      if (opts.waits) {
        opts.waits.retain(queued.map((w) => w.id).filter((id) => !launchedIds.has(id)));
        opts.waits.flush();
      }
    }
  }

  function launchLine(
    reads: TickReads,
    snapshot: CheckoutSnapshot,
    found: (id: WorkstreamId, wait: FoundWait) => void,
    launchedIds: Set<WorkstreamId>,
    loadHeld: boolean,
  ): number {
    const signingIn = opts.connecting?.()?.accountId ?? null;
    const lanes = countLanes(db);
    let global = lanes.global;
    const byProject = new Map(lanes.byProject);
    const byAccount = new Map(lanes.byAccount);
    const byPass = new Map(lanes.byPass);
    // Accounts a cap check found open this tick: it reads the month's spend, so it runs once per account.
    const open = new Set<AccountId>();
    // Accounts that can't start a session yet: the preparer is asked once per account per tick.
    const notReady = new Set<AccountId>();
    // Account and project pairs found blocked this tick: each project is asked once, so it gets its
    // own card, and a project with several queued lanes isn't asked again.
    const blockedThisTick = new Set<string>();
    const awaited = opts.awaitedHolders?.() ?? new Set<WorkstreamId>();
    // Each project's ceiling is read once a tick, and the checked runs it held are named on its one card.
    const ceilingState = new Map<ProjectId, boolean>();
    const ceilingHeld = new Map<ProjectId, WaitingRun[]>();
    const ceilingReached = (projectId: ProjectId): boolean => {
      let reached = ceilingState.get(projectId);
      if (reached === undefined) {
        reached = (opts.ceiling?.reached(projectId) ?? null) !== null;
        ceilingState.set(projectId, reached);
      }
      return reached;
    };
    // Who holds each project's folder is read once a tick, however many first starts wait on it; the
    // launch's own write reads it again.
    const folderHolders = new Map<ProjectId, FolderBlocker[]>();
    const chatHoldersThisTick = (projectId: ProjectId): FolderBlocker[] => {
      const known = folderHolders.get(projectId) ?? chatHolders(projectId);
      folderHolders.set(projectId, known);
      return known;
    };
    let launched = 0;
    // Read once a tick, when work first has no room; a session asked to close leaves it.
    let warm: WarmLane[] | null = null;
    /**
     * Work that could start has no room: the warm session idle longest that makes room closes, and
     * the work starts on the tick its lane frees. A page with none to close says it waits.
     */
    const makeRoom = (
      ws: (typeof line)[number],
      ask: { accountId: AccountId; pass: PassDto | null },
    ): void => {
      const full = {
        global: global >= opts.caps.global,
        account: (byAccount.get(ask.accountId) ?? 0) >= reads.account(ask.accountId).laneCap,
        pass: ask.pass !== null && (byPass.get(ask.pass.id) ?? 0) >= ask.pass.pageCap,
      };
      warm ??= warmLanes();
      const yielded = laneToYield(warm, {
        accountId: ask.accountId,
        passId: ask.pass?.id ?? null,
        full,
      });
      if (yielded !== null) {
        warm = warm.filter((w) => w.id !== yielded);
        void opts.runner.closeWarm(yielded).catch((error: unknown) => {
          opts.logger.warn(
            { workstreamId: yielded, err: error instanceof Error ? error.message : String(error) },
            'a warm session did not close',
          );
        });
        return;
      }
      if (ask.pass === null) return;
      const working = full.global
        ? global
        : full.account
          ? (byAccount.get(ask.accountId) ?? 0)
          : (byPass.get(ask.pass.id) ?? 0);
      waitForSession(ws.id, working);
    };
    // App setup the builder waits on: a pass's copy setup or an onboarding repair.
    const setsUpApp = (task: { setsUpPass: unknown; repairsProject: unknown }): boolean =>
      task.setsUpPass !== null || task.repairsProject !== null;
    // Work the builder is watching, a pass's pages and app setup, goes first after what the builder sent
    // with Run Next: a freed lane goes to it before the background queue.
    const watched = (ws: WorkstreamRow): number => {
      const task = reads.task(ws.taskId);
      return reads.passOf(task) !== undefined || setsUpApp(task) ? 0 : 1;
    };
    const rank = (ws: WorkstreamRow): number => (ws.runNextAt !== null ? 0 : 1 + watched(ws));
    const line = reads.runs.toSorted((a, b) => rank(a) - rank(b) || queueOrder(a, b));
    // Open passes whose page this tick held for Your folder being off the pass's branch.
    const folderHeld = new Set<PassId>();
    for (const ws of line) {
      // A batch held for a merge has no branch to run on, so the merge is what its runs wait for, whatever
      // else would also hold them.
      const merge = queueWait.dependency(reads.mergeWaits(ws.batchId), ws.batchId, (id) =>
        reads.carded(ws.projectId, id),
      );
      if (merge !== null) {
        found(ws.id, merge);
        continue;
      }
      // A paused account is what its runs wait for, whatever lane or folder wait also holds them. This only
      // reads the pause: `blocked`, below, is still asked for a run that reaches it, and raises the cards.
      const accountPause = opts.accounts.pauseOf(reads.project(ws.projectId).accountId);
      const pausedWait =
        accountPause === null
          ? null
          : queueWait.account(
              accountPause.reason === AccountPauseReason.Outage ? 'unreachable' : 'blocked',
            );
      // Under a load hold a pass has one lane at most: a page waits for the pass's running one.
      if (loadHeld) {
        const heldPass = reads.passOf(reads.task(ws.taskId));
        if (watched(ws) !== 0 || (heldPass !== undefined && (byPass.get(heldPass.id) ?? 0) > 0)) {
          if (!opts.runner.isRunning(ws.id)) found(ws.id, pausedWait ?? queueWait.machine());
          continue;
        }
      }
      const overCaps = awaited.has(ws.id);
      // At the daemon-wide cap ordinary work waits, unless a warm pass session could close for it;
      // a page goes on to say it waits. The room check below decides either.
      if (
        !overCaps &&
        global >= opts.caps.global &&
        (warm ??= warmLanes()).length === 0 &&
        watched(ws) !== 0
      ) {
        if (!opts.runner.isRunning(ws.id)) found(ws.id, pausedWait ?? queueWait.lane());
        continue;
      }
      // A runner that just re-queued this row is still unwinding; launch() would refuse it and
      // leave it STARTING with a lane. Its lane-freed callback ticks again once it has exited.
      if (opts.runner.isRunning(ws.id)) continue;
      const task = reads.task(ws.taskId);
      const project = reads.project(ws.projectId);
      const elsewhere = opts.waitingForThisMac?.(project.repoPath, ws.batchId);
      if (elsewhere != null) {
        found(ws.id, queueWait.checkout(elsewhere));
        continue;
      }
      // A pass task runs a turn only when its pass's rows say so (Workbench spec §5.5), while the
      // pass holds it.
      const inPass = reads.passOf(task) ?? null;
      if (inPass && !passPageRuns(ws, task, inPass, snapshot, folderHeld)) {
        found(ws.id, queueWait.pass('for its next turn in the UI Workbench'));
        continue;
      }
      const batch = reads.batch(ws.batchId);
      // The run's notice as the waits below leave it: one that no longer applies is taken down.
      let notice = ws.notice;
      if (notice?.key === RETIRED_PASS_WAIT_NOTICE_KEY) {
        endPassWait(ws.id);
        notice = null;
      }
      // A task's first start in Your folder waits for a chat's turn, or a chat waiting for the folder; a task
      // already started goes on between its steps.
      const firstInFolder =
        inPass === null && batch?.worktreePath == null && !reads.hasSession(ws.id);
      if (firstInFolder) {
        const held = keepsFirstStartOut(ws.id, chatHoldersThisTick(project.id));
        if (held.length > 0) {
          waitForFolder(ws.id, notice, held);
          found(
            ws.id,
            pausedWait ?? queueWait.folder(held.map((b) => holderWords(b.holder)).join(' and ')),
          );
          continue;
        }
      }
      if (notice?.key === FOLDER_HOLD_WAIT_NOTICE_KEY) {
        endFolderWait(ws.id);
        notice = null;
      }
      const account = reads.account(project.accountId);
      if (account.id === signingIn) {
        found(ws.id, queueWait.account('signing in'));
        continue;
      }
      // A session that failed before its prompt waits 1, 5, then 15 minutes; the builder's Run Next skips it.
      const startsAfter = ws.runNextAt === null ? reads.startsAfter(ws.id) : null;
      if (startsAfter !== null && startsAfter > opts.clock.now()) {
        found(
          ws.id,
          queueWait.account(
            opts.accounts.pauseOf(account.id)?.reason === AccountPauseReason.Outage
              ? 'unreachable'
              : 'unable to start sessions',
          ),
        );
        continue;
      }
      if (opts.modelWait?.holds(account.id)) {
        found(ws.id, queueWait.account('reading its models'));
        continue;
      }
      if (notReady.has(account.id)) {
        found(ws.id, queueWait.account('not ready'));
        continue;
      }
      if (!open.has(account.id) && unready(account)) {
        opts.accounts.prepare(account, project.id);
        notReady.add(account.id);
        found(ws.id, queueWait.account('not ready'));
        continue;
      }
      if (!open.has(account.id)) {
        const asked = `${account.id}:${project.id}`;
        const heldWhy = (): 'unreachable' | 'blocked' =>
          opts.accounts.pauseOf(account.id)?.reason === AccountPauseReason.Outage
            ? 'unreachable'
            : 'blocked';
        if (blockedThisTick.has(asked)) {
          found(ws.id, queueWait.account(heldWhy()));
          continue;
        }
        if (opts.accounts.blocked(account, project.id) !== null) {
          blockedThisTick.add(asked);
          found(ws.id, queueWait.account(heldWhy()));
          continue;
        }
        opts.accounts.readList?.(account.id);
        open.add(account.id);
      }
      // A run 10db started by itself, in a project at today's ceiling, waits for tomorrow or a Carry On
      // Today; runs the builder or their agent started, and every check above, are not touched by it.
      if (opts.ceiling) {
        if (isChecked(ws) && ceilingReached(project.id)) {
          const waiting = ceilingHeld.get(project.id) ?? [];
          waiting.push({ title: task.title });
          ceilingHeld.set(project.id, waiting);
          found(ws.id, queueWait.ceiling());
          continue;
        }
      }
      const room = roomForLane(
        { global, byProject, byAccount, byPass },
        {
          projectId: project.id,
          accountId: account.id,
          pass: inPass && { id: inPass.id, pageCap: inPass.pageCap },
          setup: setsUpApp(task),
          global: opts.caps.global,
          maxLanes: project.maxLanes,
          accountCap: account.laneCap,
        },
      );
      let needsRoom = false;
      if (!overCaps && !room) {
        // A project's own limit is never freed by a warm session, which it does not count.
        if (
          inPass === null &&
          !setsUpApp(task) &&
          (byProject.get(project.id) ?? 0) >= project.maxLanes
        ) {
          // A copy still in line has no checkout to run in, so its holders say more than the lanes.
          found(
            ws.id,
            copyInLine(batch)
              ? copyWait(reads, batch)
              : queueWait.projectLanes(byProject.get(project.id) ?? 0, project.maxLanes),
          );
          continue;
        }
        // A warm session closes only for work that could start once it has: after every check.
        needsRoom = true;
      }
      // A pass's folder was read for its branch above; its off-branch card is the pass's own.
      // A batch with a worktree is checked on any delivery, so a local project's separate copy never
      // launches in Your folder; a batch without one is checked for pull-request projects only.
      if (
        inPass === null &&
        (project.delivery === Delivery.PullRequest || batch?.worktreePath != null)
      ) {
        const checkout = batch?.worktreePath ?? project.repoPath;
        // A worktree that isn't on disk holds the batch's work with one card; it never launches.
        if (batch && snapshot.missing.has(checkout)) {
          if (!warnedMissing.has(batch.id)) {
            warnedMissing.add(batch.id);
            opts.onWorktreeMissing(batch, checkout);
          }
          found(ws.id, queueWait.checkout('for its copy, whose worktree is missing'));
          continue;
        }
        if (batch) warnedMissing.delete(batch.id);
        // Read after this tick's branch snapshot: wait for the next tick rather than guess.
        if (!snapshot.branches.has(checkout)) {
          // A copy still being cut is not read; a checkout git refuses has its own card.
          found(
            ws.id,
            batch !== null &&
              (batch.state !== BatchState.Open || batch.branch === null || batch.baseSha === null)
              ? copyWait(reads, batch)
              : queueWait.checkout("for its checkout's branch to be read"),
          );
          continue;
        }
        const current = snapshot.branches.get(checkout) ?? null;
        const verdict = batchLaunchVerdict(batch, current);
        if (verdict === LaunchVerdict.WrongBranch && batch && !warned.has(batch.id)) {
          warned.add(batch.id);
          opts.onWrongBranch(batch, current, checkout);
        }
        if (verdict === LaunchVerdict.WrongBranch && batch) branchReady.delete(batch.id);
        if (verdict === LaunchVerdict.WrongBranch) {
          found(
            ws.id,
            queueWait.checkout(`for its checkout to be on ${batch?.branch ?? 'its branch'}`),
          );
          continue;
        }
        if (verdict !== LaunchVerdict.Launch) {
          found(ws.id, copyWait(reads, batch));
          continue;
        }
        if (batch) {
          warned.delete(batch.id);
          if (!branchReady.has(batch.id)) {
            branchReady.add(batch.id);
            opts.onBranchReady?.(batch);
          }
        }
      }
      const dependency = queueWait.dependency(reads.dependencyWaits(ws.taskId), ws.batchId, (id) =>
        reads.carded(ws.projectId, id),
      );
      if (dependency !== null) {
        found(ws.id, dependency);
        continue;
      }
      // A parked task never launches, whatever its queue holds.
      if (task.boardColumnId !== null) {
        found(ws.id, queueWait.parked());
        continue;
      }
      if (needsRoom) {
        makeRoom(ws, { accountId: account.id, pass: inPass });
        found(ws.id, queueWait.lane());
        continue;
      }
      const leaseUntil = new Date(opts.clock.now().getTime() + opts.leaseMs).toISOString();
      const ask = claimAskOf(reads, ws, task, project, inPass);
      // A task queued behind the one it deadlocked with twice waits its turn; the launch ends a turn that is over.
      const turn = reads.queuingPairs(ws.id).find((pair) => !turnOver(db, pair))?.queued ?? null;
      if (turn !== null) {
        const other = reads.holder(turn.behind);
        found(
          ws.id,
          queueWait.turn({
            title: other.title,
            on: { taskId: other.taskId, workstreamId: turn.behind },
          }),
        );
        continue;
      }
      const conflict = reads.claimConflict(ask, (id) => takenOver(reads.holder(id), ws));
      if (conflict !== null) {
        needClaim(conflict.heldBy, { waiter: ws.id, kind: conflict.kind, name: conflict.name });
        waitForClaim(reads, ws.id, ws.projectId, notice, conflict);
        reportLongParks(reads, ws, ask);
        found(ws.id, claimWait(reads, ws.projectId, conflict));
        continue;
      }
      // With the claim free: a Retry waits while its failed work leaves Your folder. Nothing is put
      // back here; the run's own start does that once it holds its lane and claims.
      if (!opts.keptWork.ready(ws)) {
        found(ws.id, queueWait.keptWork());
        continue;
      }
      let fence: ReturnType<typeof acquireLease> | null;
      const revised = { askJudgeAgain: false };
      try {
        fence = opts.state.write((ctx) => {
          // The take and the start are both synchronous: read again here, a chat can't slip between.
          if (firstInFolder && keepsFirstStartOut(ws.id, chatHolders(project.id)).length > 0)
            return null;
          // The turn is read again in the launch's write, so a take or a new queue between the two waits.
          const pairs = queuingPairs(ctx.tx, ws.id);
          if (pairs.some((pair) => !turnOver(ctx.tx, pair))) return null;
          for (const pair of pairs) endTurn(ctx, pair);
          // A finished run of this task that nothing parks gives its claims to the new run, whether its
          // park was held or never ran; its files stay where they are, now under the new run's claims.
          // Every claim the old run held is taken again: one it took mid-session guards files too.
          const inherited: { kind: ClaimKind; name: string }[] = [];
          for (;;) {
            const held = readClaimConflict(ctx.tx, ask);
            if (held === null) break;
            if (!takenOver(getClaimHolderRun(ctx.tx, held.heldBy), ws))
              throw new TakeOverRefusedError(ws.id, held);
            for (const c of activeClaims(ctx.tx, held.heldBy))
              inherited.push({ kind: c.kind, name: c.name });
            releaseClaims(ctx, held.heldBy);
          }
          const claimed = acquireClaims(ctx, {
            ...ask,
            requests: [...ask.requests, ...inherited],
            leaseExpiresAt: leaseUntil,
          });
          if (!claimed.ok) throw new TakeOverRefusedError(ws.id, claimed.conflict);
          clearParks(ctx, ws.id);
          const f = acquireLease(ctx, ws.id, opts.instanceId, leaseUntil);
          transitionWorkstream(ctx, ws.id, {
            to: WorkstreamState.Starting,
            fence: f,
            patch: { runNextAt: null },
            reason: 'lane granted',
          });
          if (startsFirstTime(ws)) revised.askJudgeAgain = reviseMarks(ctx, ws, reads);
          return f;
        });
      } catch (error) {
        // The claims were refused after the old run's were released: the write rolled back whole.
        if (!(error instanceof TakeOverRefusedError)) throw error;
        reads.launched();
        found(ws.id, claimWait(reads, ws.projectId, error.conflict));
        continue;
      }
      if (fence !== null && revised.askJudgeAgain) opts.askCriteriaAgain?.(ws.taskId);
      // The launch's write took claims and ended turns: the next run reads them as they now stand.
      reads.launched();
      if (fence === null) continue;
      if (notice?.key === FREE_SESSION_WAIT_KEY || notice?.key === CLAIM_WAIT_NOTICE_KEY)
        opts.state.write((ctx) => {
          setWorkstreamNotice(ctx, ws.id, null);
        });
      global += 1;
      if (inPass) byPass.set(inPass.id, (byPass.get(inPass.id) ?? 0) + 1);
      else byProject.set(project.id, (byProject.get(project.id) ?? 0) + 1);
      byAccount.set(account.id, (byAccount.get(account.id) ?? 0) + 1);
      launched += 1;
      launchedIds.add(ws.id);
      opts.runner.launch(ws.id, fence);
    }
    for (const [projectId, waiting] of ceilingHeld) opts.ceiling?.raise(projectId, waiting);
    showPassFolders(reads, snapshot, folderHeld);
    return launched;
  }

  /** When the judge was last asked about a project, and what it said; kept a minute so a busy tick reads few keys. */
  const readinessKept = new Map<
    ProjectId,
    { readonly at: number; readonly ready: boolean | null }
  >();
  async function readiness(id: ProjectId): Promise<boolean | null> {
    const now = opts.clock.now().getTime();
    const kept = readinessKept.get(id);
    if (kept !== undefined && now - kept.at < READINESS_KEPT_MS) return kept.ready;
    let ready: boolean | null = null;
    try {
      ready = (await opts.judgeReady?.(id)) ?? null;
    } catch (error) {
      opts.logger.warn({ err: error, projectId: id }, 'could not tell whether the judge is ready');
    }
    readinessKept.set(id, { at: now, ready });
    return ready;
  }

  /**
   * The branch of each checkout with queued pull-request work or a queued page of a pass, read once per
   * tick. A worktree is read only while its batch is open and cut, so work in a batch still being cut
   * waits without touching disk.
   */
  async function branchSnapshot(): Promise<CheckoutSnapshot> {
    const checkouts = new Set<string>();
    const missing = new Set<string>();
    const reads = createTickReads(db);
    const projects = new Map<ProjectId, ProjectDto>();
    const projectOf = (projectId: ProjectId): ProjectDto => {
      const kept = projects.get(projectId);
      if (kept !== undefined) return kept;
      let found: ProjectDto;
      try {
        found = reads.project(projectId);
      } catch (error) {
        if (!(error instanceof NotFoundError)) throw error;
        found = getProject(db, projectId);
      }
      projects.set(projectId, found);
      return found;
    };
    /**
     * A pass's copy once there is one to read: not before it is `ready`, and never one whose folder is
     * gone, which reads as no branch at all and would raise a detached HEAD no Switch Back can fix.
     */
    const standingCopy = (pass: PassDto): string | null => {
      // A pass opened before copies lives in Your folder; one whose copy was retired lives nowhere.
      if (pass.copy.state === PassCopyState.Gone)
        return passCopyFacts(db, pass.id).copyId === null ? passCheckout(db, pass) : null;
      if (pass.copy.state !== PassCopyState.Ready) return null;
      const copy = passCheckout(db, pass);
      if (existsAsEntry(copy)) return copy;
      missing.add(copy);
      return null;
    };
    for (const ws of reads.runs) {
      const project = projectOf(ws.projectId);
      // A pass's page runs only while the pass's copy names the pass's branch, on any delivery.
      const inPass = reads.passOf(reads.task(ws.taskId));
      if (inPass) {
        const copy = standingCopy(inPass);
        if (copy !== null) checkouts.add(copy);
        continue;
      }
      // Nothing to read for work whose repository or worktree isn't here: no folder card for it.
      if (opts.waitingForThisMac?.(project.repoPath, ws.batchId) != null) continue;
      const batch = reads.batch(ws.batchId);
      if (project.delivery !== Delivery.PullRequest && batch?.worktreePath == null) continue;
      if (batch?.worktreePath == null) {
        checkouts.add(project.repoPath);
        continue;
      }
      if (batch.state !== BatchState.Open || batch.branch === null || batch.baseSha === null)
        continue;
      if (existsAsEntry(batch.worktreePath)) checkouts.add(batch.worktreePath);
      else missing.add(batch.worktreePath);
    }
    // A pass's folder card is withdrawn once Your folder is back, though no page of it is queued.
    for (const { pass } of reads.openPasses()) {
      if (pass.state === PassState.Open && folderCardOpen(db, pass)) {
        const copy = standingCopy(pass);
        if (copy !== null) checkouts.add(copy);
      }
    }
    const offBranch: CheckoutSnapshot['offBranch'][number][] = [];
    for (const batch of opts.onBranchRestored ? listBatchesFailedOffBranch(db) : []) {
      const { repoPath } = projectOf(batch.projectId);
      if (opts.waitingForThisMac?.(repoPath, batch.id) != null) continue;
      const checkout = batch.worktreePath ?? repoPath;
      if (batch.worktreePath !== null && !existsAsEntry(checkout)) continue;
      offBranch.push({ batch, checkout });
      checkouts.add(checkout);
    }
    const branches = new Map<string, string | null>();
    for (const path of checkouts) {
      try {
        branches.set(path, await opts.branches.currentBranch(path));
      } catch (error) {
        // A checkout git refuses has a card of its own: its work waits, with no wrong-branch card.
        if (!(error instanceof GitTrustError)) branches.set(path, null);
      }
    }
    const judgeReady = new Map<ProjectId, boolean | null>();
    if (opts.judgeReady !== undefined) {
      const projects = new Set(reads.runs.filter(startsFirstTime).map((ws) => ws.projectId));
      await Promise.all([...projects].map(async (id) => judgeReady.set(id, await readiness(id))));
    }
    return { branches, missing, offBranch, judgeReady };
  }

  let chain: Promise<unknown> = Promise.resolve();
  function tick(): Promise<number> {
    // The body awaits the branch reads, so each synchronous run on either side of that wait is a unit of its
    // own; the timer that starts a tick times only its heartbeat.
    const run = chain.then(async () => {
      measureWork(WorkKind.Timer, TICK_UNIT, () => {
        requeueExpiredPauses();
        pruneWarned();
        opts.ceiling?.closeEarlierDays();
      });
      const snapshot = await measureWork(WorkKind.Timer, BRANCH_SNAPSHOT_UNIT, branchSnapshot);
      // Stopped while the branches were read: whoever stopped it (a shutdown, the self-update before
      // it quits the app) counts on no lane starting afterwards.
      if (halted) return 0;
      return measureWork(WorkKind.Timer, TICK_UNIT, () => {
        reportRestored(snapshot);
        const launched = launchQueued(snapshot);
        try {
          opts.pull?.();
        } catch (error) {
          logTickError(error);
        }
        return launched;
      });
    });
    chain = run.catch(() => undefined);
    return run;
  }

  /** A requestTick() schedules its tick in a microtask; let that run first, then wait for the chain. */
  async function idle(): Promise<void> {
    await Promise.resolve();
    await chain;
  }

  const logTickError = (error: unknown): void => {
    opts.logger.error(
      { err: error instanceof Error ? error.message : String(error) },
      'scheduler tick failed',
    );
  };

  function heartbeat(): void {
    const leaseUntil = new Date(opts.clock.now().getTime() + opts.leaseMs).toISOString();
    opts.state.write((ctx) => {
      renewLeases(ctx, opts.instanceId, leaseUntil);
      renewClaimLeases(ctx, liveWorkstreamIds(ctx.tx), leaseUntil);
    });
  }

  function loop(): void {
    try {
      heartbeat();
    } catch (error) {
      logTickError(error);
    }
    void tick()
      .catch(logTickError)
      .finally(() => {
        if (started) timer = opts.clock.setTimeout(loop, opts.tickMs);
      });
  }

  return {
    tick,
    idle,
    waitsOnBuilder,
    requestTick() {
      // Before start() the daemon is still recovering; the first loop and start's own tick cover it.
      if (pending || !started) return;
      pending = true;
      queueMicrotask(() => {
        pending = false;
        if (!started) return;
        void tick().catch(logTickError);
      });
    },
    start() {
      started = true;
      halted = false;
      timer ??= opts.clock.setTimeout(loop, opts.tickMs);
    },
    stop() {
      started = false;
      halted = true;
      timer?.cancel();
      timer = null;
      sweep?.stop();
    },
  };
}
