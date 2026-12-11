import {
  McpToolName,
  McpToolOutputs,
  type BatchId,
  type ProjectId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  getProject,
  listToolOpResults,
  listWorkstreams,
  type DbReader,
  type WorkstreamRow,
} from '@10db/db';
import type { Git } from '../git';
import { batchBaseRef } from './base-ref';
import { laneBranchOf, laneTip, type LaneBranch } from './lane-branch';

type DiffSince = Awaited<ReturnType<Git['diffSince']>>;

/** A stretch of first-parent history made only of the run's commits: `base` is the commit before it. */
export interface CommitRange {
  readonly base: string;
  readonly head: string;
}

/** What a run committed between two commits, and the stretches of history its commits make up. */
export interface RunCommits {
  readonly commits: readonly string[];
  readonly ranges: readonly CommitRange[];
}

/** The commits the run's sessions made through the commit tool. */
export function committedByRun(db: DbReader, row: WorkstreamRow): Set<string> {
  return new Set(
    listToolOpResults(db, row.id, McpToolName.Commit).flatMap((result) => {
      const parsed = McpToolOutputs.commit.safeParse(result);
      return parsed.success ? [parsed.data.sha] : [];
    }),
  );
}

/** Whether another workstream of the run's batch works in the same worktree and commits on its branch. */
function sharesWorktree(db: DbReader, row: WorkstreamRow): boolean {
  if (row.batchId === null) return false;
  return listWorkstreams(db, { batchId: row.batchId }).some((w) => w.id !== row.id);
}

/**
 * Whether the run works in a batch worktree, off the builder's checkout and its lane branch, that
 * another run of its batch commits on too: its branch's history since the base is not all its own.
 */
export function sharesBatchWorktree(db: DbReader, row: WorkstreamRow, checkout: string): boolean {
  return (
    laneBranchOf(row) === null &&
    checkout !== getProject(db, row.projectId).repoPath &&
    sharesWorktree(db, row)
  );
}

/**
 * The ref whose commits a merge of the base brings into a run's branch, none of them the run's own:
 * its batch's base, for a run in a copy of its own. Null for a run in the builder's checkout, Your
 * folder's lanes included, whose work lands on that very branch; 10db merges the base there only as
 * a run that waited on a prerequisite launches.
 */
function runBaseRef(
  db: DbReader,
  run: { readonly batchId: BatchId | null; readonly projectId: ProjectId },
  checkout: string,
): string | null {
  if (run.batchId === null || checkout === getProject(db, run.projectId).repoPath) return null;
  return batchBaseRef(db, run.batchId);
}

/**
 * Where a run's own work starts in a worktree only it works in: `base`, or, once a merge of the base
 * brought in newer commits, the newest base commit the run holds, so the merge's files are not the
 * run's. The run's changes since that commit are the same changes the whole range made, less the
 * base's.
 */
async function ownStart(
  deps: { readonly db: DbReader; readonly git: Pick<Git, 'mergeBase' | 'isAncestor'> },
  row: WorkstreamRow,
  checkout: string,
  base: string,
  head: string,
): Promise<string> {
  const ref = runBaseRef(deps.db, row, checkout);
  if (ref === null) return base;
  try {
    const merged = await deps.git.mergeBase(checkout, head, ref);
    if (merged === null || merged === base || merged === head) return base;
    return (await deps.git.isAncestor(checkout, base, merged)) ? merged : base;
  } catch {
    // A base ref not there (never fetched, say) leaves the range as it was.
    return base;
  }
}

/**
 * The paths the run's own commits and uncommitted work changed since `base`, leaving out what a merge
 * of the base brought in.
 */
export function ownChangedPaths(
  deps: { readonly db: DbReader; readonly git: Pick<Git, 'changedFilesSince'> },
  row: WorkstreamRow,
  checkout: string,
  base: string,
): Promise<string[]> {
  return deps.git.changedFilesSince(checkout, base, runBaseRef(deps.db, row, checkout));
}

/**
 * The files the run's changes touched, the union over `ranges`: what a raiser or a step reads in place of
 * `filesChangedBetween`, which a merge of the base would fill with the base's own files.
 */
