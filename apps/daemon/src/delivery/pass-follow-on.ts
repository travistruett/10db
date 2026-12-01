import { PassState, type PassCloseRequest, type PassId } from '@10db/contracts';
import {
  findOpenByFoldKey,
  getPass,
  getPassProgress,
  hasAnsweredByFoldKey,
  hasNoticeKey,
  type DbReader,
} from '@10db/db';

/**
 * The token of a close plan 10db wrote for a merged pull request. A builder's plan carries the
 * preview's token, which never takes this value, so the plan itself says how the close runs, also
 * across a restart.
 */
export const mergedClosePlanToken = 'merged-while-open';

/** Whether `plan` is the close of a pass whose pull request merged while it was open. */
export function isMergedClose(plan: PassCloseRequest): boolean {
  return plan.token === mergedClosePlanToken;
}

/** The key of a merged pass's one follow-on notice, which also marks its carry-over done. */
export const followOnKey = (passId: PassId): string => `pass-follow-on:${passId}`;

/**
 * Whether the closed pass came from a merge and has not yet carried its pages over. Such a pass
 * settles when its follow-on, stacked on it, follows the merge; settling it earlier would leave the
 * follow-on nothing to stack on, and the pages signed off after the last push with no base.
 */
export function carryOverDue(db: DbReader, passId: PassId): boolean {
  const pass = getPass(db, passId);
  if (pass.state !== PassState.Closed && pass.state !== PassState.Settled) return false;
  const plan = getPassProgress(db, passId).closePlan;
  if (plan === null || !isMergedClose(plan)) return false;
  const key = followOnKey(passId);
  // The card checks stay for a card an earlier build raised: it marked the carry-over done too.
  return (
    !hasNoticeKey(db, pass.projectId, key) &&
    findOpenByFoldKey(db, pass.projectId, key) === undefined &&
    !hasAnsweredByFoldKey(db, pass.projectId, key)
  );
}
