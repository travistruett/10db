import {
  InboxKind,
  WatchpointCardDetail,
  WatchpointChoice,
  type WatchpointCostDto,
} from '@10db/contracts';
import { and, eq, gte } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader } from './store';

const DAY_MS = 86_400_000;
const WINDOW_DAYS = 14;

/**
 * What each watchpoint cost the builder over the last 14 days, across every project: the Look cards that named it and
 * the ones answered Send Back. A watchpoint with no card in the window is left out.
 */
export function watchpointCost(db: DbReader, now: Date): WatchpointCostDto[] {
  const since = new Date(now.getTime() - WINDOW_DAYS * DAY_MS).toISOString();
  const counts = new Map<string, { cards: number; sentBack: number }>();
  const cards = db
    .select({ detail: schema.inboxItems.detail, answer: schema.inboxItems.answer })
    .from(schema.inboxItems)
    .where(
      and(
        eq(schema.inboxItems.kind, InboxKind.Watchpoint),
        gte(schema.inboxItems.createdAt, since),
      ),
    )
    .all();
  for (const card of cards) {
    const detail = WatchpointCardDetail.safeParse(card.detail);
    if (!detail.success) continue;
    for (const { key } of detail.data.watchpoints) {
      const found = counts.get(key) ?? { cards: 0, sentBack: 0 };
      found.cards += 1;
      if (card.answer?.choice === WatchpointChoice.SendBack) found.sentBack += 1;
      counts.set(key, found);
    }
  }
  return [...counts.entries()]
    .map(([key, c]) => ({ key, ...c }))
    .sort((a, b) => a.key.localeCompare(b.key));
}
