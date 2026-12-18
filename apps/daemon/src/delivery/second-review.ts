import {
  ConflictError,
  isTerminal,
  latestPerTask,
  LEFT_OUT_NOTICE_KEY,
  sendsBack,
  WorkstreamFailure,
  WorkstreamState,
  type BatchId,
  type WorkstreamDto,
  type WorkstreamId,
} from '@10db/contracts';
import {
  deleteAppSetting,
  getAppSetting,
  getWorkstream,
  listWorkstreams,
  setAppSetting,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import type { StateStore } from '../events';
import type { Logger } from '../log';

// What reaches the builder spec §3, "Shipping work that failed review": a reviewer's rejection that used up its
// rounds is reviewed again, once the rest of the batch has settled and a later task may have fixed the finding.
// Ship Anyway is offered only when that second review rejects the work too. When it does, the batch does not wait
// for it: once the rest has settled it ships without the run (`leavesOutBySelf`), and the run's card says so.
//
// A run whose second review is due (`secondReviewDueFor`) raises no card in its failing write: it posts one task
// notice, and the card comes once the second review has rejected the work, or from `runSecondReviews` when the
// review cannot start (that card does not offer Ship Anyway).
//
// `runSecondReviews` runs from `daemon/start.ts` after the failing write. It records the
// request (`second_review.<id>` in `app_settings`) and calls `starter.retry(id, undefined, { reviewOnly: true })`:
// only the rejecting step runs again, with its send-back count kept, so a repeated rejection fails the run at once.
// The failed card then offers Ship Anyway (`batchCardFields(..., shipAnyway)`); until then it does not, and every
// ship the builder asks for (`Shipper.ship` from the Board's batch strip, `Shipper.shipAnyway` from the card)
// refuses with `shipAnywayRefusal`. The strip's button still shows (it reads only run states), so a click before
// the second review gets that refusal. A builder's own Retry of the run forgets the request.

const key = (id: WorkstreamId): string => `second_review.${id}`;

/** Whether 10db has already asked for the run's second review, which is the only one it ever asks for. */
export function secondReviewRequested(db: DbReader, id: WorkstreamId): boolean {
  const asked = getAppSetting(db, key(id));
  return asked !== undefined && asked !== false;
}

/**
 * Whether the second review ran and rejected the work again: a rejection recorded after the request was made.
 * A request that was refused or never ran leaves the first rejection as the newest, and a record written before
 * requests carried their time does not say, so neither counts.
 */
export function secondReviewRejected(db: DbReader, run: WorkstreamDto): boolean {
  const asked = getAppSetting(db, key(run.id));
  if (typeof asked !== 'string') return false;
  return run.steps.some((step) => sendsBack(step.result) && (step.result?.at ?? '') > asked);
}

/** Records, in the write that sends the run back to its review, that the second review was asked for. */
function requestSecondReview(ctx: WriteContext, id: WorkstreamId): void {
  setAppSetting(ctx, key(id), ctx.now);
}

/** Forgets the record: the builder's own Retry starts the run's rounds over, so a later rejection is a first one. */
export function forgetSecondReview(ctx: WriteContext, id: WorkstreamId): void {
  deleteAppSetting(ctx, key(id));
}

/** Whether a run failed because a reviewer rejected its work with no round left. */
function rejectedByReview(run: Pick<WorkstreamDto, 'state' | 'failureKind'>): boolean {
  return (
    run.state === WorkstreamState.Failed && run.failureKind === WorkstreamFailure.RejectedAtLimit
  );
}

/**
 * Whether Ship Anyway may be offered for the run: work that did not fail review always may; work a reviewer
 * rejected only once the second review has run and rejected it again.
 */
export function shipAnywayOffered(
  run: Pick<WorkstreamDto, 'state' | 'failureKind'>,
  secondReviewDone: boolean,
): boolean {
  return !rejectedByReview(run) || secondReviewDone;
}

/**
 * The runs of the batch whose second review is due: rejected by a reviewer, not yet reviewed again, and every
 * other task of the batch has settled (done, failed or cancelled), so whatever a later task fixed is on the branch.
 */
export function secondReviewsDue<
  R extends Pick<WorkstreamDto, 'id' | 'taskId' | 'state' | 'failureKind'>,
>(runs: readonly R[], requested: (id: WorkstreamId) => boolean): R[] {
  const members = latestPerTask(runs);
  if (!members.every((m) => isTerminal(m.state))) return [];
  return members.filter((m) => rejectedByReview(m) && !requested(m.id));
}

/**
 * Whether the run's second review is about to start: the run is in a batch whose second reviews are due and it
 * is one of them. Read in the failing write, after the run is stored as failed, to hold its card back.
 */
export function secondReviewDueFor(
  db: DbReader,
  run: Pick<WorkstreamDto, 'id'> & { readonly batchId: BatchId | null },
): boolean {
  if (run.batchId === null) return false;
  return secondReviewsDue(listWorkstreams(db, { batchId: run.batchId }), (id) =>
    secondReviewRequested(db, id),
  ).some((due) => due.id === run.id);
}

/** The refusal of a Ship Anyway that would ship work whose second review has not rejected it yet. */
export function shipAnywayRefusal(
  db: DbReader,
  batchId: BatchId,
  title: string,
): ConflictError | null {
  // A run Ship without it reverted is not in the branch to ship, so there is nothing left to review.
  const waiting = latestPerTask(listWorkstreams(db, { batchId })).filter(
    (m) =>
      m.notice?.key !== LEFT_OUT_NOTICE_KEY &&
      !shipAnywayOffered(m, secondReviewRequested(db, m.id)),
  );
  if (waiting.length === 0) return null;
  return new ConflictError(
    `Batch "${title}": ${waiting.map((m) => m.taskTitle).join(', ')} failed review, and 10db reviews it again before Ship anyway is offered`,
  );
}

/**
 * Sends each due run back to its review, once. The record is written first, so a retry that is refused is not
 * tried again. The run's card was held back for the review, so a review that cannot start raises it here.
 */
export function runSecondReviews(
  deps: {
    readonly state: StateStore;
    readonly retryForReview: (id: WorkstreamId) => void;
    /** Raises the failed card the failing write held back; it never offers Ship Anyway, as no review rejected the work again. */
    readonly raiseCard: (id: WorkstreamId) => void;
    readonly log: Logger;
  },
  batchId: BatchId,
): void {
  const due = secondReviewsDue(listWorkstreams(deps.state.db, { batchId }), (id) =>
    secondReviewRequested(deps.state.db, id),
  );
  for (const run of due) {
    if (getWorkstream(deps.state.db, run.id).state !== WorkstreamState.Failed) continue;
    deps.state.write((ctx) => {
      requestSecondReview(ctx, run.id);
    });
    try {
      deps.retryForReview(run.id);
    } catch (error) {
      deps.log.warn({ err: error, workstreamId: run.id }, 'could not start the second review');
      try {
        deps.raiseCard(run.id);
      } catch (raiseError) {
        deps.log.warn({ err: raiseError, workstreamId: run.id }, 'could not raise the failed card');
      }
    }
  }
}
