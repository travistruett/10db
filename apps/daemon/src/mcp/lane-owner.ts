import { findRunsByLaneBranch, getWorkstreamRow, type DbReader } from '@10db/db';
import type { ProjectId, TaskId, WorkstreamId } from '@10db/contracts';
import {
  checkoutOf,
  LANDED_LANE_REF_PREFIX,
  landedLaneBranch,
  LANE_BRANCH_PREFIX,
} from '../delivery';
import { GitError, type Git } from '../git';

/** What names the work a lane needs: the lane branch that holds it, or a commit on that branch. */
export type LaneRef = { readonly branch: string } | { readonly commit: string };

/** The task whose run owns the named lane branch, or why no task does. */
export type LaneOwner =
  | { readonly kind: 'task'; readonly taskId: TaskId }
  | { readonly kind: 'none'; readonly why: string };

const COMMIT = /^[0-9a-f]{7,64}$/i;
/** A lane branch name written out in text: the prefix and the last eight characters of its run's id. */
const LANE_BRANCH_IN_TEXT = new RegExp(`${LANE_BRANCH_PREFIX}[0-9a-f]{8}`, 'gi');

/** The lane branches a text names (a lane's words about the work it needs), each once. */
function laneBranchesNamedIn(text: string): string[] {
  return [...new Set((text.match(LANE_BRANCH_IN_TEXT) ?? []).map((name) => name.toLowerCase()))];
}

/** A lane branch name as stored: with or without `refs/heads/`, in any case; null for any other name. */
function laneBranchName(branch: string): string | null {
  const bare = branch
    .trim()
    .replace(/^refs\/heads\//, '')
    .toLowerCase();
  return new RegExp(`^${LANE_BRANCH_PREFIX}[0-9a-f]{8}$`).test(bare) ? bare : null;
}

type LaneRun = ReturnType<typeof findRunsByLaneBranch>[number];

/** The earliest run of the project on `branch`: the one that made its commits, whichever later run reused it. */
function ownerRunOfBranch(
  db: DbReader,
  projectId: ProjectId,
  branch: string,
  except: TaskId,
): LaneRun | undefined {
  return findRunsByLaneBranch(db, projectId, branch).find((run) => run.taskId !== except);
}

/** Oldest first, in the order `findRunsByLaneBranch` gives the runs of one branch. */
function byAge(a: LaneRun, b: LaneRun): number {
  return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}

/** The task that owns the first lane branch a lane's words name, or null when they name none that has an owner. */
export async function ownerNamedIn(
  deps: { readonly db: DbReader; readonly git: Git },
  asker: WorkstreamId,
  text: string,
): Promise<TaskId | null> {
  for (const branch of laneBranchesNamedIn(text)) {
    const owner = await resolveLaneOwner(deps, asker, { branch });
    if (owner.kind === 'task') return owner.taskId;
  }
  return null;
}

/**
 * The lane branches whose history holds `commit`: the ones still there, then the removed ones, read
 * from the tips kept for them.
 */
async function lanesHolding(git: Git, checkout: string, commit: string): Promise<string[]> {
  const holding: string[] = [];
  for (const lane of await git.localBranches(checkout, LANE_BRANCH_PREFIX))
    if (await git.isAncestor(checkout, commit, lane.sha)) holding.push(lane.name);
  for (const ref of await git.keptRefs(checkout, LANDED_LANE_REF_PREFIX, commit)) {
    const branch = landedLaneBranch(ref);
    if (branch !== null) holding.push(branch);
  }
  return holding;
}

/**
 * The task that owns work a lane names by its lane branch or by a commit on one, so the lane can wait on that
 * task without knowing its id. The lane's own task never owns it, and a commit that is already on the lane's
 * base has no owner to wait for. Reads only: it never writes a ref or a file. A commit is looked for on the
 * project's lane branches, removed ones included, in the checkout the lane works in.
 */
export async function resolveLaneOwner(
  deps: { readonly db: DbReader; readonly git: Git },
  asker: WorkstreamId,
  ref: LaneRef,
): Promise<LaneOwner> {
  const run = getWorkstreamRow(deps.db, asker);
  if ('branch' in ref) {
    const name = laneBranchName(ref.branch);
    if (name === null)
      return {
        kind: 'none',
        why: `${ref.branch} is not a lane branch (10db/lane/<id>), so no task owns it. Name the lane branch that holds the work, or a commit on it.`,
      };
    const owner = ownerRunOfBranch(deps.db, run.projectId, name, run.taskId);
    return owner === undefined
      ? {
          kind: 'none',
          why: `No other task of this project has a run on ${name}, so there is no task to wait for. Say in your handoff what is missing.`,
        }
      : { kind: 'task', taskId: owner.taskId };
  }
  if (!COMMIT.test(ref.commit))
    return { kind: 'none', why: `${ref.commit} is not a commit id (7 to 64 hex digits).` };
  const checkout = checkoutOf(deps.db, run);
  try {
    if (run.branch !== null && (await deps.git.isAncestor(checkout, ref.commit, run.branch)))
      return {
        kind: 'none',
        why: `${ref.commit} is already on ${run.branch}, so it has landed and there is nothing to wait for. Carry on.`,
      };
<<<<<<< 55c67347967fda47f5e36da24891f8ac09e2b885
    const [owner] = (await lanesHolding(deps.git, checkout, ref.commit)).flatMap(
      (branch) => ownerOfBranch(deps.db, run.projectId, branch, run.taskId) ?? [],
    );
||||||| 2614ed0ca
    const lanes = await deps.git.localBranches(checkout, LANE_BRANCH_PREFIX);
    const holders: TaskId[] = [];
    for (const lane of lanes) {
      if (!(await deps.git.isAncestor(checkout, ref.commit, lane.sha))) continue;
      const owner = ownerOfBranch(deps.db, run.projectId, lane.name, run.taskId);
      if (owner !== null) holders.push(owner);
    }
    const [owner] = holders;
=======
    const lanes = await deps.git.localBranches(checkout, LANE_BRANCH_PREFIX);
    const holders: LaneRun[] = [];
    for (const lane of lanes) {
      if (!(await deps.git.isAncestor(checkout, ref.commit, lane.sha))) continue;
      const holder = ownerRunOfBranch(deps.db, run.projectId, lane.name, run.taskId);
      if (holder !== undefined) holders.push(holder);
    }
    const [owner] = holders.sort(byAge);
>>>>>>> 92baa78a6ca51bff51035b73620f8f661769f59d
    return owner === undefined
      ? {
          kind: 'none',
          why: `No other task's lane branch holds ${ref.commit}, so there is no task to wait for. Say in your handoff what is missing.`,
        }
      : { kind: 'task', taskId: owner.taskId };
  } catch (error) {
    if (error instanceof GitError)
      return {
        kind: 'none',
        why: `10db could not find ${ref.commit} in this project's repository.`,
      };
    throw error;
  }
}
