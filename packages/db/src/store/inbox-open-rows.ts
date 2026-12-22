import {
  ASSUMED_OPTION_DETAIL,
  compareRowSort,
  InboxKind,
  InboxListState,
  inboxRowKey,
  inboxRowSort,
  InboxState,
  isAssumedQuestion,
  isBuilderCard,
  isWaitingCard,
  readyPassOf,
  RoutedBy,
  type InboxItemDto,
  type InboxPageDto,
  type InboxPageQuery,
  type InboxRowRef,
  type InboxRowSort,
} from '@10db/contracts';
import { and, desc, eq, exists, inArray, not, sql, type SQL } from 'drizzle-orm';
import * as schema from '../schema';
import { INBOX_URGENCY_ORDER, toInboxItemDtos } from './inbox';
import { sendIsOut, textMatches } from './inbox-sql';
import { workOfCards } from './inbox-work';
import { ofActiveProject } from './projects';
import type { DbReader } from './store';

const items = schema.inboxItems;
const sends = schema.stakeholderSends;

/** Where a card belongs in Open, given what is connected. */
export interface InboxPlacement {
  /** Workspaces connected now: a sent, unreturned card whose send is in one of them is Waiting's, not Open's. */
  readonly connectedTeams: readonly string[];
}

interface OpenRow {
  readonly key: string;
  readonly sort: InboxRowSort;
  readonly passId: InboxRowRef['passId'];
  readonly ids: [InboxRowRef['ids'][0], ...InboxRowRef['ids'][number][]];
  counted: boolean;
  hit: boolean;
}

/** The open cards that are not out with someone else: a sent card is Waiting's while its workspace is connected. */
function openHere(db: DbReader, placement: InboxPlacement): SQL[] {
  const where: SQL[] = [eq(items.state, InboxState.Open)];
  if (placement.connectedTeams.length > 0)
    where.push(
      not(
        exists(
          db
            .select({ one: sql`1` })
            .from(sends)
            .where(
              and(
                eq(sends.inboxItemId, items.id),
                sendIsOut,
                inArray(sends.teamId, [...placement.connectedTeams]),
              ),
            ),
        ),
      ),
    );
  return where;
}

/**
 * The open questions a lane went ahead on, newest first: Updates lists them, since nothing waits on the builder. One
 * out with someone else is Waiting's, as any other sent card is.
 */
export function openAssumedQuestions(db: DbReader, placement: InboxPlacement): InboxItemDto[] {
  const rows = db
    .select()
    .from(items)
    .where(
      and(
        ...openHere(db, placement),
        ofActiveProject(items.projectId),
        eq(items.kind, InboxKind.Question),
        sql`json_extract(${items.detail}, ${`$.${ASSUMED_OPTION_DETAIL}`}) IS NOT NULL`,
      ),
    )
    .orderBy(desc(items.createdAt), desc(items.id))
    .all();
  return toInboxItemDtos(db, rows).filter((card) => isBuilderCard(card) && !isWaitingCard(card));
}

/**
 * One page of Open's rows. The light columns of every open card are read and folded into rows in order,
 * so a row is never split by a page; the page's cards are then read whole. `total` counts rows that hold a
 * card triage has placed. A question a lane went ahead on is no row here (`openAssumedQuestions`).
 */
export function openRowsPage(
  db: DbReader,
  q: InboxPageQuery,
  placement: InboxPlacement,
): InboxPageDto {
  const where = openHere(db, placement);
  if (q.project !== undefined) where.push(eq(items.projectId, q.project));
  else where.push(ofActiveProject(items.projectId));
  if (q.kind !== undefined) where.push(eq(items.kind, q.kind));
  const hit = q.q === undefined ? sql<number>`1` : sql<number>`${textMatches(q.q)}`;
  const cards = db
    .select({
      id: items.id,
      kind: items.kind,
      projectId: items.projectId,
      title: items.title,
      body: items.body,
      options: items.options,
      detail: items.detail,
      targets: items.targets,
      urgency: items.urgency,
      createdAt: items.createdAt,
      updatedAt: items.updatedAt,
      routedBy: items.routedBy,
      hit,
    })
    .from(items)
    .where(and(...where))
    // By urgency, then newest first, as `compareRowSort` orders Open.
    .orderBy(INBOX_URGENCY_ORDER, desc(items.createdAt), desc(items.id))
    .all();

  // Cards of different tasks never share a row, so the key holds each card's task: from its run, else its detail.
  const work = workOfCards(db, cards);
  const rows: OpenRow[] = [];
  const byKey = new Map<string, OpenRow>();
  for (const card of cards) {
    // Open holds the builder's decisions only: a card another decider settles, one still waiting for 10db, and a
    // question a lane went ahead on are never rows here.
    if (!isBuilderCard(card) || isWaitingCard(card) || isAssumedQuestion(card)) continue;
    const key = inboxRowKey(
      card,
      work.get(card.id)?.taskId ?? card.targets[0]?.workstreamId ?? null,
    );
    const counted = card.routedBy !== RoutedBy.TriagePending;
    const matched = card.hit === 1;
    const same = byKey.get(key);
    if (same) {
      same.ids.push(card.id);
      same.counted ||= counted;
      same.hit ||= matched;
      continue;
    }
    const row: OpenRow = {
      key,
      sort: inboxRowSort(InboxListState.Open, { ...card, sentAt: null }),
      passId: readyPassOf(card),
      ids: [card.id],
      counted,
      hit: matched,
    };
    byKey.set(key, row);
    rows.push(row);
  }

  const kept = rows.filter((row) => row.hit);
  const total = kept.filter((row) => row.counted).length;

  let from = 0;
  let page = 1;
  let wanted = kept;
  if (q.card !== undefined) {
    const card = q.card;
    wanted = kept.filter((row) => row.ids.includes(card));
  } else if (q.after !== undefined) {
    const after = q.after;
    wanted = kept.filter((row) => compareRowSort(InboxListState.Open, row.sort, after) > 0);
  } else {
    page = Math.min(q.page ?? 1, Math.max(1, Math.ceil(kept.length / q.pageSize)));
    from = (page - 1) * q.pageSize;
  }
  const shown = wanted.slice(from, from + q.pageSize);
  const last = shown.at(-1);
  const next = last !== undefined && from + shown.length < wanted.length ? last.sort : null;

  const ids = shown.flatMap((row) => row.ids);
  const byId = new Map(
    toInboxItemDtos(
      db,
      ids.length === 0 ? [] : db.select().from(items).where(inArray(items.id, ids)).all(),
    ).map((item) => [item.id, item] as const),
  );
  const pageItems = ids.flatMap((id) => {
    const item = byId.get(id);
    return item === undefined ? [] : [item];
  });
  return {
    items: pageItems,
    total,
    page,
    pageSize: q.pageSize,
    rows: shown.map((row) => ({ key: row.key, sort: row.sort, passId: row.passId, ids: row.ids })),
    next,
  };
}
