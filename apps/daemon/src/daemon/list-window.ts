import {
  isTerminal,
  LIST_SETTLED_WINDOW,
  UNFINISHED_BATCH_STATES,
  type BatchDto,
  type BatchId,
  type ListReach,
  type TaskId,
  type WorkstreamId,
  type WorkstreamState,
} from '@10db/contracts';
import type { TaskWindowPlace } from '@10db/db';

/**
 * The tasks a project's list sends by default: every task that is not settled, the newest settled ones,
 * and what the request reaches (a goal's tasks, tasks by name, or all of history). A settled task that a
 * kept task waits on stays, so "Waits on" names it.
 */
export function windowTaskIds(tasks: readonly TaskWindowPlace[], reach: ListReach): Set<TaskId> {
  if (reach.history === true) return new Set(tasks.map((t) => t.id));
  const named = new Set<TaskId>(reach.taskIds ?? []);
  const newest = tasks
    .filter((t) => t.settled)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id))
    .slice(0, LIST_SETTLED_WINDOW);
  const keep = new Set<TaskId>(newest.map((t) => t.id));
  for (const task of tasks) {
    if (!task.settled || named.has(task.id) || (reach.goalId && task.goalId === reach.goalId))
      keep.add(task.id);
  }
  const waitedOn = new Set<TaskId>();
  for (const task of tasks) {
    if (!task.settled || keep.has(task.id)) for (const id of task.dependsOn) waitedOn.add(id);
  }
  // Only a dependency in this list is kept; one from elsewhere is not this list's to send.
  for (const task of tasks) if (waitedOn.has(task.id)) keep.add(task.id);
  return keep;
}

/** One run's task and state: all the run list's window reads of a run. */
export interface RunPlace {
  readonly id: WorkstreamId;
  readonly taskId: TaskId;
  readonly state: WorkstreamState;
}

/**
 * The runs the run list sends by default: every run that is not finished, the latest run of each task the
 * task window lists (`windowed`, what `windowTaskIds` kept), and, of those tasks, every run of the ones the
 * request names or of its goal (a task drawer lists the earlier runs' skips). A finished run of a task the
 * window leaves out, or of a removed task, which Factory does not show, is not sent. `runs` come oldest first,
 * as the store lists them. All of history on request.
 */
export function windowRunIds(
  runs: readonly RunPlace[],
  windowed: readonly TaskWindowPlace[],
  reach: ListReach,
): Set<WorkstreamId> {
  const keep = new Set<WorkstreamId>();
  if (reach.history === true) {
    for (const run of runs) keep.add(run.id);
    return keep;
  }
  const latest = new Map<TaskId, WorkstreamId>();
  for (const run of runs) latest.set(run.taskId, run.id);
  const tasks = new Map(windowed.map((task) => [task.id, task]));
  const named = new Set<TaskId>(reach.taskIds ?? []);
  for (const run of runs) {
    const task = tasks.get(run.taskId);
    const shown =
      task !== undefined &&
      (latest.get(run.taskId) === run.id ||
        named.has(task.id) ||
        (reach.goalId !== undefined && task.goalId === reach.goalId));
    if (!isTerminal(run.state) || shown) keep.add(run.id);
  }
  return keep;
}

/** One run's task and state: all the run list's window reads of a run. */
export interface RunPlace {
  readonly id: WorkstreamId;
  readonly taskId: TaskId;
  readonly state: WorkstreamState;
}

/**
 * The runs the run list sends by default: every run that is not finished, the latest run of each task the
 * task window lists and of each removed task (Factory still shows a closed task's failed run), every run of
 * a listed task that is not settled (its drawer shows an earlier run's skips), and what the request reaches:
 * every run of the tasks it names or of a goal's tasks. A finished run of a settled task the window leaves
 * out is not sent. `runs` come oldest first, as the store lists them; `listed` is every task the projects
 * list and `windowed` the ones `windowTasks` kept. All of history on request.
 */
export function windowRunIds(
  runs: readonly RunPlace[],
  listed: readonly TaskDto[],
  windowed: readonly TaskDto[],
  reach: ListReach,
): Set<WorkstreamId> {
  const keep = new Set<WorkstreamId>();
  if (reach.history === true) {
    for (const run of runs) keep.add(run.id);
    return keep;
  }
  const latest = new Map<TaskId, WorkstreamId>();
  for (const run of runs) latest.set(run.taskId, run.id);
  const tasks = new Map(listed.map((task) => [task.id, task]));
  const inWindow = new Set<TaskId>(windowed.map((task) => task.id));
  const named = new Set<TaskId>(reach.taskIds ?? []);
  for (const run of runs) {
    const task = tasks.get(run.taskId);
    const listedAndShown = task !== undefined && inWindow.has(task.id);
    const reached =
      named.has(run.taskId) ||
      (reach.goalId !== undefined && task?.goalId === reach.goalId) ||
      (listedAndShown && !isSettled(task));
    const newest = latest.get(run.taskId) === run.id && (task === undefined || listedAndShown);
    if (!isTerminal(run.state) || reached || newest) keep.add(run.id);
  }
  return keep;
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
