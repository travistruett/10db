import {
  ConflictError,
  PassState,
  PassTurnDto,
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
  passHoldingTask,
  type DbReader,
} from '@10db/db';
import { z } from 'zod';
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
 * paths, passing over what `landSharedChanges` passes over: an empty or dropped change and a drop. A
 * change the page's own open turn kept (the commit tool keeps one and leaves its hold open) is laid on.
 */
function sharedLayers(db: DbReader, pass: PassDto, upTo: number): Layer[] {
  const changes = new Map(listSharedChanges(db, pass.id).map((c) => [c.seq, c]));
  const layers: Layer[] = [];
  for (let seq = getPassProgress(db, pass.id).sharedLanded + 1; seq <= upTo; seq += 1) {
    const change = changes.get(seq);
    if (change === undefined) continue;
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

const KEPT_TRAILER = '10db-kept';
const TURN_TRAILER = '10db-turn';
const NONE = 'none';

/** What a review commit's trailers name: its kept commit (a full object id) and its turn. */
const ReviewFacts = z.object({
  keptSha: PassTurnDto.shape.keptSha,
  throughTurn: PassTurnDto.shape.id.nullable(),
});

/** The facts of `message`, git's text, as the trailers `keep` wrote; refused when they are not there. */
function factsOf(message: string, sha: string): z.infer<typeof ReviewFacts> {
  // The last of each: the trailer block ends the message, after a subject the caller wrote.
  const trailer = (key: string): string | undefined =>
    [...message.matchAll(new RegExp(`^${key}: (\\S+)$`, 'gm'))].at(-1)?.[1];
  const keptSha = trailer(KEPT_TRAILER);
  const throughTurn = trailer(TURN_TRAILER);
  const parsed =
    keptSha === undefined || throughTurn === undefined
      ? null
      : ReviewFacts.safeParse({
          keptSha: keptSha === NONE ? null : keptSha,
          throughTurn: throughTurn === NONE ? null : throughTurn,
        });
  if (!parsed?.success)
    throw new ConflictError(`Review commit ${sha} does not name what it was made from`);
  return parsed.data;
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
  // A ref made before a restart is answered as it is: its facts are read back from its trailers.
  const keep = async (layers: readonly Layer[], keptSha: string | null): Promise<ReviewCommit> => {
    const settled = listPassTurns(db, pass.id).filter(
      (t) => t.taskId === task.id && t.workstreamId === ws && t.settledAt !== null,
    );
    const turn = settled.at(-1)?.id ?? null;
    // One line, so a title can't add a trailer of its own.
    const subject = task.title.split(/[\r\n]/)[0] ?? '';
    const made = await deps.git.keepReview({
      repo,
      branch,
      ref: reviewRef(input.linkId, input.generation),
      layers,
      message: `Review of ${subject}\n\n${KEPT_TRAILER}: ${keptSha ?? NONE}\n${TURN_TRAILER}: ${turn ?? NONE}`,
    });
    const [own] = await deps.git.commitMessagesSince(repo, made.base, made.sha);
    if (own?.sha !== made.sha)
      throw new ConflictError(`Review commit ${made.sha} is not on ${made.base}`);
    return { kind: 'commit', ...made, ...factsOf(own.message, made.sha) };
  };
  if (getWorkstreamRow(db, ws).state === WorkstreamState.Done) return keep([], null);

  // As a sign-off's steps 1 to 3, in their order, landing nothing.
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
  // One read of what the page needs, with no wait between it and the layers it picks: a turn's end
  // keeps holds outside the delivery key, so a hold another page holds open is waited on, never
  // passed over.
  const needed = sharedNeeded(db, pass.id, task.id);
  const hold = needed.openHolds.find((h) => h.taskId !== task.id);
  if (hold !== undefined) return { kind: 'waits', hold };
  return keep([...sharedLayers(db, pass, needed.upTo), { from: kept, paths }], kept);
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
