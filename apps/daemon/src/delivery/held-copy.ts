import type { BatchDto } from '@10db/contracts';
import { getProject, getPullRequestCopy } from '@10db/db';
import { GitTrustError } from '../git';
import { looseWork } from './build-output';
import { listPaths, type CatchUpStop } from './cards';
import { networkCall, type DeliveryContext } from './context';
import { tearsDown } from './copy-retire';
import { unseededIgnoredFiles } from './worktree-cleanup';

const REMOVAL_OFFERED = 'The Inbox card about that copy offers Remove worktree.';

/** Why the copy of `fix` at `path` is still there, read from the copy as it is now. Writes nothing. */
async function whyKept(ctx: DeliveryContext, fix: BatchDto, path: string): Promise<string> {
  const project = getProject(ctx.state.db, fix.projectId);
  try {
    const changed = await ctx.git.changedPaths(path);
    if (changed.length > 0)
      return `10db kept it because it holds uncommitted changes:\n${listPaths(changed)}\n\n${REMOVAL_OFFERED}`;
    const ignored = await unseededIgnoredFiles(
      ctx.git,
      project.repoPath,
      path,
      project.worktreeSeed,
    );
    if (ignored === null)
      return `10db kept it because it can't read it, so it may hold files you need. ${REMOVAL_OFFERED}`;
    const loose = looseWork(ignored);
    if (loose.length > 0)
      return `10db kept it because it holds git-ignored files 10db didn't put there:\n${listPaths(loose)}\n\n${REMOVAL_OFFERED}`;
  } catch (error) {
    if (!(error instanceof GitTrustError)) throw error;
    return `10db kept it unread, because git there can't be trusted: ${error.message}`;
  }
  const copy = getPullRequestCopy(ctx.state.db, fix.id);
  return copy !== null && copy.retiredAt === null && tearsDown(copy)
    ? 'The copy was not retired: its teardown must succeed first.'
    : '10db could not remove it, and tries again.';
}

/**
 * The card's account of a conflict 10db can't work on because its own copy, left by an ended fix of
 * the pull request, still has the branch: the files that conflict between the pull request's `head`
 * and the base as origin has it now, and why the copy is still there.
 */
export async function heldCopyStop(
  ctx: DeliveryContext,
  root: BatchDto,
  held: { readonly fix: BatchDto; readonly path: string; readonly head: string },
  signal: AbortSignal,
): Promise<CatchUpStop> {
  const main = getProject(ctx.state.db, root.projectId).repoPath;
  const { fix, path, head } = held;
  await ctx.git.fetch(main, root.baseBranch, networkCall(ctx, signal));
  if (!(await ctx.git.hasCommit(main, head)))
    await ctx.git.fetchCommit(main, head, networkCall(ctx, signal));
  const paths = await ctx.git.conflictingPaths(
    main,
    head,
    `refs/remotes/origin/${root.baseBranch}`,
  );
  return {
    kind: 'held',
    paths,
    why: `10db started no session to resolve this: its own copy for an earlier fix of this pull request, at ${path}, still has ${root.branch ?? 'the branch'} checked out. ${await whyKept(ctx, fix, path)}`,
  };
}
