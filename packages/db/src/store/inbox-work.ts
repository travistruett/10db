import {
  BatchId,
  TaskId,
  WorkstreamId,
  type InboxItemId,
  type InboxTarget,
  type InboxWork,
} from '@10db/contracts';
import { inArray } from 'drizzle-orm';
import * as schema from '../schema';
import { z } from 'zod';
import type { Json } from '../json';
import type { DbReader } from './store';

/** What of a card names its work: the run it targets and the detail its writer keeps. */
export interface WorkSource {
  readonly id: InboxItemId;
  readonly targets: readonly InboxTarget[];
  readonly detail: Readonly<Record<string, Json>> | null;
}

/** The detail keys of a card about a run it does not target: the skipped-calls card's and the held card's. */
const RUN_DETAIL_KEYS = ['skippedRun', 'heldRun'] as const;

/** The run a card is about: the first it targets, else one its detail names. */
function runOf(card: WorkSource): WorkstreamId | undefined {
  if (card.targets[0] !== undefined) return card.targets[0].workstreamId;
  for (const key of RUN_DETAIL_KEYS) {
    const named = WorkstreamId.safeParse(card.detail?.[key]);
    if (named.success) return named.data;
  }
  return undefined;
}

/** The valid task ids of a detail's list; one malformed entry does not drop the rest. */
function taskIdsOf(detail: WorkSource['detail']): TaskId[] {
  const list = detail?.['taskIds'];
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry) => {
    const id = TaskId.safeParse(entry);
    return id.success ? [id.data] : [];
  });
}

/** Ids per read, so no read binds more variables than SQLite allows. */
const IDS_PER_READ = 500;

function inChunks<T, R>(ids: readonly T[], read: (chunk: T[]) => R[]): R[] {
  const rows: R[] = [];
  for (let from = 0; from < ids.length; from += IDS_PER_READ)
    rows.push(...read(ids.slice(from, from + IDS_PER_READ)));
  return rows;
}
const BatchIdOf = z.object({ batchId: BatchId.nullable() });

/** The batch a card's writer names: its own `batchId`, or one inside the stall or out-of-moves detail. */
function batchIdOf(detail: WorkSource['detail']): BatchId | null {
  const own = BatchId.safeParse(detail?.['batchId']);
  if (own.success) return own.data;
  return (
    BatchIdOf.safeParse(detail?.['stallCard']).data?.['batchId'] ??
    BatchIdOf.safeParse(detail?.['outOfMoves']).data?.['batchId'] ??
    null
  );
}

/**
 * The work each card is about, for many cards in three reads however many there are: the tasks their runs
 * belong to, the tasks and batches their details name. A card about a run names that run's task; any other
 * names `detail.taskIds` (the first, and how many more), else the batch in its detail. A card whose task
 * is gone, or that names nothing, has null.
 */
export function workOfCards(
  db: DbReader,
  cards: readonly WorkSource[],
): Map<InboxItemId, InboxWork> {
  const runIds = [...new Set(cards.flatMap((c) => runOf(c) ?? []))];
  const runs = new Map(
    inChunks(runIds, (chunk) =>
      db
        .select({ id: schema.workstreams.id, taskId: schema.workstreams.taskId })
        .from(schema.workstreams)
        .where(inArray(schema.workstreams.id, chunk))
        .all(),
    ).map((r) => [r.id, r.taskId] as const),
  );
  const named = cards.map((card) => {
    const ids = taskIdsOf(card.detail);
    const runId = runOf(card);
    const run = runId === undefined ? undefined : runs.get(runId);
    const taskId = run ?? ids[0];
    return {
      card,
      taskId,
      more: run === undefined && ids.length > 0 ? ids.length - 1 : 0,
      batchId: taskId === undefined ? batchIdOf(card.detail) : null,
    };
  });
  const taskIds = [...new Set(named.flatMap((n) => (n.taskId === undefined ? [] : [n.taskId])))];
  const batchIds = [...new Set(named.flatMap((n) => (n.batchId === null ? [] : [n.batchId])))];
  const tasks = new Map(
    inChunks(taskIds, (chunk) =>
      db
        .select({ id: schema.tasks.id, title: schema.tasks.title })
        .from(schema.tasks)
        .where(inArray(schema.tasks.id, chunk))
        .all(),
    ).map((t) => [t.id, t.title] as const),
  );
  const batches = new Map(
    inChunks(batchIds, (chunk) =>
      db
        .select({ id: schema.batches.id, title: schema.batches.title })
        .from(schema.batches)
        .where(inArray(schema.batches.id, chunk))
        .all(),
    ).map((b) => [b.id, b.title] as const),
  );
  const out = new Map<InboxItemId, InboxWork>();
  for (const { card, taskId, more, batchId } of named) {
    if (taskId !== undefined) {
      const title = tasks.get(taskId);
      if (title !== undefined) out.set(card.id, { taskId, title, more });
    } else if (batchId !== null) {
      const title = batches.get(batchId);
      if (title !== undefined) out.set(card.id, { taskId: null, title, more: 0 });
    }
  }
  return out;
}
