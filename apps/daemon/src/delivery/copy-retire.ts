import {
  BatchState,
  BuilderOwns,
  composeProjectFor,
  CopyStep,
  type BatchId,
  type CopyId,
  Urgency,
  type BatchDto,
  type LocalCopyDto,
  type ProjectDto,
} from '@10db/contracts';
import {
  getBatch,
  getCopyName,
  getLocalCopy,
  getProject,
  getPullRequestCopy,
  passCopyFacts,
  passOfBatch,
  patchLocalCopy,
  retirePullRequestCopy,
  skipPullRequestCopyTeardown,
  type PullRequestCopy,
} from '@10db/db';
import { BY_ANSWER, CardTier, decidedByBuilder } from '../inbox';
import { copyAppPort, removeCopyStack } from '../sandbox';
import { askBrief, worktreeOffer, type Card } from './cards';
import { projectAtCheckout } from './checkout';
import { post, withdraw, raise, type DeliveryContext } from './context';
import { teardownRef } from './copy-refs';
import { forgetParked, stopCopyStack, wakeCopyStack } from './copy-stack-park';
import { clearShipCheck } from './gate-fix';
import { forgetOrphanStack, recordOrphanStack } from './orphan-stacks';
import { writeCopy as writePassCopy } from './pass-copy-write';
import { removeScratch, teardownScratchBranchName } from './scratch-gate';
import { FINISHED, retireWorktree } from './worktree-cleanup';
import { worktreeLockReason } from './worktree-cut';
import { withTeardownLock } from './worktree-lock';
import { madeWorktreeRoot, worktreePathFor } from './worktree-path';

/** The ref that keeps a copy's teardown commit reachable (see `copy-refs.ts`). */
export { teardownRef };

/** The fold key of the card for a copy whose retirement failed at its teardown or after it. */
export const teardownFoldKey = (batchId: BatchId): string => `copy-teardown:${batchId}`;

/** Read through a call so a stop that came during a run isn't narrowed away. */
const stopped = (signal: AbortSignal): boolean => signal.aborted;

/** The card for a teardown that did not succeed: what went wrong, a Retry, and Remove anyway. */
function teardownFailed(batch: BatchDto, what: string): Card {
  return {
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.OutOfMoves),
    brief: askBrief(
      "The command that drops the copy's databases did not succeed, so 10db kept the copy.",
      'Skipping the teardown leaves what it would drop, so only you can say whether to try again or skip it.',
      'The copy stays where it is until you answer.',
    ),
    title: "A task's copy wasn't cleaned up: its teardown didn't finish",
    body: `10db kept the task's copy until the command that drops the copy's databases succeeds. The command must be safe to run again. Removing the copy anyway skips it, and what it would drop stays.\n\n${what}`,
    foldKey: teardownFoldKey(batch.id),
    refresh: true,
    ...worktreeOffer({ kind: 'teardown', batchId: batch.id }, { batchId: batch.id }),
  };
}

/**
 * Remove anyway: the copy forgets the commit its teardown was pinned at, so no later retirement runs
 * it, and what the command would drop stays. It is written down rather than passed along because a
 * worktree kept for its files is retired again from another card. Waits for a teardown that is running,
 * and closes the card that one raised.
 */
export async function skipTeardown(ctx: DeliveryContext, batchId: BatchId): Promise<void> {
  await withTeardownLock(batchId, () => {
    const db = ctx.state.db;
    const pass = passOfBatch(db, batchId);
    const local = getLocalCopy(db, batchId);
    ctx.state.write((w) => {
      if (pass !== undefined) writePassCopy(w, pass.id, { teardownSha: null });
      else if (local !== null) patchLocalCopy(w, batchId, { teardownSha: null });
      else skipPullRequestCopyTeardown(w, batchId);
    });
    const batch = getBatch(db, batchId);
    withdraw(ctx.state, ctx.inbox, batch.projectId, [teardownFoldKey(batchId)]);
    const copyId =
      pass !== undefined
        ? passCopyFacts(db, pass.id).copyId
        : (local?.copyId ?? getPullRequestCopy(db, batchId)?.copyId ?? null);
    // A stack noted by an earlier try stays too, as the notice says.
    if (copyId !== null) forgetOrphanStack(ctx.state, copyId);
    if (getProject(db, batch.projectId).repoFile?.copy != null) {
      const name = (copyId === null ? null : getCopyName(db, copyId)) ?? batch.title;
      post(ctx.inbox, batch.projectId, {
        tier: CardTier.Notice,
        taskId: null,
        key: `copy-left-running:${batchId}`,
        tone: 'warning',
        line: `${name} was left running`,
        body: `Removing the copy anyway skips its containers: ${name}'s Docker stack and what it holds stay until you remove them yourself.`,
      });
    }
    return Promise.resolve();
  });
}

