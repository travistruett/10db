import {
  BatchState,
  ClaimKind,
  TaskStatus,
  WorkstreamState,
  type BatchDto,
  type BatchId,
  type TaskId,
} from '@10db/contracts';
import {
  activeClaims,
  getBatch,
  getLocalCopy,
  getProject,
  getTask,
  getTaskKeptWork,
  insertSystemNotice,
  listLiveWorktrees,
  listWorkstreamPlaces,
  setTaskKeptWork,
  type DbReader,
} from '@10db/db';
import { existsAsEntry } from '../git';
import { owningClaim } from '../guard';
import { batchBaseRef } from './base-ref';
import { batchesWithOpenCards } from './carded-batches';
import { countWorktreeRemoval } from './cleanup-report';
import type { DeliveryContext } from './context';
import { jobKey, JobQueue } from './jobs';
import { KEPT_PREFIX, keptWorkRef } from './kept-work-start';
import { NOTICE_KEY } from './notices';

// A batch whose every run was cancelled stays open with its work in its copy (`keepCancelledWork`), so
// a start soon after goes on in the same copy. Left there, the copy would stay for good. The cleanup
// sweep parks it instead: the work becomes its tasks' saved work, which the next start puts back, and
// the copy is given up.

const PARKED_REASON = 'its run was cancelled and its work saved';

/** What a path held in the copy when its work was saved; null where nothing was there. */
interface SavedPath {
  readonly path: string;
  readonly blob: string | null;
}

