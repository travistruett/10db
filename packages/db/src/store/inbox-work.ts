import {
  BatchId,
  TaskId,
  type InboxItemId,
  type InboxTarget,
  type InboxWork,
} from '@10db/contracts';
import { inArray } from 'drizzle-orm';
import { z } from 'zod';
import * as schema from '../schema';
import type { Json } from '../json';
import type { DbReader } from './store';

/** What of a card names its work: the run it targets and the detail its writer keeps. */
export interface WorkSource {
  readonly id: InboxItemId;
  readonly targets: readonly InboxTarget[];
  readonly detail: Readonly<Record<string, Json>> | null;
}

const TaskIds = z.array(TaskId).min(1);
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
  const runIds = [
    ...new Set(cards.flatMap((c) => (c.targets[0] ? [c.targets[0].workstreamId] : []))),
  ];
  const runs = new Map(
    (runIds.length === 0
      ? []
      : db
          .select({ id: schema.workstreams.id, taskId: schema.workstreams.taskId })
          .from(schema.workstreams)
          .where(inArray(schema.workstreams.id, runIds))
          .all()
    ).map((r) => [r.id, r.taskId] as const),
  );
  const named = cards.map((card) => {
    const ids = TaskIds.safeParse(card.detail?.['taskIds']);
    const run = card.targets[0] === undefined ? undefined : runs.get(card.targets[0].workstreamId);
    const taskId = run ?? (ids.success ? ids.data[0] : undefined);
    return {
      card,
      taskId,
      more: run === undefined && ids.success ? ids.data.length - 1 : 0,
      batchId: taskId === undefined ? batchIdOf(card.detail) : null,
    };
  });
  const taskIds = [...new Set(named.flatMap((n) => (n.taskId === undefined ? [] : [n.taskId])))];
  const batchIds = [...new Set(named.flatMap((n) => (n.batchId === null ? [] : [n.batchId])))];
  const tasks = new Map(
    (taskIds.length === 0
      ? []
      : db
          .select({ id: schema.tasks.id, title: schema.tasks.title })
          .from(schema.tasks)
          .where(inArray(schema.tasks.id, taskIds))
          .all()
    ).map((t) => [t.id, t.title] as const),
  );
  const batches = new Map(
    (batchIds.length === 0
      ? []
      : db
          .select({ id: schema.batches.id, title: schema.batches.title })
          .from(schema.batches)
          .where(inArray(schema.batches.id, batchIds))
          .all()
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
