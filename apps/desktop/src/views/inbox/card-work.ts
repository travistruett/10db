import { TaskId, type InboxItemDto } from '@10db/contracts';
import { z } from 'zod';
import { useBatches, useTask, useWorkstream } from '../../daemon/queries';

/** The task or work a card is about, for its source line and its row. */
export interface CardWork {
  /** The task the title opens, when the card names one; null for a batch of tasks. */
  readonly taskId: TaskId | null;
  /** The task's title, or a batch's, which already says "and 2 more"; null while unknown. */
  readonly title: string | null;
}

const TaskIds = z.array(TaskId).min(1);
/** Where a card's writer keeps the batch it is about when it has no `batchId` of its own. */
const NestedBatch = z.object({ batchId: z.string().nullable() });

/**
 * What a card is about. A card a run raised names that run's task; any other names `detail.taskIds` (the
 * first, and how many more), else the batch in `detail.batchId`. A card that names none gives nulls.
 */
export function useCardWork(
  item: Pick<InboxItemDto, 'targets' | 'detail' | 'projectId'>,
): CardWork {
  const run = useWorkstream(item.targets[0]?.workstreamId);
  // The detail is JSON read back from the daemon: a boundary, so parse it.
  const ids = TaskIds.safeParse(item.detail?.['taskIds']);
  const batchId =
    item.detail?.['batchId'] ??
    NestedBatch.safeParse(item.detail?.['stallCard']).data?.batchId ??
    NestedBatch.safeParse(item.detail?.['outOfMoves']).data?.batchId ??
    undefined;
  const taskId = run.data?.taskId ?? (ids.success ? (ids.data[0] ?? null) : null);
  const task = useTask(taskId);
  const batches = useBatches(batchId === undefined || taskId !== null ? null : item.projectId);
  if (taskId !== null) {
    const more = ids.success && run.data === undefined ? ids.data.length - 1 : 0;
    const title = task.data?.title ?? null;
    return {
      taskId,
      title: title === null || more <= 0 ? title : `${title} and ${String(more)} more`,
    };
  }
  const batch = batches.data?.find((b) => b.id === batchId);
  return { taskId: null, title: batch?.title ?? null };
}
