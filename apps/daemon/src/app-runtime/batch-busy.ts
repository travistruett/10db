import { BatchState, type BatchId, type WorkstreamId, LANE_STATES } from '@10db/contracts';
import {
  getBatch,
  isMergeWaiting,
  listBatchIds,
  listWorkstreamPlaces,
  type DbReader,
} from '@10db/db';

/**
 * Whether a lane, a gate or a ship check of the batch runs in its copy, so its app is not stopped from under it:
 * a run in a lane, the batch cutting its copy, or the batch shipping (its gate and checks). A batch held
 * for a merge is not being cut.
 */
export function batchBusy(db: DbReader, batchId: BatchId): boolean {
  const batch = getBatch(db, batchId);
  if (batch.state === BatchState.Shipping) return true;
  if (batch.state === BatchState.Cutting && !isMergeWaiting(db, batchId)) return true;
  return listWorkstreamPlaces(db, { batchId, states: LANE_STATES }).length > 0;
}

/** How many lanes run and batches cut or ship besides `forRun`: each keeps part of the Mac for itself. */
export function busyLaneCount(db: DbReader, forRun: WorkstreamId | null): number {
  const lanes = listWorkstreamPlaces(db, { states: LANE_STATES }).filter(
    (place) => place.id !== forRun,
  ).length;
  const batches = listBatchIds(db, [BatchState.Cutting, BatchState.Shipping]);
  return lanes + batches.filter((id) => !isMergeWaiting(db, id)).length;
}
