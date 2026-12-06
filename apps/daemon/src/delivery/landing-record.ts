import {
  EvidenceKind,
  LandingRoute,
  landingVerdict,
  StepRole,
  UnverifiedWhy,
  Verdict,
  type GateCheckDetail,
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
import { newestOwnCommit, ownWork } from './run-commits';

// What a run's landing records: the commit that reached the base, what its check judged, and whether
// the landing is verified (`landingVerdict`). One landing row per run and landed commit.

const WHY_WORDS: Readonly<Record<UnverifiedWhy, string>> = {
  [UnverifiedWhy.NoCheck]: 'no check ran',
  [UnverifiedWhy.CheckRed]: 'its check failed',
  [UnverifiedWhy.CheckUnknown]: 'its check is not on record',
  [UnverifiedWhy.BaseMoved]: 'the base moved after its check',
  [UnverifiedWhy.RequiredNotGreen]: 'required checks were not green',
  [UnverifiedWhy.ChangedAfterApproval]: 'work changed after it was approved',
};

/**
 * The run's newest own commit its newest approving Review or QA step judged; null with no approving
 * review, or one that named no commit.
 */
export function approvedHeadOf(steps: readonly WorkstreamStep[]): string | null {
  const reviewed = steps.filter(
    (step) =>
      (step.role === StepRole.Review || step.role === StepRole.Qa) &&
      step.result?.verdict === Verdict.Approve,
  );
  return reviewed.at(-1)?.result?.head ?? null;
}

/** The landing detail for what the parts say: the verdict is read from them, never passed in. */
export function landingDetailOf(input: {
  readonly route: LandingRoute;
  readonly landedSha: string;
  readonly checkedSha: string | null;
  readonly matchesCheck: boolean | null;
  readonly approvedSha: string | null;
  readonly workTip: string | null;
  readonly check: GateCheckDetail | null;
  readonly checkGreen: boolean | null;
  readonly noCheck?: boolean;
}): LandingDetail {
  const { noCheck, ...rest } = input;
  const verdict = landingVerdict({
    route: input.route,
    checkGreen: input.checkGreen,
    matchesCheck: input.matchesCheck,
    requiredGreen: null,
    approvedSha: input.approvedSha,
    workTip: input.workTip,
    ...(noCheck === undefined ? {} : { noCheck }),
  });
  return { ...rest, pr: null, verified: verdict.verified, unverifiedWhy: verdict.why };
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
  const workTip =
    lane === null
      ? null
      : await ownWork(deps, row, checkout, lane.base)
          .then(newestOwnCommit)
          .catch(() => null);
  const baseTip = read?.check?.baseTip ?? null;
  const checkedHead = read?.check?.head ?? null;
  return landingDetailOf({
    route: LandingRoute.Lane,
    landedSha,
    checkedSha: checkedHead,
    // Both must hold: the landing sits on the base the check stood on, and the work that landed is the
    // work the check judged (a commit made after the check is not covered by it). Unknown otherwise.
    matchesCheck:
      parent === null || baseTip === null || checkedHead === null || workTip === null
        ? null
        : parent === baseTip && checkedHead === workTip,
    approvedSha: approvedHeadOf(row.steps),
    workTip,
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
    const workTip = await ownWork(deps, row, input.checkout, row.baseHead ?? input.candidate)
      .then(newestOwnCommit)
      .catch(() => null);
    out.set(
      row.id,
      landingDetailOf({
        route: LandingRoute.Copy,
        landedSha: input.candidate,
        checkedSha: input.check?.head ?? null,
        matchesCheck: input.check === null ? null : input.check.head === input.candidate,
        approvedSha: approvedHeadOf(row.steps),
        workTip,
        check: input.check,
        checkGreen: true,
      }),
    );
  }
  return out;
}
