import { BatchState, WorkstreamState, type BatchDto, type TaskDto } from '@10db/contracts';
import { getBatch, getLocalCopy, getWorkstream, type DbReader } from '@10db/db';
import { NOTICE_KEY } from './notices';

/** A batch that kept its cancelled runs' work, with the tasks that start again in it. */
export interface KeptJoin {
  readonly batch: BatchDto;
  readonly tasks: TaskDto[];
}

/**
 * Splits a start's tasks into those whose latest run was cancelled in a copy that kept its work
 * (`cancelled-kept` on an open batch) and the rest. The first join that batch again, so the new run
 * works in the same copy and goes on from what the cancelled run left; the rest start as usual.
 * `apart` is a batch the start must not offer, the one a task just left.
 */
export function planCancelledKept(
  db: DbReader,
  tasks: readonly TaskDto[],
  apart?: BatchDto['id'],
): { joins: KeptJoin[]; rest: TaskDto[] } {
  const joins = new Map<BatchDto['id'], KeptJoin>();
  const rest: TaskDto[] = [];
  for (const task of tasks) {
    const batch = keptBatchOf(db, task);
    if (batch === null || batch.id === apart) {
      rest.push(task);
      continue;
    }
    const joining = joins.get(batch.id) ?? { batch, tasks: [] };
    joining.tasks.push(task);
    joins.set(batch.id, joining);
  }
  return { joins: [...joins.values()], rest };
}

function keptBatchOf(db: DbReader, task: TaskDto): BatchDto | null {
  if (task.workstreamId === null) return null;
  const run = getWorkstream(db, task.workstreamId);
  if (run.state !== WorkstreamState.Cancelled || run.batchId === null) return null;
  const batch = getBatch(db, run.batchId);
  const keeps =
    batch.state === BatchState.Open &&
    batch.worktreePath !== null &&
    getLocalCopy(db, batch.id) === null &&
    batch.notices.some((notice) => notice.key === NOTICE_KEY.cancelledKept);
  return keeps ? batch : null;
}
