import type { InboxItemDto } from '@10db/contracts';
import { getInboxItem, listOpenFlagRows, type DbReader } from '@10db/db';

/**
 * The open cards that name a batch in `detail.batchId`, by that batch. Such a card waits on the
 * builder, who may still need what the batch holds: its folder, or its branch on origin.
 */
export function batchesWithOpenCards(db: DbReader): Map<unknown, InboxItemDto[]> {
  const cards = listOpenFlagRows(db).map((row) => getInboxItem(db, row.id));
  return Map.groupBy(cards, (card) => card.detail?.['batchId']);
}
