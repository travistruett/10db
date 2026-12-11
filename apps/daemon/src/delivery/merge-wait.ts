import { EventType, isTerminal, type BatchId, type TaskId } from '@10db/contracts';
import {
  dependencyWaits,
  listWorkstreamPlaces,
  type DbReader,
  type DependencyWait,
} from '@10db/db';
import type { EventBus } from '../events';
import type { BatchStarter } from './start';

/**
 * What a batch's live tasks wait for outside it, each prerequisite once. A dependency the batch itself
 * runs is left out: it can't finish before the batch is cut.
 */
export function mergeBlockers(db: DbReader, batchId: BatchId): DependencyWait[] {
  const runs = listWorkstreamPlaces(db, { batchId });
  const own = new Set(runs.map((run) => run.taskId));
  const blockers = new Map<TaskId, DependencyWait>();
  for (const run of runs) {
    if (isTerminal(run.state)) continue;
    for (const wait of dependencyWaits(db, run.taskId))
      if (!own.has(wait.taskId)) blockers.set(wait.taskId, wait);
  }
  return [...blockers.values()];
}

/**
 * Whether a new batch is held uncut: it waits only for finished work that is still on its way to the
 * base. A prerequisite that will never get there is not waited for, so the cut refuses it with a card.
 */
export function startsWaiting(db: DbReader, batchId: BatchId): boolean {
  const blockers = mergeBlockers(db, batchId);
  return blockers.length > 0 && blockers.every((wait) => wait.merge !== null);
}

/**
 * Cuts a held batch once nothing it waits for is left, and removes one whose tasks were all cancelled.
 * Looked at on every batch, run and task change, which is when a pull request is read as merged, a
 * waiting run is cancelled or a dependency is dropped; startup runs the same check after recovery.
 */
export function subscribeMergeWaits(bus: EventBus, starter: BatchStarter): () => void {
  let advancing = false;
  return bus.subscribe((event) => {
    if (
      event.type !== EventType.BatchUpdated &&
      event.type !== EventType.WorkstreamChanged &&
      event.type !== EventType.TaskChanged
    )
      return;
    // Releasing a batch writes it, which is a batch change: the check it triggers has nothing left to do.
    if (advancing) return;
    advancing = true;
    try {
      starter.advanceMergeWaits();
    } finally {
      advancing = false;
    }
  });
}
