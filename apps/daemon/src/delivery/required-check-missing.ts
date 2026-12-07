import { PullRequestChecks, type BatchDto } from '@10db/contracts';
import { PrMergeable, PrState, type PullRequestStatus, type RequiredChecks } from '../github';

/**
 * How long an open pull request's head may sit with every check finished while GitHub still holds it
 * for a required one before 10db reads its base's rules: workflows that queue late have registered
 * their checks well before this.
 */
export const UNREPORTED_CHECK_MS = 15 * 60_000;

/**
 * Where a pull request stands against a required check that never reports. `stuck`: GitHub holds the
 * open pull request for a check (BLOCKED, the review not what it waits for) though every check on its
 * head has finished and none it lists as required is failing, running or cancelled, so nothing on the
 * head will ever satisfy it. `over`: it no longer waits that way (merged or closed, in the merge queue,
 * a fix's, conflicting or behind, clean, or a check runs or fails as required). `unclear`: a read
 * that says neither, as GitHub's UNKNOWN merge state after a push; it neither counts nor resets.
 */
export const UnreportedCheckState = {
  Stuck: 'stuck',
  Over: 'over',
  Unclear: 'unclear',
} as const;
export type UnreportedCheckState = (typeof UnreportedCheckState)[keyof typeof UnreportedCheckState];

export function unreportedCheckState(input: {
  readonly batch: Pick<BatchDto, 'ciFixOf'>;
  readonly read: PullRequestStatus;
  readonly required: RequiredChecks | null;
  readonly queue: boolean | null;
}): UnreportedCheckState {
  const { batch, read, required, queue } = input;
  if (
    read.state !== PrState.Open ||
    queue === true ||
    batch.ciFixOf !== null ||
    read.mergeClean ||
    read.mergeBlocked !== null ||
    read.mergeable === PrMergeable.Conflicting ||
    // No check at all is a head whose runs never started, which `followMissingRuns` follows.
    read.checks === PullRequestChecks.None ||
    read.checks === PullRequestChecks.Pending ||
    (required !== null && required.state !== 'none' && required.state !== 'passing')
  )
    return UnreportedCheckState.Over;
  const finished =
    read.checks === PullRequestChecks.Passing || read.checks === PullRequestChecks.Failing;
  return queue === false &&
    required !== null &&
    finished &&
    read.blockedOnChecks &&
    read.mergeable === PrMergeable.Mergeable
    ? UnreportedCheckState.Stuck
    : UnreportedCheckState.Unclear;
}

/** The contexts the base requires that no check on the head reports, in the base's order. */
export function missingContexts(
  required: ReadonlySet<string>,
  reported: readonly string[],
): string[] {
  const on = new Set(reported);
  return [...required].filter((context) => !on.has(context));
}
