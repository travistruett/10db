import { existsSync } from 'node:fs';
import {
  BRANCH_PREFIX,
  BatchState,
  Delivery,
  EventType,
  PassState,
  PullRequestState,
  WorkstreamId,
  WorkstreamState,
  type BatchId,
  type ProjectDto,
  type ProjectId,
} from '@10db/contracts';
import {
  findRunsByLaneBranch,
  getPass,
  getProject,
  getTaskKeptWork,
  getWorkstreamRow,
  hasAnsweredByFoldKey,
  listBatches,
  listActiveProjects,
} from '@10db/db';
import type { EventBus } from '../events';
import { PrState } from '../github';
import { removeBranch, settleBranch } from './branch-cleanup';
import { batchBranchName, LANE_BRANCH_PREFIX } from './branch-name';
import { branchCardKey, branchCards, detailOf, type CardCommit } from './cards';
import { ghCall, networkCall, post, raise, withdraw, type DeliveryContext } from './context';
import { jobKey, JobQueue } from './jobs';
import { landedLaneRef } from './lane-branch';
import { ghDown } from './pr-watch';

/**
 * Deletes the local branch of every shipped task whose pull request merged, in each pull request
 * project. The branch goes only when GitHub says what the pull request's head was and the local
 * tip is that commit or one behind it, so a branch holding a commit the pull request never
 * carried stays. A branch checked out in the main checkout or a worktree stays too, and the next
 * run tries again. A gh failure ends the run: every later read would fail the same way. Any other
 * failure is about one branch: it is logged and the branches after it are still swept. It never
 * rejects, and git is only asked when some merged task still has its branch.
 */
export async function removeMergedBranches(
  ctx: DeliveryContext,
  signal: AbortSignal,
): Promise<void> {
  for (const project of listActiveProjects(ctx.state.db)) {
    if (project.delivery !== Delivery.PullRequest || !existsSync(project.repoPath)) continue;
    const merged = listBatches(ctx.state.db, {
      projectId: project.id,
      states: [BatchState.Shipped],
    }).filter(
      (b) =>
        b.pr?.state === PullRequestState.Merged &&
        b.branch?.startsWith(BRANCH_PREFIX) &&
        // A closed pass's branch and its tracking ref are what its Move and realignment read
        // (Workbench spec §5.3): they stay until the pass has settled.
        (b.passId == null || getPass(ctx.state.db, b.passId).state === PassState.Settled),
    );
    if (merged.length === 0) continue;
    try {
      const local = new Set(
        (await ctx.git.localBranches(project.repoPath, BRANCH_PREFIX)).map((b) => b.name),
      );
      for (const batch of merged) {
        const { branch, repo, prUrl } = batch;
        if (branch === null || repo === null || prUrl === null || !local.has(branch)) continue;
        if (signal.aborted) return;
        try {
          await sweepOne(ctx, project.repoPath, { id: batch.id, branch, repo, prUrl }, signal);
        } catch (error) {
          if (stopped(signal)) return;
          // gh being down fails every later read the same way: end the run, as before.
          if (ghDown(error)) throw error;
          // Anything else is about this branch alone, and must not hold back the ones after it: the
          // oldest merged branch would otherwise block every other for ever.
          ctx.logger.warn(
            { batchId: batch.id, branch, err: detailOf(error) },
            'merged branch not swept',
          );
        }
      }
    } catch (error) {
      if (signal.aborted) return;
      ctx.logger.warn({ projectId: project.id, err: detailOf(error) }, 'merged branches not swept');
    }
  }
}

/** Whether the daemon stopped; a function, so a check after an await is not read as the one before. */
const stopped = (signal: AbortSignal): boolean => signal.aborted;

/**
 * The head of each merged pull request already read, by URL, for each `gh`: it never changes, so a
 * branch that stays is not asked about again every round.
 */
const mergedHeads = new WeakMap<DeliveryContext['gh'], Map<string, string>>();

