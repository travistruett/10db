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
  type BatchDto,
  type BatchId,
  type ProjectDto,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import {
  activeClaims,
  findRunsByLaneBranch,
  getPass,
  getProject,
  getTask,
  getTaskKeptWork,
  getWorkstreamRow,
  listAnsweredByFoldKey,
  listBatches,
  listActiveProjects,
  type DbReader,
} from '@10db/db';
import type { EventBus } from '../events';
import { PrState } from '../github';
import { neverRetried } from '../team';
import { removeBranch, settleBranch } from './branch-cleanup';
import { batchBranchName, LANE_BRANCH_PREFIX, TRY_PREFIX } from './branch-name';
import { BranchChoice, branchCardKey, branchCards, detailOf, type CardCommit } from './cards';
import { ghCall, networkCall, post, raise, withdraw, type DeliveryContext } from './context';
import { jobKey, JobQueue } from './jobs';
import { keepTip } from './kept-tip';
import { abandonedRef, landedLaneRef } from './lane-branch';
import { ghDown } from './pr-watch';

/**
 * Deletes the local branch of every shipped task whose pull request merged, in each pull request
 * project. The branch goes once GitHub says what the pull request's head was: outright when the
 * local tip is that commit or one behind it, and otherwise after the tip is kept at the batch's
 * abandoned ref, with a notice, so commits the pull request never carried are not lost. A branch
 * checked out in the main checkout or a worktree stays, and the next run tries again; one whose
 * head cannot be had stays too. Why a branch stays is logged once. A gh failure ends the run: every
 * later read would fail the same way. Any other failure is about one branch: it is logged and the
 * branches after it are still swept. It never rejects, and git is only asked when some merged task
 * still has its branch.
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
          await sweepOne(ctx, project.repoPath, { ...batch, branch, repo, prUrl }, signal);
        } catch (error) {
          if (stopped(signal)) return;
          // gh being down fails every later read the same way: end the run, as before.
          if (ghDown(error)) throw error;
          // Anything else is about this branch alone, and must not hold back the ones after it: the
          // oldest merged branch would otherwise block every other for ever.
          const err = detailOf(error);
          if (unsaid(ctx, batch.id, null, err))
            ctx.logger.warn({ batchId: batch.id, branch, err }, 'merged branch not swept');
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

/** Why a merged task's branch stays, beyond git having it checked out. */
const BranchStays = {
  HeadNotFetched: "the pull request's head could not be fetched",
  TipNotKept: 'its tip could not be kept under refs/10db/',
  NotDeleted: 'git would not delete it: it moved, or a ref is locked',
} as const;

/** What was last said of a merged branch that stays. */
interface Said {
  readonly tip: string | null;
  readonly why: string;
}

/** What was said of each merged branch that stays, by batch, for each `gh`. A restart says it again. */
const saidOfBranches = new WeakMap<DeliveryContext['gh'], Map<BatchId, Said>>();

/** Whether this tip or reason has not been said of the batch's branch yet; it counts as said now. */
function unsaid(ctx: DeliveryContext, id: BatchId, tip: string | null, why: string): boolean {
  const said = saidOfBranches.get(ctx.gh) ?? new Map<BatchId, Said>();
  saidOfBranches.set(ctx.gh, said);
  const last = said.get(id);
  said.set(id, { tip, why });
  return last?.tip !== tip || last.why !== why;
}

/**
 * Deletes one merged task's branch. When the pull request's head, as GitHub reports it now, carries
 * everything the branch holds, it just goes; when it does not, the tip is kept at the batch's
 * abandoned ref first and a notice says how to bring it back. A head this repository lacks (a commit
 * GitHub made, such as a branch update) is fetched first; when it can't be had, the branch stays,
 * since nothing says what the branch holds beyond it, and it is not fetched again until the branch
 * moves.
 */
