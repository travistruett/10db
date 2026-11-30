import type { BatchId } from '@10db/contracts';
import { getBatch, isLocalCopy, type DbReader } from '@10db/db';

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
