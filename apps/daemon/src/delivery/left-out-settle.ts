import {
  BatchState,
  endedOnBranch,
  WorkstreamState,
  type BatchDto,
  type WorkstreamDto,
} from '@10db/contracts';
import {
  findOpenByFoldKey,
  getWorkstream,
  updateInboxItem,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import { withdrawCard } from '../inbox';
import { BATCH_CARD_DETAIL, BatchCardDetail, type KeptRevert } from './batch-card';
import { leftOut, members } from './batch-members';
import { raiseIn, withdrawIn } from './context';
import {
  LEFT_OUT_KEPT_DETAIL,
  LeftOutKept,
  leftOutCards,
  leftOutFoldKey,
  shipFailureFoldKey,
} from './cards';

/**
 * The revert commit a stopped Ship without it left on the batch's branch without writing its notices:
 * the batch's open left-out card holds it, because the write that would have recorded it failed. The
 * runs whose commits it covers come with it. Null when no such card is open, or when it names no
 * revert (a card of a stop before any revert).
 */
export function keptRevertOf(
  db: DbReader,
  batch: Pick<BatchDto, 'id' | 'projectId'>,
): KeptRevert | null {
  const open = findOpenByFoldKey(db, batch.projectId, leftOutFoldKey(batch.id));
  if (open === undefined) return null;
  // The detail is JSON read back from the database: a boundary, so parse it.
  const card = BatchCardDetail.safeParse(open.detail?.[BATCH_CARD_DETAIL]);
  if (card.success && card.data.revert !== undefined)
    return { revert: card.data.revert, covers: card.data.covers ?? [] };
  const kept = LeftOutKept.safeParse(open.detail?.[LEFT_OUT_KEPT_DETAIL]);
  return kept.success ? { revert: kept.data.revert, covers: kept.data.covers } : null;
}

/**
 * Keeps the batch's open left-out card about a run that is still failed, after a Retry queued one of
 * its runs again. The card's answers act on the run its detail names. While that run is still failed,
 * or held on its branch, the card stays as it is; otherwise it answers for another run of the batch
 * that is, and with none there is nothing left to leave out, so it is withdrawn. A card that holds a
 * revert is never touched: it is the only record of that revert (`keptRevertOf`).
 */
export function settleRetriedLeftOutCard(
  write: WriteContext,
  batch: Pick<BatchDto, 'id' | 'projectId'>,
): void {
  const open = findOpenByFoldKey(write.tx, batch.projectId, leftOutFoldKey(batch.id));
  if (open === undefined) return;
  // The detail is JSON read back from the database: a boundary, so parse it. A card with no answers
  // has no `batchCard`, and there is no decision to retire.
  const card = BatchCardDetail.safeParse(open.detail?.[BATCH_CARD_DETAIL]);
  if (!card.success || card.data.revert !== undefined) return;
  if (stillStopped(getWorkstream(write.tx, card.data.workstreamId))) return;
  const next = members(write.tx, batch.id).find((m) => stillStopped(m) && !leftOut(m));
  if (next === undefined) withdrawCard(write, open.id);
  else
    updateInboxItem(write, open.id, {
      // A card with no revert names only its batch and run.
      detail: { ...open.detail, [BATCH_CARD_DETAIL]: { batchId: batch.id, workstreamId: next.id } },
    });
}

/** Whether the run is one Ship without it can still be answered on: failed, or held on its branch. */
export function stillStopped(run: WorkstreamDto): boolean {
  return run.state === WorkstreamState.Failed || endedOnBranch(run);
}

/**
 * Brings the batch's open left-out card in line with the batch's state after it moved, inside the
 * caller's write. A left-out card is raised for the state the batch was in then and nothing updates
 * it, so each move that changes what the builder can do about it comes here:
 * - abandoned: nothing will ship and Ship without it is refused, so every left-out card goes, and so
 *   does the ship-failure card, which only a ship would close;
 * - open or failed: a revert-kept card that waited on a ship (it offered no answer) now offers
 *   Ship without it, as one raised in that state does. Other cards already offer it.
 * A dismissed card stays dismissed.
 */
export function settleLeftOutCards(write: WriteContext, batch: BatchDto): void {
  if (batch.state === BatchState.Abandoned) {
    withdrawIn(write, batch.projectId, [leftOutFoldKey(batch.id), shipFailureFoldKey(batch.id)]);
    return;
  }
  if (batch.state !== BatchState.Open && batch.state !== BatchState.Failed) return;
  const open = findOpenByFoldKey(write.tx, batch.projectId, leftOutFoldKey(batch.id));
  if (open === undefined) return;
  // The detail is JSON read back from the database: a boundary, so parse it.
  const kept = LeftOutKept.safeParse(open.detail?.[LEFT_OUT_KEPT_DETAIL]);
  if (!kept.success) return;
  const { revert, why, ...attempt } = kept.data;
  raiseIn(
    write,
    batch.projectId,
    leftOutCards.revertKept(batch, attempt, revert, why, batch.state),
  );
}
