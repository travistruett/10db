import { BatchState, type BatchId } from '@10db/contracts';
import { eq } from 'drizzle-orm';
import * as schema from '../schema';
import { deleteAppSetting, getAppSetting, listAppSettings, setAppSetting } from './settings';
import type { DbReader, WriteContext } from './store';

/**
 * A CUTTING batch with this setting is held: its tasks wait for a prerequisite's work to merge, and no
 * cut has begun for it.
 */
const PREFIX = 'merge_wait.';

const keyOf = (batchId: BatchId): string => `${PREFIX}${batchId}`;

export function holdForMerge(ctx: WriteContext, batchId: BatchId): void {
  setAppSetting(ctx, keyOf(batchId), true);
}

export function releaseMergeWait(ctx: WriteContext, batchId: BatchId): void {
  deleteAppSetting(ctx, keyOf(batchId));
}

export function isMergeWaiting(db: DbReader, batchId: BatchId): boolean {
  return getAppSetting(db, keyOf(batchId)) !== undefined;
}

/** Every held batch, of any project. */
export function mergeWaitBatchIds(db: DbReader): BatchId[] {
  const held = new Set(listAppSettings(db, PREFIX).map((setting) => setting.key));
  if (held.size === 0) return [];
  return db
    .select({ id: schema.batches.id })
    .from(schema.batches)
    .where(eq(schema.batches.state, BatchState.Cutting))
    .all()
    .map((row) => row.id)
    .filter((id) => held.has(keyOf(id)));
}
