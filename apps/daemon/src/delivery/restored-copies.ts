import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  BatchState,
  WorkstreamState,
  type BatchDto,
  type BatchId,
  type ProjectId,
} from '@10db/contracts';
import {
  getAppSetting,
  getBatch,
  getProject,
  latestHandoffForStep,
  listBatchIds,
  listWorkstreamRows,
  mergeWaitBatchIds,
  patchBatch,
  patchWorkstream,
  queuedCopyBatchIds,
  setAppSetting,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';
import type { Git } from '../git';
import { showNotice, type DeliveryContext } from './context';
import { jobKey, JobQueue } from './jobs';
import { NOTICE_KEY } from './notices';
import type { Shipper } from './ship';
import type { BatchStarter } from './start';
import { ensureWorktreeWhole } from './worktree-repair';

/** The batches a restore brought to this Mac whose worktrees are still to be made here. */
const COPIES_TO_REMAKE_KEY = 'restore.copies_to_remake';
const CopiesToRemake = z.object({ batchIds: z.array(z.string()) });

const LIVE: readonly BatchState[] = [
  BatchState.Cutting,
  BatchState.Open,
  BatchState.Shipping,
  BatchState.Failed,
];

/** The batches still waiting for a worktree; a value 10db can't read names none. */
export function copiesToRemake(db: DbReader): ReadonlySet<string> {
  const stored = CopiesToRemake.safeParse(getAppSetting(db, COPIES_TO_REMAKE_KEY));
  return new Set(stored.success ? stored.data.batchIds : []);
}

export function noteCopiesToRemake(ctx: WriteContext, batchIds: readonly string[]): void {
  setAppSetting(ctx, COPIES_TO_REMAKE_KEY, { batchIds: [...batchIds] });
}

function forgetCopy(ctx: WriteContext, batchId: string): void {
  noteCopiesToRemake(
    ctx,
    [...copiesToRemake(ctx.tx)].filter((id) => id !== batchId),
  );
}

/** Whether a project's repository is where 10db has it. */
export const repoThere = (repoPath: string): boolean => existsSync(join(repoPath, '.git'));

/**
 * Why work of this project and batch can't go on yet on this Mac, as a queued run says it, else null.
 * After a restore the repository may be elsewhere, and the batch's worktree stayed on the old Mac.
 */
export function waitingForThisMac(
  db: DbReader,
  repoPath: string,
  batchId: BatchId | null,
): string | null {
  if (!repoThere(repoPath)) return `for its repository, which is not at ${repoPath}`;
  if (batchId !== null && copiesToRemake(db).has(batchId))
    return 'for its copy to be made on this Mac';
  return null;
}

interface RemakeDeps {
  readonly ctx: DeliveryContext;
  readonly starter: Pick<BatchStarter, 'recut'>;
  readonly shipper: Pick<Shipper, 'resume'>;
}

/** The first of `revs` the repository has. */
async function firstCommit(
  git: Git,
  repo: string,
  revs: readonly string[],
): Promise<string | null> {
  for (const rev of revs) {
    const sha = await git.commitAt(repo, rev).catch(() => null);
    if (sha !== null) return sha;
  }
  return null;
}

/**
 * Makes the batch's branch where the clone here has none: from what origin has of it, else from the base.
 * A run that was about to check or fix work that stayed behind starts from its handoff instead.
 */
async function remakeBranch(ctx: DeliveryContext, batch: BatchDto, repo: string): Promise<void> {
  const branch = batch.branch;
  if (branch === null || (await ctx.git.branchTip(repo, branch)) !== null) return;
  const pushed = await firstCommit(ctx.git, repo, [`refs/remotes/origin/${branch}`]);
  const base =
    pushed ??
    (await firstCommit(ctx.git, repo, [
      `refs/remotes/origin/${batch.baseBranch}`,
      `refs/heads/${batch.baseBranch}`,
    ]));
  if (base === null) return;
  await ctx.git.fastForwardBranch(repo, branch, base);
  ctx.state.write((w) => {
    if (pushed === null) patchBatch(w, batch.id, { baseSha: base });
    for (const run of listWorkstreamRows(w.tx, { states: Object.values(WorkstreamState) })) {
      if (run.batchId !== batch.id) continue;
      const { kind } = run.nextAction;
      if (kind !== 'verify' && kind !== 'uncommitted' && kind !== 'merge' && kind !== 'fix')
        continue;
      const latest = latestHandoffForStep(w.tx, run);
      patchWorkstream(w, run.id, null, {
        nextAction: latest
          ? { kind: 'continue_from_handoff', handoffId: latest.id }
          : { kind: 'start' },
      });
    }
  });
  const from = pushed === null ? batch.baseBranch : 'what was pushed of it';
  showNotice(ctx.state, batch.id, {
    key: NOTICE_KEY.restoreRemade,
    tone: 'warning',
    line: `"${batch.title}": its branch was made again from ${from}`,
    body: `10db's data was restored onto this Mac, and ${branch} was not in this clone, so 10db made it again from ${from}. Commits that were never pushed, and uncommitted changes, are still on the old Mac.`,
  });
}

async function remake(deps: RemakeDeps, batchId: BatchId, signal: AbortSignal): Promise<void> {
  const { ctx } = deps;
  try {
    const batch = getBatch(ctx.state.db, batchId);
    await remakeBranch(ctx, batch, getProject(ctx.state.db, batch.projectId).repoPath);
    if (batch.state === BatchState.Failed || batch.worktreePath === null) return;
    // This Mac may never have made a copy: the folders one goes in are made before it is looked for.
    mkdirSync(dirname(batch.worktreePath), { recursive: true, mode: 0o700 });
    const whole = await ensureWorktreeWhole(ctx, getBatch(ctx.state.db, batchId), signal);
    if (whole !== 'refused' && batch.state === BatchState.Shipping) deps.shipper.resume(batchId);
  } finally {
    // A copy that could not be made has the usual missing-worktree card and Retry from here on.
    if (!signal.aborted) {
      ctx.state.write((w) => {
        forgetCopy(w, batchId);
      });
      ctx.onWorkQueued();
    }
  }
}

/**
 * Makes the worktrees a restore left to be made, for every project whose repository is here, or for
 * `projectId` alone. Each is queued in its project's delivery queue.
 */
export function remakeRestoredCopies(deps: RemakeDeps, projectId?: ProjectId): void {
  const { ctx } = deps;
  const db = ctx.state.db;
  const listed = copiesToRemake(db);
  if (listed.size === 0) return;
  // A copy still waiting for its turn is cut by its own queue, and a pass's by the pass's recovery.
  const waiting = new Set<string>([...queuedCopyBatchIds(db), ...mergeWaitBatchIds(db)]);
  const live = listBatchIds(db, LIVE)
    .filter((id) => listed.has(id))
    .map((id) => getBatch(db, id));
  const remaining = live.filter((batch) => batch.passId == null && !waiting.has(batch.id));
  ctx.state.write((w) => {
    noteCopiesToRemake(
      w,
      remaining.map((batch) => batch.id),
    );
  });
  for (const batch of remaining) {
    if (projectId !== undefined && batch.projectId !== projectId) continue;
    if (!repoThere(getProject(db, batch.projectId).repoPath)) continue;
    if (batch.state === BatchState.Cutting) {
      ctx.state.write((w) => {
        forgetCopy(w, batch.id);
      });
      deps.starter.recut(batch.id);
      continue;
    }
    ctx.jobs.run(jobKey(batch, JobQueue.Cut), (signal) => remake(deps, batch.id, signal));
  }
}
