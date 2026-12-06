import {
  BatchState,
  LandingRoute,
  PullRequestState,
  RequiredChecksState,
  WorkstreamState,
  type BatchDto,
  type GateCheckDetail,
  type LandedPullRequest,
  type LandingDetail,
  type RequiredChecksDto,
  type WorkstreamId,
} from '@10db/contracts';
import {
  getBatch,
  getWorkstreamRow,
  landingOf,
  listShippedBatchIdsSince,
  type DbReader,
  type WorkstreamRow,
} from '@10db/db';
import type { Git } from '../git';
import { leftOut, members } from './batch-members';
import { fixesOf } from './ci-stop';
import { landingDetailOf, reviewReadingOf, workTipOf } from './landing-record';
import { ownWork } from './run-commits';

// What a merged pull request records for its runs: the merge commit, the head its required checks
// judged, and whether those checks passed. Merged with the required checks passing is verified.

/** The runs of the root batch and its fix batches that finished and have no landing row yet. */
export function unlandedRuns(db: DbReader, root: BatchDto): WorkstreamId[] {
  return [root, ...fixesOf(db, root)]
    .flatMap((batch) => members(db, batch.id))
    .filter((run) => run.state === WorkstreamState.Done && !leftOut(run))
    .filter((run) => landingOf(db, run.id) === null)
    .map((run) => run.id);
}

/**
 * Whether the required checks were green on the head that merged. Failing or cancelled checks never
 * read green. A passing read counts only when it was of the merged head. Pending or unread checks
 * count only for a batch that merges by itself, which GitHub merges only once they pass; a read of no
 * required checks says nothing.
 */
export function requiredGreenOf(
  required: RequiredChecksDto | null,
  input: { readonly autoMerge: boolean; readonly headSha: string },
): boolean | null {
  const byItself = input.autoMerge ? true : null;
  if (required === null) return byItself;
  switch (required.state) {
    case RequiredChecksState.Failing:
    case RequiredChecksState.Cancelled:
      return false;
    case RequiredChecksState.Passing:
      return required.head === input.headSha ? true : byItself;
    case RequiredChecksState.Pending:
      return byItself;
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
    readonly read: {
      readonly url: string;
      readonly headSha: string;
      readonly mergeSha: string;
      readonly mergedAt: string;
    };
  },
): Promise<Map<WorkstreamId, LandingDetail>> {
  const { root, read } = input;
  const required: RequiredChecksDto = root.prRequired ?? {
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
  const check: GateCheckDetail = {
    head: read.headSha,
    baseTip: null,
    tree: null,
    durationMs: 0,
    queuedMs: null,
    timedOut: false,
    phases: null,
    flaky: [],
    quarantined: [],
  };
  const requiredGreen = requiredGreenOf(root.prRequired, {
    autoMerge: root.autoMerge,
    headSha: read.headSha,
  });
  const out = new Map<WorkstreamId, LandingDetail>();
  for (const id of runs) {
    const row = getWorkstreamRow(deps.db, id);
    const { workTip, unreadable } = await workTipOfBatch(deps, row, root);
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
 * The run's newest own commit, read from the batch's worktree while it exists. Once the worktree is
 * gone the run's commits are not read, and what the review judged is not compared with them.
 */
async function workTipOfBatch(
  deps: { readonly db: DbReader; readonly git: Git },
  row: WorkstreamRow,
  batch: BatchDto,
): Promise<{ readonly workTip: string | null; readonly unreadable: boolean }> {
  const checkout = getBatch(deps.db, batch.id).worktreePath;
  if (checkout === null) return { workTip: null, unreadable: false };
  const base = row.baseHead ?? batch.baseSha;
  if (base === null) return { workTip: null, unreadable: true };
  return workTipOf(() => ownWork(deps, row, checkout, base));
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
  const out: BatchDto[] = [];
  for (const id of listShippedBatchIdsSince(db, since)) {
    const root = getBatch(db, id);
    if (root.ciFixOf !== null || root.prUrl === null || root.pr?.state !== PullRequestState.Merged)
      continue;
    if (unlandedRuns(db, root).length === 0) continue;
    out.push(
      root,
      ...fixesOf(db, root).filter(
        (fix) => fix.prUrl === root.prUrl && fix.state === BatchState.Shipped,
      ),
    );
  }
  return out;
}