/**
 * Retires a finished local copy: its pinned teardown command runs in a scratch worktree of the commit
 * it was pinned at (never in the copy), and only when it exits 0 do the copy's worktree, branch and
 * teardown ref go and the journal reach `retired`. A pull-request copy is retired the same way, its
 * branch left to the worktree's retirement (`settleBranch`) and the pull request. A copy that never reached OPEN has no `teardown_sha`:
 * no lane ran, so no database exists and nothing is torn down. Any failure but a stop raises one card
 * with what went wrong and a Retry that calls `retireCopy` again, and the step stays `retiring`. Safe
 * to repeat; the command must be idempotent.
 */
export async function retireCopy(
  ctx: DeliveryContext,
  batchId: BatchId,
  signal: AbortSignal,
): Promise<'retired' | 'failed'> {
  if (signal.aborted) {
    // A stop leaves a teardown to recovery; a pull-request copy with none to run still goes.
    const prCopy = getPullRequestCopy(ctx.state.db, batchId);
    if (prCopy === null || tearsDown(prCopy)) return 'failed';
  }
  const batch = getBatch(ctx.state.db, batchId);
  try {
    return await retire(ctx, batch, signal);
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    ctx.logger.warn({ batchId, err: why }, 'copy not retired');
    // A pull-request copy with no teardown to run failed only in its worktree's removal, which is
    // logged as any pull-request worktree's is, not carded as a teardown.
    const prCopy = getPullRequestCopy(ctx.state.db, batchId);
    const quiet = prCopy !== null && !tearsDown(prCopy);
    if (!stopped(signal) && !quiet) raise(ctx.inbox, batch.projectId, teardownFailed(batch, why));
    return 'failed';
  }
}

async function retire(
  ctx: DeliveryContext,
  batch: BatchDto,
  signal: AbortSignal,
): Promise<'retired' | 'failed'> {
  const batchId = batch.id;
  const copy = getLocalCopy(ctx.state.db, batchId);
  if (copy === null) {
    const prCopy = getPullRequestCopy(ctx.state.db, batchId);
    if (prCopy !== null) return retirePullRequest(ctx, batch, prCopy, signal);
  }
  // The copy's app stops, and none starts again, until its worktree is gone or the retirement failed.
  const quiesced = copy !== null && copy.step !== CopyStep.Retired ? copy.copyId : null;
  try {
    if (quiesced !== null) await ctx.copyApps?.quiesce(quiesced);
    if (copy !== null && copy.step !== CopyStep.Retired) {
      if (copy.step !== CopyStep.Retiring)
        ctx.state.write((w) => patchLocalCopy(w, batchId, { step: CopyStep.Retiring }));
      if (!(await tearDown(ctx, batch, copy, signal))) return 'failed';
    }
    const outcome = await retireWorktree(ctx, batchId);
    if (outcome.kind === 'kept' || outcome.kind === 'untrusted') return 'failed';
    await dropBranchAndRef(ctx, batchId);
    ctx.state.write((w) => {
      if (copy !== null) patchLocalCopy(w, batchId, { step: CopyStep.Retired });
      clearShipCheck(w, batchId);
    });
    return 'retired';
  } finally {
    if (quiesced !== null) ctx.copyApps?.resume(quiesced);
  }
}

async function retirePullRequest(
  ctx: DeliveryContext,
  batch: BatchDto,
  copy: PullRequestCopy,
  signal: AbortSignal,
): Promise<'retired' | 'failed'> {
  // Its lanes may still run in a copy whose batch has not finished.
  if (!FINISHED.includes(batch.state)) return 'failed';
  const release = await holdCaptures(ctx, batch.id, copy, signal);
  const quiesced = copy.retiredAt === null ? copy.copyId : null;
  try {
    if (quiesced !== null) await ctx.copyApps?.quiesce(quiesced);
    if (copy.retiredAt === null && !(await runPinnedTeardown(ctx, batch, copy, signal)))
      return 'failed';
    const outcome = await retireWorktree(ctx, batch.id);
    if (outcome.kind === 'kept' || outcome.kind === 'untrusted') return 'failed';
    await finishPullRequestRetirement(ctx, batch.id);
    return 'retired';
  } finally {
    if (quiesced !== null) ctx.copyApps?.resume(quiesced);
    release();
  }
}

/**
 * Holds a live pull-request copy's pictures so its teardown comes after them and nothing starts its
 * app again until the release. A retired copy has no app to hold.
 */
async function holdCaptures(
  ctx: DeliveryContext,
  batchId: BatchId,
  copy: PullRequestCopy,
  signal: AbortSignal,
): Promise<() => void> {
  const held = copy.retiredAt === null ? ctx.holdCopyCaptures?.(batchId, signal) : undefined;
  return (await held) ?? (() => undefined);
}