/** The head the pull request merged at, as GitHub reports it, or null when it has not merged. */
async function mergedHead(
  ctx: DeliveryContext,
  batch: { repo: string; prUrl: string },
  signal: AbortSignal,
): Promise<string | null> {
  const known = mergedHeads.get(ctx.gh) ?? new Map<string, string>();
  mergedHeads.set(ctx.gh, known);
  const kept = known.get(batch.prUrl);
  if (kept !== undefined) return kept;
  const read = await ctx.gh.prStatus({ repo: batch.repo, ref: batch.prUrl }, ghCall(ctx, signal));
  const head = read?.state === PrState.Merged ? read.headSha : null;
  if (head !== null) known.set(batch.prUrl, head);
  return head;
}

/**
 * Deletes one merged task's branch if the pull request's head, as GitHub reports it now, carries
 * everything the branch holds. A head this repository lacks (a commit GitHub made, such as a branch
 * update) is fetched first; when it can't be had, the branch stays, since nothing says what the
 * branch holds beyond it.
 */
async function sweepOne(
  ctx: DeliveryContext,
  repoPath: string,
  batch: { id: BatchId; branch: string; repo: string; prUrl: string },
  signal: AbortSignal,
): Promise<void> {
  const { branch } = batch;
  const head = await mergedHead(ctx, batch, signal);
  if (head === null) return;
  const memo: { known?: Promise<boolean> } = {};
  const headHere = (): Promise<boolean> => (memo.known ??= haveCommit(ctx, repoPath, head, signal));
  const removal = await removeBranch(
    ctx.git,
    repoPath,
    branch,
    async (tip) => tip === head || ((await headHere()) && ctx.git.isAncestor(repoPath, tip, head)),
  );
  ctx.logger.info({ batchId: batch.id, branch, removal: removal.kind }, 'merged branch swept');
}

/** Whether `repoPath` holds commit `sha`, fetching it from origin once if it does not. */
export async function haveCommit(
  ctx: DeliveryContext,
  repoPath: string,
  sha: string,
  signal: AbortSignal,
): Promise<boolean> {
  if (await ctx.git.hasCommit(repoPath, sha)) return true;
  try {
    await ctx.git.fetchCommit(repoPath, sha, networkCall(ctx, signal));
  } catch (error) {
    if (signal.aborted) throw error;
    ctx.logger.warn({ repoPath, sha, err: detailOf(error) }, 'pull request head not fetched');
    return false;
  }
  return ctx.git.hasCommit(repoPath, sha);
}

/**
 * Settles, at startup, the branch of every ABANDONED batch whose worktree is gone and whose branch
 * is still local: one abandoned before 10db cleaned branches, or in a shared checkout whose settle
 * failed. Like the end of the batch, it deletes a branch still at its base and offers one holding
 * commits on a card. A batch whose card the builder answered (Keep, or a Delete Branch git refused)
 * is left, so Keep holds across restarts; a worktree still kept is left to its own card. Git is
 * asked once per project unless some batch's branch is still local. It never rejects.
 */
export async function settleAbandonedBranches(ctx: DeliveryContext): Promise<void> {
  for (const project of listActiveProjects(ctx.state.db)) {
    if (!existsSync(project.repoPath)) continue;
    const abandoned = listBatches(ctx.state.db, {
      projectId: project.id,
      states: [BatchState.Abandoned],
    }).filter(
      (b) =>
        b.worktreePath === null &&
        b.branch?.startsWith(BRANCH_PREFIX) &&
        !hasAnsweredByFoldKey(ctx.state.db, project.id, branchCardKey.offer(b.id)),
    );
    if (abandoned.length === 0) continue;
    try {
      const local = new Set(
        (await ctx.git.localBranches(project.repoPath, BRANCH_PREFIX)).map((b) => b.name),
      );
      for (const batch of abandoned)
        if (batch.branch !== null && local.has(batch.branch)) await settleBranch(ctx, batch.id);
    } catch (error) {
      ctx.logger.warn(
        { projectId: project.id, err: detailOf(error) },
        'abandoned branches not settled',
      );
    }
  }
}

type LaneSweepContext = Pick<DeliveryContext, 'state' | 'git' | 'logger'>;

