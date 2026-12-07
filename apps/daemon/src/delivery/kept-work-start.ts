import {
  BatchState,
  WorkstreamState,
  type TaskId,
  type WorkstreamDto,
  type WorkstreamId,
} from '@10db/contracts';
import {
  activeClaims,
  getBatch,
  getProject,
  getTask,
  getTaskKeptWork,
  getWorkstream,
  passHoldingTask,
  type DbReader,
  type TaskKeptWork,
} from '@10db/db';
import type { Git } from '../git';
import { checkoutOf } from './checkout';
import type { DeliveryContext } from './context';
import type { PutBackHolding } from './pass-open';
import { jobKey, JobQueue } from './jobs';

// Workbench spec §5.4, call 33: an ordinary start of a task taken out of a pass puts its saved work
// back in the checkout it runs in before its session begins, once the run holds its lane and claims;
// a file that does not go back is named on its thread. From there it is an ordinary task;
// `kept-work-landing.ts` settles the saved work once its work ends.

/** Where taken-out tasks' saved work is kept, one ref each (the pass module's `keptRef`). */
export const KEPT_PREFIX = 'refs/10db/kept/';
export const keptWorkRef = (taskId: TaskId): string => `${KEPT_PREFIX}${taskId}`;
/**
 * Where the whole of a task's saved work stays once only part of it went back, since the record then
 * names the rest alone: the batch's end judges what went back from it.
 */
export const wentBackRef = (taskId: TaskId): string => `${keptWorkRef(taskId)}-went-back`;

/** Whether commit `whole` has every file of the saved work `part` as `part` holds it. */
export async function holdsSavedFiles(
  git: Pick<Git, 'filesChangedBetween' | 'blobAt'>,
  repo: string,
  whole: string,
  part: Pick<TaskKeptWork, 'keptSha' | 'keptBaseSha'>,
): Promise<boolean> {
  for (const path of await git.filesChangedBetween(repo, part.keptBaseSha, part.keptSha))
    if ((await git.blobAt(repo, whole, path)) !== (await git.blobAt(repo, part.keptSha, path)))
      return false;
  return true;
}

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Puts each task's saved Workbench work back in `checkout`; with `holding`, only the files its claims
 * own. A put-back that fails is logged: the work stays saved.
 */
export async function putBackForStart(
  ctx: Pick<DeliveryContext, 'state' | 'putBack' | 'logger'>,
  taskIds: Iterable<TaskId>,
  checkout: string,
  holding?: PutBackHolding,
): Promise<void> {
  for (const taskId of taskIds) {
    if (getTaskKeptWork(ctx.state.db, taskId) === null) continue;
    try {
      const done = await ctx.putBack({
        repo: checkout,
        taskId,
        ...(holding === undefined ? {} : { holding }),
      });
      ctx.logger.info(
        { taskId, checkout, applied: done.applied, left: done.left },
        'saved work put back for a start',
      );
    } catch (error) {
      ctx.logger.warn({ taskId, checkout, err: message(error) }, 'saved work not put back');
    }
  }
}

/** What the scheduler asks, last, before it launches a run. */
export interface KeptWorkGate {
  /**
   * Whether the run may launch while a park of its task's work is moving files. It writes nothing: a
   * run's saved work goes back only once the run holds its lane and claims (`putBackAtStart`), so a run
   * that waits in the queue never leaves files in the checkout where another lane's gate would read
   * them. False while a park of any run of the task is in flight.
   */
  ready(run: Pick<WorkstreamDto, 'id' | 'taskId'>): boolean;
  /**
   * A run's work is about to leave Your folder for its lane branch. Until the returned function is
   * called no run of the task launches, so a Retry or a new start never begins on files the park is
   * still moving. Null when a park of the task is already in flight.
   */
  parking(run: Pick<WorkstreamDto, 'id' | 'taskId'>): (() => void) | null;
  /** Whether a park of one of the task's runs is queued or running. */
  isParking(taskId: TaskId): boolean;
}

