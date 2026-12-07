import {
  BatchState,
  BoardStatus,
  PullRequestState,
  TaskStatus,
  type BatchDto,
  type BatchId,
  type TaskDto,
  type TaskId,
} from '@10db/contracts';
import { getBatch, getTask, isLocalCopy, latestDoneWorkstream, type DbReader } from '@10db/db';
import { PrState, type Gh, type GhCall } from '../github';

export interface BlockedTask {
  readonly task: TaskDto;
  readonly deps: readonly TaskDto[];
}

/**
 * Done, or still open though its failed run shipped anyway: the board puts the latter in Done
 * once its pull request has merged.
 */
export function finished(task: TaskDto): boolean {
  return (
    task.status === TaskStatus.Done ||
    (task.status === TaskStatus.Open && task.boardStatus === BoardStatus.Done)
  );
}

/** Dependencies that are not done and not in the batch (batch delivery spec §5). */
export function unfinishedDependencies(
  db: DbReader,
  tasks: readonly TaskDto[],
  inBatch: ReadonlySet<TaskId>,
): BlockedTask[] {
  return tasks
    .map((task) => ({
      task,
      deps: task.dependsOn
        .filter((id) => !inBatch.has(id))
        .map((id) => getTask(db, id))
        .filter((dep) => !finished(dep)),
    }))
    .filter((b) => b.deps.length > 0);
}

export interface UnmergedDependency {
  readonly task: TaskDto;
  readonly dep: TaskDto;
  readonly reason: string;
  /** The dependency's pull request that is not merged, when it has one GitHub found. */
  readonly pullRequest: { readonly url: string; readonly state: PrState } | null;
}

interface NotOnBase {
  readonly reason: string;
  readonly pullRequest: UnmergedDependency['pullRequest'];
}

const bare = (reason: string): NotOnBase => ({ reason, pullRequest: null });

/**
 * Done dependencies outside the batch whose code is not on origin/<base>: they finished in a batch
 * that was abandoned or whose pull request is not merged. A dependency done in a batch that closed
 * (no commits), done in local delivery, or shipped from a separate copy (landed on the local base
 * branch), counts as on the base.
 */
export async function unmergedDependencies(input: {
  readonly db: DbReader;
  readonly gh: Gh;
  readonly call: GhCall;
  readonly tasks: readonly TaskDto[];
  readonly inBatch: ReadonlySet<TaskId>;
  readonly batchId: BatchId;
}): Promise<UnmergedDependency[]> {
  const found: UnmergedDependency[] = [];
  for (const task of input.tasks) {
    for (const depId of task.dependsOn) {
      if (input.inBatch.has(depId)) continue;
      const done = latestDoneWorkstream(input.db, depId);
      if (!done?.batchId || done.batchId === input.batchId) continue;
      const off = await notOnBase(input.db, getBatch(input.db, done.batchId), input.gh, input.call);
      if (off !== null) found.push({ task, dep: getTask(input.db, depId), ...off });
    }
  }
  return found;
}

/**
 * Whether a dependency's code is not on origin/<base> by the rows alone, for a caller that must not ask
 * GitHub: `unmergedDependencies` with the pull request state the PR watch last read, where one it has
 * not read yet counts as not merged. `joins` is the batch the task would join, whose work it shares.
 */
export function awaitsMergedDependency(
  db: DbReader,
  task: TaskDto,
  joins: BatchId | null,
): boolean {
  return task.dependsOn.some((depId) => {
    const done = latestDoneWorkstream(db, depId);
    if (!done?.batchId || done.batchId === joins) return false;
    const batch = getBatch(db, done.batchId);
    switch (batch.state) {
      case BatchState.Closed:
        return false;
      case BatchState.Shipped:
        return !isLocalCopy(db, batch.id) && batch.pr?.state !== PullRequestState.Merged;
      case BatchState.Abandoned:
      case BatchState.Cutting:
      case BatchState.Open:
      case BatchState.Shipping:
      case BatchState.Failed:
        return true;
    }
  });
}

async function notOnBase(
  db: DbReader,
  batch: BatchDto,
  gh: Gh,
  call: GhCall,
): Promise<NotOnBase | null> {
  switch (batch.state) {
    case BatchState.Closed:
      return null;
    case BatchState.Abandoned:
      return bare(
        `its batch "${batch.title}" was abandoned, so its code is only on the local branch ${batch.branch ?? '(none)'}`,
      );
    case BatchState.Shipped: {
      // A separate copy ships by landing on the local base branch and never has a pull request.
      if (isLocalCopy(db, batch.id)) return null;
      if (batch.prUrl === null || batch.repo === null)
        return bare(`its batch "${batch.title}" has no pull request`);
      const pr = await gh.prView({ repo: batch.repo, ref: batch.prUrl }, call);
      if (pr === null) return bare(`its pull request ${batch.prUrl} was not found`);
      return pr.state === PrState.Merged
        ? null
        : {
            reason: `its pull request ${pr.url} is ${pr.state.toLowerCase()}, not merged`,
            pullRequest: { url: pr.url, state: pr.state },
          };
    }
    case BatchState.Cutting:
    case BatchState.Open:
    case BatchState.Shipping:
    case BatchState.Failed:
      return bare(`its batch "${batch.title}" has not shipped`);
  }
}
