import type { TaskId } from '@10db/contracts';
import { latestWorkstreamOf, type DbReader } from '@10db/db';
import type { Git } from '../git';
import { checkoutOf } from './checkout';
import { laneBranchOf, laneTip } from './lane-branch';
import { filesOfRanges, ownChangedPaths, runCommits } from './run-commits';

/**
 * The files a task's newest run changed, committed or not: what a picture follows to the pages the change
 * shows. Null when the run has no recorded base or git can't say, so nothing is guessed from it.
 */
export async function taskChangedFiles(
  deps: {
    readonly db: DbReader;
    readonly git: Pick<
      Git,
      | 'head'
      | 'branchTip'
      | 'keptRefs'
      | 'commitAt'
      | 'commitsSince'
      | 'commitMessagesSince'
      | 'mergeBase'
      | 'isAncestor'
      | 'changedFilesSince'
      | 'filesChangedBetween'
    >;
  },
  taskId: TaskId,
): Promise<string[] | null> {
  const row = latestWorkstreamOf(deps.db, taskId);
  if (row?.baseHead == null) return null;
  try {
    const checkout = checkoutOf(deps.db, row);
    // A run on a lane branch commits there, not on the checkout's head.
    const lane = laneBranchOf(row);
    const head =
      (lane === null ? null : await laneTip(deps.git, checkout, lane, row.id)) ??
      (await deps.git.head(checkout));
    const [own, run] = await Promise.all([
      ownChangedPaths(deps, row, checkout, row.baseHead),
      runCommits(deps, row, checkout, row.baseHead, head),
    ]);
    return [...new Set([...own, ...(await filesOfRanges(deps.git, checkout, run.ranges))])];
  } catch {
    return null;
  }
}