/** The teardown ref goes on a best effort, and the copy is retired; its branch is the pull request's. */
async function finishPullRequestRetirement(ctx: DeliveryContext, batchId: BatchId): Promise<void> {
  const repo = getProject(ctx.state.db, getBatch(ctx.state.db, batchId).projectId).repoPath;
  await ctx.git.deleteKeptRef(repo, teardownRef(batchId)).catch((error: unknown) => {
    ctx.logger.warn(
      { batchId, err: error instanceof Error ? error.message : String(error) },
      'copy teardown ref not dropped',
    );
  });
  ctx.state.write((w) => {
    retirePullRequestCopy(w, batchId);
  });
}

/**
 * The teardown ref goes, and a landed copy's branch with it when it lies inside the base (a closed or
 * abandoned batch's branch is settled by `retireWorktree`). Both are dropped on a best effort: a
 * leftover is logged and the retirement still counts. A live pull-request copy's pinned teardown runs
 * first, since a catch-up may have made its databases again, and a failed one keeps it live with the
 * teardown card; a batch with no copy has nothing to finish.
 */
export async function finishCopyRetirement(
  ctx: DeliveryContext,
  batchId: BatchId,
  signal: AbortSignal,
): Promise<void> {
  if (getLocalCopy(ctx.state.db, batchId) === null) {
    const prCopy = getPullRequestCopy(ctx.state.db, batchId);
    if (prCopy === null) return;
    const batch = getBatch(ctx.state.db, batchId);
    const release = await holdCaptures(ctx, batchId, prCopy, signal);
    const quiesced = prCopy.retiredAt === null ? prCopy.copyId : null;
    try {
      if (quiesced !== null) await ctx.copyApps?.quiesce(quiesced);
      if (prCopy.retiredAt === null && !(await runPinnedTeardown(ctx, batch, prCopy, signal)))
        return;
      await finishPullRequestRetirement(ctx, batchId);
    } finally {
      if (quiesced !== null) ctx.copyApps?.resume(quiesced);
      release();
    }
    return;
  }
  await dropBranchAndRef(ctx, batchId);
  ctx.state.write((w) => {
    patchLocalCopy(w, batchId, { step: CopyStep.Retired });
    clearShipCheck(w, batchId);
  });
}

async function dropBranchAndRef(ctx: DeliveryContext, batchId: BatchId): Promise<void> {
  const batch = getBatch(ctx.state.db, batchId);
  const repo = getProject(ctx.state.db, batch.projectId).repoPath;
  try {
    await ctx.git.deleteKeptRef(repo, teardownRef(batchId));
    if (batch.state === BatchState.Shipped && batch.branch !== null) {
      const tip = await ctx.git.branchTip(repo, batch.branch);
      if (
        tip !== null &&
        (await ctx.git.branchInUse(repo, batch.branch)) === null &&
        (await ctx.git.isAncestor(repo, tip, `refs/heads/${batch.baseBranch}`))
      )
        await ctx.git.deleteBranchIfAt(repo, batch.branch, tip);
    }
  } catch (error) {
    ctx.logger.warn(
      { batchId, err: error instanceof Error ? error.message : String(error) },
      'copy branch or teardown ref not dropped',
    );
  }
}

/** Whether a copy's retirement has a teardown to run: a command, and the commit it was pinned at. */
export function tearsDown(copy: Pick<PinnedTeardown, 'teardownSha' | 'teardownCommand'>): boolean {
  return copy.teardownSha !== null && copy.teardownCommand.trim() !== '';
}

/** The teardown a copy pinned when it was cut, and the id its databases carry. */
export interface PinnedTeardown {
  readonly teardownSha: string | null;
  readonly teardownCommand: string;
  readonly copyId: CopyId;
  /**
   * The port a pass's copy app was given, null when it had none, so a teardown naming `PORT` has it as
   * the app did. Absent for a local or pull-request copy, whose port is its id's (`copyAppPort`).
   */
  readonly appPort?: number | null;
}

async function tearDown(
  ctx: DeliveryContext,
  batch: BatchDto,
  copy: LocalCopyDto,
  signal: AbortSignal,
): Promise<boolean> {
  return runPinnedTeardown(ctx, batch, copy, signal);
}

/**
 * Runs the pinned teardown in a scratch worktree of its commit; true when it exited 0 or there is nothing
 * to run. A failure raises the teardown card with its Retry. Throws what stopped it. One runs at a time
 * per batch, whoever asks; a caller stopped while it waited runs nothing.
 */
