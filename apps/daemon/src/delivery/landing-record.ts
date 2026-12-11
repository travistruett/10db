import {
  EvidenceKind,
  LandingRoute,
  landingVerdict,
  StepRole,
  UnverifiedWhy,
  Verdict,
  type GateCheckDetail,
  type LandedPullRequest,
  type LandingCheck,
  type LandingDetail,
  type WorkstreamId,
  type WorkstreamStep,
} from '@10db/contracts';
import {
  insertEvidence,
  landingOf,
  newestEvidenceOfKind,
  type DbReader,
  type WriteContext,
  type WorkstreamRow,
} from '@10db/db';
import type { Git } from '../git';
import { checkoutOf } from './checkout';
import { laneBranchOf } from './lane-branch';
import { newestOwnCommit, ownWork, type RunCommits } from './run-commits';

// What a run's landing records: the commit that reached the base, what its check judged, and whether
// the landing is verified (`landingVerdict`). One landing row per run and landed commit.

const WHY_WORDS: Readonly<Record<UnverifiedWhy, string>> = {
  [UnverifiedWhy.NoCheck]: 'no check ran',
  [UnverifiedWhy.CheckRed]: 'its check failed',
  [UnverifiedWhy.CheckUnknown]: 'its check is not on record',
  [UnverifiedWhy.BaseMoved]: 'the base moved after its check',
  [UnverifiedWhy.RequiredNotGreen]: 'required checks were not green',
  [UnverifiedWhy.ChangedAfterApproval]: 'work changed after it was approved',
  [UnverifiedWhy.ChangedAfterCheck]: 'work changed after its check',
  [UnverifiedWhy.ReviewRejected]: 'its newest review rejected it',
};

/** What the run's newest Review or QA step said: no review, a rejection, or an approval of a commit. */
export interface ReviewReading {
  /** The commit an approval judged; null with no approval or an approval that named none. */
  readonly approvedSha: string | null;
  readonly rejected: boolean;
  /** An approval named no commit, so what it judged is unknown (not the same as no review). */
  readonly unreadable: boolean;
}

export function reviewReadingOf(steps: readonly WorkstreamStep[]): ReviewReading {
  const newest = steps
    .filter(
      (step) =>
        (step.role === StepRole.Review || step.role === StepRole.Qa) &&
        step.result?.verdict != null,
    )
    .at(-1);
  const result = newest?.result;
  if (result === undefined || result === null)
    return { approvedSha: null, rejected: false, unreadable: false };
  if (result.verdict === Verdict.Reject)
    return { approvedSha: null, rejected: true, unreadable: false };
  return {
    approvedSha: result.head ?? null,
    rejected: false,
    unreadable: result.head === undefined,
  };
}

/** The run's newest own commit at landing: none (null, readable), or unreadable when git failed. */
export async function workTipOf(
  read: () => Promise<RunCommits>,
): Promise<{ readonly workTip: string | null; readonly unreadable: boolean }> {
  try {
    return { workTip: newestOwnCommit(await read()), unreadable: false };
  } catch {
    return { workTip: null, unreadable: true };
  }
}

/** The landing detail for what the parts say: the verdict is read from them, never passed in. */
export function landingDetailOf(input: {
  readonly route: LandingRoute;
  readonly landedSha: string;
  readonly checkedSha: string | null;
  /** The landing stands on the base the check stood on, and the work that landed is the work it judged. */
  readonly baseMatches: boolean | null;
  readonly workChecked: boolean | null;
  readonly review: ReviewReading;
  readonly workTip: string | null;
  readonly workUnreadable: boolean;
  readonly check: LandingCheck | null;
  readonly checkGreen: boolean | null;
  readonly noCheck?: boolean;
  /** A pull request's required checks were green on the head that merged; null when not known. */
  readonly requiredGreen?: boolean | null;
  readonly pr?: LandedPullRequest | null;
}): LandingDetail {
  const verdict = landingVerdict({
    route: input.route,
    checkGreen: input.checkGreen,
    matchesCheck: input.baseMatches,
    workChecked: input.workChecked,
    requiredGreen: input.requiredGreen ?? null,
    approvedSha: input.review.approvedSha,
    workTip: input.workTip,
    reviewRejected: input.review.rejected,
    unreadable: input.review.unreadable || input.workUnreadable,
    ...(input.noCheck === undefined ? {} : { noCheck: input.noCheck }),
  });
  return {
    route: input.route,
    landedSha: input.landedSha,
    checkedSha: input.checkedSha,
    matchesCheck:
      input.baseMatches === false || input.workChecked === false
        ? false
        : input.baseMatches === true && input.workChecked === true
          ? true
          : null,
    approvedSha: input.review.approvedSha,
    workTip: input.workTip,
    check: input.check,
    checkGreen: input.checkGreen,
    pr: input.pr ?? null,
    verified: verdict.verified,
    unverifiedWhy: verdict.why,
  };
}

