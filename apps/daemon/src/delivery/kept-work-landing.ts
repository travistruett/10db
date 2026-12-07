import {
  BatchId,
  BatchState,
  EventType,
  WorkstreamId,
  WorkstreamState,
  type BatchDto,
  type TaskId,
} from '@10db/contracts';
import {
  getBatch,
  getLocalCopy,
  getProject,
  getTaskKeptWork,
  getTaskPutBackWork,
  getWorkstreamRow,
  insertSystemNotice,
  listWorkstreamPlaces,
  setTaskKeptWork,
} from '@10db/db';
import type { EventBus } from '../events';
import { listPaths } from './cards';
import type { DeliveryContext } from './context';
import { jobKey, JobQueue } from './jobs';
import { holdsSavedFiles, KEPT_PREFIX, keptWorkRef, wentBackRef } from './kept-work-start';

// What becomes of saved work that went back into a checkout, once its run or batch ends: what landed is
// forgotten with its ref, and what did not is saved again.

/** The commits a batch's end is judged by: where its own commits start, and what it shipped. */
interface Shipped {
  readonly from: string;
  readonly tip: string;
}

/**
 * Settles saved work that went back, as its work ends. A finished run of a project with no batches
 * (local delivery) has it in Your folder, so its ref goes. A batch that ends is judged by what it
 * shipped; one that closed or was abandoned shipped nothing past where it started.
 */
export function subscribeKeptWorkLanding(bus: EventBus, ctx: DeliveryContext): () => void {
  const db = ctx.state.db;
  return bus.subscribe((event) => {
    if (event.type === EventType.WorkstreamChanged) {
      if (event.data['to'] !== WorkstreamState.Done) return;
      const id = WorkstreamId.safeParse(event.entityId);
      if (!id.success) return;
      const run = getWorkstreamRow(db, id.data);
      if (run.batchId !== null || getTaskKeptWork(db, run.taskId) !== null) return;
      const repo = getProject(db, run.projectId).repoPath;
      ctx.jobs.run(
        jobKey({ projectId: run.projectId, worktreePath: null }, JobQueue.Cut),
        logged(ctx, [run.taskId], async () => {
          const refs = new Set(await ctx.git.keptRefs(repo, KEPT_PREFIX));
          if (refs.has(keptWorkRef(run.taskId))) await forget(ctx, repo, run.taskId);
        }),
      );
      return;
    }
    if (event.type !== EventType.BatchUpdated) return;
    const to = event.data['to'];
    if (to !== BatchState.Shipped && to !== BatchState.Closed && to !== BatchState.Abandoned)
      return;
    const id = BatchId.safeParse(event.entityId);
    if (!id.success) return;
    const batch = getBatch(db, id.data);
    // A pass keeps and deletes its pages' work itself: only a landed pass's refs go here.
    const isPass = (batch.passId ?? null) !== null;
    if (isPass && to === BatchState.Abandoned) return;
    const runs = listWorkstreamPlaces(db, {
      batchId: batch.id,
      ...(isPass ? { states: [WorkstreamState.Done] } : {}),
    });
    const tasks = [...new Set(runs.map((run) => run.taskId))];
    if (tasks.length === 0) return;
    const repo = getProject(db, batch.projectId).repoPath;
    ctx.jobs.run(
      jobKey(batch, JobQueue.Ship),
      logged(ctx, tasks, async () => {
        const refs = new Set(await ctx.git.keptRefs(repo, KEPT_PREFIX));
        // Something of it went back: nothing is recorded as saved, or only the part that did not.
        const back = tasks.filter(
          (taskId) =>
            refs.has(keptWorkRef(taskId)) &&
            (getTaskKeptWork(db, taskId) === null || (!isPass && refs.has(wentBackRef(taskId)))),
        );
        if (back.length === 0) return;
        const shipped = isPass ? null : await shippedBy(ctx, repo, batch, to);
        for (const taskId of back) {
          if (shipped === null) await forget(ctx, repo, taskId);
          else
            await settle(ctx, repo, taskId, {
              shipped,
              abandoned: to === BatchState.Abandoned,
              partial: refs.has(wentBackRef(taskId)),
            });
        }
      }),
    );
  });
}

/** `work`, its failure logged: a ref it did not reach stays. */
function logged(
  ctx: DeliveryContext,
  tasks: readonly TaskId[],
  work: () => Promise<void>,
): () => Promise<void> {
  return async () => {
    try {
      await work();
    } catch (error) {
      ctx.logger.warn(
        { tasks, err: error instanceof Error ? error.message : String(error) },
        'saved work not settled',
      );
    }
  };
}

/** Deletes the task's saved-work refs and what its record left behind. */
async function forget(ctx: DeliveryContext, repo: string, taskId: TaskId): Promise<void> {
  if (getTaskPutBackWork(ctx.state.db, taskId) !== null)
    ctx.state.write((w) => {
      setTaskKeptWork(w, taskId, null);
    });
  await ctx.git.deleteKeptRef(repo, wentBackRef(taskId));
  await ctx.git.deleteKeptRef(repo, keptWorkRef(taskId));
}

