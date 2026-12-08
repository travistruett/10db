import { BatchState, WorkstreamState, type BatchId } from '@10db/contracts';
import { getBatch, listWorkstreamPlaces, type DbReader } from '@10db/db';

const RUNNING: readonly WorkstreamState[] = [
  WorkstreamState.Starting,
  WorkstreamState.Running,
  WorkstreamState.Verifying,
];

/**
 * Whether a lane, a gate or a ship check of the batch runs in its copy, so its app is not stopped from under it:
 * a run in a lane, the batch cutting its copy, or the batch shipping (its gate and checks).
 */
export function batchBusy(db: DbReader, batchId: BatchId): boolean {
  const batch = getBatch(db, batchId);
  if (batch.state === BatchState.Cutting || batch.state === BatchState.Shipping) return true;
  return listWorkstreamPlaces(db, { batchId, states: RUNNING }).length > 0;
}
