import type { BatchId, CopyId } from '@10db/contracts';
import { ZodError } from 'zod';
import { getLocalCopy } from './local-copies';
import { passCopyFacts, passOfBatch } from './passes';
import { getPullRequestCopy } from './pull-request-copies';
import type { DbReader } from './store';

/**
 * The copy id a batch's commands run with: a pass's own copy id (null for a pass opened before copies), else the
 * local copy journal's or the pull-request copy row's. Null for a batch with neither row (a Your-folder batch, or a
 * pull-request batch started before its copy rows were written). From pinned rows only, never the project's
 * current delivery. Throws the row's `ZodError` when its id doesn't parse.
 */
export function batchCopyId(db: DbReader, batchId: BatchId): CopyId | null {
  const pass = passOfBatch(db, batchId);
  if (pass !== undefined) return passCopyFacts(db, pass.id).copyId;
  return getLocalCopy(db, batchId)?.copyId ?? getPullRequestCopy(db, batchId)?.copyId ?? null;
}

/**
 * Whether a batch runs in a separate copy, local or pull-request: the one test of copy scope for the judge's
 * precedents, wherever they are listed or saved. A copy whose id doesn't parse is still a copy.
 */
export function batchInCopy(db: DbReader, batchId: BatchId | null): boolean {
  if (batchId === null) return false;
  try {
    return batchCopyId(db, batchId) !== null;
  } catch (error) {
    if (error instanceof ZodError) return true;
    throw error;
  }
}

/** `batchInCopy` for the rows of one read, each batch read once. */
export function batchesInCopy(db: DbReader): (batchId: BatchId | null) => boolean {
  const known = new Map<BatchId, boolean>();
  return (batchId) => {
    if (batchId === null) return false;
    const found = known.get(batchId);
    if (found !== undefined) return found;
    const inCopy = batchInCopy(db, batchId);
    known.set(batchId, inCopy);
    return inCopy;
  };
}