interface Claim {
  readonly kind: ClaimKind;
  readonly name: string;
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * The tasks a batch keeps its cancelled runs' work for and nothing else uses the copy of: an open
 * batch in a worktree of its own that carries the kept-work notice, with no pass, fix, pull request,
 * landing copy or open card of its own, and every run cancelled and holding no claim. A task waits
 * when it is still open and its latest run is one of these. None: the batch is not parked.
 */
function waitingTasks(db: DbReader, batch: BatchDto): TaskId[] {
  if (
    batch.state !== BatchState.Open ||
    batch.worktreePath === null ||
    batch.passId != null ||
    batch.ciFixOf !== null ||
    batch.prUrl !== null ||
    !batch.notices.some((notice) => notice.key === NOTICE_KEY.cancelledKept)
  )
    return [];
  if (getLocalCopy(db, batch.id) !== null || batchesWithOpenCards(db).has(batch.id)) return [];
  const runs = listWorkstreamPlaces(db, { batchId: batch.id });
  const settled = runs.every(
    (run) => run.state === WorkstreamState.Cancelled && activeClaims(db, run.id).length === 0,
  );
  if (!settled) return [];
  const waiting = runs.filter(
    (run) =>
      run.taskStatus !== TaskStatus.Cancelled && getTask(db, run.taskId).workstreamId === run.id,
  );
  return [...new Set(waiting.map((run) => run.taskId))];
}

/** The claims that own `paths`, by the partition the guard enforces. */
function owningClaims(db: DbReader, batch: BatchDto, paths: readonly string[]): Claim[] {
  const project = getProject(db, batch.projectId);
  const found = new Map<string, Claim>();
  for (const path of paths) {
    const owner = owningClaim(path, project);
    if (owner.kind === 'area')
      found.set(`area:${owner.name}`, { kind: ClaimKind.Area, name: owner.name });
    if (owner.kind === 'hazards')
      for (const name of owner.names) found.set(`hazard:${name}`, { kind: ClaimKind.Hazard, name });
  }
  return [...found.values()];
}

/** The copy's work as one commit, and what makes it up. */
interface Saved {
  /** The commit: the branch's tip with each uncommitted file as the copy holds it. */
  readonly sha: string;
  /** Where the runs' own work starts: the newest base commit the branch holds. */
  readonly base: string;
  readonly tip: string;
  /** Each uncommitted path the commit took, as hashed from the copy. */
  readonly record: readonly SavedPath[];
  /** Uncommitted secret files, which no commit takes. */
  readonly secrets: readonly string[];
}

/**
 * Saves what the batch's copy holds as a commit no ref names yet: its branch's tip with every
 * uncommitted file but the secret ones. No file, index or branch is touched. Null when the branch is
 * gone or the copy is on another one, which a ship would find and say.
 */
async function save(ctx: DeliveryContext, batch: BatchDto, repo: string): Promise<Saved | null> {
  const { git } = ctx;
  const { worktreePath: copy, branch, baseSha } = batch;
  if (copy === null || branch === null || baseSha === null) return null;
  const tip = await git.branchTip(repo, branch);
  if (tip === null) return null;
  let kept: { sha: string; record: readonly SavedPath[] } = { sha: tip, record: [] };
  let secrets: string[] = [];
  // A copy that is gone left its commits on the branch, which are saved alone.
  if (existsAsEntry(copy)) {
    if ((await git.currentBranch(copy)) !== branch) return null;
    const changed = await git.changedPaths(copy);
    secrets = await git.secretPaths(copy, changed);
    const paths = changed.filter((path) => !secrets.includes(path));
    if (paths.length > 0) kept = await git.recordPaths({ repo: copy, base: tip, paths });
  }
  // A merge of the base brought the base's files in, which are not the runs' work.
  const merged = await git
    .mergeBase(repo, kept.sha, batchBaseRef(ctx.state.db, batch.id))
    .catch((): null => null);
  const base =
    merged !== null && merged !== kept.sha && (await git.isAncestor(repo, baseSha, merged))
      ? merged
      : baseSha;
  return { sha: kept.sha, base, tip, record: kept.record, secrets };
}

/**
 * Sets each task's saved-work ref to the commit, first keeping any work it or the task's record held
 * that the commit does not contain at a ref of its own. Answers what each ref held before, and the
 * sentence that names the ref earlier work went to.
 */
async function pin(
  ctx: DeliveryContext,
  repo: string,
  tasks: readonly TaskId[],
  sha: string,
): Promise<{ before: Map<TaskId, string | null>; aside: Map<TaskId, string> }> {
  const { git } = ctx;
  const refs = new Set(await git.keptRefs(repo, KEPT_PREFIX));
  const before = new Map<TaskId, string | null>();
  const aside = new Map<TaskId, string>();
  for (const taskId of tasks) {
    const ref = keptWorkRef(taskId);
    const held = refs.has(ref) ? await git.commitAt(repo, ref) : null;
    before.set(taskId, held);
    const recorded = getTaskKeptWork(ctx.state.db, taskId)?.keptSha ?? null;
    for (const earlier of new Set([held, recorded])) {
      if (earlier === null || earlier === sha || !(await git.hasCommit(repo, earlier))) continue;
      if (await git.isAncestor(repo, earlier, sha)) continue;
      const own = `${ref}-${earlier.slice(0, 8)}`;
      await git.keepRef(repo, own, earlier);
      aside.set(taskId, `Earlier saved work that this does not contain is at ${own}.`);
    }
    await git.keepRef(repo, ref, sha);
  }
  return { before, aside };
}

/** Puts each task's saved-work ref back to what it held before `pin`. */
async function unpin(
  ctx: DeliveryContext,
  repo: string,
  before: ReadonlyMap<TaskId, string | null>,
): Promise<void> {
  for (const [taskId, held] of before) {
    if (held === null) await ctx.git.deleteKeptRef(repo, keptWorkRef(taskId));
    else await ctx.git.keepRef(repo, keptWorkRef(taskId), held);
  }
}

/** What a task's thread says once its cancelled run's work is saved and its copy given up. */
function savedNotice(
  db: DbReader,
  taskId: TaskId,
  tasks: readonly TaskId[],
  saved: Saved,
  aside: string | undefined,
): string {
  const others = tasks.filter((id) => id !== taskId).map((id) => `"${getTask(db, id).title}"`);
  const parts = [
    `Its run was cancelled, so 10db saved its work at ${keptWorkRef(taskId)} and gave up its copy. The task's next start puts the work back in a new copy.`,
  ];
  if (others.length > 0)
    parts.push(
      `The copy was shared, so the saved work also holds the files of ${others.join(', ')}.`,
    );
  if (aside !== undefined) parts.push(aside);
  if (saved.secrets.length > 0)
    parts.push(
      `10db never commits secret files, so these are not in the saved work: ${saved.secrets.join(', ')}.`,
    );
  return parts.join('\n');
}

/**
 * Puts each file the saved commit took back as the branch's tip has it, in a copy that was given up,
 * so its removal finds nothing that is only there. A file that changed since it was saved is left, and
 * the removal saves it as it does any leftover. A batch a start joined instead is not touched.
 */
async function clear(ctx: DeliveryContext, batchId: BatchId, saved: Saved): Promise<void> {
  const batch = getBatch(ctx.state.db, batchId);
  const copy = batch.worktreePath;
  if (batch.state !== BatchState.Abandoned || copy === null || saved.record.length === 0) return;
  if (!existsAsEntry(copy)) return;
  try {
    const done = await ctx.git.restoreFiles(
      copy,
      saved.record.map((entry) => ({ path: entry.path, from: saved.tip })),
      saved.record,
    );
    if (done.left.length > 0)
      ctx.logger.info({ batchId, paths: done.left }, 'files changed since they were saved stay');
  } catch (error) {
    ctx.logger.warn({ batchId, err: messageOf(error) }, 'saved files not cleared from the copy');
  }
}

/**
 * Parks one batch. The commit is made and pinned first; then, with nothing awaited in between, the
 * batch is read again, the tasks record the commit as their saved work, and the batch is abandoned,
 * so a start that joined the batch meanwhile keeps its copy and one that comes after gets the work
 * put back. The record comes before the abandon: a crash between them leaves an open batch whose
 * work is also saved, never an abandoned one whose work no start restores.
 */
async function park(
  ctx: DeliveryContext,
  abandon: (batchId: BatchId, reason: string) => unknown,
  batch: BatchDto,
  first: boolean,
): Promise<boolean> {
  const db = ctx.state.db;
  const tasks = waitingTasks(db, batch);
  if (tasks.length === 0) return false;
  const repo = getProject(db, batch.projectId).repoPath;
  const saved = await save(ctx, batch, repo);
  if (saved === null) return false;
  // Only secret files changed: there is nothing a start could put back.
  const empty = saved.sha === saved.base;
  const claims = empty
    ? []
    : owningClaims(db, batch, await ctx.git.filesChangedBetween(repo, saved.base, saved.sha));
  const pinned = empty
    ? { before: new Map<TaskId, string | null>(), aside: new Map<TaskId, string>() }
    : await pin(ctx, repo, tasks, saved.sha);

  const now = getBatch(db, batch.id);
  const still = waitingTasks(db, now);
  if (still.length !== tasks.length || tasks.some((taskId) => !still.includes(taskId))) {
    await unpin(ctx, repo, pinned.before);
    return false;
  }
  if (!empty)
    ctx.state.write((w) => {
      for (const taskId of tasks) {
        const all = new Map<string, Claim>();
        for (const claim of [...(getTaskKeptWork(w.tx, taskId)?.claims ?? []), ...claims])
          all.set(`${claim.kind}:${claim.name}`, { kind: claim.kind, name: claim.name });
        setTaskKeptWork(w, taskId, {
          keptSha: saved.sha,
          keptBaseSha: saved.base,
          claims: [...all.values()],
        });
      }
    });
  countWorktreeRemoval(ctx, now, first, () => {
    // Queued ahead of the removal the abandon queues, on the same queue.
    ctx.jobs.run(jobKey(now, JobQueue.Ship), () => clear(ctx, now.id, saved));
    abandon(now.id, PARKED_REASON);
  });
  if (!empty)
    ctx.state.write((w) => {
      for (const taskId of tasks)
        insertSystemNotice(
          w,
          taskId,
          savedNotice(w.tx, taskId, tasks, saved, pinned.aside.get(taskId)),
        );
    });
  return true;
}

/**
 * Parks every batch that only keeps its cancelled runs' work (`waitingTasks`): the work is saved as
 * its tasks' saved work and the batch abandoned, which removes its copy. Answers the batches parked.
 * One that fails is logged and left as it was, for the next sweep.
 */
export async function parkCancelledBatches(
  ctx: DeliveryContext,
  abandon: (batchId: BatchId, reason: string) => unknown,
  first: boolean,
  signal: AbortSignal,
): Promise<Set<BatchId>> {
  const parked = new Set<BatchId>();
  for (const batch of listLiveWorktrees(ctx.state.db)) {
    if (signal.aborted) break;
    try {
      if (!(await park(ctx, abandon, batch, first))) continue;
      parked.add(batch.id);
      ctx.logger.info(
        { batchId: batch.id },
        'cancelled batch parked: its work saved, its copy given up',
      );
    } catch (error) {
      ctx.logger.warn({ batchId: batch.id, err: messageOf(error) }, 'cancelled batch not parked');
    }
  }
  return parked;
}
