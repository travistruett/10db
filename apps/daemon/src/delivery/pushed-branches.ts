import { existsSync } from 'node:fs';
import {
  BRANCH_PREFIX,
  Delivery,
  PassState,
  PullRequestState,
  type ProjectId,
} from '@10db/contracts';
import {
  getPass,
  listActiveProjects,
  listAnsweredByFoldKey,
  listBatchBranches,
  type BatchBranchRow,
  type DbReader,
} from '@10db/db';
import { PushedBranchDeletion } from '../git';
import { PrState } from '../github';
import { batchesWithOpenCards } from './carded-batches';
import { ghCall, networkCall, type DeliveryContext } from './context';
import { BranchChoice, detailOf, prCardKey } from './cards';
import { FINISHED } from './worktree-cleanup';

/** Read through a call so a stop that came during a run isn't narrowed away. */
const stopped = (signal: AbortSignal): boolean => signal.aborted;

/** The pull request states whose branch is no longer wanted: its work landed or was dropped. */
const DONE_WITH: readonly (PullRequestState | null)[] = [
  PullRequestState.Merged,
  PullRequestState.Closed,
];

/** Whether a batch is finished and its pull request merged or closed. */
const ended = (batch: BatchBranchRow): boolean =>
  FINISHED.includes(batch.state) && DONE_WITH.includes(batch.prState);

/**
 * Whether `batch`'s branch on origin is no longer wanted: the batch ended, a pass's only once the
 * pass has settled, and no batch that has not ended uses it, as its branch or as the base its pull
 * request targets.
 */
function doneWith(db: DbReader, batch: BatchBranchRow, all: readonly BatchBranchRow[]): boolean {
  const { branch } = batch;
  if (branch === null || !branch.startsWith(BRANCH_PREFIX) || batch.prUrl === null) return false;
  if (!ended(batch)) return false;
  if (batch.passId !== null && getPass(db, batch.passId).state !== PassState.Settled) return false;
  return !all.some(
    (other) => (other.branch === branch || other.baseBranch === branch) && !ended(other),
  );
}

/**
 * Whether the builder's last answer to the card of `batch`'s closed pull request was Keep. That card
 * says the work can still land by reopening the pull request on GitHub, which GitHub can do only
 * while the branch is on origin, so Keep holds the branch there as it holds the local one.
 */
function keptByAnswer(db: DbReader, batch: BatchBranchRow, projectId: ProjectId): boolean {
  const last = listAnsweredByFoldKey(db, projectId, prCardKey.closed(batch.id))[0];
  return last?.answer?.choice === BranchChoice.Keep;
}

/**
 * The commit GitHub says the pull request at `prUrl` was at when it merged or closed; null while it
 * is open, unknown or has no head. GitHub stops moving a pull request's head once it merges or
 * closes, so a push to its branch after that is not this commit. The remote-tracking ref is never
 * used: any fetch moves it to whatever origin holds now, someone else's commits included.
 */
async function frozenHead(
  ctx: DeliveryContext,
  repo: string,
  prUrl: string,
  signal: AbortSignal,
): Promise<string | null> {
  const read = await ctx.gh.prStatus({ repo, ref: prUrl }, ghCall(ctx, signal));
  if (read === null || (read.state !== PrState.Merged && read.state !== PrState.Closed))
    return null;
  return read.headSha;
}

/**
 * Deletes from origin each 10db branch whose pull request merged or closed, in each pull request
 * project, and answers the names it deleted. Origin is asked once per project which 10db branches
 * it has, so a branch already gone costs nothing. A branch goes only while origin's tip is still the
 * head its pull request merged or closed at, as GitHub reports it: a branch someone pushed to after
 * that stays, with its remote-tracking ref. A branch the builder may still use stays too: one whose
 * batch an open card names, and one whose closed pull request's card was answered Keep. A failure is
 * about its project or branch alone: it is logged and the rest are still swept. It never rejects.
 */
export async function removePushedBranches(
  ctx: DeliveryContext,
  signal: AbortSignal,
): Promise<string[]> {
  const deleted: string[] = [];
  const db = ctx.state.db;
  const carded = batchesWithOpenCards(db);
  for (const project of listActiveProjects(db)) {
    if (stopped(signal)) break;
    if (project.delivery !== Delivery.PullRequest || !existsSync(project.repoPath)) continue;
    const all = listBatchBranches(db, project.id);
    const done = all.filter((batch) => doneWith(db, batch, all));
    // By branch, not by batch: a fix batch pushes to its root's branch, and the card names the root.
    const wanted = new Set(
      [
        ...all.filter((batch) => carded.has(batch.id)),
        ...done.filter((batch) => keptByAnswer(db, batch, project.id)),
      ].map((batch) => batch.branch),
    );
    const candidates = done.filter((batch) => !wanted.has(batch.branch));
    if (candidates.length === 0) continue;
    let onOrigin: ReadonlyMap<string, string>;
    try {
      onOrigin = await ctx.git.originBranchTips(
        project.repoPath,
        BRANCH_PREFIX,
        networkCall(ctx, signal),
      );
    } catch (error) {
      if (!stopped(signal))
        ctx.logger.warn(
          { projectId: project.id, err: detailOf(error) },
          'pushed branches not read',
        );
      continue;
    }
    const seen = new Set<string>();
    for (const batch of candidates) {
      const { branch, repo, prUrl } = batch;
      if (branch === null || prUrl === null || repo === null) continue;
      if (seen.has(branch) || !onOrigin.has(branch)) continue;
      seen.add(branch);
      if (stopped(signal)) break;
      try {
        const frozen = await frozenHead(ctx, repo, prUrl, signal);
        if (frozen === null) continue;
        const done = await ctx.git.deletePushedBranch(
          project.repoPath,
          branch,
          frozen,
          networkCall(ctx, signal),
        );
        if (done === PushedBranchDeletion.Deleted) deleted.push(branch);
        else if (done === PushedBranchDeletion.Moved)
          ctx.logger.info({ batchId: batch.id, branch }, 'pushed branch kept: it moved on origin');
      } catch (error) {
        if (stopped(signal)) break;
        ctx.logger.warn({ batchId: batch.id, branch, err: detailOf(error) }, 'pushed branch kept');
      }
    }
  }
  return deleted;
}