async function sweepOne(
  ctx: DeliveryContext,
  repoPath: string,
  batch: BatchDto & { branch: string; repo: string; prUrl: string },
  signal: AbortSignal,
): Promise<void> {
  const { branch } = batch;
  const head = await mergedHead(ctx, batch, signal);
  if (head === null) return;
  const tip = await ctx.git.branchTip(repoPath, branch);
  const last = saidOfBranches.get(ctx.gh)?.get(batch.id);
  if (
    last?.why === BranchStays.HeadNotFetched &&
    last.tip === tip &&
    !(await ctx.git.hasCommit(repoPath, head))
  )
    return;
  const memo: { known?: Promise<boolean> } = {};
  const headHere = (): Promise<boolean> => (memo.known ??= haveCommit(ctx, repoPath, head, signal));
  // `removeBranch` asks about the branch's tip first, then about its remote-tracking ref's, which
  // goes only when the head carries it: the tip alone is kept.
  const seen: { tip: string | null; kept: string | null; why: string } = {
    tip: null,
    kept: null,
    why: BranchStays.NotDeleted,
  };
  const removal = await removeBranch(ctx.git, repoPath, branch, async (sha) => {
    const first = seen.tip === null;
    if (first) seen.tip = sha;
    if (sha === head) return true;
    if (!(await headHere())) {
      if (first) seen.why = BranchStays.HeadNotFetched;
      return false;
    }
    if (await ctx.git.isAncestor(repoPath, sha, head)) return true;
    if (!first) return false;
    seen.kept = await keepTip(ctx.git, repoPath, [abandonedRef(batch.id)], sha);
    if (seen.kept === null) seen.why = BranchStays.TipNotKept;
    return seen.kept !== null;
  });
  if (removal.kind === 'absent' || removal.kind === 'foreign') return;
  if (removal.kind === 'removed') {
    ctx.logger.info(
      { batchId: batch.id, branch, removal: removal.kind, tip: seen.tip, kept: seen.kept },
      'merged branch swept',
    );
    if (seen.kept !== null)
      post(ctx.inbox, batch.projectId, branchCards.mergedBranchDeleted(batch, seen.kept));
    return;
  }
  const why = removal.kind === 'checked_out' ? `it is checked out in ${removal.path}` : seen.why;
  if (unsaid(ctx, batch.id, tip, why))
    ctx.logger.info(
      { batchId: batch.id, branch, removal: removal.kind, why },
      'merged branch kept',
    );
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
 * is still local: one abandoned before 10db cleaned branches, one git had checked out, or one in a
 * shared checkout whose settle failed. Like the end of the batch (`settleBranch`), it deletes the
 * branch, keeping its tip at the batch's abandoned ref. A batch whose offer card the builder last
 * answered Keep is left, so Keep holds across restarts; one answered Delete Branch that git refused
 * is taken; a worktree still kept is left to its own card. Git is asked once per project
 * unless some batch's branch is still local. It never rejects.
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
        listAnsweredByFoldKey(ctx.state.db, project.id, branchCardKey.offer(b.id))[0]?.answer
          ?.choice !== BranchChoice.Keep,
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

const isRef = (ref: string | null): ref is string => ref !== null;

/**
 * Where an ended run's lane tip is kept before its branch goes, or null while something may still
 * need the branch. A Done run's work landed or it had none: its landed ref. A cancelled run, or a
 * failed one Retry can never take again (`neverRetried`), ended without landing: its abandoned ref.
 * A run still holding claims owes a park that writes to the branch, and a task with saved work may
 * put it back from there, so neither goes.
 */
function keptRefOfEnded(db: DbReader, run: { id: WorkstreamId; taskId: TaskId }): string | null {
  if (getTaskKeptWork(db, run.taskId) !== null || activeClaims(db, run.id).length > 0) return null;
  const row = getWorkstreamRow(db, run.id);
  switch (row.state) {
    case WorkstreamState.Done:
      return landedLaneRef(run.id);
    case WorkstreamState.Cancelled:
      return abandonedRef(run.id);
    case WorkstreamState.Failed:
      return neverRetried(row, getTask(db, run.taskId)) === null ? null : abandonedRef(run.id);
    case WorkstreamState.Queued:
    case WorkstreamState.Held:
    case WorkstreamState.Starting:
    case WorkstreamState.Running:
    case WorkstreamState.Verifying:
    case WorkstreamState.WaitingHuman:
    case WorkstreamState.PausedLimit:
      return null;
  }
}

/**
 * Deletes each Commit Directly lane branch nothing needs: every run pinned to it has ended for good
 * (`keptRefOfEnded`). The branch of a run that may still go on holds the only copy of its work, and
 * stays, as does one no run names or one git has checked out. Each run's tip is kept at its ref before
 * the branch goes, so its commits are still read. With `only`, that project alone. It never rejects.
 */
export async function sweepEndedLaneBranches(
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
        const refs = runs.map((run) => keptRefOfEnded(db, run));
        if (runs.length === 0 || refs.includes(null)) continue;
        // `removeBranch` asks about the branch's tip first, then about its remote-tracking ref's,
        // which holds something else if it is asked about, and stays.
        const seen: { tip: string | null; kept: string | null } = { tip: null, kept: null };
        const removal = await removeBranch(ctx.git, repo, name, async (sha) => {
          if (seen.tip !== null) return false;
          seen.tip = sha;
          seen.kept = await keepTip(ctx.git, repo, refs.filter(isRef), sha);
          return seen.kept !== null;
        });
        if (removal.kind === 'removed')
          ctx.logger.info(
            { projectId: project.id, branch: name, tip: seen.tip, kept: seen.kept },
            'ended lane branch deleted',
          );
      }
    } catch (error) {
      ctx.logger.warn(
        { projectId: project.id, err: detailOf(error) },
        'ended lane branches not swept',
      );
    }
  }
}

/** Queues `sweepEndedLaneBranches` for one project behind its Your-folder git work. */
export function queueLaneBranchSweep(
  ctx: LaneSweepContext & Pick<DeliveryContext, 'jobs'>,
  projectId: ProjectId,
): void {
  ctx.jobs.run(jobKey({ projectId, worktreePath: null }, JobQueue.Cut), () =>
    sweepEndedLaneBranches(ctx, projectId),
  );
}

/** The run states after which a lane branch may be swept: a failed run's goes once its task is closed. */
const ENDED: readonly unknown[] = [
  WorkstreamState.Done,
  WorkstreamState.Cancelled,
  WorkstreamState.Failed,
];

/** Sweeps a project's lane branches when one of its lane runs ends. */
export function subscribeLaneBranchSweep(
  bus: EventBus,
  ctx: LaneSweepContext & Pick<DeliveryContext, 'jobs'>,
): () => void {
  return bus.subscribe((event) => {
    if (event.type !== EventType.WorkstreamChanged) return;
    if (!ENDED.includes(event.data['to'])) return;
    const id = WorkstreamId.safeParse(event.entityId);
    if (!id.success) return;
    const run = getWorkstreamRow(ctx.state.db, id.data);
    if (run.laneBranch !== null) queueLaneBranchSweep(ctx, run.projectId);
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
  // A command test removes its own branch, after the teardown that may need its copy.
  return (await ctx.git.localBranches(project.repoPath, BRANCH_PREFIX))
    .map((b) => b.name)
    .filter(
      (name) =>
        !named.has(name) && !name.startsWith(LANE_BRANCH_PREFIX) && !name.startsWith(TRY_PREFIX),
    );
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
