import { WorkstreamId } from '@10db/contracts';
import { getTask, type DbReader, type WorkstreamRow } from '@10db/db';
import {
  BASE_TRAILER,
  OP_TRAILER,
  GitTrustError,
  GitTrustFailure,
  PassFolderOffBranchError,
  type Git,
} from '../git';
import { checkoutOf } from './checkout';
import { laneBranchOf, type LaneBranch } from './lane-branch';
import { runCommits } from './run-commits';

/** What a landing reads and writes of git. */
type LandingGit = Pick<
  Git,
  'filesChangedBetween' | 'lastChangeTrailer' | 'branchTip' | 'changesMissing' | 'landPaths'
>;

/** What landing a run's lane branch came to. */
export type LaneLanding =
  | { readonly kind: 'not_a_lane' | 'nothing' }
  | { readonly kind: 'landed'; readonly sha: string }
  | { readonly kind: 'refused'; readonly reason: string };

const LANDING_OP_PREFIX = 'land-';

/** The landing's operation id: a rerun after a crash finds the commit it made instead of a second. */
const landingOp = (row: WorkstreamRow): string => `${LANDING_OP_PREFIX}${row.id}`;

/**
 * The run a landing commit's message names through its operation trailer, or null for a commit that is not
 * a lane landing. A landing is a new commit, so its sha is in no run's evidence: this is how it is traced
 * back to the run whose gate passed before it landed.
 */
export function landedRunOf(message: string): WorkstreamId | null {
  const found = new RegExp(`^${OP_TRAILER}:\\s*${LANDING_OP_PREFIX}(\\S+)\\s*$`, 'm').exec(message);
  const parsed = found?.[1] === undefined ? null : WorkstreamId.safeParse(found[1]);
  return parsed?.success === true ? parsed.data : null;
}

/** A landing that lost a race for the base's tip, which one more try from the new tip may win. */
const raced = (error: unknown): boolean =>
  error instanceof GitTrustError &&
  error.detail.kind === GitTrustFailure.Ref &&
  error.detail.reason === 'raced';

const refused = (lane: LaneBranch, why: string): LaneLanding => ({
  kind: 'refused',
  reason: `Nothing reached ${lane.base}: the work on branch ${lane.lane} could not land (${why}).`,
});

const OBJECT_ID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

/**
 * For each of the lane's paths, the base commit its newest lane commit was made against: Your folder
 * was on the base then, and the commit took the path from disk, so it holds every change the base
 * had made to the path by then (a builder's commit in the shared folder takes the lane's edits with
 * it). The lane's start for a commit that names none. Grouped by that commit.
 */
async function baseSeenPerPath(
  git: LandingGit,
  checkout: string,
  range: { readonly base: string; readonly head: string },
  paths: readonly string[],
): Promise<Map<string, string[]>> {
  const grouped = new Map<string, string[]>();
  for (const path of paths) {
    const seen = await git.lastChangeTrailer({
      repo: checkout,
      from: range.base,
      to: range.head,
      path,
      key: BASE_TRAILER,
    });
    const from = seen !== null && OBJECT_ID.test(seen) ? seen : range.base;
    grouped.set(from, [...(grouped.get(from) ?? []), path]);
  }
  return grouped;
}

/** What a landing names of itself in its refusals: the branch it lands on and the one it lands from. */
type LandingBranches = Pick<LaneBranch, 'base' | 'lane'>;

/** The refusal for an error a landing met, with what to do about it. */
function refusedFor(lane: LandingBranches, error: unknown): LaneLanding {
  const why = error instanceof Error ? error.message : String(error);
  const next =
    error instanceof PassFolderOffBranchError
      ? `Put Your folder back on ${lane.base} and Retry to land it`
      : 'Retry to land it';
  return refused(lane, `${why}. ${next}`);
}

/**
 * Lands the files a branch's commits changed (`range`: the commit it started from, and its tip) on `lane.base` as
 * one commit, taken from the tip onto the base's tip (`Git.landPaths`). Nothing changed lands nothing.
 *
 * A file the base changed since the branch's newest commit of it, in a way the tip does not hold, is never taken
 * from the branch: that would undo the base's change, so the landing is refused instead. A base that moves between
 * that check and the landing is checked once more from its new tip. A refusal (Your folder on another branch, the
 * base moved again, a filter) writes nothing and says why; the branch stays. `opId` makes a rerun after a crash
 * find the commit it made.
 */
export async function landBranchRange(
  deps: { readonly git: LandingGit },
  input: {
    readonly checkout: string;
    readonly lane: LandingBranches;
    readonly range: { readonly base: string; readonly head: string };
    readonly message: string;
    readonly opId: string;
  },
): Promise<LaneLanding> {
  const { checkout, lane, range } = input;
  try {
    const paths = await deps.git.filesChangedBetween(checkout, range.base, range.head);
    if (paths.length === 0) return { kind: 'nothing' };
    const fromOf = await baseSeenPerPath(deps.git, checkout, range, paths);
    for (let attempt = 1; ; attempt += 1) {
      const tip = await deps.git.branchTip(checkout, lane.base);
      if (tip === null) return refused(lane, `branch ${lane.base} is gone`);
      const undone: string[] = [];
      for (const [from, group] of fromOf)
        undone.push(
          ...(await deps.git.changesMissing({
            repo: checkout,
            tip: range.head,
            other: tip,
            from,
            paths: group,
          })),
        );
      undone.sort();
      if (undone.length > 0)
        return {
          kind: 'refused',
          reason: `Nothing reached ${lane.base}: ${lane.base} changed ${undone.join(', ')} after this run started, and its work on branch ${lane.lane} does not hold that change, so landing it would undo it. Bring the change into the run's work, then Retry to land it.`,
        };
      try {
        const landed = await deps.git.landPaths({
          repo: checkout,
          branch: lane.base,
          from: range.head,
          paths,
          message: input.message,
          opId: input.opId,
          expect: tip,
          // The caller's failed card says why it did not land; git raises no card of its own.
          willRetry: true,
        });
        return landed.sha === null ? { kind: 'nothing' } : { kind: 'landed', sha: landed.sha };
      } catch (error) {
        if (attempt === 1 && raced(error)) continue;
        throw error;
      }
    }
  } catch (error) {
    return refusedFor(lane, error);
  }
}

/**
 * Lands a Your-folder run's lane branch on its base as one commit, once its checks have passed (`landBranchRange`
 * over the run's commits). A run on no lane branch, or one that committed nothing, lands nothing.
 */
export async function landLaneWork(
  deps: { readonly db: DbReader; readonly git: Git },
  row: WorkstreamRow,
): Promise<LaneLanding> {
  const lane = laneBranchOf(row);
  if (lane === null) return { kind: 'not_a_lane' };
  const checkout = checkoutOf(deps.db, row);
  let range: { readonly base: string; readonly head: string } | undefined;
  try {
    [range] = (await runCommits(deps, row, checkout, lane.base, lane.base)).ranges;
  } catch (error) {
    return refusedFor(lane, error);
  }
  if (range === undefined) return { kind: 'nothing' };
  return landBranchRange(deps, {
    checkout,
    lane,
    range,
    message: getTask(deps.db, row.taskId).title,
    opId: landingOp(row),
  });
}
