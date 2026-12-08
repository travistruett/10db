import type { InboxItemDto } from '@10db/contracts';
import { getInboxItem, listOpenFlagRows, type DbReader } from '@10db/db';
import { batchOfRefusedStart } from './start-card';

/**
 * The open cards that name a batch, by that batch: in `detail.batchId`, or as the batch a refused
 * start's Retry start joins. Such a card waits on the builder, who may still need what the batch
 * holds: its folder, or its branch on origin.
 */
export function batchesWithOpenCards(db: DbReader): Map<unknown, InboxItemDto[]> {
  const byBatch = new Map<unknown, InboxItemDto[]>();
  for (const row of listOpenFlagRows(db)) {
    const card = getInboxItem(db, row.id);
    for (const batchId of new Set([card.detail?.['batchId'], batchOfRefusedStart(card)])) {
      if (batchId === undefined || batchId === null) continue;
      byBatch.set(batchId, [...(byBatch.get(batchId) ?? []), card]);
    }
  }
  return byBatch;
}
