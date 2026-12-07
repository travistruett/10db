import type { Git } from '../git';
import { listPaths } from './cards';

/** A shipped batch's own worktree, kept for what it holds, and the pull request's branch. */
export interface KeptWorktree {
  readonly path: string;
  readonly branch: string;
}

/**
 * Takes the branch off a kept worktree, so a session can check it out: HEAD stays at its commit and no
 * file changes. Null once it is off; otherwise why not, for the conflict's card. Anything uncommitted
 * there keeps the branch, so nothing of it is left behind on a detached HEAD.
 */
export async function releaseKeptBranch(
  git: Pick<Git, 'head' | 'switchBack'>,
  { path, branch }: KeptWorktree,
): Promise<string | null> {
  const outcome = await git.switchBack(path, branch, { branch: null, sha: await git.head(path) });
  if (outcome.kind === 'switched') return null;
  const held = `10db started no session to resolve them: this work's own worktree at ${path} was kept and holds the branch`;
  return outcome.kind === 'dirty'
    ? `${held}, with uncommitted changes that 10db leaves alone:\n${listPaths(outcome.paths)}\n\nMove or discard them there and 10db tries again.`
    : `${held}.`;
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
