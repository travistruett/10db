import { z } from 'zod';
import { RequiredChecksDto } from './required-checks';
import { GateCheckDetail } from './gate-check';

/** How a run's work reached the base. */
export const LandingRoute = { Copy: 'copy', Lane: 'lane', PullRequest: 'pull_request' } as const;
export type LandingRoute = (typeof LandingRoute)[keyof typeof LandingRoute];

/** Why a landing is not credited as verified. */
export const UnverifiedWhy = {
  NoCheck: 'no_check',
  CheckRed: 'check_red',
  CheckUnknown: 'check_unknown',
  BaseMoved: 'base_moved',
  RequiredNotGreen: 'required_not_green',
  ChangedAfterApproval: 'changed_after_approval',
  /** The work that landed is not the work its check judged: a commit came after the check. */
  ChangedAfterCheck: 'changed_after_check',
  /** The run's newest review rejected its work, and it reached Done anyway. */
  ReviewRejected: 'review_rejected',
} as const;
export type UnverifiedWhy = (typeof UnverifiedWhy)[keyof typeof UnverifiedWhy];

/** The pull request a landing merged, with the required checks as the merge read them. */
export const LandedPullRequest = z.object({
  url: z.string(),
  headSha: z.string(),
  mergeSha: z.string(),
  mergedAt: z.iso.datetime(),
  required: RequiredChecksDto,
});
export type LandedPullRequest = z.infer<typeof LandedPullRequest>;

/**
 * The check a landing's work was judged by, and how long it took. A pull request's is its required
 * checks, whose whole duration is null when one of them says no start and finish.
 */
export const LandingCheck = GateCheckDetail.extend({ durationMs: z.int().min(0).nullable() });
export type LandingCheck = z.infer<typeof LandingCheck>;

/**
 * What landed for one run, what was checked and approved, and whether the landing is verified: the
 * check was green on the commit and base that landed, and the work landed is the work approved.
 */
export const LandingDetail = z.object({
  route: z.enum(LandingRoute),
  landedSha: z.string(),
  /** The commit the check ran on; null when it is not known. */
  checkedSha: z.string().nullable(),
  /** Whether what landed is what the check judged; null when that is not known. */
  matchesCheck: z.boolean().nullable(),
  /** The run's newest own commit the approving review judged; null with no review. */
  approvedSha: z.string().nullable(),
  /** The run's newest own commit at landing; null when the run has none. */
  workTip: z.string().nullable(),
  check: LandingCheck.nullable(),
  checkGreen: z.boolean().nullable(),
  pr: LandedPullRequest.nullable(),
  verified: z.boolean(),
  unverifiedWhy: z.enum(UnverifiedWhy).nullable(),
});
export type LandingDetail = z.infer<typeof LandingDetail>;

/** The first rule that does not hold decides; a landing that clears them all is verified. */
export function landingVerdict(input: {
  readonly route: LandingRoute;
  readonly checkGreen: boolean | null;
  /** The project has no check to run (a loop run's steps stood in for it). */
  readonly noCheck?: boolean;
  /** The landing stands on the base the check stood on; null when that is not known. */
  readonly matchesCheck: boolean | null;
  /** The work that landed is the work the check judged; null when that is not known. */
  readonly workChecked?: boolean | null;
  readonly requiredGreen: boolean | null;
  readonly approvedSha: string | null;
  readonly workTip: string | null;
  /** The newest review rejected the work. */
  readonly reviewRejected?: boolean;
  /** What the review judged or what landed could not be read: never taken as no commits or no review. */
  readonly unreadable?: boolean;
}): { readonly verified: boolean; readonly why: UnverifiedWhy | null } {
  const no = (why: UnverifiedWhy) => ({ verified: false, why });
  if (input.noCheck === true) return no(UnverifiedWhy.NoCheck);
  // A pull request's check is its required checks, read below: an admin merge over a failing one is
  // `required_not_green`, not a red check.
  if (input.route !== LandingRoute.PullRequest && input.checkGreen === false)
    return no(UnverifiedWhy.CheckRed);
  switch (input.route) {
    case LandingRoute.Copy:
    case LandingRoute.Lane:
      if (
        input.checkGreen === null ||
        input.matchesCheck === null ||
        input.workChecked === null ||
        input.workChecked === undefined
      )
        return no(UnverifiedWhy.CheckUnknown);
      if (!input.matchesCheck) return no(UnverifiedWhy.BaseMoved);
      if (!input.workChecked) return no(UnverifiedWhy.ChangedAfterCheck);
      break;
    case LandingRoute.PullRequest:
      if (input.requiredGreen === null) return no(UnverifiedWhy.CheckUnknown);
      if (!input.requiredGreen) return no(UnverifiedWhy.RequiredNotGreen);
      break;
  }
  if (input.unreadable === true) return no(UnverifiedWhy.CheckUnknown);
  if (input.reviewRejected === true) return no(UnverifiedWhy.ReviewRejected);
  if (input.approvedSha !== null && input.workTip !== null && input.approvedSha !== input.workTip)
    return no(UnverifiedWhy.ChangedAfterApproval);
  return { verified: true, why: null };
}