/**
 * Deletes each Commit Directly lane branch nothing needs: every run pinned to it is Done, so its
 * work has landed or it had none to land, and no run's task has saved work. The branch of a run in
 * any other state may hold the only copy of its work, and stays, as does one no run names or one
 * git has checked out. The tip is kept at the run's landed ref before the branch goes, so the run's
 * commits are still read. With `only`, that project alone. It never rejects.
 */
export async function sweepLandedLaneBranches(
  ctx: LaneSweepContext,
  only?: ProjectId,
): Promise<void> {
  const { db } = ctx.state;
  for (const project of listActiveProjects(db)) {
    if ((only !== undefined && project.id !== only) || !existsSync(project.repoPath)) continue;
    try {
      const repo = project.repoPath;
      for (const { name } of await ctx.git.localBranches(repo, LANE_BRANCH_PREFIX)) {
        const runs = findRunsByLaneBranch(db, project.id, name);
        const finished = runs.every(
          (run) =>
            getWorkstreamRow(db, run.id).state === WorkstreamState.Done &&
            getTaskKeptWork(db, run.taskId) === null,
        );
        if (runs.length === 0 || !finished) continue;
        // `removeBranch` asks about the branch's tip first, then about its remote-tracking ref's,
        // which holds something else if it is asked about, and stays.
        const seen: { tip: string | null } = { tip: null };
        const removal = await removeBranch(ctx.git, repo, name, async (sha) => {
          if (seen.tip !== null) return false;
          seen.tip = sha;
          for (const run of runs) await ctx.git.keepRef(repo, landedLaneRef(run.id), sha);
          return true;
        });
        if (removal.kind === 'removed')
          ctx.logger.info(
            { projectId: project.id, branch: name, tip: seen.tip },
            'landed lane branch deleted',
          );
      }
    } catch (error) {
      ctx.logger.warn(
        { projectId: project.id, err: detailOf(error) },
        'landed lane branches not swept',
      );
    }
  }
}

/** Queues `sweepLandedLaneBranches` for one project behind its Your-folder git work. */
export function queueLandedLaneSweep(
  ctx: LaneSweepContext & Pick<DeliveryContext, 'jobs'>,
  projectId: ProjectId,
): void {
  ctx.jobs.run(jobKey({ projectId, worktreePath: null }, JobQueue.Cut), () =>
    sweepLandedLaneBranches(ctx, projectId),
  );
}

/** Sweeps a project's lane branches when one of its lane runs is Done. */
export function subscribeLandedLaneSweep(
  bus: EventBus,
  ctx: LaneSweepContext & Pick<DeliveryContext, 'jobs'>,
): () => void {
  return bus.subscribe((event) => {
    if (event.type !== EventType.WorkstreamChanged) return;
    if (event.data['to'] !== WorkstreamState.Done) return;
    const id = WorkstreamId.safeParse(event.entityId);
    if (!id.success) return;
    const run = getWorkstreamRow(ctx.state.db, id.data);
    if (run.laneBranch !== null) queueLandedLaneSweep(ctx, run.projectId);
  });
}

/** The local `10db/` branches of `project` that no batch names. */
async function strayBranchesOf(ctx: DeliveryContext, project: ProjectDto): Promise<string[]> {
  // A batch being cut records its branch only after making it, and its name is fixed by its
  // title and id, so the branch such a cut may already have made is named too.
  const named = new Set(
    listBatches(ctx.state.db, { projectId: project.id }).map((batch) =>
      batch.state === BatchState.Cutting && batch.passId == null
        ? batchBranchName(batch.title, batch.id)
        : batch.branch,
    ),
  );
  // A lane branch holds a Your-folder run's commits, which may be all that is left of its work.
  return (await ctx.git.localBranches(project.repoPath, BRANCH_PREFIX))
    .map((b) => b.name)
    .filter((name) => !named.has(name) && !name.startsWith(LANE_BRANCH_PREFIX));
}

