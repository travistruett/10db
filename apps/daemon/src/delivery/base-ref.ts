import { Delivery, type BatchId } from '@10db/contracts';
import { getBatch, getProject, isLocalCopy, type DbReader } from '@10db/db';

/**
 * Whether a batch's base is the local branch, with nothing to fetch: a separate copy of a local
 * project, which has no origin, or a pass of a project that doesn't deliver by pull request, whose
 * copy was cut from the local branch.
 */
export function hasLocalBase(db: DbReader, batchId: BatchId): boolean {
  if (isLocalCopy(db, batchId)) return true;
  const batch = getBatch(db, batchId);
  return batch.passId != null && getProject(db, batch.projectId).delivery !== Delivery.PullRequest;
}

/** The ref a batch's base merges come from: its base branch at origin, or the local branch. */
export function batchBaseRef(db: DbReader, batchId: BatchId): string {
  const batch = getBatch(db, batchId);
  return hasLocalBase(db, batchId)
    ? `refs/heads/${batch.baseBranch}`
    : `refs/remotes/origin/${batch.baseBranch}`;
}
