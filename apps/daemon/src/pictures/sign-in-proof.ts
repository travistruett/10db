import {
  BatchState,
  LEFT_OUT_NOTICE_KEY,
  PullRequestState,
  TaskId,
  WorkstreamState,
  type ProjectId,
} from '@10db/contracts';
import {
  getBatch,
  getProject,
  landingOf,
  latestWorkstreamOf,
  readAppSetting,
  setAppSetting,
  type DbReader,
  type WorkstreamRow,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';
import { runLanded } from '../acceptance';
import type { Git } from '../git';

// A dev login the setup task saves is proven at a commit of the task's own branch, so until that change lands
// and a checkout has it, the saved command can fail there through no fault of its own. This keeps which commit
// proved it, and says whether a checkout still lacks the change.

const SignInProof = z.object({
  taskId: TaskId,
  /** The commit the throwaway copy was cut at. */
  sha: z.string(),
  /** The command it proved: once another is saved, the proof says nothing of it. */
  command: z.string(),
});
export type SignInProof = z.infer<typeof SignInProof>;

const proofKey = (projectId: ProjectId): string => `sign-in-proof:${projectId}`;

/** Keeps what proved the dev login about to be saved, so its first check already knows. */
export function keepSignInProof(ctx: WriteContext, projectId: ProjectId, proof: SignInProof): void {
  setAppSetting(ctx, proofKey(projectId), proof);
}

/** Whether the run's change is out or can still get there; a failed run can, until it is left out. */
function canLand(db: DbReader, run: WorkstreamRow): boolean {
  if (run.batchId === null || run.state === WorkstreamState.Cancelled) return false;
  if (run.state === WorkstreamState.Failed && run.notice?.key === LEFT_OUT_NOTICE_KEY) return false;
  const batch = getBatch(db, run.batchId);
  if (batch.state === BatchState.Abandoned || batch.state === BatchState.Closed) return false;
  return batch.pr?.state !== PullRequestState.Closed;
}

/**
 * Whether the checkout at `folder` lacks the change the project's saved dev login was proven with, which can
 * still reach it. False when nothing says so: no proof, a change that will not land, or one that landed with
 * no commit on record, so a login that fails for good is never kept quiet.
 */
export async function lacksProvenSignIn(
  deps: { readonly db: DbReader; readonly git: Pick<Git, 'hasCommit' | 'isAncestor'> },
  projectId: ProjectId,
  folder: string,
  rev = 'HEAD',
): Promise<boolean> {
  const proof = readAppSetting(deps.db, proofKey(projectId), SignInProof, null);
  if (proof === null || proof.command !== getProject(deps.db, projectId).devLoginCommand)
    return false;
  const run = latestWorkstreamOf(deps.db, proof.taskId);
  if (run === undefined || !canLand(deps.db, run)) return false;
  // A squash merge lands the change as a commit of its own.
  const landed = landingOf(deps.db, run.id)?.landedSha ?? null;
  if (landed === null && runLanded(deps.db, run.id)) return false;
  for (const sha of landed === null ? [proof.sha] : [proof.sha, landed])
    if ((await deps.git.hasCommit(folder, sha)) && (await deps.git.isAncestor(folder, sha, rev)))
      return false;
  return true;
}
