import type { BatchId, ProjectId } from '@10db/contracts';
import { getBatch, getProject, isLocalCopy, type DbReader } from '@10db/db';

/**
 * The ref a batch's base merges come from: its base branch at origin, or the local branch for a
 * separate copy of a local project, which has no origin.
 */
export function batchBaseRef(db: DbReader, batchId: BatchId): string {
  const batch = getBatch(db, batchId);
  return isLocalCopy(db, batchId)
    ? `refs/heads/${batch.baseBranch}`
    : `refs/remotes/origin/${batch.baseBranch}`;
}

/**
 * The ref whose commits a merge of the base brings into a run's branch, none of them the run's own:
 * its batch's base, for a run in a copy of its own. Null for a run in the builder's checkout, Your
 * folder's lanes included, which 10db never merges the base into and whose work lands on that very
 * branch.
 */
export function runBaseRef(
  db: DbReader,
  run: { readonly batchId: BatchId | null; readonly projectId: ProjectId },
  checkout: string,
): string | null {
  if (run.batchId === null || checkout === getProject(db, run.projectId).repoPath) return null;
  return batchBaseRef(db, run.batchId);
}