export async function filesOfRanges(
  git: Pick<Git, 'filesChangedBetween'>,
  checkout: string,
  ranges: readonly CommitRange[],
): Promise<string[]> {
  const files = await Promise.all(
    ranges.map((r) => git.filesChangedBetween(checkout, r.base, r.head)),
  );
  return [...new Set(files.flat())];
}

/**
 * Whether `commit` is a merge of the run's base into its branch: it has more than one parent and every
 * parent after the first is on the base branch. A merge of anything else (a side branch the run made
 * itself) is the run's own work.
 */
async function isBaseMerge(
  deps: { readonly db: DbReader; readonly git: Pick<Git, 'isAncestor'> },
  row: WorkstreamRow,
  checkout: string,
  commit: { readonly parents: readonly string[] },
): Promise<boolean> {
  if (commit.parents.length < 2) return false;
  const ref = runBaseRef(deps.db, row, checkout);
  if (ref === null) return false;
  try {
    for (const parent of commit.parents.slice(1))
      if (!(await deps.git.isAncestor(checkout, parent, ref))) return false;
    return true;
  } catch {
    // A base ref not there leaves the merge counted as the run's.
    return false;
  }
}

/** `commits` without the merges of the base 10db made into the branch. */
async function withoutBaseMerges(
  deps: {
    readonly db: DbReader;
    readonly git: Pick<Git, 'commitMessagesSince' | 'isAncestor'>;
  },
  row: WorkstreamRow,
  checkout: string,
  base: string,
  head: string,
  commits: readonly string[],
): Promise<string[]> {
  const merges = new Set<string>();
  for (const commit of await deps.git.commitMessagesSince(checkout, base, head))
    if (await isBaseMerge(deps, row, checkout, commit)) merges.add(commit.sha);
  return commits.filter((sha) => !merges.has(sha));
}

/**
 * The run's commits from `base` to `head`, each range starting at its first commit's parent. The
 * builder's own checkout is shared: the builder and other tools commit on its branch too, so only the
 * commits the run's sessions made through the commit tool are the run's, and a commit of anyone
 * else's between two of them splits their history in two ranges. A batch worktree several runs share
 * is read the same way: its other runs, and 10db's base merges and regenerations, commit on its
 * branch too. A worktree only this run works in holds only its own and 10db's commits: every commit
 * is the run's, in one range from `base` to `head`, starting after the last base commit a merge of the
 * base brought in.
 */
export async function runCommits(
  deps: {
    readonly db: DbReader;
    readonly git: Pick<
      Git,
      | 'commitsSince'
      | 'commitMessagesSince'
      | 'branchTip'
      | 'keptRefs'
      | 'commitAt'
      | 'mergeBase'
      | 'isAncestor'
    >;
  },
  row: WorkstreamRow,
  checkout: string,
  base: string,
  head: string,
): Promise<RunCommits> {
  const lane = laneBranchOf(row);
  if (lane !== null) return laneCommits(deps.git, checkout, lane, row.id);
  const all = await deps.git.commitsSince(checkout, base, head);
  if (
    checkout !== getProject(deps.db, row.projectId).repoPath &&
    !sharesBatchWorktree(deps.db, row, checkout)
  )
    return {
      // A merge of the base into the branch is 10db's, not the run's work.
      commits: await withoutBaseMerges(deps, row, checkout, base, head, all),
      ranges: [{ base: await ownStart(deps, row, checkout, base, head), head }],
    };
  const own = committedByRun(deps.db, row);
  const ranges: CommitRange[] = [];
  let open: { base: string; head: string } | null = null;
  for (const sha of all) {
    if (!own.has(sha)) open = null;
    else if (open !== null) open.head = sha;
    else {
      // From the commit's own first parent: `base` need not be one, as after the builder reset the branch.
      open = { base: `${sha}^`, head: sha };
      ranges.push(open);
    }
  }
  return { commits: all.filter((sha) => own.has(sha)), ranges };
}

/**
 * A Your-folder run of a Commit Directly project commits on its own lane branch, which starts on the
 * base: its work is the branch's commits the base lacks, in one range. A landing adds one commit of
 * its own to the base, so the lane's commits stay its work after it lands, and after its branch is
 * removed.
 */
