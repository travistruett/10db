import {
  BoardStatus,
  LIST_SETTLED_WINDOW,
  TaskStatus,
  UNFINISHED_BATCH_STATES,
  type BatchDto,
  type BatchId,
  type ListReach,
  type TaskDto,
  type TaskId,
} from '@10db/contracts';

/** A task done and merged: the project's task list sends it as a settled row. */
function isSettled(task: TaskDto): boolean {
  return task.status === TaskStatus.Done && task.boardStatus === BoardStatus.Done;
}

/**
 * The tasks a project's list sends by default: every task that is not settled, the newest settled ones,
 * and what the request reaches (a goal's tasks, tasks by name, or all of history). A settled task that a
 * kept task waits on stays, so "Waits on" names it. The order is the one given.
 */
export function windowTasks(tasks: readonly TaskDto[], reach: ListReach): TaskDto[] {
  if (reach.history === true) return [...tasks];
  const named = new Set<TaskId>(reach.taskIds ?? []);
  const newest = tasks
    .filter(isSettled)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id))
    .slice(0, LIST_SETTLED_WINDOW);
  const keep = new Set<TaskId>(newest.map((t) => t.id));
  for (const task of tasks) {
    if (!isSettled(task) || named.has(task.id) || (reach.goalId && task.goalId === reach.goalId))
      keep.add(task.id);
  }
  const waitedOn = new Set<TaskId>();
  for (const task of tasks) {
    if (!isSettled(task) || keep.has(task.id)) for (const id of task.dependsOn) waitedOn.add(id);
  }
  return tasks.filter((task) => keep.has(task.id) || waitedOn.has(task.id));
}

/** One run's task and the batch it ran in. */
export interface BatchRun {
  readonly taskId: TaskId;
  readonly batchId: BatchId | null;
}

/**
 * The batches a project's list sends by default, newest first: the unfinished ones, every batch a run
 * ran in unless its task is one the task window left out (`leftOutTaskIds`: listed, settled and old), and
 * the fixes and roots beside those (a pull request's CI fix finds its root, and a root its fixes). A run
 * of a task the list no longer shows, such as a removed one, keeps its batch, which the builder just
 * closed. `batches` come oldest first, as the store lists them. All of history on request.
 */
export function windowBatches(
  batches: readonly BatchDto[],
  runs: readonly BatchRun[],
  leftOutTaskIds: ReadonlySet<TaskId>,
  reach: ListReach,
): BatchDto[] {
  const newestFirst = [...batches].reverse();
  if (reach.history === true) return newestFirst;
  const keep = new Set<BatchId>();
  for (const batch of batches) {
    if (UNFINISHED_BATCH_STATES.includes(batch.state)) keep.add(batch.id);
  }
  for (const run of runs) {
    if (run.batchId !== null && !leftOutTaskIds.has(run.taskId)) keep.add(run.batchId);
  }
  const beside = new Set<BatchId>();
  for (const batch of batches) {
    if (batch.ciFixOf === null) continue;
    if (keep.has(batch.id)) beside.add(batch.ciFixOf);
    if (keep.has(batch.ciFixOf)) beside.add(batch.id);
  }
  return newestFirst.filter((batch) => keep.has(batch.id) || beside.has(batch.id));
}
