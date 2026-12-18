import {
  CiStopped,
  UNFINISHED_BATCH_STATES,
  type BatchDto,
  type RequiredChecksDto,
} from '@10db/contracts';

/** The most CI fixes made for one pull request; the next failure stops instead. */
export const maxCiFixes = 2;

/** What to do about a pull request whose required checks fail. */
type CiFailureAction =
  | { readonly kind: 'wait' }
  | { readonly kind: 'fix' }
  /**
   * A fix changed nothing and the failure may be a stale merge of the base: bring the base into the
   * branch, so GitHub tests a fresh merge, if the branch lacks it (the caller reads that).
   */
  | { readonly kind: 'bring_base' }
  | {
      readonly kind: 'stop';
      readonly reason: CiStopped;
      /** The base was brought in and the checks still fail on the result. */
      readonly baseBrought?: true;
    };

/**
 * Decides, from stored rows alone, what happens when the root batch's pull request is open with
 * failing required checks on `head`: `fixes` are the fix batches made for the root, in any state, and
 * `baseBroughtFrom` the head 10db asked the base to be brought into (null when it never did). It is
 * the one place that says when a fix starts.
 *
 * - Nothing to fix yet (the checks do not fail, or GitHub gave no head): wait.
 * - A stop the root already holds stays: a refused fix cut deleted the batch that guards the head.
 * - A fix still running: wait, whatever head it fixes.
 * - A head other than the one the base was brought into still fails: that merge is what ran, so stop.
 * - Only fixes made after `ignoreFixesBefore` count from here (all of them when it is null): the
 *   builder spent more attempts then.
 * - A counted fix for this head: it changed nothing or did not fix it. Its failure may be the base's,
 *   fixed since, so the base is brought in once; after that, stop.
 * - The limit of counted fixes: stop.
 * - No failing check is an Actions job: there is no log to read, so stop.
 */
export function ciFailureAction(
  root: BatchDto,
  required: RequiredChecksDto,
  fixes: readonly BatchDto[],
  head: string | null,
  ignoreFixesBefore: string | null,
  baseBroughtFrom: string | null = null,
): CiFailureAction {
  if (required.state !== 'failing' || head === null) return { kind: 'wait' };
  if (root.ciStopped !== null) return { kind: 'stop', reason: root.ciStopped };
  if (fixes.some((fix) => UNFINISHED_BATCH_STATES.includes(fix.state))) return { kind: 'wait' };
  if (baseBroughtFrom !== null && head !== baseBroughtFrom)
    return { kind: 'stop', reason: CiStopped.NoChange, baseBrought: true };
  const counted =
    ignoreFixesBefore === null
      ? fixes
      : fixes.filter((fix) => Date.parse(fix.createdAt) > Date.parse(ignoreFixesBefore));
  if (counted.some((fix) => fix.ciFixHead === head))
    return baseBroughtFrom === null
      ? { kind: 'bring_base' }
      : { kind: 'stop', reason: CiStopped.NoChange };
  if (counted.length >= maxCiFixes) return { kind: 'stop', reason: CiStopped.Limit };
  if (!required.failing.some((job) => job.jobId !== null))
    return { kind: 'stop', reason: CiStopped.NoLog };
  return { kind: 'fix' };
}
