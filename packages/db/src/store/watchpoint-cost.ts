import {
  EvidenceKind,
  InboxKind,
  ReviewerVerdict,
  StoredWatchpointDetail,
  WatchpointCardDetail,
  WatchpointChoice,
  type ProjectId,
  type WatchpointCostDto,
} from '@10db/contracts';
import { and, eq, gte } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader } from './store';

const DAY_MS = 86_400_000;
const WINDOW_DAYS = 14;

/**
 * What each watchpoint cost the builder over the last 14 days, in one project, or across every project when none is named: the Look cards that named it and
 * the ones answered Send Back, and for a watchpoint set to Review the hits whose newest review cleared them with no card and
 * those it passed on. A watchpoint with none of these in the window is left out.
 */
export function watchpointCost(
  db: DbReader,
  now: Date,
  projectId?: ProjectId,
): WatchpointCostDto[] {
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
        projectId === undefined ? undefined : eq(schema.inboxItems.projectId, projectId),
      ),
    )
    .all();
  for (const card of cards) {
    const detail = WatchpointCardDetail.safeParse(card.detail);
    if (!detail.success) continue;
    for (const { key } of detail.data.watchpoints) {
      const found = countOf(key);
      found.cards += 1;
      if (card.answer?.choice === WatchpointChoice.SendBack) found.sentBack += 1;
    }
  }
  // A reviewed hit has no card of its own to count: its newest outcome per task and watchpoint counts, so a hit that
  // was passed to the builder and then cleared on a new head is cleared only, and the reverse is passed only.
  const readings = db
    .select({ workstreamId: schema.evidence.workstreamId, detail: schema.evidence.detail })
    .from(schema.evidence)
    .innerJoin(schema.workstreams, eq(schema.workstreams.id, schema.evidence.workstreamId))
    .where(
      and(
        eq(schema.evidence.kind, EvidenceKind.Watchpoint),
        gte(schema.evidence.createdAt, since),
        projectId === undefined ? undefined : eq(schema.workstreams.projectId, projectId),
      ),
    )
    .orderBy(schema.evidence.createdAt, schema.evidence.id)
    .all();
  const latest = new Map<string, { key: string; clean: boolean }>();
  for (const reading of readings) {
    for (const review of StoredWatchpointDetail.parse(reading.detail).reviews ?? [])
      latest.set(`${reading.workstreamId}:${review.key}`, {
        key: review.key,
        clean: review.verdict === ReviewerVerdict.Clean,
      });
  }
  for (const { key, clean } of latest.values()) {
    const found = countOf(key);
    if (clean) found.cleared += 1;
    else found.passed += 1;
  }
  return [...counts.entries()]
    .map(([key, c]) => ({ key, ...c }))
    .sort((a, b) => a.key.localeCompare(b.key));
}
