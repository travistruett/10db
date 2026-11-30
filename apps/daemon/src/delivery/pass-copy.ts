import type { PassDto } from '@10db/contracts';
import { getBatch, type DbReader } from '@10db/db';
import { checkoutOf } from './checkout';

/**
 * Where a pass's files, index and HEAD live: its batch's worktree once the batch has one (the
 * pass's copy), else the project's own checkout.
 */
export function passCheckout(db: DbReader, pass: Pick<PassDto, 'batchId'>): string {
  const batch = getBatch(db, pass.batchId);
  return checkoutOf(db, { projectId: batch.projectId, batchId: batch.id });
}