async function shippedBy(
  ctx: DeliveryContext,
  repo: string,
  batch: BatchDto,
  to: BatchState,
): Promise<Shipped> {
  const from = batch.ciFixHead ?? batch.baseSha;
  // A batch whose branch was never cut shipped nothing and held no work.
  if (from === null) throw new Error(`batch ${batch.id} has no base to read what shipped from`);
  if (to !== BatchState.Shipped) return { from, tip: from };
  const tip =
    getLocalCopy(ctx.state.db, batch.id)?.candidate ??
    (batch.branch === null ? null : await ctx.git.branchTip(repo, batch.branch));
  if (tip === null) throw new Error(`batch ${batch.id} has no branch to read what shipped from`);
  return { from, tip };
}

/**
 * Judges the files of the task's saved work that went back (`partial`: some stayed saved), forgetting
 * those that landed and saving the others again beside any that never went back.
 */
async function settle(
  ctx: DeliveryContext,
  repo: string,
  taskId: TaskId,
  end: { readonly shipped: Shipped; readonly abandoned: boolean; readonly partial: boolean },
): Promise<void> {
  const { git } = ctx;
  const record = getTaskKeptWork(ctx.state.db, taskId);
  const source = await git.commitAt(repo, end.partial ? wentBackRef(taskId) : keptWorkRef(taskId));
  // Work a park or take-out recorded since is newer than what went back: it stands as it is.
  if (record !== null && !(await holdsSavedFiles(git, repo, source, record))) return;
  const base =
    record?.keptBaseSha ??
    getTaskPutBackWork(ctx.state.db, taskId)?.keptBaseSha ??
    (await git.mergeBase(repo, source, end.shipped.tip)) ??
    end.shipped.tip;
  const all = await git.filesChangedBetween(repo, base, source);
  const stayed = new Set(
    record === null ? [] : await git.filesChangedBetween(repo, base, record.keptSha),
  );
  const wentBack = all.filter((path) => !stayed.has(path));
  const lacking = await notLanded(git, repo, { source, base, paths: wentBack }, end.shipped);
  if (lacking.length === 0) {
    // Nothing landed with an abandoned batch, so its refs all stay.
    if (end.abandoned) return;
    if (record === null) await forget(ctx, repo, taskId);
    else await git.deleteKeptRef(repo, wentBackRef(taskId));
    return;
  }
  const paths = [...stayed, ...lacking].sort();
  await saveAgain(ctx, repo, taskId, {
    source,
    base,
    paths,
    whole: paths.length === all.length,
    lacking,
    recorded: record?.keptSha ?? null,
  });
}

/**
 * Which of `paths` of the saved work at `source` did not land. A file landed when the shipped tip holds
 * its changes, or a commit on the way held them and the file went on to something else; one back as it
 * was before that commit did not.
 */
async function notLanded(
  git: DeliveryContext['git'],
  repo: string,
  saved: { readonly source: string; readonly base: string; readonly paths: readonly string[] },
  { from, tip }: Shipped,
): Promise<string[]> {
  const missingAt = async (commit: string, paths: readonly string[]): Promise<string[]> =>
    paths.length === 0
      ? []
      : git.changesMissing({ repo, tip: commit, other: saved.source, from: saved.base, paths });
  let neverHeld = await missingAt(tip, saved.paths);
  const reverted: string[] = [];
  const commits = neverHeld.length === 0 ? [] : await git.commitsSince(repo, from, tip);
  for (const commit of commits) {
    if (neverHeld.length === 0) break;
    const still = new Set(await missingAt(commit, neverHeld));
    for (const path of neverHeld.filter((p) => !still.has(p))) {
      const before = await git.blobAt(repo, `${commit}^`, path);
      if ((await git.blobAt(repo, tip, path)) === before) reverted.push(path);
    }
    neverHeld = neverHeld.filter((path) => still.has(path));
  }
  return [...neverHeld, ...reverted].sort();
}

/** What is saved again of the work at `source`. */
interface SaveAgain {
  readonly source: string;
  readonly base: string;
  /** Every file to save: those that did not land and those that never went back. */
  readonly paths: readonly string[];
  /** True when that is all of `source`. */
  readonly whole: boolean;
  readonly lacking: readonly string[];
  /** The commit the task recorded as saved when it was judged. */
  readonly recorded: string | null;
}

/** Records the work that did not land as saved again, with the claims its record had. */
async function saveAgain(
  ctx: DeliveryContext,
  repo: string,
  taskId: TaskId,
  { source, base, paths, whole, lacking, recorded }: SaveAgain,
): Promise<void> {
  const ref = keptWorkRef(taskId);
  // A put-back may have narrowed the ref past `source`, and narrowing starts from what it names.
  await ctx.git.keepRef(repo, ref, source);
  const keptSha = whole
    ? source
    : await ctx.git.narrowKeptRef(repo, ref, { sha: source, base }, paths);
  ctx.state.write((w) => {
    const record = getTaskKeptWork(w.tx, taskId);
    if ((record?.keptSha ?? null) !== recorded) return;
    const claims = (record ?? getTaskPutBackWork(w.tx, taskId))?.claims ?? [];
    setTaskKeptWork(w, taskId, { keptSha, keptBaseSha: base, claims });
    insertSystemNotice(
      w,
      taskId,
      `Its saved work went back, but these files did not land with it. They stay saved at ${ref} and go back at the task's next start:\n${listPaths(lacking)}`,
    );
  });
  await ctx.git.deleteKeptRef(repo, wentBackRef(taskId));
}
