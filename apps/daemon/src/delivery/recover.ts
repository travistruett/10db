import {
  BatchFailure,
  BatchState,
  CiStopped,
  CleanupKind,
  CopyStep,
  UNFINISHED_BATCH_STATES,
  type BatchDto,
  type BatchId,
} from '@10db/contracts';
import {
  deleteAppSetting,
  deleteCuttingBatch,
  getBatch,
  getBatchRow,
  getLocalCopy,
  getProject,
  getPullRequestCopy,
  isLivePromoting,
  isLocalCopy,
  listActiveProjects,
  listBatches,
  listCheckoutReturns,
  listLiveWorktrees,
  listOpenLocalCopies,
  listOpenPullRequestCopies,
  listWorkstreams,
  patchBatch,
  mergeWaitBatchIds,
  queuedCopyBatchIds,
  transitionBatch,
} from '@10db/db';
import type { StateStore } from '../events';
import { existsAsEntry, WorktreeNotOursError, worktreePinKey, type Git } from '../git';
import type { InboxService } from '../inbox';
import type { Logger } from '../log';
import { batchBranchName } from './branch-name';
import { listStrayBranches, queueLaneBranchSweep, settleAbandonedBranches } from './branch-sweep';
import { batchCheckout } from './checkout';
import { countWorktreeRemoval, inFirstSweep, recordCleanup } from './cleanup-report';
import { sweepStagedCiLogs } from './ci-fix-logs';
import { stopCiFixing } from './ci-stop';
import { refuseResolve } from './conflict-resolve-state';
import {
  forTasks,
  startCards,
  worktreeCards,
  wrongBranchCard,
  type Card,
  type ShipFailure,
  refusalReason,
} from './cards';
import { copyLandingCards, migrateAfterLanding } from './copy-landing-cards';
import { waitingForThisMac } from './restored-copies';
import { finishCopyRetirement, retireCopy, tearsDown } from './copy-retire';
import { parkFailedCopy } from './copy-stack-park';
import { cuttingTasks, forgetCuttingTasks } from './cutting-tasks';
import { forgetStartSiblings } from './start-siblings';
import type { FolderHold } from '../folder-hold';
import { returnCheckout } from './checkout-return';
import { jobKey, JobQueue, type DeliveryJobs } from './jobs';
import { raise, raiseIn, type DeliveryContext } from './context';
import { settleLeftOutCards } from './left-out-settle';
import { removeScratchLeftovers } from './scratch-gate';
import type { Shipper } from './ship';
import type { BatchStarter } from './start';
import { FINISHED, retireWorktree } from './worktree-cleanup';
import { removeIfEmptyDirectory } from './worktree-leftover';
import { chatBranchMerged } from './chat-worktree-merged';
import { sweepWorktrees } from './worktree-sweep';

/** Kills a recorded process (group) only while its start time still matches (recovery/processes.ts). */
export interface GateTerminator {
  terminate(target: {
    readonly pid: number;
    readonly startedAt: string;
    readonly group?: boolean;
  }): Promise<unknown>;
}

export interface BatchRecoveryReport {
  /** CUTTING batches the restart interrupted, queued to be cut again as they are. */
  readonly recut: BatchId[];
  readonly deleted: BatchId[];
  readonly failed: BatchId[];
  readonly resumed: BatchId[];
  /** Finished batches whose worktree recovery removed and whose path it cleared. */
  readonly retired: BatchId[];
  /** Worktrees the sweep removed because no batch names them. */
  readonly swept: string[];
  /** Finished shared batches whose checkout recovery switched back. */
  readonly switchedBack: BatchId[];
}

/** The failure and card of `outcome`, with `body` in place of the card's words. */
function withKnownBody(outcome: ShipFailure, body: string): ShipFailure {
  return { ...outcome, card: { ...outcome.card, body } };
}

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Batch delivery spec §5 and §6 and worktree mode spec §7 at startup, after workstream recovery and
 * before the scheduler: a CUTTING row's worktree is removed and the row cut again as it is, its
 * tasks keeping their workstreams; when something the cut left needs a person (a directory with
 * files at the worktree path, a branch holding commits, a shared checkout already switched) the row
 * is deleted instead, with a card; an orphaned shipping gate is killed; an unfinished
 * batch whose checkout is missing or off its branch fails; a SHIPPING batch re-runs from step 0; a
 * finished shared batch's checkout is switched back as its end would have done; a finished batch's
 * worktree goes; the sweep removes worktrees no batch names; an OPEN batch whose work all settled
 * ships. Without `worktrees`, worktree removal and the sweep are skipped.
 */
