import type { InboxItemId, InboxTarget, WorkstreamId } from '@10db/contracts';
import { eq } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader } from './store';

/**
 * The runs a card targets, each once. A run's state and `waitingOn` follow its open cards and their sends, so
 * the events of a card and of its send name these runs (`workstreamIds`) and a client patches each one's row.
 */
export function runIdsOf(targets: readonly InboxTarget[]): WorkstreamId[] {
  return [...new Set(targets.map((target) => target.workstreamId))];
}

/** The runs card `id` targets (`runIdsOf`); none for a card that is not there. */
export function cardRunIds(db: DbReader, id: InboxItemId): WorkstreamId[] {
  const row = db
    .select({ targets: schema.inboxItems.targets })
    .from(schema.inboxItems)
    .where(eq(schema.inboxItems.id, id))
    .get();
  return row ? runIdsOf(row.targets) : [];
}
