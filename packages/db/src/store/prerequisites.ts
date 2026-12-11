import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import {
  EventType,
  InvalidError,
  TaskStatus,
  WorkstreamState,
  type ProjectId,
  type TaskDto,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';
import {
  dependenciesDone,
  dependencyWaits,
  getTask,
  moveTask,
  type PrerequisiteEnd,
  type ReleasedTask,
} from './tasks';

export interface PrerequisiteAdded {
  /** The prerequisite as it stands now: out of the Icebox when it was parked there. */
  readonly prerequisite: TaskDto;
  /** False when the task already depended on it. */
  readonly added: boolean;
  /** Whether the task still has a dependency that is not done, so its run must wait. */
  readonly waits: boolean;
}

/** Whether `from` reaches `target` by following dependencies. */
function reaches(db: DbReader, from: TaskId, target: TaskId): boolean {
  const seen = new Set<TaskId>();
  const stack = [from];
  for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
    if (id === target) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    const deps = db
      .select({ id: schema.taskDeps.dependsOnId })
      .from(schema.taskDeps)
      .where(eq(schema.taskDeps.taskId, id))
      .all();
    for (const dep of deps) stack.push(dep.id);
  }
  return false;
}

/**
 * Makes `prerequisiteId` a dependency of `taskId`, because the task's run can't go on without it. The
 * prerequisite leaves the Icebox (or any column it was parked in) for the Board's planned work, since a
 * parked task never finishes and its dependent would wait for ever. A task that already depends on it
 * is left as it is. Refused: itself, a task of another project, a removed task, and a task that
 * (through its own dependencies) already waits on this one.
 */
export function addPrerequisite(
  ctx: WriteContext,
  taskId: TaskId,
  prerequisiteId: TaskId,
): PrerequisiteAdded {
  const task = getTask(ctx.tx, taskId);
  const prerequisite = getTask(ctx.tx, prerequisiteId);
  if (taskId === prerequisiteId) throw new InvalidError('A task cannot be its own prerequisite');
  if (prerequisite.projectId !== task.projectId)
    throw new InvalidError('A prerequisite must be a task of the same project');
  if (prerequisite.status === TaskStatus.Cancelled)
    throw new InvalidError('A removed task cannot be a prerequisite');
  if (reaches(ctx.tx, prerequisiteId, taskId))
    throw new InvalidError(
      `${prerequisite.title} already waits on this task, so it can't be its prerequisite`,
    );
  const held = ctx.tx
    .select({ id: schema.taskDeps.dependsOnId })
    .from(schema.taskDeps)
    .where(and(eq(schema.taskDeps.taskId, taskId), eq(schema.taskDeps.dependsOnId, prerequisiteId)))
    .get();
  if (held === undefined) {
    ctx.tx.insert(schema.taskDeps).values({ taskId, dependsOnId: prerequisiteId }).run();
    ctx.emit({
      type: EventType.TaskChanged,
      entityType: 'task',
      entityId: taskId,
      data: { dependsOn: prerequisiteId },
    });
  }
  const parked =
    prerequisite.status === TaskStatus.Open &&
    prerequisite.boardColumnId !== null &&
    prerequisite.workstreamId === null;
  const placed = parked
    ? moveTask(ctx, prerequisiteId, { to: null, after: null, before: null })
    : getTask(ctx.tx, prerequisiteId);
  return {
    prerequisite: placed,
    added: held === undefined,
    waits: !dependenciesDone(ctx.tx, taskId),
  };
}

/** A prerequisite that can't finish by itself, and the open tasks whose runs wait on it. */
export interface EndedPrerequisite {
  readonly prerequisite: { readonly id: TaskId; readonly title: string };
  readonly ended: PrerequisiteEnd;
  /** The failed run Retry Dependency retries; null for a cancelled or unmerged prerequisite. */
  readonly failedRunId: WorkstreamId | null;
  /** The open dependents' queued or paused runs, in board order. */
  readonly waiting: readonly {
    readonly runId: WorkstreamId;
    readonly taskId: TaskId;
    readonly title: string;
  }[];
}

function latestRunOf(db: DbReader, taskId: TaskId) {
  return db
    .select({ id: schema.workstreams.id, state: schema.workstreams.state })
    .from(schema.workstreams)
    .where(eq(schema.workstreams.taskId, taskId))
    .orderBy(desc(schema.workstreams.createdAt), desc(schema.workstreams.id))
    .limit(1)
    .get();
}

/** The task's latest run when it is queued or paused on a limit: the states a wait leaves a run in. */
function waitingRun(db: DbReader, taskId: TaskId): WorkstreamId | null {
  const latest = latestRunOf(db, taskId);
  return latest?.state === WorkstreamState.Queued || latest?.state === WorkstreamState.PausedLimit
    ? latest.id
    : null;
}

