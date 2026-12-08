import type { BatchDto } from '@10db/contracts';
import { getBatch, type DbReader } from '@10db/db';
import { comparablePath, existsAsEntry, GitTrustError, samePath, type Git } from '../git';
import { listPaths } from './cards';
import { fixesOf } from './ci-stop';
import { post, type DeliveryContext } from './context';
import { worktreeNotices } from './notices';
import { FINISHED } from './worktree-cleanup';
import { withWorktreeLock } from './worktree-lock';

/** A shipped batch's own worktree, kept for what it holds, and the pull request's branch. */
export interface KeptWorktree {
  readonly path: string;
  readonly branch: string;
}

/**
 * Takes the branch off a kept worktree, so a session can check it out: HEAD stays at its commit and no
 * file is written, so uncommitted, untracked and ignored files stay as they are. Null once it is off;
 * otherwise why not, for the conflict's card.
 */
export async function releaseKeptBranch(
  git: Pick<Git, 'head' | 'switchBack'>,
  { path, branch }: KeptWorktree,
): Promise<string | null> {
  const outcome = await git.switchBack(
    path,
    branch,
    { branch: null, sha: await git.head(path) },
    { keepChanges: true },
  );
  return outcome.kind === 'switched'
    ? null
    : `10db started no session to resolve them: this work's own worktree at ${path} was kept and holds the branch.`;
}

/** What `releaseFinishedCopy` did with the checkout that holds the branch. */
export type CopyRelease =
  | 'released'
  /** A finished batch's copy with uncommitted work, left on the branch. */
  | 'dirty'
  /** Not a copy 10db may take the branch from, or one it can't read: left as it is. */
  | 'held';

/** The batch whose copy is at `path`: `root` or one of its fixes. */
export function copyOwner(db: DbReader, root: BatchDto, path: string): BatchDto | undefined {
  const where = comparablePath(path);
  return [root, ...fixesOf(db, root)].find(
    (batch) => batch.worktreePath !== null && samePath(comparablePath(batch.worktreePath), where),
  );
}

/**
 * Takes the pull request's branch off the checkout at `holder` when that is the clean worktree of a
 * finished batch of the pull request, `root`'s own or one of its fixes', and says so in Activity. It
 * writes no file there. A checkout 10db did not make, a batch that may still run and a copy with
 * uncommitted or untracked work stay on the branch.
 */
export async function releaseFinishedCopy(
  ctx: DeliveryContext,
  root: BatchDto,
  holder: string,
): Promise<CopyRelease> {
  const branch = root.branch;
  const owner = copyOwner(ctx.state.db, root, holder);
  if (branch === null || owner === undefined) return 'held';
  // A removal of the copy takes the same lock.
  return withWorktreeLock(owner.id, async () => {
    if (!FINISHED.includes(getBatch(ctx.state.db, owner.id).state) || !existsAsEntry(holder))
      return 'held';
    try {
      const head = await ctx.git.head(holder);
      const outcome = await ctx.git.switchBack(holder, branch, { branch: null, sha: head });
      if (outcome.kind !== 'switched') return outcome.kind === 'dirty' ? 'dirty' : 'held';
      post(
        ctx.inbox,
        root.projectId,
        worktreeNotices.detached(holder, branch, head, owner.id === root.id),
      );
      return 'released';
    } catch (error) {
      if (!(error instanceof GitTrustError)) throw error;
      return 'held';
    }
  });
}

/**
 * Puts a kept worktree that is off the branch back on it, its files following to the branch's tip.
 * Only a detached HEAD whose commit the branch holds is moved, which is how `releaseKeptBranch`
 * leaves it, and no uncommitted or git-ignored file is written over. Null once it is back; otherwise
 * why it was left as it is.
 */
export async function takeBackKeptBranch(
  git: Pick<Git, 'branchTip' | 'head' | 'isAncestor' | 'switchBack'>,
  input: KeptWorktree & {
    readonly main: string;
    /** The branch the worktree is on, other than `branch`; null when its HEAD is detached. */
    readonly current: string | null;
    /** Where git says the branch is in use; here, a rebase or a bisect of it is under way. */
    readonly holder: string | null;
  },
): Promise<string | null> {
  const { main, path, branch, current, holder } = input;
  const left = (
    why: string,
    next = `Switch it back to ${branch}, or update the pull request on GitHub.`,
  ): string =>
    `This work's own worktree at ${path} was kept, and ${why}, so 10db left it as it is. ${next}`;
  if (current !== null) return left(`it is now on ${current}`);
  if (holder !== null) return left(`a rebase or a bisect of ${branch} is under way in it`);
  const head = await git.head(path);
  const tip = await git.branchTip(main, branch);
  if (tip === null || !(await git.isAncestor(main, head, tip)))
    return left(`it is on commit ${head.slice(0, 7)}, which ${branch} does not hold`);
  const outcome = await git.switchBack(
    path,
    null,
    { branch, sha: head },
    // As `git switch` does: a change in a file the switch does not write stays.
    { keepChanges: true },
  );
  switch (outcome.kind) {
    case 'switched':
      return null;
    case 'dirty':
    case 'ignored':
      return left(
        `putting ${branch} back in it would write over files there`,
        `Move these out of the way and 10db tries again:\n${listPaths(outcome.paths)}`,
      );
    case 'checked_out':
      return left(`${branch} is checked out at ${outcome.path}`);
    case 'moved':
    case 'gone':
      return left('it changed while 10db looked');
  }
}
