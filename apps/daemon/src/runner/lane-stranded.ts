import { endedOnBranch, WorkstreamState, type ProjectId, type WorkstreamId } from '@10db/contracts';
import {
  activeClaims,
  getProject,
  getWorkstreamRow,
  listWorkstreamPlaces,
  type DbReader,
  type WorkstreamRow,
} from '@10db/db';
import {
  folderOwners,
  jobKey,
  JobQueue,
  laneBranchOf,
  pathsLanesCommitted,
  type LaneBranch,
} from '../delivery';
import { CardTier, postNotice } from '../inbox';
import { recordKeptWork, type ParkContext } from './lane-park';

/** The states a run that is not working can hold its lane's files in Your folder in. */
const IDLE_STATES: readonly WorkstreamState[] = [
  WorkstreamState.Queued,
  WorkstreamState.Held,
  WorkstreamState.PausedLimit,
  WorkstreamState.Failed,
];

/**
 * Whether the run is one whose files in Your folder nothing protects or parks: it works on a lane
 * branch, is not working or waiting to be verified (a verification reads its files), and holds no claim.
 * A run that holds claims owes an ordinary park instead.
 */
export function isUnclaimedIdleLane(
  db: DbReader,
  row: WorkstreamRow,
  isRunning: (id: WorkstreamId) => boolean,
): boolean {
  return (
    laneBranchOf(row) !== null &&
    IDLE_STATES.includes(row.state) &&
    // A run held on its branch owes a park (`owedPark`) or keeps its claims: its files are never stranded.
    !endedOnBranch(row) &&
    // A failed run's gate is over; a waiting run about to be verified keeps the files its gate reads.
    (row.state === WorkstreamState.Failed || row.nextAction.kind !== 'verify') &&
    row.currentSessionId === null &&
    row.leaseOwner === null &&
    !isRunning(row.id) &&
    activeClaims(db, row.id).length === 0
  );
}

/** The project's runs in its own folder that `isUnclaimedIdleLane` holds for, oldest first. */
export function unclaimedIdleLanes(
  db: DbReader,
  projectId: ProjectId,
  isRunning: (id: WorkstreamId) => boolean,
): WorkstreamRow[] {
  return listWorkstreamPlaces(db, { projectId, states: IDLE_STATES })
    .filter((place) => place.worktreePath === null)
    .map((place) => getWorkstreamRow(db, place.id))
    .filter((row) => isUnclaimedIdleLane(db, row, isRunning));
}

const UNFINISHED_STATES = Object.values(WorkstreamState).filter(
  (state) => state !== WorkstreamState.Done && state !== WorkstreamState.Cancelled,
);

interface Stranded {
  readonly row: WorkstreamRow;
  readonly lane: LaneBranch;
  readonly paths: readonly string[];
}

/**
 * Takes out of Your folder the files that idle runs with no claim left there: each changed file whose
 * bytes are what such a run's lane commits made it goes back to the base's version, whichever task's
 * claim covers its path now (a park leaves such a file as the lane's work, so nothing else moves it),
 * after the run's lane tip is recorded as its task's kept work with the claims that own what the lane
 * changed, so its next start claims them and puts the work back. Nothing is committed: the bytes are
 * on the lane already. A file that differs from every such lane's tip and a secret are left as they
 * are. Runs on the project's Cut queue with the folder's git turn, as a park
 * does; safe to rerun. `hold` keeps a task's runs from launching while its files move, and answers
 * null for a task whose park is in flight. Resolves with the paths put back.
 */
export function sweepStrandedLanes(
  ctx: ParkContext,
  projectId: ProjectId,
  isRunning: (id: WorkstreamId) => boolean,
  hold: (row: WorkstreamRow) => (() => void) | null,
  signal: AbortSignal,
): Promise<string[]> {
  return new Promise<string[]>((resolve, reject) => {
    ctx.jobs.run(jobKey({ projectId, worktreePath: null }, JobQueue.Cut), async (cut) => {
      const either = AbortSignal.any([signal, cut]);
      let token: symbol;
      try {
        token = await ctx.folderHold.reserveGitWhenFree(
          projectId,
          'taking idle runs’ files out of Your folder',
          { signal: either },
        );
      } catch {
        // Cancelled by a shutdown: the next sweep finds the same files.
        resolve([]);
        return;
      }
      const releases: (() => void)[] = [];
      try {
        resolve(await sweep(ctx, projectId, isRunning, hold, releases));
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      } finally {
        for (const release of releases) release();
        ctx.folderHold.releaseGit(token);
      }
    });
  });
}