<<<<<<< 0179559028eedb8730c3e45e0147906661fef0a7
/** The open tasks that wait on this one, in Board order. */
export function openDependents(
  db: DbReader,
  prerequisiteId: TaskId,
): { id: TaskId; title: string }[] {
||||||| 697dcb37a
function openDependents(db: DbReader, prerequisiteId: TaskId): { id: TaskId; title: string }[] {
=======
/** The open tasks that depend on `prerequisiteId` directly, in board order. */
export function openDependentsOf(
  db: DbReader,
  prerequisiteId: TaskId,
): { id: TaskId; title: string }[] {
>>>>>>> 62b702a8c6502d5efa078506f318a38ba576a252
  return db
    .select({ id: schema.tasks.id, title: schema.tasks.title })
    .from(schema.taskDeps)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.taskDeps.taskId))
    .where(
      and(
        eq(schema.taskDeps.dependsOnId, prerequisiteId),
        eq(schema.tasks.status, TaskStatus.Open),
      ),
    )
    .orderBy(asc(schema.tasks.boardOrder), asc(schema.tasks.id))
    .all();
}

/**
 * Each prerequisite of the project that ended (failed, or cancelled) and has an open dependent whose
 * latest run is queued or paused. It reads the store only, so a restart, or a wait the scheduler shows
 * as something else (a paused account), changes nothing.
 */
export function endedPrerequisites(
  db: DbReader,
  projectId: ProjectId,
): readonly EndedPrerequisite[] {
  const dependents = db
    .selectDistinct({
      id: schema.tasks.id,
      title: schema.tasks.title,
      boardOrder: schema.tasks.boardOrder,
    })
    .from(schema.taskDeps)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.taskDeps.taskId))
    .where(and(eq(schema.tasks.projectId, projectId), eq(schema.tasks.status, TaskStatus.Open)))
    .orderBy(asc(schema.tasks.boardOrder), asc(schema.tasks.id))
    .all();
  const byPrerequisite = new Map<
    TaskId,
    { ended: EndedPrerequisite; waiting: EndedPrerequisite['waiting'][number][] }
  >();
  for (const dependent of dependents) {
    const runId = waitingRun(db, dependent.id);
    if (runId === null) continue;
    for (const wait of dependencyWaits(db, dependent.id)) {
      if (wait.ended === null) continue;
      const entry = byPrerequisite.get(wait.taskId) ?? {
        ended: {
          prerequisite: { id: wait.taskId, title: wait.title },
          ended: wait.ended,
          failedRunId: wait.failedRunId,
          waiting: [],
        },
        waiting: [],
      };
      entry.waiting.push({ runId, taskId: dependent.id, title: dependent.title });
      byPrerequisite.set(wait.taskId, entry);
    }
  }
  return [...byPrerequisite.values()].map(({ ended, waiting }) => ({ ...ended, waiting }));
}

/**
 * Deletes the edges that make the open dependents of `prerequisiteId` wait on it, so they go on without
 * it. Each released task gets a `TaskChanged` and is returned in board order. The prerequisite stays as
 * it is, and so do its own dependencies and the edges of tasks that are done or removed.
 */
export function dropPrerequisite(
  ctx: WriteContext,
  prerequisiteId: TaskId,
): readonly ReleasedTask[] {
  const released = openDependentsOf(ctx.tx, prerequisiteId);
  if (released.length === 0) return [];
  ctx.tx
    .delete(schema.taskDeps)
    .where(
      and(
        eq(schema.taskDeps.dependsOnId, prerequisiteId),
        inArray(
          schema.taskDeps.taskId,
          released.map((task) => task.id),
        ),
      ),
    )
    .run();
  for (const task of released)
    ctx.emit({ type: EventType.TaskChanged, entityType: 'task', entityId: task.id });
  return released;
}

/**
 * Deletes the one edge that makes `taskId` wait on `dependsOnId`, and emits `TaskChanged` for the task.
 * False when there was no such edge. Every other edge, the dependency's other dependents included, stays.
 */
export function dropDependency(ctx: WriteContext, taskId: TaskId, dependsOnId: TaskId): boolean {
  const result = ctx.tx
    .delete(schema.taskDeps)
    .where(and(eq(schema.taskDeps.taskId, taskId), eq(schema.taskDeps.dependsOnId, dependsOnId)))
    .run();
  if (result.changes === 0) return false;
  ctx.emit({ type: EventType.TaskChanged, entityType: 'task', entityId: taskId });
  return true;
}

/**
 * The queued or paused runs of the open tasks that depend on the prerequisite, directly or through other
 * open tasks, breadth first. A dependent whose run is done and waits to land ends its branch: the tasks
 * behind it wait on that landing, not on the prerequisite.
 */
export function waitingChain(db: DbReader, prerequisiteId: TaskId): readonly WorkstreamId[] {
  const seen = new Set<TaskId>([prerequisiteId]);
  const runs: WorkstreamId[] = [];
  for (const level = [prerequisiteId]; level.length > 0;) {
    const next = level.shift();
    if (next === undefined) break;
    for (const dependent of openDependentsOf(db, next)) {
      if (seen.has(dependent.id)) continue;
      seen.add(dependent.id);
      const latest = latestRunOf(db, dependent.id);
      if (latest?.state === WorkstreamState.Done) continue;
      level.push(dependent.id);
      const runId = waitingRun(db, dependent.id);
      if (runId !== null) runs.push(runId);
    }
  }
  return runs;
}