async function laneCommits(
  git: Pick<Git, 'commitsSince' | 'branchTip' | 'keptRefs' | 'commitAt'>,
  checkout: string,
  lane: LaneBranch,
  id: WorkstreamId,
): Promise<RunCommits> {
  const tip = await laneTip(git, checkout, lane, id);
  if (tip === null) return { commits: [], ranges: [] };
  const commits = await git.commitsSince(checkout, `refs/heads/${lane.base}`, tip);
  const [first] = commits;
  if (first === undefined) return { commits: [], ranges: [] };
  return { commits, ranges: [{ base: `${first}^`, head: tip }] };
}

/**
 * The changes `ranges` make, as one diff: each range's diff in order, cut to `maxBytes` in all, and
 * each file's line counts summed over the ranges that change it (null when any shows it as binary).
 * With `paths.only`, the diff and the counts cover only those files; a range's own `only` stands in
 * for it over that range.
 */
export async function diffOfRanges(
  git: Pick<Git, 'diffSince'>,
  checkout: string,
  ranges: readonly (CommitRange & { readonly only?: readonly string[] })[],
  maxBytes: number,
  paths?: { readonly only: readonly string[] },
): Promise<DiffSince> {
  const pathsOf = (only: readonly string[] | undefined) => (only === undefined ? paths : { only });
  const [single] = ranges;
  if (single !== undefined && ranges.length === 1)
    return git.diffSince(checkout, single.base, single.head, maxBytes, pathsOf(single.only));
  const parts: string[] = [];
  let left = maxBytes;
  let truncated = false;
  const files = new Map<string, { added: number | null; removed: number | null }>();
  for (const range of ranges) {
    const part = await git.diffSince(
      checkout,
      range.base,
      range.head,
      Math.max(left, 0),
      pathsOf(range.only),
    );
    parts.push(part.diff);
    left -= Buffer.byteLength(part.diff, 'utf8');
    truncated ||= part.truncated;
    for (const f of part.files) {
      const had = files.get(f.path);
      files.set(
        f.path,
        had === undefined
          ? { added: f.added, removed: f.removed }
          : {
              added: had.added === null || f.added === null ? null : had.added + f.added,
              removed: had.removed === null || f.removed === null ? null : had.removed + f.removed,
            },
      );
    }
  }
  return {
    diff: parts.join(''),
    truncated,
    files: [...files].map(([path, counts]) => ({ path, ...counts })),
  };
}

/**
 * The run's own commits from `base` to the checkout's head, and the ranges of history they make up.
 * A run on a lane branch reads to the lane's tip, which the checkout's head does not carry.
 */
export async function ownWork(
  deps: { readonly db: DbReader; readonly git: Git },
  row: WorkstreamRow,
  checkout: string,
  base: string,
): Promise<RunCommits & { readonly head: string }> {
  const lane = laneBranchOf(row);
  const head =
    (lane === null ? null : await deps.git.branchTip(checkout, lane.lane)) ??
    (await deps.git.head(checkout));
  return { head, ...(await runCommits(deps, row, checkout, base, head)) };
}

/** The run's newest own commit, or null for a run with none; never a range's head. */
export function newestOwnCommit(work: Pick<RunCommits, 'commits'>): string | null {
  return work.commits.at(-1) ?? null;
}

/** The files each of `commits` changed in its own diff, at most `cap` paths: a range would carry base merges. */
export async function filesOfCommits(
  deps: {
    readonly db: DbReader;
    readonly git: Pick<Git, 'filesChangedBetween' | 'commitMessagesSince' | 'isAncestor'>;
  },
  row: WorkstreamRow,
  checkout: string,
  commits: readonly string[],
  cap: number,
): Promise<string[]> {
  const files = new Set<string>();
  for (const sha of commits) {
    // A merge of the base against its first parent is what the base brought in, not the fix.
    const [commit] = await deps.git.commitMessagesSince(checkout, `${sha}^`, sha);
    if (commit !== undefined && (await isBaseMerge(deps, row, checkout, commit))) continue;
    for (const file of await deps.git.filesChangedBetween(checkout, `${sha}^`, sha))
      files.add(file);
  }
  return [...files].slice(0, cap);
}
