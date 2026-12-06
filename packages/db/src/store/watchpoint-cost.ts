import {
  EvidenceKind,
  InboxKind,
  ReviewerVerdict,
  StoredWatchpointDetail,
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
 * the ones answered Send Back, and for a watchpoint set to Review the hits a fresh reviewer cleared with no card and the
 * cards it passed on. A watchpoint with none of these in the window is left out.
 */
export function watchpointCost(db: DbReader, now: Date): WatchpointCostDto[] {
  const since = new Date(now.getTime() - WINDOW_DAYS * DAY_MS).toISOString();
  const counts = new Map<
    string,
    { cards: number; sentBack: number; cleared: number; passed: number }
  >();
  const countOf = (key: string) => {
    const found = counts.get(key) ?? { cards: 0, sentBack: 0, cleared: 0, passed: 0 };
    counts.set(key, found);
    return found;
  };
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
    for (const { key, review } of detail.data.watchpoints) {
      const found = countOf(key);
      found.cards += 1;
      if (review !== undefined) found.passed += 1;
      if (card.answer?.choice === WatchpointChoice.SendBack) found.sentBack += 1;
    }
  }
  // A cleared hit has no card: it is read from the readings, once per task and watchpoint however often it was read.
  const readings = db
    .select({ workstreamId: schema.evidence.workstreamId, detail: schema.evidence.detail })
    .from(schema.evidence)
    .where(
      and(eq(schema.evidence.kind, EvidenceKind.Watchpoint), gte(schema.evidence.createdAt, since)),
    )
    .all();
  const clearedOnce = new Set<string>();
  for (const reading of readings) {
    for (const review of StoredWatchpointDetail.parse(reading.detail).reviews ?? []) {
      const once = `${reading.workstreamId}:${review.key}`;
      if (review.verdict !== ReviewerVerdict.Clean || clearedOnce.has(once)) continue;
      clearedOnce.add(once);
      countOf(review.key).cleared += 1;
    }
  }
  return [...counts.entries()]
    .map(([key, c]) => ({ key, ...c }))
    .sort((a, b) => a.key.localeCompare(b.key));
}
