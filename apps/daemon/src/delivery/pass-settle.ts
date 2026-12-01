import {
  Delivery,
  EventType,
  PassId,
  PassState,
  PullRequestState,
  type InboxAnswer,
  type InboxItemDto,
} from '@10db/contracts';
import {
  findPass,
  getPass,
  getPassProgress,
  getPassPullRequest,
  getProject,
  listPassesIn,
  settlePass,
} from '@10db/db';
import type { EventBus } from '../events';
import {
  followLocalRecord,
  followStackedMerge,
  localStackedAbove,
  offerRetarget,
  passMoveKey,
  retargetAnswered,
  retargetStackedPass,
  stackedAbove,
} from './pass-stack';
import { withdraw, type DeliveryContext } from './context';
import { jobKey, JobQueue } from './jobs';
import { carryOverDue } from './pass-follow-on';
import { setReviewLeft } from './review-left';

// Workbench spec §5.3, §6.3, call 29: a pass closed on a pull request project is CLOSED and moves nothing
// in Your folder; it is SETTLED once its pull request merges. Stacking stands: a pass stacked on a
// closed one retargets its pull request when the lower one merges, and offers Retarget when it closes
// unmerged.

/**
 * A closed pass after a read of its pull request: merged, it settles; a pass stacked on it follows the
 * merge first (its pull request is based on the base, the base comes into its branch), and one whose
 * pull request closed unmerged gets the Retarget offer.
 */
export async function settleClosedPass(
  ctx: DeliveryContext,
  passId: PassId,
  signal: AbortSignal,
): Promise<void> {
  const db = ctx.state.db;
  const pass = getPass(db, passId);
  // A local project's pass settled at its close: only a pass stacked on it follows its record.
  if (
    pass.state === PassState.Settled &&
    getProject(db, pass.projectId).delivery !== Delivery.PullRequest
  ) {
    await followLocalRecord(ctx, pass, signal);
    return;
  }
  if (pass.state !== PassState.Closed) return;
  // A Move card an earlier build raised asks for nothing any more.
  withdraw(ctx.state, ctx.inbox, pass.projectId, [passMoveKey(pass.id)]);
  const pr = getPassPullRequest(db, passId);
  const above = stackedAbove(db, pass);
  if (above !== undefined) {
    if (pr?.state === PullRequestState.Merged) await followStackedMerge(ctx, pass, above, signal);
    else if (pr?.state === PullRequestState.Closed) await offerRetarget(ctx, pass, above, signal);
    return;
  }
  if (pr?.state !== PullRequestState.Merged) return;
  // A merged pass whose pages are yet to carry over settles when its follow-on follows the merge.
  if (carryOverDue(db, pass.id)) return;
  ctx.state.write((w) => settlePass(w, pass.id, 'merged'));
  ctx.logger.info({ passId: pass.id }, 'pass settled');
}

/** Runs `step` for the pass in its project's delivery queue, so it never races a sign-off or a close. */
export function queuePassSettle(
  ctx: DeliveryContext,
  passId: PassId,
  step: (ctx: DeliveryContext, passId: PassId, signal: AbortSignal) => Promise<void>,
): void {
  const pass = findPass(ctx.state.db, passId);
  if (pass === undefined) return;
  ctx.jobs.run(
    jobKey({ projectId: pass.projectId, worktreePath: null }, JobQueue.Ship),
    async (signal) => {
      if (signal.aborted) return;
      try {
        await step(ctx, passId, signal);
      } catch (error) {
        ctx.logger.warn(
          { passId, err: error instanceof Error ? error.message : String(error) },
          'closed pass not settled',
        );
      }
    },
  );
}

/**
 * Follows a pass's close and Abandon: a pass that closes is looked at at once, and when a pass stacked
 * on a closed one is abandoned, the closed one is looked at again. A pass that has settled or been
 * abandoned is reviewed no more: what its reviews left unread goes.
 */
export function subscribePassSettles(bus: EventBus, ctx: DeliveryContext): () => void {
  return bus.subscribe((event) => {
    if (event.type !== EventType.PassClosed && event.type !== EventType.PassChanged) return;
    const id = PassId.safeParse(event.entityId);
    if (!id.success) return;
    const ended = event.data['state'];
    if (
      event.type === EventType.PassChanged &&
      (ended === PassState.Settled || ended === PassState.Abandoned)
    )
      ctx.state.write((w) => {
        setReviewLeft(w, id.data, null);
      });
    const pass = findPass(ctx.state.db, id.data);
    if (event.type === EventType.PassClosed) {
      if (pass?.state === PassState.Closed) queuePassSettle(ctx, pass.id, settleClosedPass);
      return;
    }
    // A pass that just stacked on a closed one: that one's Move card waits while it is open, and
    // a merge of its pull request read before the stacking is followed now.
    const on = PassId.safeParse(event.data['stackedOn']);
    if (pass !== undefined && on.success) {
      withdraw(ctx.state, ctx.inbox, pass.projectId, [passMoveKey(on.data)]);
      if (getPassPullRequest(ctx.state.db, on.data)?.state === PullRequestState.Merged)
        queuePassSettle(ctx, on.data, settleClosedPass);
    }
    if (pass?.state !== PassState.Abandoned || event.data['state'] !== PassState.Abandoned) return;
    // The pass above is gone: the closed one below settles by its own pull request alone.
    const below = getPassProgress(ctx.state.db, pass.id).stackedOn;
    if (below !== null) queuePassSettle(ctx, below, settleClosedPass);
  });
}

/**
 * At start-up: each closed pass is looked at again and its merge followed; and
 * each settled pass of a `local` project whose record merged or closed under a pass stacked on it,
 * so a retarget a stop cut short is made.
 */
export function resumePassSettles(ctx: DeliveryContext): void {
  const db = ctx.state.db;
  for (const pass of listPassesIn(db, PassState.Closed))
    queuePassSettle(ctx, pass.id, settleClosedPass);
  for (const pass of listPassesIn(db, PassState.Settled)) {
    if (getProject(db, pass.projectId).delivery === Delivery.PullRequest) continue;
    const record = getPassPullRequest(db, pass.id)?.state;
    if (record !== PullRequestState.Merged && record !== PullRequestState.Closed) continue;
    if (localStackedAbove(db, pass) !== undefined) queuePassSettle(ctx, pass.id, settleClosedPass);
  }
}

/** Acts on an answer to a stacked pass's Retarget card, in its project's delivery queue; other cards pass by. */
export function answerPassRetargetCard(
  ctx: DeliveryContext,
  item: InboxItemDto,
  answer: InboxAnswer,
): void {
  const retargeted = retargetAnswered(item, answer);
  if (retargeted !== null) queuePassSettle(ctx, retargeted, retargetStackedPass);
}
