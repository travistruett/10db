import type { BatchDto } from '@10db/contracts';
import { findOpenByFoldKey, getProject } from '@10db/db';
import { GitTrustError } from '../git';
import { looseWork } from './build-output';
import { detailOf, keptWorktreeKey, listPaths, type CatchUpStop } from './cards';
import { networkCall, type DeliveryContext } from './context';
import { teardownFoldKey } from './copy-retire';
import { unseededIgnoredFiles } from './worktree-cleanup';

/**
 * Why the copy of `fix` at `path` is still there: an open card for a retirement that failed, else
 * what the copy holds now. A card's answer is named only while that card is open. Writes nothing.
 */
async function whyKept(ctx: DeliveryContext, fix: BatchDto, path: string): Promise<string> {
  const open = (key: string): boolean =>
    findOpenByFoldKey(ctx.state.db, fix.projectId, key) !== undefined;
  // A failed teardown ends the retirement before the copy's files are looked at.
  if (open(teardownFoldKey(fix.id)))
    return "10db did not finish cleaning it up: its teardown, or the removal after it, failed. The Inbox card about that copy's teardown says what went wrong and offers Retry.";
  const removal = [
    keptWorktreeKey.batchChanges(fix.id),
    keptWorktreeKey.batchIgnored(fix.id),
    keptWorktreeKey.removeFailed(fix.worktreePath ?? path),
  ].some(open)
    ? ' The Inbox card about that copy offers Remove worktree.'
    : '';
  const project = getProject(ctx.state.db, fix.projectId);
  try {
    const changed = await ctx.git.changedPaths(path);
    if (changed.length > 0)
      return `10db kept it because it holds uncommitted changes:\n${listPaths(changed)}\n\n${removal.trim()}`;
    const ignored = await unseededIgnoredFiles(
      ctx.git,
      project.repoPath,
      path,
      project.worktreeSeed,
    );
    if (ignored === null)
      return `10db kept it because it can't read it, so it may hold files you need.${removal}`;
    const loose = looseWork(ignored);
    if (loose.length > 0)
      return `10db kept it because it holds git-ignored files 10db didn't put there:\n${listPaths(loose)}\n\n${removal.trim()}`;
  } catch (error) {
    if (!(error instanceof GitTrustError)) throw error;
    return `10db kept it unread, because git there can't be trusted: ${error.message}`;
  }
  return '10db could not remove it, and tries again.';
}

/**
 * The card's account of a conflict 10db can't work on because its own copy, left by an ended fix of
 * the pull request, still has the branch: the files that conflict between the pull request's `head`
 * and the base as origin has it now, and why the copy is still there. When the files can't be listed
 * (origin can't be reached), the card says so and still names the copy.
 */
export async function heldCopyStop(
  ctx: DeliveryContext,
  root: BatchDto,
  held: { readonly fix: BatchDto; readonly path: string; readonly head: string },
  signal: AbortSignal,
): Promise<CatchUpStop> {
  const main = getProject(ctx.state.db, root.projectId).repoPath;
  const { fix, path, head } = held;
  let paths: readonly string[] = [];
  let unlisted = '';
  try {
    await ctx.git.fetch(main, root.baseBranch, networkCall(ctx, signal));
    if (!(await ctx.git.hasCommit(main, head)))
      await ctx.git.fetchCommit(main, head, networkCall(ctx, signal));
    paths = await ctx.git.conflictingPaths(main, head, `refs/remotes/origin/${root.baseBranch}`);
  } catch (error) {
    if (signal.aborted) throw error;
    unlisted = `10db couldn't list the conflicting files: ${detailOf(error)}\n\n`;
  }
  return {
    kind: 'held',
    paths,
    why: `${unlisted}10db started no session to resolve this: its own copy for an earlier fix of this pull request, at ${path}, still has ${root.branch ?? 'the branch'} checked out. ${await whyKept(ctx, fix, path)}`,
  };
}
