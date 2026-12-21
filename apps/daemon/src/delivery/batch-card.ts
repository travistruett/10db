import {
  BatchId,
  WorkstreamId,
  type InboxAnswer,
  type InboxItemDto,
  type InboxOption,
} from '@10db/contracts';
import type { Json } from '@10db/db';
import { z } from 'zod';
import type { Shipper } from './ship';

/** The `detail` key of a failed batch member's card. */
export const BATCH_CARD_DETAIL = 'batchCard';

export const BatchCardChoice = {
  Retry: 'Retry',
  ShipAnyway: 'Ship anyway',
  ShipWithout: 'Ship without it',
  Later: 'Later',
} as const;
export type BatchCardChoice = (typeof BatchCardChoice)[keyof typeof BatchCardChoice];

/**
 * `revert` is the revert commit an earlier Ship without it left on the branch, if it did, and `covers`
 * the runs whose commits are undone there. `workstreamId` is only the run this card answers for: it
 * may be a run the revert does not cover. The batch's other paths (Retry, a Ship without it answered
 * on another card) read both from the batch's open left-out card (`keptRevertOf`).
 */
export const BatchCardDetail = z.object({
  batchId: BatchId,
  workstreamId: WorkstreamId,
  revert: z.string().optional(),
  covers: z.array(WorkstreamId).optional(),
});

/** A revert commit Ship without it left on the branch without writing notices, and what it covers. */
export interface KeptRevert {
  readonly revert: string;
  /** The runs whose commits are undone on the branch. Set by the answers that made a revert. */
  readonly covers: readonly WorkstreamId[];
}

const OPTIONS: readonly InboxOption[] = [
  {
    label: BatchCardChoice.Retry,
    // The card is not rewritten when the task's placement changes, and `BatchStarter.retry` refuses
    // a task that moved, so the offer says so itself.
    description:
      'Runs this task again with the rest of the work. 10db refuses if the task has since been moved elsewhere.',
  },
  {
    label: BatchCardChoice.ShipAnyway,
    description:
      "Puts this task's commits in the pull request anyway, once the rest is done or cancelled.",
  },
  {
    label: BatchCardChoice.ShipWithout,
    description:
      "Reverts every failed task's commits, then ships the finished tasks. At least one task must be finished.",
  },
  {
    label: BatchCardChoice.Later,
    description:
      'Closes this card. The task stays failed on the Board, where you can try it again.',
  },
];

/**
 * The options of a card whose Ship without it left its revert on the branch. No Retry: the card asks
 * how to finish that answer. A session retried from the task's drawer is told of the revert, so the
 * card could offer Retry again.
 */
const REVERTED_OPTIONS: readonly InboxOption[] = [
  {
    label: BatchCardChoice.ShipAnyway,
    description:
      "Ships the branch as it stands. This task's work stays reverted, and nothing says why.",
  },
  {
    label: BatchCardChoice.ShipWithout,
    description:
      'Keeps the revert, says in the pull request that the work was left out, then ships the rest.',
  },
  {
    label: BatchCardChoice.Later,
    description:
      'Closes this card. The work stays open with the revert on the branch, and the task stays failed on the Board.',
  },
];

/**
 * The failed-workstream card's options and detail when the workstream runs in a batch (spec §4).
 * `revert` is the revert commit an earlier Ship without it left on the branch: the answer reads what
 * it undid from the branch, and needs this only so the cards it raises keep saying the revert is
 * there. `covers` is the runs it undid.
 */