/** A `10db/` branch no batch names, with the commits on it found on no other branch and not on origin. */
interface HeldStray {
  readonly branch: string;
  readonly commits: readonly CardCommit[];
}

/**
 * Deletes each `10db/` branch no batch names whose tip is on another branch or on origin, since
 * nothing on it can be lost, and posts one Activity line naming the tip and where it is. A branch
 * holding commits found nowhere else is returned with them; one git has checked out and that holds
 * nothing of its own is left for a later sweep.
 */
async function sweepStrayBranches(ctx: DeliveryContext, project: ProjectDto): Promise<HeldStray[]> {
  const repo = project.repoPath;
  const held: HeldStray[] = [];
  for (const branch of await strayBranchesOf(ctx, project)) {
    // `removeBranch` asks about the branch's tip first, then about its remote-tracking ref's.
    const tip: { sha: string | null; heldBy: readonly string[] } = { sha: null, heldBy: [] };
    const removal = await removeBranch(ctx.git, repo, branch, async (sha) => {
      const holders = await ctx.git.refsHolding(repo, sha, branch);
      if (tip.sha === null) Object.assign(tip, { sha, heldBy: holders });
      return holders.length > 0;
    });
    if (removal.kind === 'removed' && tip.sha !== null) {
      ctx.logger.info({ projectId: project.id, branch, tip: tip.sha }, 'stray branch deleted');
      post(ctx.inbox, project.id, branchCards.strayBranchDeleted(branch, tip.sha, tip.heldBy));
      continue;
    }
    if (removal.kind !== 'kept' && removal.kind !== 'checked_out') continue;
    const commits = await ctx.git.commitsOnlyOn(repo, branch);
    if (commits.length > 0) held.push({ branch, commits });
  }
  return held;
}

/**
 * Cleans up the local `10db/` branches no batch names, in one pass per project. A branch whose tip is
 * on another branch or on origin is deleted with an Activity line. The rest hold commits found
 * nowhere else, so 10db has no record of making them and lists them, with those commits, in one card,
 * and deletes them only when the builder answers Delete Them. The card is withdrawn once none is
 * left. It never rejects.
 */
export async function listStrayBranches(ctx: DeliveryContext): Promise<void> {
  for (const project of listActiveProjects(ctx.state.db)) {
    if (
      (project.delivery !== Delivery.PullRequest && !project.localCopies) ||
      !existsSync(project.repoPath)
    )
      continue;
    try {
      const held = await sweepStrayBranches(ctx, project);
      if (held.length > 0) raise(ctx.inbox, project.id, branchCards.withoutBatch(held));
      else withdraw(ctx.state, ctx.inbox, project.id, [branchCardKey.withoutBatch]);
    } catch (error) {
      ctx.logger.warn({ projectId: project.id, err: detailOf(error) }, 'stray branches not listed');
    }
  }
}

/**
 * Carries out Delete Them: deletes exactly the branches the card `listed`, and of those only ones that
 * are still local and still name no batch. A branch git has checked out stays and is named on the card
 * that is raised again for what is left. It never rejects.
 */
export async function deleteListedStrayBranches(
  ctx: DeliveryContext,
  projectId: ProjectId,
  listed: readonly string[],
): Promise<void> {
  try {
    const project = getProject(ctx.state.db, projectId);
    const stray = new Set(await strayBranchesOf(ctx, project));
    const checkedOut: { branch: string; path: string }[] = [];
    for (const branch of listed) {
      if (!stray.has(branch)) continue;
      const removal = await removeBranch(ctx.git, project.repoPath, branch, () =>
        Promise.resolve(true),
      );
      if (removal.kind === 'checked_out') checkedOut.push({ branch, path: removal.path });
      else ctx.logger.info({ projectId, branch, removal: removal.kind }, 'stray branch deleted');
    }
    const left = await sweepStrayBranches(ctx, project);
    if (left.length > 0) raise(ctx.inbox, projectId, branchCards.withoutBatch(left, checkedOut));
  } catch (error) {
    ctx.logger.warn({ projectId, err: detailOf(error) }, 'stray branches not deleted');
  }
}
