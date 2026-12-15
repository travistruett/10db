import {
  BatchState,
  LandingRoute,
  PullRequestState,
  RequiredChecksState,
  WorkstreamState,
  type BatchDto,
  type LandedPullRequest,
  type LandingDetail,
  type RequiredChecksDto,
  type WorkstreamId,
} from '@10db/contracts';
import {
  getBatch,
  getProject,
  getWorkstreamRow,
  landingOf,
  listMergedRootIdsMissingLandingSince,
  validateRecentMergedLandingEvidence,
  type DbReader,
  type WorkstreamRow,
} from '@10db/db';
import type { Git } from '../git';
import type { RequiredRun } from '../github';
import { leftOut, members } from './batch-members';
import { fixesOf } from './ci-stop';
import { landingDetailOf, reviewReadingOf, workTipOf } from './landing-record';
import { checkOfRequiredRuns } from './pr-check';
import { ownWork, runCommits } from './run-commits';

// What a merged pull request records for its runs: the merge commit, the head its required checks
// judged, whether those checks passed and how long they took. Merged with them passing is verified.

/**
 * The shipped fix batches that landed on the root's own pull request: a closed or failed fix batch's
 * runs never land.
 */
function shippedFixesOf(db: DbReader, root: BatchDto): BatchDto[] {
  return fixesOf(db, root).filter(
    (fix) => fix.prUrl === root.prUrl && fix.state === BatchState.Shipped,
  );
}

/** The runs of the root batch and its shipped fix batches that finished and have no landing row yet. */
export function unlandedRuns(db: DbReader, root: BatchDto): WorkstreamId[] {
  return [root, ...shippedFixesOf(db, root)]
    .flatMap((batch) => members(db, batch.id))
    .filter((run) => run.state === WorkstreamState.Done && !leftOut(run))
    .filter((run) => landingOf(db, run.id) === null)
    .map((run) => run.id);
}

/**
 * Whether the required checks were green on the head that merged, from the read made with the merge.
 * Failing or cancelled checks never read green. A passing read counts only when it was of the merged
 * head. Pending checks are not green: a merge that bypassed them, or auto-merge, is no proof they
 * passed. Checks that could not be read, or a base with none required, say nothing.
 */
export function requiredGreenOf(
  required: RequiredChecksDto | null,
  input: { readonly headSha: string },
): boolean | null {
  if (required === null) return null;
  switch (required.state) {
    case RequiredChecksState.Failing:
    case RequiredChecksState.Cancelled:
    case RequiredChecksState.Pending:
      return false;
    case RequiredChecksState.Passing:
      return required.head === input.headSha;
    case RequiredChecksState.None:
      return null;
  }
}

/** The landing detail of each run for a pull request that merged. */
export async function pullRequestLandingDetails(
  deps: { readonly db: DbReader; readonly git: Git },
  runs: readonly WorkstreamId[],
  input: {
    readonly root: BatchDto;
    /** The required checks as the read with the merge found them, at the merged head; null when unread. */
    readonly required: RequiredChecksDto | null;
    /** When each of those checks ran; null unless the read found them passing. */
    readonly runs: readonly RequiredRun[] | null;
    readonly read: {
      readonly url: string;
      readonly headSha: string;
      readonly mergeSha: string;
      readonly mergedAt: string;
    };
  },
): Promise<Map<WorkstreamId, LandingDetail>> {
  const { root, read } = input;
  const required: RequiredChecksDto = input.required ?? {
    state: RequiredChecksState.None,
    failing: [],
    pending: [],
    cancelled: [],
  };
  const pr: LandedPullRequest = {
    url: read.url,
    headSha: read.headSha,
    mergeSha: read.mergeSha,
    mergedAt: read.mergedAt,
    required,
  };
  const requiredGreen = requiredGreenOf(input.required, { headSha: read.headSha });
  // Only checks that passed on what merged time it: a run cut short says nothing of how long they take.
  const check =
    requiredGreen === true && input.runs !== null
      ? checkOfRequiredRuns(input.runs, read.headSha)
      : null;
  const out = new Map<WorkstreamId, LandingDetail>();
  for (const id of runs) {
    const row = getWorkstreamRow(deps.db, id);
    const { workTip, unreadable } = await workTipOfRun(deps, row, root, read.headSha);
    out.set(
      id,
      landingDetailOf({
        route: LandingRoute.PullRequest,
        landedSha: read.mergeSha,
        checkedSha: read.headSha,
        baseMatches: null,
        workChecked: null,
        review: reviewReadingOf(row.steps),
        workTip,
        workUnreadable: unreadable,
        check,
        checkGreen: null,
        requiredGreen,
        pr,
      }),
    );
  }
  return out;
}

/**
 * The run's newest own commit: read from its batch's worktree while it exists, and otherwise from the
 * project's repository up to the head that merged, since a shipped batch retires its worktree. A read
 * git can't make is unreadable, never a skipped comparison.
 */
async function workTipOfRun(
  deps: { readonly db: DbReader; readonly git: Git },
  row: WorkstreamRow,
  root: BatchDto,
  headSha: string,
): Promise<{ readonly workTip: string | null; readonly unreadable: boolean }> {
  const own = row.batchId === null ? root : getBatch(deps.db, row.batchId);
  const base = row.baseHead ?? own.baseSha ?? root.baseSha;
  if (base === null) return { workTip: null, unreadable: true };
  if (own.worktreePath !== null) {
    const checkout = own.worktreePath;
    return workTipOf(() => ownWork(deps, row, checkout, base));
  }
  const repoPath = getProject(deps.db, row.projectId).repoPath;
  const read = await workTipOf(() => runCommits(deps, row, repoPath, base, headSha));
  // No own commit found for a run a review approved at a commit: the work is unknown, not absent.
  if (read.workTip === null && reviewReadingOf(row.steps).approvedSha !== null)
    return { workTip: null, unreadable: true };
  return read;
}

/** How long after it shipped a merged pull request is still read for a landing it has no row for. */
const LANDING_WINDOW_MS = 30 * 24 * 60 * 60_000;

/**
 * The merged pull requests of recently shipped batches whose finished runs have no landing row: a
 * merge the watch read without its merge commit, or one a restart or an older daemon never recorded.
 * Each is a root batch with its shipped fix batches, as the watch reads one pull request.
 */
export function mergedAwaitingLanding(db: DbReader, nowMs: number): BatchDto[] {
  const since = new Date(nowMs - LANDING_WINDOW_MS).toISOString();
  validateRecentMergedLandingEvidence(db, since);
  const out: BatchDto[] = [];
  for (const id of listMergedRootIdsMissingLandingSince(db, since)) {
    const root = getBatch(db, id);
    if (root.ciFixOf !== null || root.prUrl === null || root.pr?.state !== PullRequestState.Merged)
      continue;
    if (unlandedRuns(db, root).length === 0) continue;
    out.push(root, ...shippedFixesOf(db, root));
  }
  return out;
}