async function sweep(
  ctx: ParkContext,
  projectId: ProjectId,
  isRunning: (id: WorkstreamId) => boolean,
  hold: (row: WorkstreamRow) => (() => void) | null,
  releases: (() => void)[],
): Promise<string[]> {
  const db = ctx.state.db;
  const { git } = ctx;
  const checkout = getProject(db, projectId).repoPath;
  const idle = unclaimedIdleLanes(db, projectId, isRunning);
  if (idle.length === 0) return [];
  const changed = await git.changedPaths(checkout);
  if (changed.length === 0) return [];
  // A secret is never hashed.
  const secret = new Set(await git.secretPaths(checkout, changed));
  const plain = changed.filter((p) => !secret.has(p));
  if (plain.length === 0) return [];
  const owners = folderOwners(db, projectId, plain);
  /** Whether a run of `row`'s own task holds the claim that owns the path: its park moves it. */
  const ownedByTask = (row: WorkstreamRow, path: string): boolean => {
    const owner = owners.get(path) ?? null;
    return owner !== null && getWorkstreamRow(db, owner).taskId === row.taskId;
  };
  const head = await git.currentBranch(checkout);
  // A file a run that is not idle committed alike is that run's work too, and stays for its session.
  const idleIds = new Set(idle.map((row) => row.id));
  const busy = listWorkstreamPlaces(db, { projectId, states: UNFINISHED_STATES })
    .filter((place) => place.worktreePath === null && !idleIds.has(place.id))
    .map((place) => place.id);
  const theirs = await pathsLanesCommitted(git, db, checkout, busy, plain);
  /** The blob each found path held when it was matched to a lane tip: the restore writes over no other. */
  const matched = new Map<string, string | null>();

  const found: Stranded[] = [];
  let baseTip: string | null = null;
  for (const row of idle) {
    const lane = laneBranchOf(row);
    if (lane === null) continue;
    // Files go back to the base's version only while the folder is on the base.
    if (lane.base !== head) continue;
    const free = plain.filter((p) => !theirs.has(p) && !ownedByTask(row, p));
    const paths = [...(await pathsLanesCommitted(git, db, checkout, [row.id], free))].sort();
    if (paths.length === 0) continue;
    const tip = await git.branchTip(checkout, lane.lane);
    baseTip = await git.branchTip(checkout, lane.base);
    if (tip === null || baseTip === null) continue;
    const release = hold(row);
    if (release === null) continue;
    releases.push(release);
    // The start's put-back writes only what the run's claims own, so the record names the claims
    // that own everything the lane changed, not just the files found here.
    const forkedAt = (await git.mergeBase(checkout, tip, baseTip)) ?? baseTip;
    const recorded = await recordKeptWork(ctx, row, {
      checkout,
      keptSha: tip,
      baseTip,
      paths: await git.filesChangedBetween(checkout, forkedAt, tip),
      allowed: (now) => isUnclaimedIdleLane(db, now, isRunning),
    });
    if (recorded === null) continue;
    for (const entry of await git.blobsAt(checkout, tip, paths))
      matched.set(entry.path, entry.blob);
    found.push({ row, lane, paths });
  }
  if (found.length === 0 || baseTip === null) return [];

  // One restore for every run: a file two lanes committed alike is put back once.
  const from = baseTip;
  const all = [...new Set(found.flatMap((s) => s.paths))].sort();
  // A file written since it was matched holds bytes no branch has: the restore leaves it as it is.
  const restored = await git.restoreFiles(
    checkout,
    all.map((path) => ({ path, from })),
    all.map((path) => ({ path, blob: matched.get(path) ?? null })),
  );
  const written = new Set(restored.written);
  ctx.state.write((w) => {
    for (const { row, lane, paths } of found) {
      const out = paths.filter((p) => written.has(p));
      if (out.length === 0) continue;
      postNotice(w, {
        projectId,
        tier: CardTier.Notice,
        taskId: row.taskId,
        key: `lane-stranded:${row.taskId}`,
        tone: 'info',
        line: `This task’s files are out of Your folder; its work is kept on branch ${lane.lane}`,
        body: `This task’s run is not working and holds no areas, but ${String(out.length)} of its files were still in Your folder, where other tasks’ checks read them. They are back to ${lane.base}: ${out.join(', ')}. The work is on branch ${lane.lane}, and the run’s next start puts it back.`,
      });
    }
  });
  ctx.logger.info(
    { projectId, runs: found.map((s) => s.row.id), paths: restored.written.length },
    'idle runs’ files taken out of Your folder',
  );
  return restored.written;
}
