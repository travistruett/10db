import { WorkstreamState, type WorkstreamId } from '@10db/contracts';
import {
  getWorkstreamRow,
  listWorkstreamPlaces,
  type DbReader,
  type WorkstreamRow,
} from '@10db/db';
import type { Git } from '../git';
import { laneBranchOf } from './lane-branch';

/**
 * The project's unfinished runs in its own folder of tasks other than `row`'s: their lane commits are
 * their own work.
 */
export function otherTasksRuns(
  db: DbReader,
  row: Pick<WorkstreamRow, 'projectId' | 'taskId'>,
): WorkstreamId[] {
  const unfinished = Object.values(WorkstreamState).filter(
    (state) => state !== WorkstreamState.Done && state !== WorkstreamState.Cancelled,
  );
  // A run in a batch's own worktree leaves nothing in the project's folder.
  return listWorkstreamPlaces(db, { projectId: row.projectId, states: unfinished })
    .filter((w) => w.taskId !== row.taskId && w.worktreePath === null)
    .map((w) => w.id);
}

/**
 * Each of `paths` whose bytes and mode in the folder at `root` are what one of `lanes`' own commits made
 * it at its branch tip. A lane's committed work went through the commit tool's claim check, so such a
 * file is that lane's work, whichever claim covers it now. Only a path the lane's commits changed counts
 * (its blob at the tip differs from the one where the lane left its base), so a file put back to the
 * base's bytes is never claimed for a lane. A caller leaves out secret paths, which are never hashed.
 */
export async function pathsLanesCommitted(
  git: Pick<Git, 'hashOnDisk' | 'branchTip' | 'mergeBase' | 'blobsAt'>,
  db: DbReader,
  root: string,
  lanes: readonly WorkstreamId[],
  paths: readonly string[],
): Promise<Set<string>> {
  const same = new Set<string>();
  const branches = lanes
    .map((id) => laneBranchOf(getWorkstreamRow(db, id)))
    .filter((branch) => branch !== null);
  if (paths.length === 0 || branches.length === 0) return same;
  const onDisk = new Map((await git.hashOnDisk(root, paths)).map((f) => [f.path, f]));
  for (const branch of branches) {
    const tip = await git.branchTip(root, branch.lane);
    if (tip === null) continue;
    const baseTip = await git.branchTip(root, branch.base);
    if (baseTip === null) continue;
    const forkedAt = await git.mergeBase(root, tip, baseTip);
    if (forkedAt === null) continue;
    const atFork = new Map((await git.blobsAt(root, forkedAt, paths)).map((f) => [f.path, f]));
    for (const kept of await git.blobsAt(root, tip, paths)) {
      const disk = onDisk.get(kept.path);
      const before = atFork.get(kept.path);
      const changedByLane = before?.blob !== kept.blob || before.mode !== kept.mode;
      if (
        changedByLane &&
        disk !== undefined &&
        kept.blob !== null &&
        disk.blob === kept.blob &&
        disk.mode === kept.mode
      )
        same.add(kept.path);
    }
  }
  return same;
}
