import { BatchState, WorkstreamState, type BatchDto, type InboxItemDto } from '@10db/contracts';
import { getBatch, openItemsForWorkstream, type Json, type WriteContext } from '@10db/db';
import { z } from 'zod';
import { rewordCard } from '../inbox';
import { BATCH_CARD_DETAIL, BatchCardChoice } from './batch-card';
import { leftOut, members } from './batch-members';

/** The detail key of a review-stopped run's card once its batch leaves the run out on its own. */
const LEFT_OUT_BY_REVIEW_DETAIL = 'leftOutByReview';

const LeftOutByReview = z.object({
  /** The revert that undid the run's commits, or null when none were on the branch. */
  revert: z.string().nullable(),
  /** The card's text before it spoke of the leave-out. */
  body: z.string(),
});

const shippingLead = (batch: BatchDto, revert: string | null): string =>
  `Batch "${batch.title}" is shipping without this run: ${revertLine(revert)}.\n\n`;

const revertLine = (revert: string | null): string =>
  revert === null
    ? 'it left no commits on the branch'
    : `its commits are reverted by ${revert.slice(0, 9)}`;

/**
 * The failed card of a run its review stopped, while its batch ships without it: Ship anyway and Ship without
 * it go, since the batch no longer waits for either; every other answer stays, so a batch that fails after
 * this still lets the builder Retry.
 */
export function leaveOutByReviewCard(
  write: WriteContext,
  item: InboxItemDto,
  batch: BatchDto,
  revert: string | null,
): void {
  const detail: Record<string, Json> = {
    ...item.detail,
    [LEFT_OUT_BY_REVIEW_DETAIL]: { revert, body: item.body },
  };
  rewordCard(write, item.id, `${shippingLead(batch, revert)}${item.body}`, {
    options: item.options.filter(
      (o) => o.label !== BatchCardChoice.ShipAnyway && o.label !== BatchCardChoice.ShipWithout,
    ),
    detail,
  });
}

/**
 * Once the batch has shipped, its review-stopped runs' cards say it shipped without them and lose Retry, which
 * a run of a shipped batch refuses: the task is started again from its drawer into a new batch.
 */
export function settleLeftOutByReviewCards(write: WriteContext, batchId: BatchDto['id']): void {
  const batch = getBatch(write.tx, batchId);
  if (batch.state !== BatchState.Shipped) return;
  for (const run of members(write.tx, batchId)) {
    if (run.state !== WorkstreamState.Failed || !leftOut(run)) continue;
    for (const item of openItemsForWorkstream(write.tx, run.id)) {
      const held = LeftOutByReview.safeParse(item.detail?.[LEFT_OUT_BY_REVIEW_DETAIL]);
      if (!held.success || item.detail?.[BATCH_CARD_DETAIL] === undefined) continue;
      const rest = Object.fromEntries(
        Object.entries(item.detail).filter(([key]) => key !== LEFT_OUT_BY_REVIEW_DETAIL),
      );
      // What was listed on the card since the leave-out stays.
      const lead = shippingLead(batch, held.data.revert);
      const body = item.body.startsWith(lead) ? item.body.slice(lead.length) : held.data.body;
      rewordCard(
        write,
        item.id,
        `Batch "${batch.title}" shipped without this run: ${revertLine(held.data.revert)}. Start the task again from its drawer to run it in a new batch.\n\n${body}`,
        { options: item.options.filter((o) => o.label !== BatchCardChoice.Retry), detail: rest },
      );
    }
  }
}