/**
 * The newest gate row's reading of a lane run's check: the commit it judged, whether it was green,
 * and the base it stood on. A row recorded before checks kept their detail gives none of it, which the
 * verdict reads as unknown.
 */
export function laneCheckOf(
  db: DbReader,
  id: WorkstreamId,
): { readonly check: GateCheckDetail | null; readonly green: boolean | null } | null {
  const row = newestEvidenceOfKind(db, id, EvidenceKind.Gate);
  if (row?.kind !== EvidenceKind.Gate) return null;
  return { check: row.detail, green: row.exitCode === 0 };
}

/**
 * Writes one `landing` row for each run, from `detailFor`. A run that already has a row for the same
 * landed commit keeps it: a landing resumed after a restart records once.
 */
export function recordLanding(
  ctx: WriteContext,
  runs: readonly WorkstreamId[],
  detailFor: (run: WorkstreamId) => LandingDetail,
): void {
  for (const run of runs) {
    const detail = detailFor(run);
    if (landingOf(ctx.tx, run)?.landedSha === detail.landedSha) continue;
    insertEvidence(ctx, {
      workstreamId: run,
      kind: EvidenceKind.Landing,
      command: null,
      exitCode: null,
      summary: detail.verified
        ? `Landed ${detail.landedSha.slice(0, 7)} · verified`
        : `Landed ${detail.landedSha.slice(0, 7)} · not verified: ${
            detail.unverifiedWhy === null ? 'unknown' : WHY_WORDS[detail.unverifiedWhy]
          }`,
      logPath: null,
      commitShas: [detail.landedSha],
      detail,
    });
  }
}

/**
 * What a lane run's landing records. The landing is one new commit on the base's tip, so it matches
 * the check when its parent is the base tip the check stood on: a base that moved between the check
 * and the landing gives a different parent. A run with no check on record is `no_check`; a check
 * with no detail is unknown.
 */
export async function laneLandingDetail(
  deps: { readonly db: DbReader; readonly git: Git },
  row: WorkstreamRow,
  landedSha: string,
): Promise<LandingDetail> {
  const lane = laneBranchOf(row);
  const checkout = checkoutOf(deps.db, row);
  const read = laneCheckOf(deps.db, row.id);
  const parent = await deps.git.parentOf(checkout, landedSha).catch(() => null);
  const { workTip, unreadable } =
    lane === null
      ? { workTip: null, unreadable: true }
      : await workTipOf(() => ownWork(deps, row, checkout, lane.base));
  const baseTip = read?.check?.baseTip ?? null;
  const checkedHead = read?.check?.head ?? null;
  return landingDetailOf({
    route: LandingRoute.Lane,
    landedSha,
    checkedSha: checkedHead,
    // The landing sits on the base the check stood on, and the work that landed is the work the check
    // judged (a commit made after the check is not covered by it). Unknown inputs stay unknown.
    baseMatches: parent === null || baseTip === null ? null : parent === baseTip,
    workChecked: checkedHead === null || workTip === null ? null : checkedHead === workTip,
    review: reviewReadingOf(row.steps),
    workTip,
    workUnreadable: unreadable,
    check: read?.check ?? null,
    checkGreen: read?.green ?? null,
    noCheck: read === null,
  });
}

/**
 * What a copy landing records for each of the batch's finished runs. The landing is a fast-forward to
 * the candidate the check ran on, so it matches that check: unless the check on record judged another
 * commit (a ship that ran no check of its own leaves an older record), which does not vouch for this one.
 * A check not on record cannot vouch for it.
 */
export async function copyLandingDetails(
  deps: { readonly db: DbReader; readonly git: Git },
  runs: readonly WorkstreamRow[],
  input: {
    readonly checkout: string;
    readonly candidate: string;
    readonly check: GateCheckDetail | null;
  },
): Promise<Map<WorkstreamId, LandingDetail>> {
  const out = new Map<WorkstreamId, LandingDetail>();
  for (const row of runs) {
    const { workTip, unreadable } = await workTipOf(() =>
      ownWork(deps, row, input.checkout, row.baseHead ?? input.candidate),
    );
    out.set(
      row.id,
      landingDetailOf({
        route: LandingRoute.Copy,
        landedSha: input.candidate,
        checkedSha: input.check?.head ?? null,
        // A fast-forward stands on the base by construction; the check on record must judge this commit.
        baseMatches: input.check === null ? null : true,
        workChecked: input.check === null ? null : input.check.head === input.candidate,
        review: reviewReadingOf(row.steps),
        workTip,
        workUnreadable: unreadable,
        check: input.check,
        checkGreen: true,
      }),
    );
  }
  return out;
}
