import { basename } from 'node:path';
import { BatchState, isTerminal, type BatchDto, type BatchId } from '@10db/contracts';
import {
  getBatch,
  getProject,
  getPullRequestCopy,
  listWorkstreamPlaces,
  transitionBatch,
} from '@10db/db';
import { resolvesOf } from './ci-stop';
import {
  readConflictResolve,
  resolveStanding,
  ResolveStanding,
  writeConflictResolve,
} from './conflict-resolve-state';
import { networkCall, type DeliveryContext } from './context';
import { retireCopy } from './copy-retire';
import { clearGateFix } from './gate-fix';
import { keepTip } from './kept-tip';
import { settleLeftOutCards } from './left-out-settle';
import { retireWorktree } from './worktree-cleanup';
import { withWorktreeLock } from './worktree-lock';

/** Where the commits of a branch that was put back under a failed resolve step stay reachable. */
const supersededRef = (worktreeRoot: string, id: BatchId): string =>
  `refs/10db/${basename(worktreeRoot)}/superseded/${id}`;

/**
 * Ends the failed step's batch and gives up its copy, with its run's cards. False while it is not
 * over: a run of it that has not ended, or a batch being cut or shipped, is left to its own step.
 * Safe to repeat, so a stop part-way is finished by the next call.
 */
async function end(ctx: DeliveryContext, id: BatchId, signal: AbortSignal): Promise<boolean> {
  const db = ctx.state.db;
  const { state, worktreePath } = getBatch(db, id);
  if (state === BatchState.Cutting || state === BatchState.Shipping) return false;
  const members = listWorkstreamPlaces(db, { batchId: id });
  if (state === BatchState.Open || state === BatchState.Failed) {
    if (!members.every((ws) => isTerminal(ws.state))) return false;
    ctx.state.write((w) => {
      const moved = transitionBatch(w, id, {
        to: BatchState.Abandoned,
        reason: 'its session failed and the pull request has a newer commit',
      });
      settleLeftOutCards(w, moved);
      clearGateFix(w, id);
    });
  }
  for (const ws of members) ctx.inbox.cancelForWorkstream(ws.id);
  // A card about it is about a commit the pull request has left: should a force-push go back to that
  // commit, its failure is said again, since no other session is made for it.
  const resolve = readConflictResolve(db, id);
  if (resolve?.carded === true)
    ctx.state.write((w) => {
      writeConflictResolve(w, id, { ...resolve, carded: false });
    });
  // Its copy's teardown runs before the worktree goes, as for any pull-request copy.
  if (worktreePath !== null)
    await (getPullRequestCopy(db, id) === null
      ? retireWorktree(ctx, id)
      : retireCopy(ctx, id, signal));
  return true;
}

/**
 * Puts the pull request's local branch back under a failed step, to the newest commit the step's head
 * shares with `head`: the step's head itself, unless a force-push left that behind. What the branch
 * held stays at a kept ref. Only a branch that is at the step's head, or still holds 10db's merge of
 * the base while the pull request does not, is moved, and never one someone has checked out. The merge
 * is taken off once per step, so commits brought back from the ref afterwards stay.
 */
async function putBranchBack(
  ctx: DeliveryContext,
  fix: BatchDto,
  head: string,
  signal: AbortSignal,
): Promise<void> {
  const resolve = readConflictResolve(ctx.state.db, fix.id);
  const { branch } = fix;
  if (resolve === null || branch === null) return;
  const main = getProject(ctx.state.db, fix.projectId).repoPath;
  if ((await ctx.git.branchInUse(main, branch)) !== null) return;
  const tip = await ctx.git.branchTip(main, branch);
  if (tip === null) return;
  const merge =
    resolve.merge !== null && (await ctx.git.isAncestor(main, resolve.merge, tip))
      ? resolve.merge
      : null;
  if (merge === null && tip !== resolve.head) return;
  if (!(await ctx.git.hasCommit(main, head)))
    await ctx.git.fetchCommit(main, head, networkCall(ctx, signal));
  // The merge is on the pull request: someone pushed it, so it is theirs now.
  if (merge !== null && (await ctx.git.isAncestor(main, merge, head))) return;
  const to = await ctx.git.mergeBase(main, resolve.head, head);
  if (to === null || to === tip) return;
  const ref = supersededRef(ctx.worktreeRoot, fix.id);
  if ((await keepTip(ctx.git, main, [ref], tip)) === null) return;
  await ctx.git.rewindBranch(main, branch, tip, to);
  ctx.state.write((w) => {
    writeConflictResolve(w, fix.id, { ...resolve, merge: null });
  });
  ctx.logger.info(
    { batchId: fix.id, branch, from: tip, to },
    'put a branch back under a failed resolve step; its commits are kept at a ref',
  );
}

/**
 * Ends every resolve step of the root batch's pull request that failed and was made for a commit
 * other than `head`, the pull request's head now, so a new conflict or a failing check gets a session
 * of its own. One made for `head` stays, for its card and its Retry. A step that can't be ended is
 * logged and tried again at the next call. `onCopy` is called before a step that still has a copy is
 * ended: giving it up, with the fetch for its branch, takes a while.
 */
export async function endSupersededResolves(
  ctx: DeliveryContext,
  root: BatchDto,
  head: string,
  signal: AbortSignal,
  onCopy?: () => void,
): Promise<void> {
  // A catch-up and the CI fixes both ask: one at a time for a pull request.
  await withWorktreeLock(root.id, async () => {
    for (const fix of resolvesOf(ctx.state.db, root)) {
      if (fix.ciFixHead === head) continue;
      if (resolveStanding(ctx.state.db, fix) !== ResolveStanding.Failed) continue;
      if (fix.worktreePath !== null) onCopy?.();
      try {
        if (await end(ctx, fix.id, signal))
          await putBranchBack(ctx, getBatch(ctx.state.db, fix.id), head, signal);
      } catch (error) {
        ctx.logger.warn(
          { batchId: fix.id, err: error instanceof Error ? error.message : String(error) },
          'a failed resolve step was not ended',
        );
      }
    }
  });
}
