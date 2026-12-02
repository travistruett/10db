import { LinearEventKind, LinearTransition, type TaskId } from '@10db/contracts';
import {
  enqueueLinearPost,
  followUpChainOf,
  getTask,
  latestDoneWorkstream,
  listLinearPosts,
  projectLoop,
  workstreamDoneAt,
  type DbReader,
  type WorkstreamRow,
  type WriteContext,
} from '@10db/db';
import { carriersOf, chainVerified, runLanded, runVerified, type ChainTask } from '../acceptance';
import { linearLinkOf } from './task-link';

// What makes a task part of a loop issue: its project runs a Linear project to done, and its chain holds an
// issue's link. Done is the loop's to call: it is told only when the chain landed verified (`issueVerified`).

/**
 * Whether a task is part of a loop issue now. An issue of another Linear project counts: which issues belong to
 * the loop is the project's sync to settle, not this check.
 */
export function isLoopTask(db: DbReader, taskId: TaskId): boolean {
  return (
    projectLoop(db, getTask(db, taskId).projectId) !== null && linearLinkOf(db, taskId) !== null
  );
}

/**
 * Whether a run is a loop run: made while its project ran a Linear project to done (the row says so, and turning
 * the loop off later changes nothing), for a task that is part of an issue.
 */
export function isLoopRun(db: DbReader, row: WorkstreamRow): boolean {
  return row.loop && linearLinkOf(db, row.taskId) !== null;
}

/** The task that holds the issue's link: the task itself, else the nearest of its chain that does. */
export function linkHolderOf(db: DbReader, taskId: TaskId): TaskId | null {
  const linked = linearLinkOf(db, taskId);
  if (linked === null) return null;
  return linked.followUpOf?.id ?? taskId;
}

/** The link holder of a loop task's issue; null for a task that is not part of a loop issue. */
export function loopLinkHolderOf(db: DbReader, taskId: TaskId): TaskId | null {
  return isLoopTask(db, taskId) ? linkHolderOf(db, taskId) : null;
}

/**
 * Whether the issue's whole chain landed verified. Each task is read at its newest Done run: it is landed when the
 * run's change is out, which a landing on a side branch is not (the work is not in the base yet). A landing that
 * reads unverified is followed only by the tasks that carry its open checks (`carriersOf`).
 */
export function issueVerified(db: DbReader, linkHolder: TaskId): boolean {
  const tasks = followUpChainOf(db, linkHolder).map((id) => getTask(db, id));
  const chain = tasks.map((task): ChainTask => {
    const run = latestDoneWorkstream(db, task.id);
    const landed = run !== undefined && task.landing.kind !== 'branch' && runLanded(db, run.id);
    return {
      status: task.status,
      // The time the run became Done, never its last patch: a later edit to an old run must not make it the newest.
      landedAt: landed ? (workstreamDoneAt(db, run.id) ?? run.createdAt) : null,
      verified: landed && runVerified(db, run.id),
      id: task.id,
      carriers: run === undefined ? [] : carriersOf(db, run.id, tasks),
    };
  });
  return chainVerified(chain);
}

/**
 * Queues a check of the issue's status for the link holder, due now: the reporter reads the chain and moves the
 * issue to Done or to review. One per reason, so a repeat of the same cause queues nothing twice.
 */
export function queueIssueCheck(ctx: WriteContext, linkHolder: TaskId, reason: string): void {
  const task = getTask(ctx.tx, linkHolder);
  enqueueLinearPost(ctx, {
    taskId: linkHolder,
    projectId: task.projectId,
    event: LinearEventKind.Reconcile,
    dedupeKey: `loop-check:${linkHolder}:${reason}`,
    // The attempt the task's newest update told, as the daily check's rows carry.
    attempt: listLinearPosts(ctx.tx, linkHolder)[0]?.attempt ?? 1,
    detail: { transition: LinearTransition.Landed },
    dueAt: ctx.now,
  });
}
