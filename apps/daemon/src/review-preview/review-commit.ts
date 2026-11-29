import {
  PassState,
  WorkstreamState,
  type PassDto,
  type PassHoldDto,
  type PassTurnId,
  type ReviewLinkId,
  type TaskId,
} from '@10db/contracts';
import {
  getPassProgress,
  getProject,
  getTask,
  getWorkstreamRow,
  listPassTurns,
  listSharedChanges,
  openHolds,
  passHoldingTask,
  type DbReader,
} from '@10db/db';
import { jobKey, JobQueue } from '../delivery';
import { PassFolderOffBranchError, type KeepReviewInput } from '../git';
import {
  foldHandEdits,
  pageMatcher,
  passBranch,
  passKeptRef,
  readKeptRef,
  sharedNeeded,
  type PassWorkDeps,
} from '../pass';

// Review loop spec §3.3: a link shows what Sign Off would put on the pass's branch for its page now, kept
// as an unsigned commit at the link's own ref so no later keep lets git collect what a worktree is built from.

/** What a link's generation builds from. */
export type ReviewCommit =
  | {
      kind: 'commit';
      sha: string;
      base: string;
      keptSha: string | null;
      throughTurn: PassTurnId | null;
    }
  | { kind: 'waits'; hold: PassHoldDto } // a shared change it needs is held open in another page's turn
  | { kind: 'none'; reason: string }; // the page is out of its pass

/** Where a link's generation keeps its review commit. */
export const reviewRef = (linkId: ReviewLinkId, generation: number): string =>
  `refs/10db/review/${linkId}/${String(generation)}`;

type Layer = KeepReviewInput['layers'][number];

/**
 * The shared changes up to `upTo` not on the branch yet, in number order, each with its chain commit's
 * paths, passing over what `landSharedChanges` passes over: an empty or dropped change, a drop, and a
 * hold still open, which the page's own turn has not kept.
 */
function sharedLayers(db: DbReader, pass: PassDto, upTo: number): Layer[] {
  const changes = new Map(listSharedChanges(db, pass.id).map((c) => [c.seq, c]));
  const open = new Set(openHolds(db, pass.id).map((h) => h.seq));
  const layers: Layer[] = [];
  for (let seq = getPassProgress(db, pass.id).sharedLanded + 1; seq <= upTo; seq += 1) {
    const change = changes.get(seq);
    if (change === undefined || open.has(seq)) continue;
    if (
      change.landedSha !== null ||
      change.dropOf !== null ||
      change.droppedBy !== null ||
      change.paths.length === 0
    )
      continue;
    layers.push({ from: change.sha, paths: change.paths });
  }
  return layers;
}

async function reviewCommitSteps(
  deps: PassWorkDeps,
  input: { linkId: ReviewLinkId; generation: number; taskId: TaskId },
): Promise<ReviewCommit> {
  const db = deps.state.db;
  const task = getTask(db, input.taskId);
  const pass = passHoldingTask(db, task);
  const ws = task.workstreamId;
  if (pass?.state !== PassState.Open || ws === null)
    return { kind: 'none', reason: 'the page is no longer in a pass' };
  const repo = getProject(db, pass.projectId).repoPath;
  const branch = passBranch(db, pass);
  const keep = async (layers: readonly Layer[], keptSha: string | null): Promise<ReviewCommit> => {
    const made = await deps.git.keepReview({
      repo,
      branch,
      ref: reviewRef(input.linkId, input.generation),
      layers,
      message: `Review of ${task.title}`,
    });
    const settled = listPassTurns(db, pass.id).filter(
      (t) => t.taskId === task.id && t.workstreamId === ws && t.settledAt !== null,
    );
    return { kind: 'commit', ...made, keptSha, throughTurn: settled.at(-1)?.id ?? null };
  };
  if (getWorkstreamRow(db, ws).state === WorkstreamState.Done) return keep([], null);

  // As a sign-off's steps 1 to 3, in their order, landing nothing.
  const hold = sharedNeeded(db, pass.id, task.id).openHolds.find((h) => h.taskId !== task.id);
  if (hold !== undefined) return { kind: 'waits', hold };
  try {
    await foldHandEdits(deps, { workstreamId: ws });
  } catch (error) {
    // Your folder is on another branch: its files are not the page's, and the kept commit stands.
    if (!(error instanceof PassFolderOffBranchError)) throw error;
  }
  const kept = await readKeptRef(deps.git, repo, passKeptRef(pass.id, task.id));
  if (kept === null) return keep([], null);
  const tip = await deps.git.commitAt(repo, branch);
  const mine = pageMatcher(db, getProject(db, pass.projectId), getTask(db, task.id), pass.id);
  const paths = (await deps.git.filesChangedBetween(repo, tip, kept)).filter(mine);
  const shared = sharedLayers(db, pass, sharedNeeded(db, pass.id, task.id).upTo);
  return keep([...shared, { from: kept, paths }], kept);
}

/**
 * The review commit of a link's generation (spec §3.3): the pass branch's tip, with the page's kept files
 * and the unlanded shared changes it needs laid on while it is open and unsigned. Its hand edits are folded
 * first, and the layers read, under the project's delivery key, as a sign-off runs, so none lands between.
 */
export function makeReviewCommit(
  deps: PassWorkDeps,
  input: { linkId: ReviewLinkId; generation: number; taskId: TaskId },
): Promise<ReviewCommit> {
  const task = getTask(deps.state.db, input.taskId);
  return new Promise<ReviewCommit>((resolve, reject) => {
    deps.jobs.run(
      jobKey({ projectId: task.projectId, worktreePath: null }, JobQueue.Cut),
      async () => {
        try {
          resolve(await reviewCommitSteps(deps, input));
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      },
    );
  });
}
