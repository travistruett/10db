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
import { KEPT_PREFIX, keptWorkRef } from './kept-work-start';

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
    const tasks = [...new Set(runs.map((run) => run.taskId))].filter(
      (taskId) => getTaskKeptWork(db, taskId) === null,
    );
    if (tasks.length === 0) return;
    const repo = getProject(db, batch.projectId).repoPath;
    ctx.jobs.run(
      jobKey(batch, JobQueue.Ship),
      logged(ctx, tasks, async () => {
        const refs = new Set(await ctx.git.keptRefs(repo, KEPT_PREFIX));
        const saved = tasks.filter((taskId) => refs.has(keptWorkRef(taskId)));
        if (saved.length === 0) return;
        const shipped = isPass ? null : await shippedBy(ctx, repo, batch, to);
        for (const taskId of saved) {
          const lacking = shipped === null ? null : await notLanded(ctx, repo, taskId, shipped);
          if (lacking !== null) await saveAgain(ctx, repo, taskId, lacking);
          // Nothing landed with an abandoned batch, so its refs all stay.
          else if (to !== BatchState.Abandoned) await forget(ctx, repo, taskId);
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

/** Deletes the task's saved-work ref and what its record left behind. */
async function forget(ctx: DeliveryContext, repo: string, taskId: TaskId): Promise<void> {
  if (getTaskPutBackWork(ctx.state.db, taskId) !== null)
    ctx.state.write((w) => {
      setTaskKeptWork(w, taskId, null);
    });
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

/** Saved work some of which did not land: the commit it was kept in, and the files still to save. */
interface Lacking {
  readonly keptSha: string;
  readonly keptBaseSha: string;
  readonly paths: readonly string[];
  /** True when other files of it landed, so only `paths` are saved again. */
  readonly inPart: boolean;
}

/**
 * The files of the task's saved work that did not land, or null when all of it did. A file landed when
 * the shipped tip holds its changes, or a commit on the way held them and the file went on to something
 * else; one back as it was before that commit did not.
 */
async function notLanded(
  ctx: DeliveryContext,
  repo: string,
  taskId: TaskId,
  { from, tip }: Shipped,
): Promise<Lacking | null> {
  const { git } = ctx;
  const keptSha = await git.commitAt(repo, keptWorkRef(taskId));
  const keptBaseSha =
    getTaskPutBackWork(ctx.state.db, taskId)?.keptBaseSha ??
    (await git.mergeBase(repo, keptSha, tip)) ??
    tip;
  const files = await git.filesChangedBetween(repo, keptBaseSha, keptSha);
  const missingAt = async (commit: string, paths: readonly string[]): Promise<string[]> =>
    paths.length === 0
      ? []
      : git.changesMissing({ repo, tip: commit, other: keptSha, from: keptBaseSha, paths });
  let neverHeld = await missingAt(tip, files);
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
  const paths = [...neverHeld, ...reverted].sort();
  return paths.length === 0
    ? null
    : { keptSha, keptBaseSha, paths, inPart: paths.length < files.length };
}

/** Records the work that did not land as saved again, with the claims its record had. */
async function saveAgain(
  ctx: DeliveryContext,
  repo: string,
  taskId: TaskId,
  lacking: Lacking,
): Promise<void> {
  const ref = keptWorkRef(taskId);
  const { keptBaseSha, paths } = lacking;
  const keptSha = lacking.inPart
    ? await ctx.git.narrowKeptRef(repo, ref, { sha: lacking.keptSha, base: keptBaseSha }, paths)
    : lacking.keptSha;
  ctx.state.write((w) => {
    if (getTaskKeptWork(w.tx, taskId) !== null) return;
    const claims = getTaskPutBackWork(w.tx, taskId)?.claims ?? [];
    setTaskKeptWork(w, taskId, { keptSha, keptBaseSha, claims });
    insertSystemNotice(
      w,
      taskId,
      `Its saved work went back, but these files did not land with it. They stay saved at ${ref} and go back at the task's next start:\n${listPaths(paths)}`,
    );
  });
}
