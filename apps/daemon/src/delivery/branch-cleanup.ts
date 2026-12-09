import { BRANCH_PREFIX, BatchState, type BatchId } from '@10db/contracts';
import { getBatch, getProject, isOnboardingBatch, passOfBatch } from '@10db/db';
import type { Git } from '../git';
import { branchCardKey, branchCards } from './cards';
import { post, raise, withdraw, type DeliveryContext } from './context';
import { keepTip } from './kept-tip';
import { abandonedRef } from './lane-branch';

/** What `removeBranch` did. */
export type BranchRemoval =
  | { readonly kind: 'removed' }
  /** There is no such local branch. */
  | { readonly kind: 'absent' }
  /** Not a branch 10db makes: its name does not start with `10db/`. */
  | { readonly kind: 'foreign' }
  /**
   * Checked out, or being rebased or bisected, in the main checkout or a worktree at `path`, where
   * git won't let it go.
   */
  | { readonly kind: 'checked_out'; readonly path: string }
  /** `mayRemove` said no, or the branch moved while it was being removed. */
  | { readonly kind: 'kept' };

/**
 * Deletes local branch `branch` of `repo`, the only way 10db deletes one. It refuses a name that is
 * not 10db's and a branch in use anywhere (checked out, rebased or bisected in the main checkout or
 * any worktree), and asks `mayRemove` about the tip it read; the delete then names that tip, so a
 * branch that moves in between is left. What 10db's push left goes with it: the remote-tracking ref
 * `origin/<branch>`, when `mayRemove` allows its tip too, and the branch's config section.
 */
export async function removeBranch(
  git: Git,
  repo: string,
  branch: string,
  mayRemove: (tip: string) => Promise<boolean>,
): Promise<BranchRemoval> {
  if (!branch.startsWith(BRANCH_PREFIX)) return { kind: 'foreign' };
  const tip = await git.branchTip(repo, branch);
  if (tip === null) return { kind: 'absent' };
  const holder = await git.branchInUse(repo, branch);
  if (holder !== null) return { kind: 'checked_out', path: holder };
  if (!(await mayRemove(tip))) return { kind: 'kept' };
  const tracking = await git.trackingTip(repo, branch);
  const withTracking = tracking !== null && (tracking === tip || (await mayRemove(tracking)));
  return (await git.deleteBranchIfAt(repo, branch, tip, withTracking ? tracking : null))
    ? { kind: 'removed' }
    : { kind: 'kept' };
}

/**
 * After a batch is CLOSED or ABANDONED and nothing runs in its branch's worktree: deletes the
 * branch while it is still at the commit it was cut from. An abandoned batch's branch past it is
 * deleted too, once its tip is kept at the batch's abandoned ref (`keepTip`), whatever else holds
 * its commits: a remote-tracking ref can go at the next fetch. It then posts one notice saying so and
 * withdraws a card that offered to delete it. A closed batch's branch past its base is deleted only
 * when another local branch holds its tip, and is otherwise kept. A branch git has checked out
 * stays, and the next sweep at startup tries again. `worktreeRemoved` is whether `retireWorktree`
 * just removed the batch's worktree, which the deleted notice then says; a shared batch never had
 * one. Safe to repeat.
 */
export async function settleBranch(
  ctx: DeliveryContext,
  batchId: BatchId,
  worktreeRemoved = false,
): Promise<void> {
  const batch = getBatch(ctx.state.db, batchId);
  const base = batch.baseSha;
  if (batch.branch === null || base === null) return;
  // A CI fix batch's branch is its pull request's, which the batch it fixes owns.
  if (batch.ciFixOf !== null) return;
  // A pass's branch stays whatever happens to its copy: it holds the committed pages and the pull request.
  if (passOfBatch(ctx.state.db, batch.id) !== undefined) return;
  // An onboarding repair's branch keeps the session's edits for Try Again and Commit; the run owns it.
  if (isOnboardingBatch(ctx.state.db, batch.id)) return;
  if (batch.state !== BatchState.Closed && batch.state !== BatchState.Abandoned) return;
  const abandoned = batch.state === BatchState.Abandoned;
  const repo = getProject(ctx.state.db, batch.projectId).repoPath;
  const { branch } = batch;
  // `removeBranch` asks about the branch's tip first, then about its remote-tracking ref's, which
  // goes only when it is at the base or held elsewhere: the tip alone is kept.
  const tip: { sha: string | null; heldBy: readonly string[]; kept: string | null } = {
    sha: null,
    heldBy: [],
    kept: null,
  };
  const removal = await removeBranch(ctx.git, repo, branch, async (sha) => {
    const first = tip.sha === null;
    if (first) tip.sha = sha;
    if (sha === base) return true;
    const holders = await ctx.git.refsHolding(repo, sha, branch);
    if (!first) return holders.length > 0;
    tip.heldBy = holders;
    if (!abandoned) return holders.some((ref) => ref.startsWith('heads/'));
    tip.kept = await keepTip(ctx.git, repo, [abandonedRef(batch.id)], sha);
    return tip.kept !== null;
  });
  if (!abandoned) return;
  if (removal.kind === 'removed') {
    post(
      ctx.inbox,
      batch.projectId,
      branchCards.abandonedBranchDeleted(batch, worktreeRemoved, tip),
    );
    withdraw(ctx.state, ctx.inbox, batch.projectId, [branchCardKey.offer(batch.id)]);
    return;
  }
  if (removal.kind !== 'foreign' && removal.kind !== 'absent')
    ctx.logger.info({ batchId, branch, removal: removal.kind }, 'abandoned branch kept for now');
}

/**
 * Carries out the builder's Delete Branch answer: removes the batch's branch whatever it holds, once
 * a tip past the batch's base is kept at its abandoned ref, so the answer loses nothing. A branch
 * that is checked out stays, and a new card says where.
 */
export async function deleteAskedBranch(ctx: DeliveryContext, batchId: BatchId): Promise<void> {
  const batch = getBatch(ctx.state.db, batchId);
  if (batch.branch === null) return;
  const repo = getProject(ctx.state.db, batch.projectId).repoPath;
  // `removeBranch` asks about the branch's tip first, then about its remote-tracking ref's.
  const seen: { tip: string | null } = { tip: null };
  const removal = await removeBranch(ctx.git, repo, batch.branch, async (sha) => {
    if (seen.tip !== null) return true;
    seen.tip = sha;
    if (sha === batch.baseSha) return true;
    return (await keepTip(ctx.git, repo, [abandonedRef(batch.id)], sha)) !== null;
  });
  switch (removal.kind) {
    case 'checked_out':
      raise(ctx.inbox, batch.projectId, branchCards.checkedOut(batch, removal.path));
      return;
    case 'removed':
    case 'absent':
      ctx.logger.info({ batchId, branch: batch.branch, removal: removal.kind }, 'branch deleted');
      return;
    case 'foreign':
    case 'kept':
      ctx.logger.warn({ batchId, branch: batch.branch, removal: removal.kind }, 'branch kept');
      return;
  }
}