export async function runPinnedTeardown(
  ctx: DeliveryContext,
  batch: BatchDto,
  copy: PinnedTeardown,
  signal: AbortSignal,
): Promise<boolean> {
  if (!tearsDown(copy)) return true;
  return withTeardownLock(batch.id, () =>
    stopped(signal) ? Promise.resolve(false) : runTeardown(ctx, batch, copy, signal),
  );
}

/**
 * Removes the copy's compose stack by its labels before its pinned command runs: Ampsio wants its app gone
 * before its databases. Only a project with a copy profile has one. False when the removal failed (the
 * card is raised); what it took away is forgotten from the park record so a wake starts only the rest.
 */
async function removeStack(
  ctx: DeliveryContext,
  batch: BatchDto,
  copy: PinnedTeardown,
  project: ProjectDto,
): Promise<boolean> {
  if (project.repoFile?.copy == null) return true;
  if (ctx.copyStacks === undefined || ctx.composeEngine === undefined) return true;
  const name = getCopyName(ctx.state.db, copy.copyId);
  const label = name ?? batch.title;
  const stackProject = composeProjectFor(copy.copyId, name);
  const removed = await removeCopyStack(
    { stacks: ctx.copyStacks, compose: ctx.composeEngine },
    { project: stackProject, folder: batch.worktreePath },
  );
  switch (removed.kind) {
    case 'removed':
      await forgetParked(ctx, { kind: 'batch', batchId: batch.id }, removed.ids);
      return true;
    case 'none':
      return true;
    case 'engine_down':
      recordOrphanStack(ctx.state, { copyId: copy.copyId, project: stackProject });
      post(ctx.inbox, batch.projectId, {
        tier: CardTier.Notice,
        taskId: null,
        key: `copy-stack-engine-down:${batch.id}`,
        tone: 'warning',
        line: `Docker wasn't running, so 10db removed none of ${label}'s containers`,
        body: `${label}'s Docker stack was not removed. 10db removes it once Docker is running again.`,
      });
      return true;
    case 'failed':
      await forgetParked(ctx, { kind: 'batch', batchId: batch.id }, removed.ids);
      raise(
        ctx.inbox,
        batch.projectId,
        teardownFailed(
          batch,
          `10db could not remove ${label}'s Docker stack:\n${removed.failures.map((f) => `- ${f}`).join('\n')}`,
        ),
      );
      return false;
  }
}

async function runTeardown(
  ctx: DeliveryContext,
  batch: BatchDto,
  copy: PinnedTeardown,
  signal: AbortSignal,
): Promise<boolean> {
  const project = getProject(ctx.state.db, batch.projectId);
  const main = project.repoPath;
  const branch = teardownScratchBranchName(batch.id);
  const path = worktreePathFor(madeWorktreeRoot(ctx.worktreeRoot), project, branch);
  let woke = false;
  try {
    await removeScratch(ctx, main, branch, path);
    await ctx.git.addWorktree({
      repo: main,
      path,
      branch,
      startPoint: copy.teardownSha,
      lockReason: worktreeLockReason(batch.id),
    });
    if (!(await removeStack(ctx, batch, copy, project))) return false;
    // A teardown may run a command inside the copy's containers, which a failed check stopped.
    woke = await wakeCopyStack(ctx, { kind: 'batch', batchId: batch.id }, signal);
    const result = await ctx.copyTeardown.run({
      project: projectAtCheckout(project, path),
      batchId: batch.id,
      copyId: copy.copyId,
      command: copy.teardownCommand,
      // A local or pull-request copy stores no port: its app was given the one its id names.
      appPort: copy.appPort === undefined ? copyAppPort(copy.copyId) : copy.appPort,
      signal,
    });
    if (result.aborted) return false;
    if (result.exitCode === 0 && !result.timedOut) {
      withdraw(ctx.state, ctx.inbox, batch.projectId, [teardownFoldKey(batch.id)]);
      return true;
    }
    raise(
      ctx.inbox,
      batch.projectId,
      teardownFailed(batch, `Log: ${result.logPath}\n\n${result.tail}`),
    );
    return false;
  } catch (error) {
    // A teardown that could not run keeps the copy and offers the same Retry as one that failed.
    if (signal.aborted) return false;
    const why = error instanceof Error ? error.message : String(error);
    raise(ctx.inbox, batch.projectId, teardownFailed(batch, `The teardown could not run: ${why}`));
    return false;
  } finally {
    await removeScratch(ctx, main, branch, path).catch((error: unknown) => {
      ctx.logger.warn(
        { batchId: batch.id, path, err: error instanceof Error ? error.message : String(error) },
        'copy teardown worktree not removed',
      );
    });
    // What was started only for the teardown, and it left up, is stopped again.
    if (woke && batch.worktreePath !== null)
      await stopCopyStack(ctx, { kind: 'batch', batchId: batch.id }, batch.worktreePath);
  }
}
