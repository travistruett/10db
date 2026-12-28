import { Delivery } from '@10db/contracts';
import type { Git } from '../git';

/** The project's base branch as a session's branch takes it: origin's, or the local one where work lands locally. */
export function baseRefOf(project: {
  readonly delivery: Delivery;
  readonly baseBranch: string;
}): string {
  return project.delivery === Delivery.Local
    ? `refs/heads/${project.baseBranch}`
    : `refs/remotes/origin/${project.baseBranch}`;
}

/**
 * The commit a session's own changes on its branch are counted from: `recorded`, where its work began, until the
 * branch takes in more of the base, by the session's tools or any other way. Then it is the newest base commit the
 * branch holds, and while a merge of the base is under way the commit being merged, so the base's own changes never
 * read as the session's.
 */
export async function branchBase(
  git: Pick<Git, 'isAncestor' | 'mergeBase' | 'mergeUnderWay'>,
  at: {
    readonly root: string;
    /** `HEAD` in the session's worktree, or its branch where it has none. */
    readonly tip: string;
    readonly recorded: string;
    readonly baseRef: string;
  },
): Promise<{ readonly base: string; readonly merging: boolean }> {
  const { root, tip, recorded, baseRef } = at;
  const incoming = tip === 'HEAD' ? await git.mergeUnderWay(root) : null;
  const merging = incoming !== null;
  if (merging && (await git.isAncestor(root, incoming, baseRef)))
    return { base: incoming, merging };
  const held = await git.mergeBase(root, tip, baseRef).catch(() => null);
  if (held === null || held === recorded || !(await git.isAncestor(root, recorded, held)))
    return { base: recorded, merging };
  // A branch the base has since merged whole holds nothing of its own past the base; where it began still shows it.
  const merged = await git.isAncestor(root, tip, baseRef);
  return { base: merged ? recorded : held, merging };
}
