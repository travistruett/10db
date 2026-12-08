import {
  BatchState,
  CleanupKind,
  CopyStep,
  LANE_STATES,
  PullRequestState,
  TaskStatus,
  WorkstreamState,
  type BatchDto,
  type BatchId,
} from '@10db/contracts';
import {
  activeClaims,
  getLocalCopy,
  getPullRequestCopy,
  getTask,
  isLivePromoting,
  listActiveProjects,
  listAnsweredByFoldKey,
  listLiveWorktrees,
  listWorkstreamPlaces,
  type DbReader,
  type WorkstreamPlace,
} from '@10db/db';
import { replacementUnsettled } from './batch-members';
import { queueLaneBranchSweep } from './branch-sweep';
import { parkCancelledBatches } from './cancelled-park';
import { batchesWithOpenCards } from './carded-batches';
import { keptWorktreeKey, WorktreeChoice } from './cards';
import type { DeliveryContext } from './context';
import { retireCopy } from './copy-retire';
import { jobKey, JobQueue } from './jobs';
import { countWorktreeRemoval, inFirstSweep, recordCleanup } from './cleanup-report';
import { removePushedBranches } from './pushed-branches';
import { FINISHED, retireWorktree } from './worktree-cleanup';

const SWEEP_EVERY_MS = 6 * 60 * 60_000;

const CLOSED_REASON = 'its tasks were closed';

/** Read through a call so a stop that came during a run isn't narrowed away. */
const stopped = (signal: AbortSignal): boolean => signal.aborted;

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Whether nothing can run this attempt again: it holds no claim, and its task is closed, or it failed
 * or was cancelled and its task has moved on to a newer run that got going.
 */
function isDead(db: DbReader, run: WorkstreamPlace): boolean {
  if (activeClaims(db, run.id).length > 0) return false;
  const failed = run.state === WorkstreamState.Failed || run.state === WorkstreamState.Cancelled;
  if (!failed && run.state !== WorkstreamState.Done) return false;
  if (run.taskStatus === TaskStatus.Cancelled) return true;
  if (!failed) return false;
  const current = getTask(db, run.taskId).workstreamId;
  return current !== null && current !== run.id && !replacementUnsettled(db, run);
}

/** The states of a batch whose work has not ended. */
const UNFINISHED: readonly BatchState[] = [BatchState.Open, BatchState.Failed];

/**
 * Whether the work of an unfinished batch with a worktree has been dropped: no pull request still
 * open or unread, no landing that may have written the builder's folder, and every attempt dead.
 * Only batches with a worktree are asked about, since giving up another would switch the builder's
 * folder.
 */
function isDropped(db: DbReader, batch: BatchDto): boolean {
  if (!UNFINISHED.includes(batch.state) || batch.passId != null || batch.ciFixOf !== null)
    return false;
  if (batch.prUrl !== null && batch.pr?.state !== PullRequestState.Closed) return false;
  const copy = getLocalCopy(db, batch.id);
  if (copy !== null && isLivePromoting(copy)) return false;
  const runs = listWorkstreamPlaces(db, { batchId: batch.id });
  return runs.length > 0 && runs.every((run) => isDead(db, run));
}

/** Whether the builder answered Keep for this batch's worktree, so it is not looked at again. */
function keptByBuilder(db: DbReader, batch: BatchDto): boolean {
  return [keptWorktreeKey.batchChanges(batch.id), keptWorktreeKey.batchIgnored(batch.id)].some(
    (key) =>
      listAnsweredByFoldKey(db, batch.projectId, key)[0]?.answer?.choice === WorktreeChoice.Keep,
  );
}

/**
 * Abandons each dropped batch, and closes what asked the builder about it: no answer on those cards
 * could still do anything. Resolves nothing the abandoning raises, which it does in a later job.
 */
function abandonDropped(
  ctx: DeliveryContext,
  abandon: (batchId: BatchId, reason: string) => unknown,
  first: boolean,
  signal: AbortSignal,
): Set<BatchId> {
  const db = ctx.state.db;
  const abandoned = new Set<BatchId>();
  for (const batch of listLiveWorktrees(db)) {
    if (stopped(signal)) break;
    try {
      if (!isDropped(db, batch)) continue;
      countWorktreeRemoval(ctx, batch, first, () => abandon(batch.id, CLOSED_REASON));
      abandoned.add(batch.id);
      for (const run of listWorkstreamPlaces(db, { batchId: batch.id }))
        ctx.inbox.cancelForWorkstream(run.id);
      for (const card of batchesWithOpenCards(db).get(batch.id) ?? [])
        ctx.inbox.resolve(card.id, `"${batch.title}" was given up: ${CLOSED_REASON}`);
      ctx.logger.info({ batchId: batch.id }, 'dropped batch abandoned');
    } catch (error) {
      ctx.logger.warn({ batchId: batch.id, err: messageOf(error) }, 'dropped batch not abandoned');
    }
  }
  return abandoned;
}