export function batchCardFields(
  row: { readonly id: WorkstreamId; readonly batchId: BatchId | null },
  revert?: string | null,
  covers?: readonly WorkstreamId[],
  /**
   * Whether Ship anyway is offered. Work a reviewer rejected is not offered it until 10db's second review has
   * rejected it too (`shipAnywayOffered`), so the card says only what the builder can do meanwhile.
   */
  shipAnyway = true,
  /** The run never sent a prompt: there is no work to ship, so the ship answers are left out. */
  neverStarted = false,
): { options: InboxOption[]; detail: Record<string, Json> } | null {
  if (row.batchId === null) return null;
  const card = { batchId: row.batchId, workstreamId: row.id };
  const offered = revert ? REVERTED_OPTIONS : OPTIONS;
  return {
    options: offered.filter((o) =>
      neverStarted
        ? o.label === BatchCardChoice.Retry || o.label === BatchCardChoice.Later
        : shipAnyway || o.label !== BatchCardChoice.ShipAnyway,
    ),
    detail: {
      [BATCH_CARD_DETAIL]: revert
        ? { ...card, revert, ...(covers ? { covers: [...covers] } : {}) }
        : card,
    },
  };
}

/** The `detail` key of a failed card for a run in no batch: the run its Retry queues again. */
const LONE_RUN_CARD_DETAIL = 'loneRunCard';
const LoneRunCardDetail = z.object({ workstreamId: WorkstreamId });

/** The options and detail of a failed run in no batch: it has no work to ship or leave out. */
export function loneRunCardFields(id: WorkstreamId): {
  options: InboxOption[];
  detail: Record<string, Json>;
} {
  return {
    options: [
      { label: BatchCardChoice.Retry, description: 'Runs this task again.' },
      {
        label: BatchCardChoice.Later,
        description:
          'Closes this card. The task stays failed on the Board, where you can try it again.',
      },
    ],
    detail: { [LONE_RUN_CARD_DETAIL]: { workstreamId: id } },
  };
}

/**
 * Acts on a batch card's answer, or a lone run's Retry, before the inbox records it. A refusal (Ship anyway while work is
 * unfinished, in an open or a failed batch, or Retry in a batch that shipped) throws, so the card
 * stays open and the builder sees why. Ship anyway never reopens a failed batch: the option
 * promises a ship, and reopening is the strip's Retry. Ship anyway puts the failed task's commits
 * in the pull request; Ship without it reverts them, and those of every other failed task of the
 * batch, first, and refuses on the same grounds (`Shipper.shipWithout`). A card whose revert stopped
 * (`leftOutCards`) carries this card's detail and choices, so the builder answers it the same way.
 */
export function createBatchCardAnswers(deps: {
  /**
   * Retries the workstream, for the session the retry sends the work to: `note` is the builder's own words,
   * `context` what the card's try-again note held that they did not write.
   */
  readonly retry: (id: WorkstreamId, note?: string, context?: string) => void;
  readonly shipper: Pick<Shipper, 'shipAnyway' | 'shipWithout'>;
}): (item: InboxItemDto, answer: InboxAnswer, context?: string) => void {
  const retry = (id: WorkstreamId, answer: InboxAnswer, context?: string): void => {
    const note = answer.note?.trim();
    deps.retry(id, note === '' ? undefined : note, context);
  };
  return (item, answer, context) => {
    // The detail is JSON read back from the database: a boundary, so parse it.
    const lone = LoneRunCardDetail.safeParse(item.detail?.[LONE_RUN_CARD_DETAIL]);
    if (lone.success && answer.choice === BatchCardChoice.Retry)
      retry(lone.data.workstreamId, answer, context);
    const card = BatchCardDetail.safeParse(item.detail?.[BATCH_CARD_DETAIL]);
    if (!card.success) return;
    if (answer.choice === BatchCardChoice.Retry) retry(card.data.workstreamId, answer, context);
    else if (answer.choice === BatchCardChoice.ShipAnyway)
      deps.shipper.shipAnyway(card.data.batchId);
    else if (answer.choice === BatchCardChoice.ShipWithout)
      deps.shipper.shipWithout(
        card.data.batchId,
        card.data.workstreamId,
        card.data.revert === undefined
          ? undefined
          : { revert: card.data.revert, covers: card.data.covers ?? [] },
      );
    // Later, or a label the inbox's own option check refuses next: nothing to do.
  };
}
