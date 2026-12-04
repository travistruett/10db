import { Delivery, WorkstreamId, type ProjectId, type TaskId } from '@10db/contracts';
import { getProject, getTask, passHoldingTask, type DbReader } from '@10db/db';
import type { Git } from '../git';
import { laneBranchName } from './branch-name';

/**
 * Where the tip of a removed lane branch is kept, one ref per run: it is what the run's commits are
 * read from once the branch is gone, and it keeps them from git's gc.
 */
export const LANDED_LANE_REF_PREFIX = 'refs/10db/landed/';

export function landedLaneRef(id: WorkstreamId): string {
  return `${LANDED_LANE_REF_PREFIX}${id}`;
}

/** The lane branch whose tip `ref` keeps, or null for a ref that keeps none. */
export function landedLaneBranch(ref: string): string | null {
  if (!ref.startsWith(LANDED_LANE_REF_PREFIX)) return null;
  const id = WorkstreamId.safeParse(ref.slice(LANDED_LANE_REF_PREFIX.length));
  return id.success ? laneBranchName(id.data) : null;
}

/** The commit a run's lane work ends at: its branch's tip, or the kept one; null when neither is there. */
export async function laneTip(
  git: Pick<Git, 'branchTip' | 'keptRefs' | 'commitAt'>,
  checkout: string,
  lane: LaneBranch,
  id: WorkstreamId,
): Promise<string | null> {
  const tip = await git.branchTip(checkout, lane.lane);
  if (tip !== null) return tip;
  const ref = landedLaneRef(id);
  return (await git.keptRefs(checkout, ref)).includes(ref) ? git.commitAt(checkout, ref) : null;
}

/** What choosing a run's lane branch reads of its workstream row. */
export interface LaneRun {
  readonly id: WorkstreamId;
  readonly projectId: ProjectId;
  readonly taskId: TaskId;
  readonly batchId: unknown;
}

/** What reading a run's pinned lane branch takes of its workstream row. */
export interface PinnedLaneRun {
  /** The base the run works on: the branch Your folder was on when its first session started. */
  readonly branch: string | null;
  /** The lane branch pinned with `branch`, or null for a run that commits on its base. */
  readonly laneBranch: string | null;
}

/** The `detail` key of a failed run's card naming the lane branch that holds its work. */
export const LANE_BRANCH_DETAIL = 'laneBranch';

/** A run's lane branch and the base it lands on. */
export interface LaneBranch {
  readonly lane: string;
  readonly base: string;
}

/**
 * The lane branch a run starting now would commit on, pinned with its base as its first session
 * starts: a run in Your folder of a Commit Directly project with a gate, outside any batch or pass,
 * gets its own, so nothing reaches the base until the run's final gate passed and it lands. Null for
 * every other run, which commits where it always has; with no gate there is none for a run's
 * unfinished commits to fail, and the builder checks each run.
 */
export function laneBranchFor(db: DbReader, run: LaneRun): string | null {
  if (run.batchId !== null) return null;
  const project = getProject(db, run.projectId);
  if (project.delivery !== Delivery.Local || project.gateCommand === null) return null;
  if (passHoldingTask(db, getTask(db, run.taskId)) !== undefined) return null;
  return laneBranchName(run.id);
}

/**
 * The lane branch the run commits on and the base it lands on, as pinned on its row; null for a run
 * that commits on its base. Read from the row alone, so a project changed mid-run moves nothing.
 */
export function laneBranchOf(run: PinnedLaneRun): LaneBranch | null {
  if (run.laneBranch === null || run.branch === null) return null;
  return { lane: run.laneBranch, base: run.branch };
}
