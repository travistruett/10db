import {
  BatchState,
  endedOnBranch,
  LEFT_OUT_NOTICE_KEY,
  latestPerTask,
  McpToolName,
  TaskStatus,
  WorkstreamFailure,
  WorkstreamState,
  type BatchId,
  type WorkstreamDto,
} from '@10db/contracts';
import {
  getBatch,
  getTask,
  getWorkstream,
  hasToolOp,
  listWorkstreams,
  type DbReader,
} from '@10db/db';
import { isFinishable, readStoppedRun, StopState } from '../team';

/**
 * A failed member its task started over from: the task's current workstream is another, so nothing
 * can retry this one.
 */
export function superseded(db: DbReader, member: WorkstreamDto): boolean {
  if (member.state !== WorkstreamState.Failed) return false;
  const current = getTask(db, member.taskId).workstreamId;
  return current !== null && current !== member.id;
}

/** Whether the attempt committed through the commit tool, so its commits may be on the batch's branch. */
export function committed(db: DbReader, member: WorkstreamDto): boolean {
  return hasToolOp(db, member.id, McpToolName.Commit);
}

/**
 * Whether the batch shipped without this run, and its work is not in the pull request. Only a failed
 * run, or one held on its branch, is: one that ran again carries its work to the pull request
 * whatever its notice says.
 */
export function leftOut(member: WorkstreamDto): boolean {
  return (
    (member.state === WorkstreamState.Failed || endedOnBranch(member)) &&
    member.notice?.key === LEFT_OUT_NOTICE_KEY
  );
}

/**
 * Whether the batch ships without this run on its own, with no builder to answer:
 * - a run its review stopped, or that built nothing, once 10db could not finish it. A rejected run with no record of
 *   that is one 10db never tries again by itself, so nothing is left to wait for;
 * - a run that ended holding only its branch for a question or a plan: its card stays and its answer
 *   puts it back in the queue. One waiting on the builder's check of its finished work (`builder_review`)
 *   holds its batch, since leaving it out would revert the work that awaits the check;
 * - a failed run whose task another pull request did: nothing is left to try.
 * Each case here is one more way a run can end without a decision the builder still owes.
 */
export function leavesOutBySelf(db: DbReader, member: WorkstreamDto): boolean {
  if (endedOnBranch(member)) return member.nextAction.kind !== 'builder_review';
  if (member.state !== WorkstreamState.Failed) return false;
  if (getTask(db, member.taskId).doneByPr != null) return true;
  if (!isFinishable(member.failureKind)) return false;
  const stopped = readStoppedRun(db, member.id);
  return stopped === null
    ? member.failureKind === WorkstreamFailure.RejectedAtLimit
    : stopped.state === StopState.Parked;
}

/**
 * Whether the run that replaced a superseded member has not got going yet, so the attempt may still
 * be the task's only one: the replacement's batch is still being cut (the cut may be refused), or
 * its cut was refused and detached it from any batch, leaving it cancelled before it ran. In both
 * cases the builder could still want the old batch to keep the attempt.
 */
export function replacementUnsettled(db: DbReader, member: Pick<WorkstreamDto, 'taskId'>): boolean {
  const task = getTask(db, member.taskId);
  // A closed task will not start again, so nothing is left to wait for.
  if (task.status === TaskStatus.Cancelled || task.workstreamId === null) return false;
  const next = getWorkstream(db, task.workstreamId);
  if (next.batchId === null) return next.state === WorkstreamState.Cancelled;
  return getBatch(db, next.batchId).state === BatchState.Cutting;
}

/**
 * Whether a superseded member is held only because its replacement's cut was refused: the task's
 * latest run is cancelled and detached from any batch, and the task is still open to start again.
 */
export function replacementRefused(db: DbReader, member: WorkstreamDto): boolean {
  const task = getTask(db, member.taskId);
  if (task.status === TaskStatus.Cancelled || task.workstreamId === null) return false;
  const next = getWorkstream(db, task.workstreamId);
  return next.batchId === null && next.state === WorkstreamState.Cancelled;
}

/**
 * A batch's members: each task's latest workstream in it, except a superseded one that committed
 * nothing. It holds nothing the batch should wait for, so the batch ships the work of the rest. One
 * that committed stays a member: its commits are on the branch and passed no gate or review, so the
 * batch ships them only through Ship anyway, and its tasks' notice says so (`supersededNotices`).
 * One whose replacement is not yet cut stays too, until the cut has ended (`replacementUnsettled`).
 */
export function members(db: DbReader, batchId: BatchId): WorkstreamDto[] {
  return latestPerTask(listWorkstreams(db, { batchId })).filter(
    (m) => !superseded(db, m) || committed(db, m) || replacementUnsettled(db, m),
  );
}