export async function recoverBatches(deps: {
  readonly folderHold: FolderHold;
  readonly state: StateStore;
  readonly git: Git;
  readonly inbox: InboxService;
  /** Where a switch back that must wait for a chat's turn goes, so startup never waits for it. */
  readonly jobs: DeliveryJobs;
  readonly processes: GateTerminator;
  readonly shipper: Shipper;
  /** Cuts again a CUTTING batch the restart interrupted. */
  readonly starter: Pick<BatchStarter, 'recut'>;
  readonly logger: Logger;
  /** The delivery context worktree cleanup runs in, and this daemon's worktree root. */
  readonly worktrees?: { readonly ctx: DeliveryContext; readonly root: string };
}): Promise<BatchRecoveryReport> {
  const db = deps.state.db;
  const report: BatchRecoveryReport = {
    recut: [],
    deleted: [],
    failed: [],
    resumed: [],
    retired: [],
    swept: [],
    switchedBack: [],
  };

  /**
   * Removes a CUTTING row's worktree: what git lists at its path, or an unlisted empty directory.
   * Resolves with a path left in place (unlisted, with something in it), else null. A removal git
   * refuses for any other reason leaves the entry to a later start's sweep, since the row goes.
   */
  async function removeCutWorktree(root: string, batch: BatchDto): Promise<string | null> {
    const path = batch.worktreePath;
    if (path === null) return null;
    try {
      await deps.git.removeWorktree(getProject(db, batch.projectId).repoPath, path);
    } catch (error) {
      if (error instanceof WorktreeNotOursError)
        return removeIfEmptyDirectory(root, path) ? null : path;
      deps.logger.warn({ batchId: batch.id, path, err: message(error) }, 'cut worktree kept');
    }
    return null;
  }

  /**
   * Whether a CUTTING row can be cut again as it is: its workstreams are still on it, and what the
   * interrupted cut left in git is gone or can be removed without losing anything. A cut made
   * mid-way on a branch the checkout is on, or on a branch that holds commits, is left to a person.
   * A fix batch's branch is the pull request's, so nothing of it is touched.
   */
  async function cuttableAgain(batch: BatchDto): Promise<boolean> {
    if (listWorkstreams(db, { batchId: batch.id }).length === 0) return false;
    if (batch.ciFixOf !== null) return true;
    const repo = getProject(db, batch.projectId).repoPath;
    const branch = batchBranchName(batch.title, batch.id);
    try {
      // A shared cut that switched the checkout lost where it came from, which the cut again needs.
      if (batch.worktreePath === null && (await deps.git.currentBranch(repo)) === branch)
        return false;
      const tip = await deps.git.branchTip(repo, branch);
      if (tip === null) return true;
      if ((await deps.git.branchInUse(repo, branch)) !== null) return false;
      // Only a branch with nothing of its own on it goes: the cut made it and never opened the batch.
      // A local copy is cut from the local base branch; a pull request's from origin's.
      const base = isLocalCopy(db, batch.id)
        ? `refs/heads/${batch.baseBranch}`
        : `refs/remotes/origin/${batch.baseBranch}`;
      if (!(await deps.git.isAncestor(repo, tip, base))) return false;
      return await deps.git.deleteBranchIfAt(repo, branch, tip);
    } catch (error) {
      deps.logger.warn({ batchId: batch.id, err: message(error) }, 'cut left in git not cleared');
      return false;
    }
  }

  // A restored batch whose repository or worktree isn't on this Mac yet is left as it is: failing or
  // deleting it would lose the work the restore brought (`remakeRestoredCopies`).
  const notHereYet = (batch: BatchDto): boolean =>
    waitingForThisMac(db, getProject(db, batch.projectId).repoPath, batch.id) !== null;

  // 1. CUTTING rows (a pass's excepted): what git lists at the worktree path goes; an unlisted directory only when empty.
  // A row the restart interrupted is then cut again, as it is, so its tasks keep their place in line.
  // One that can't be (something is left that only a person can settle, or an earlier daemon's row
  // with no workstreams) is deleted with a card saying its tasks did not start.
  // A copy waiting for its turn has begun no cut and keeps its place; `advanceCopyQueue` cuts it. So
  // does a batch held for a merge, which `advanceMergeWaits` cuts.
  const waiting = new Set([...queuedCopyBatchIds(db), ...mergeWaitBatchIds(db)]);
  for (const batch of listBatches(db, { states: [BatchState.Cutting] })) {
    // A pass's batch is cut by the pass's own recovery (`resumePassWork`), which makes its copy again.
    if (waiting.has(batch.id) || batch.passId != null || notHereYet(batch)) continue;
    const left = deps.worktrees ? await removeCutWorktree(deps.worktrees.root, batch) : null;
    if (left === null && (await cuttableAgain(batch))) {
      deps.starter.recut(batch.id);
      report.recut.push(batch.id);
      continue;
    }
    // Read before the delete, which detaches the batch's workstreams.
    const taskIds = cuttingTasks(db, batch.id);
    const reason = 'the daemon restarted while cutting the branch';
    const card =
      left === null
        ? forTasks(
            startCards.cutInterrupted(batch),
            taskIds,
            batch.ciFixOf === null ? { title: batch.title } : null,
          )
        : worktreeCards.leftBehind(batch, left);
    deps.state.write((w) => {
      // A resolve step's refusal is said on its pull request's conflict card; CI fixing goes on.
      const resolve = refuseResolve(w, batch.id, refusalReason(card));
      deleteCuttingBatch(w, batch.id, reason);
      deleteAppSetting(w, worktreePinKey(batch.id));
      forgetCuttingTasks(w, batch.id);
      forgetStartSiblings(w, batch.id);
      // The row was the guard against making the same fix again, so the root stops fixing; the
      // pull request's CI-stop card has the Retry.
      if (batch.ciFixOf !== null && !resolve)
        stopCiFixing(w, batch.ciFixOf, CiStopped.NoCut, refusalReason(card));
      // The API answered 202 for its tasks; say they didn't start (a later start of them closes
      // the card), or what was left at the path, which only moving it settles. A fix batch's start
      // can't be repeated: a plain start would make a second fix for the pull request. In the same
      // write, so the cancel never lands without its card.
      raiseIn(w, batch.projectId, card);
    });
    report.deleted.push(batch.id);
  }

  // 2. Orphaned shipping gates, and the gate a Workbench pass runs on its pushed tip while it is open
  // (or failed, after a close's gate failed, or abandoned, by an Abandon start-up went on with
  // before this step).
  for (const batch of listBatches(db, {
    states: [BatchState.Shipping, BatchState.Open, BatchState.Failed, BatchState.Abandoned],
  })) {
    if (batch.state !== BatchState.Shipping && batch.passId == null) continue;
    const row = getBatchRow(db, batch.id);
    if (row.gatePid === null || row.gatePidStart === null) continue;
    await deps.processes.terminate({ pid: row.gatePid, startedAt: row.gatePidStart, group: true });
    deps.state.write((w) => patchBatch(w, batch.id, { gatePid: null, gatePidStart: null }));
  }

  // 3. OPEN and SHIPPING batches, each in its checkout. A FAILED one stays as it is: its card
  // offers Retry, which makes a worktree whole again. A pass's batch is its pass's to recover: the
  // folder may be off its branch by the builder's own switch, and its ship is the pass's close.
  for (const batch of listBatches(db, { states: [BatchState.Open, BatchState.Shipping] })) {
    if (batch.passId != null || notHereYet(batch)) continue;
    const checkout = batchCheckout(db, batch);
    let card: Card | null = null;
    if (batch.worktreePath !== null && !existsAsEntry(batch.worktreePath)) {
      card = worktreeCards.missing(batch, batch.worktreePath, 'failed');
    } else {
      // A checkout git won't read or trust counts as off the branch; the trust card says why.
      const current = await deps.git.currentBranch(checkout).catch(() => null);
      if (current !== batch.branch) card = wrongBranchCard(batch, current, checkout, 'failed');
    }
    if (card !== null) {
      // A landing that may have written the builder's folder fails as interrupted, its journal kept
      // at promoting, whatever else is wrong with the copy.
      const copy = getLocalCopy(db, batch.id);
      const live = copy !== null && isLivePromoting(copy);
      // Recovery has not read the folder, so the card says what it knows and nothing more.
      const interrupted = live
        ? withKnownBody(
            copyLandingCards.interruptedLanding(batch, [], batch.baseBranch),
            `10db restarted while it was writing ${batch.baseBranch} into your folder, and the copy's worktree is missing or off its branch (${refusalReason(card)}). 10db has not read your folder and touched nothing in it; the copy still has the work. Fix the copy, then press Retry, which reads the folder before anything is written.`,
          )
        : null;
      const reason = (interrupted?.card ?? card).title;
      deps.state.write((w) => {
        settleLeftOutCards(
          w,
          transitionBatch(w, batch.id, {
            to: BatchState.Failed,
            patch: { failure: interrupted?.failure ?? BatchFailure.WrongBranch },
            reason,
          }),
        );
      });
      raise(deps.inbox, batch.projectId, interrupted?.card ?? card);
      report.failed.push(batch.id);
      continue;
    }
    if (batch.state === BatchState.Shipping) {
      deps.shipper.resume(batch.id);
      report.resumed.push(batch.id);
    }
  }

  // 4. Finished shared batches whose checkout was never switched back: the daemon stopped between
  // recording the end and the switch.
  for (const batch of listCheckoutReturns(db)) {
    const returned = await returnCheckout(deps, batch.id, { wait: false });
    if (returned === 'switched') report.switchedBack.push(batch.id);
    // A chat taken over in the builder's terminal holds Your folder: the switch waits in the project's
    // queue, and startup goes on.
    if (returned === 'busy')
      deps.jobs.run(
        jobKey({ projectId: batch.projectId, worktreePath: null }, JobQueue.Ship),
        (signal) => returnCheckout(deps, batch.id, { signal }).then(() => undefined),
      );
  }

  // Each with the landing's T..C when it was found at `landed`, whose migrations are run before it retires.
  const copiesToRetire: {
    readonly batch: BatchDto;
    readonly landing: { readonly expected: string; readonly candidate: string } | null;
  }[] = [];
  if (deps.worktrees) {
    // 5. Finished batches whose path is still set: the removal and clear a crash cut short. A dirty
    // ABANDONED worktree, or a finished one holding git-ignored files 10db didn't seed, is kept, with
    // its card.
    const removedPaths: string[] = [];
    for (const batch of listLiveWorktrees(db)) {
      try {
        // A copy with a teardown to run is retired in 5a.
        const prCopy = getPullRequestCopy(db, batch.id);
        if (isLocalCopy(db, batch.id) || (prCopy?.retiredAt === null && tearsDown(prCopy)))
          continue;
        if (
          batch.state === BatchState.Shipped ||
          batch.state === BatchState.Closed ||
          batch.state === BatchState.Abandoned
        )
          await retireWorktree(deps.worktrees.ctx, batch.id);
        else continue;
      } catch (error) {
        deps.logger.warn(
          { batchId: batch.id, path: batch.worktreePath, err: message(error) },
          'batch worktree not removed',
        );
        continue;
      }
      if (getBatch(db, batch.id).worktreePath !== null) continue;
      report.retired.push(batch.id);
      if (batch.worktreePath !== null) removedPaths.push(batch.worktreePath);
      // One copy that can't be marked retired is tried again at the next start; the rest go on.
      try {
        if (getPullRequestCopy(db, batch.id)?.retiredAt === null)
          await finishCopyRetirement(deps.worktrees.ctx, batch.id, new AbortController().signal);
      } catch (error) {
        deps.logger.warn({ batchId: batch.id, err: message(error) }, 'copy not retired');
      }
    }

    // 5a. Finished copies not yet retired, local and pull-request ones: the retirement (a landed copy's
    // migrate command, then its teardown, both of which may run long) is queued after the sweeps
    // below, so startup never waits on it, shutdown stops it, and no sweep takes its scratch worktree
    // for an orphan.
    try {
      for (const copy of listOpenLocalCopies(db)) {
        const batch = getBatch(db, copy.batchId);
        if (
          batch.state !== BatchState.Shipped &&
          batch.state !== BatchState.Closed &&
          batch.state !== BatchState.Abandoned
        )
          continue;
        try {
          const landing =
            batch.state === BatchState.Shipped &&
            copy.step === CopyStep.Landed &&
            copy.baseTip !== null &&
            copy.candidate !== null
              ? { expected: copy.baseTip, candidate: copy.candidate }
              : null;
          copiesToRetire.push({ batch, landing });
        } catch (error) {
          deps.logger.warn({ batchId: batch.id, err: message(error) }, 'copy not retired');
        }
      }
      // A pull-request copy lands nothing: its retirement is its teardown and its worktree's. One
      // with nothing to tear down was retired with its worktree in step 5.
      for (const copy of listOpenPullRequestCopies(db)) {
        const batch = getBatch(db, copy.batchId);
        if (FINISHED.includes(batch.state) && (tearsDown(copy) || batch.worktreePath === null))
          copiesToRetire.push({ batch, landing: null });
      }
    } catch (error) {
      deps.logger.warn({ err: message(error) }, 'copies not listed for retirement');
    }

    // 6. The sweep, after every removal above, so it only finds what no batch names.
    report.swept.push(
      ...(await sweepWorktrees({
        state: deps.state,
        git: deps.git,
        inbox: deps.inbox,
        root: deps.worktrees.root,
        logger: deps.logger,
        keptRoot: deps.worktrees.ctx.keptRoot,
        merged: chatBranchMerged(deps.worktrees.ctx, new AbortController().signal),
      })),
    );

    // Settings counts what steps 5 and 6 removed, without the space: measuring each folder first
    // would hold every start.
    recordCleanup(
      deps.worktrees.ctx,
      [...removedPaths, ...report.swept].map((name) => ({
        kind: CleanupKind.Worktree,
        name,
        bytes: null,
      })),
    );
  }

  // 6a. The scratch gate branches of passes, whose worktrees the sweep just removed, and the staged
  // CI logs of batches that are finished or gone, after step 1 deleted the rows it can't cut again.
  if (deps.worktrees) {
    await removeScratchLeftovers(deps.worktrees.ctx);
    sweepStagedCiLogs(
      deps.worktrees.ctx.worktreeRoot,
      new Set(listBatches(db, { states: UNFINISHED_BATCH_STATES }).map((batch) => batch.id)),
      deps.logger,
    );
  }

  // 6b. Abandoned batches whose worktree is gone but whose branch was never settled get their branch
  // deleted, its tip kept first when it holds commits found nowhere else, after step 5 retired what it
  // could. Then one card for the 10db branches no batch names. The branches of merged pull requests go
  // in the pull request watch's first round, which reads gh. The lane branches of ended runs are
  // queued, so many of them delay nothing.
  if (deps.worktrees) {
    await settleAbandonedBranches(deps.worktrees.ctx);
    await listStrayBranches(deps.worktrees.ctx);
    const ctx = deps.worktrees.ctx;
    for (const project of listActiveProjects(db)) queueLaneBranchSweep(ctx, project.id);
    const first = inFirstSweep(db);
    for (const { batch, landing } of copiesToRetire)
      countWorktreeRemoval(ctx, batch, first, () => {
        deps.jobs.run(jobKey(batch, JobQueue.Ship), async (signal) => {
          if (landing !== null)
            await migrateAfterLanding(
              ctx,
              batch,
              getProject(db, batch.projectId),
              landing.expected,
              landing.candidate,
              signal,
            );
          await retireCopy(ctx, batch.id, signal);
        });
      });
    // A FAILED copy whose containers are still up: the daemon stopped before it stopped them, or this
    // recovery failed the batch.
    for (const batch of listBatches(db, { states: [BatchState.Failed] })) {
      if (batch.passId != null || batch.worktreePath === null) continue;
      deps.jobs.run(jobKey(batch, JobQueue.Ship), () => parkFailedCopy(ctx, batch.id));
    }
  }

  // 7. OPEN batches whose work all settled ship.
  deps.shipper.checkOpenBatches();
  deps.logger.info({ ...report }, 'batch recovery complete');
  return report;
}