/** What the kept-work gate reads of the delivery context. */
export type KeptWorkGateContext = Pick<DeliveryContext, 'onWorkQueued'>;

/** Holds a task's runs back while a park moves its work out of Your folder. */
export function createKeptWorkGate(ctx: KeptWorkGateContext): KeptWorkGate {
  const parking = new Set<TaskId>();
  return {
    parking(run) {
      if (parking.has(run.taskId)) return null;
      parking.add(run.taskId);
      let finished = false;
      return () => {
        if (finished) return;
        finished = true;
        parking.delete(run.taskId);
        ctx.onWorkQueued();
      };
    },
    isParking: (taskId) => parking.has(taskId),
    ready: (run) => !parking.has(run.taskId),
  };
}

/** What the start's put-back reads of the delivery context. */
export type PutBackAtStartContext = Pick<
  DeliveryContext,
  'state' | 'jobs' | 'folderHold' | 'putBack' | 'logger'
>;

/**
 * Call 33's rule: a run that starts has its task's saved work back in the checkout it runs in before
 * its session begins, whether it was started, started again, joined a batch or restarted mid-start.
 * The run already holds its lane and claims, so nothing waits in the queue with files in the folder.
 * Runs of a pass, runs of a batch that is not open, and runs of a task with no saved work get nothing
 * written. In Your folder it waits for a chat's turn at the folder; a wait that `signal` cancels
 * leaves the work saved, and the next start puts it back. The put-back is idempotent.
 */
export async function putBackAtStart(
  ctx: PutBackAtStartContext,
  id: WorkstreamId,
  signal: AbortSignal,
): Promise<void> {
  const db = ctx.state.db;
  const run = getWorkstream(db, id);
  if (!isStartingWithSavedWork(db, run)) return;
  const batch = run.batchId === null ? null : getBatch(db, run.batchId);
  // The job queue runs it in order with the project's other cuts; a stopped queue never runs it, so
  // the wait also ends when the run is stopped.
  await new Promise<void>((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    signal.addEventListener(
      'abort',
      () => {
        resolve();
      },
      { once: true },
    );
    ctx.jobs.run(
      jobKey(batch ?? { projectId: run.projectId, worktreePath: null }, JobQueue.Cut),
      async (jobSignal) => {
        try {
          // The job waited its turn: the run, its batch or Your folder may have changed since.
          const now = getWorkstream(db, id);
          if (signal.aborted || !isStartingWithSavedWork(db, now)) return;
          const checkout = checkoutOf(db, now);
          if (checkout !== getProject(db, now.projectId).repoPath) {
            await putBackForStart(ctx, [now.taskId], checkout);
            return;
          }
          const either = AbortSignal.any([signal, jobSignal]);
          let token: symbol;
          try {
            token = await ctx.folderHold.reserveGitWhenFree(
              now.projectId,
              'putting saved work back in Your folder',
              { signal: either },
            );
          } catch {
            return;
          }
          try {
            // Your folder is shared: only the files this run's claims own go back, the rest stay saved.
            await putBackForStart(ctx, [now.taskId], checkout, {
              project: getProject(db, now.projectId),
              claims: activeClaims(db, id),
            });
          } finally {
            ctx.folderHold.releaseGit(token);
          }
        } finally {
          resolve();
        }
      },
    );
  });
}

/**
 * Whether `run` is starting, its task has saved work and no pass holds the task, and its batch, if
 * it has one, is open.
 */
function isStartingWithSavedWork(
  db: DbReader,
  run: Pick<WorkstreamDto, 'state' | 'taskId' | 'batchId'>,
): boolean {
  if (run.state !== WorkstreamState.Starting) return false;
  const task = getTask(db, run.taskId);
  if (getTaskKeptWork(db, task.id) === null || passHoldingTask(db, task) !== undefined)
    return false;
  const batch = run.batchId === null ? null : getBatch(db, run.batchId);
  return batch === null || batch.state === BatchState.Open;
}