/** Queues another removal for each finished batch that still holds its worktree. */
function retryRemovals(
  ctx: DeliveryContext,
  except: ReadonlySet<BatchId>,
  first: boolean,
): Set<BatchId> {
  const db = ctx.state.db;
  const queued = new Set<BatchId>();
  const carded = batchesWithOpenCards(db);
  for (const batch of listLiveWorktrees(db)) {
    if (!FINISHED.includes(batch.state) || batch.passId != null || except.has(batch.id)) continue;
    try {
      const local = getLocalCopy(db, batch.id);
      // Recovery runs a landed copy's migrations before it retires it.
      if (local?.step === CopyStep.Landed) continue;
      if (carded.has(batch.id) || keptByBuilder(db, batch)) continue;
      if (listWorkstreamPlaces(db, { batchId: batch.id, states: LANE_STATES }).length > 0) continue;
      const copy = local !== null || getPullRequestCopy(db, batch.id) !== null;
      queued.add(batch.id);
      countWorktreeRemoval(ctx, batch, first, () => {
        ctx.jobs.run(jobKey(batch, JobQueue.Ship), async (signal) => {
          try {
            if (copy) await retireCopy(ctx, batch.id, signal);
            else await retireWorktree(ctx, batch.id);
          } catch (error) {
            ctx.logger.warn(
              { batchId: batch.id, path: batch.worktreePath, err: messageOf(error) },
              'batch worktree not removed',
            );
          }
        });
      });
    } catch (error) {
      ctx.logger.warn({ batchId: batch.id, err: messageOf(error) }, 'batch worktree not removed');
    }
  }
  return queued;
}

/**
 * Clears what finished and dropped work left, while the daemon runs: at the first call, and after
 * that at most every six hours. It parks each batch that only keeps its cancelled runs' work
 * (`parkCancelledBatches`), abandons each batch whose tasks are all closed or moved on, tries
 * again to remove each finished batch's worktree, queues the sweep of ended runs' branches, and
 * deletes from origin the branches of pull requests that merged or closed (`removePushedBranches`). It
 * never sweeps worktrees no batch names, which at this time may be scratch ones in use.
 *
 * The first sweep ever to finish looking is the first cleanup: it clears what was left over before
 * 10db swept by itself, and the report keeps what it removed apart (`CleanupReport.firstSweep`).
 */
export function createFinishedWorkSweep(
  ctx: DeliveryContext,
  deps: { abandon(batchId: BatchId, reason: string): unknown },
): (signal: AbortSignal) => Promise<void> {
  let lastAt = Number.NEGATIVE_INFINITY;
  return async (signal) => {
    const now = ctx.clock.now().getTime();
    if (now - lastAt < SWEEP_EVERY_MS || stopped(signal)) return;
    // Set before anything is awaited, so a round that comes while this one works starts no second sweep.
    lastAt = now;
    const db = ctx.state.db;
    // Read once: the removals queued below are counted after this sweep has looked.
    const first = inFirstSweep(db);
    const abandon = (id: BatchId, reason: string): unknown => deps.abandon(id, reason);
    const parked = await parkCancelledBatches(ctx, abandon, first, signal);
    if (stopped(signal)) return;
    const abandoned = abandonDropped(ctx, abandon, first, signal);
    if (stopped(signal)) return;
    const retried = retryRemovals(ctx, new Set([...parked, ...abandoned]), first);
    for (const project of listActiveProjects(db)) queueLaneBranchSweep(ctx, project.id);
    const branches = await removePushedBranches(ctx, signal);
    const held = listLiveWorktrees(db).filter(
      (b) => !parked.has(b.id) && !abandoned.has(b.id) && !retried.has(b.id),
    );
    recordCleanup(
      ctx,
      branches.map((name) => ({ kind: CleanupKind.PushedBranch, name, bytes: null })),
      { held: held.length, first },
    );
    ctx.logger.info(
      {
        first,
        parked: parked.size,
        abandoned: abandoned.size,
        retried: retried.size,
        pushedBranchesDeleted: branches.length,
        held: Object.fromEntries(
          [...Map.groupBy(held, (b) => b.state)].map(([state, of]) => [state, of.length]),
        ),
      },
      'finished work swept',
    );
  };
}
