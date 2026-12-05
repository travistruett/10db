import type { ProjectId, TaskId } from '@10db/contracts';
import { and, asc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import * as schema from '../schema';
import { skipFollowUpSourceTask } from './skip-follow-ups';
import type { DbReader } from './store';
import { followUpSourceTask } from './tasks';

/** The task `taskId` follows: the one its skipped calls were run for, or the one it was filed to finish. */
function parentOf(db: DbReader, taskId: TaskId): TaskId | null {
  return skipFollowUpSourceTask(db, taskId) ?? followUpSourceTask(db, taskId);
}

/**
 * The task each follow-up of a project follows, by the follow-up's id: what `parentOf` answers for every task of
 * the project, read in three queries however many tasks there are. A list of the whole project asks this once;
 * `parentOf` per task scans every run's steps each time.
 */
export function projectFollowUpSources(db: DbReader, projectId: ProjectId): Map<TaskId, TaskId> {
  const sources = new Map<TaskId, TaskId>();
  // Filled from the last source `parentOf` asks to the first, so the first one wins.
  for (const run of db
    .select({ taskId: schema.workstreams.taskId, steps: schema.workstreams.steps })
    .from(schema.workstreams)
    .where(
      and(
        eq(schema.workstreams.projectId, projectId),
        // Written as SQL: the column's own encoding would quote a pattern given as a value.
        sql`${schema.workstreams.steps} LIKE '%shippedAtLimit%'`,
      ),
    )
    .all())
    for (const step of run.steps) {
      if (step.shippedAtLimit === undefined) continue;
      if (!sources.has(step.shippedAtLimit.followUpTaskId))
        sources.set(step.shippedAtLimit.followUpTaskId, run.taskId);
    }
  for (const task of db
    .select({ id: schema.tasks.id, source: schema.tasks.followUpOfTaskId })
    .from(schema.tasks)
    .where(and(eq(schema.tasks.projectId, projectId), isNotNull(schema.tasks.followUpOfTaskId)))
    .all())
    if (task.source !== null) sources.set(task.id, task.source);
  for (const skip of db
    .select({ id: schema.skipFollowUps.taskId, source: schema.workstreams.taskId })
    .from(schema.skipFollowUps)
    .innerJoin(
      schema.workstreams,
      eq(schema.workstreams.id, schema.skipFollowUps.sourceWorkstreamId),
    )
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.skipFollowUps.taskId))
    .where(eq(schema.tasks.projectId, projectId))
    .all())
    sources.set(skip.id, skip.source);
  return sources;
}

/**
 * The tasks filed to follow `taskId`, oldest first: the ones naming it as their parent, the Run these now
 * follow-ups of its runs, and the follow-ups its runs filed when they shipped at the retry limit (a task filed
 * before parents were recorded names none).
 */
function childrenOf(db: DbReader, taskId: TaskId): TaskId[] {
  const ids = new Set<TaskId>();
  for (const r of db
    .select({ id: schema.tasks.id })
    .from(schema.tasks)
    .where(eq(schema.tasks.followUpOfTaskId, taskId))
    .all())
    ids.add(r.id);
  for (const r of db
    .select({ id: schema.skipFollowUps.taskId })
    .from(schema.skipFollowUps)
    .innerJoin(
      schema.workstreams,
      eq(schema.workstreams.id, schema.skipFollowUps.sourceWorkstreamId),
    )
    .where(eq(schema.workstreams.taskId, taskId))
    .all())
    ids.add(r.id);
  for (const r of db
    .select({ steps: schema.workstreams.steps })
    .from(schema.workstreams)
    .where(eq(schema.workstreams.taskId, taskId))
    .all())
    for (const step of r.steps) {
      if (step.shippedAtLimit !== undefined) ids.add(step.shippedAtLimit.followUpTaskId);
    }
  if (ids.size === 0) return [];
  return db
    .select({ id: schema.tasks.id })
    .from(schema.tasks)
    .where(inArray(schema.tasks.id, [...ids]))
    .orderBy(asc(schema.tasks.createdAt), asc(schema.tasks.id))
    .all()
    .map((r) => r.id);
}

/**
 * Every task in `taskId`'s follow-up chain, root first: up through its parents to the task that started it, then
 * down breadth-first through every follow-up filed from there. The one walk of the chain; a cycle stops it.
 */
export function followUpChainOf(db: DbReader, taskId: TaskId): TaskId[] {
  const up = new Set<TaskId>([taskId]);
  let root = taskId;
  let parent = parentOf(db, root);
  while (parent !== null && !up.has(parent)) {
    up.add(parent);
    root = parent;
    parent = parentOf(db, root);
  }
  const seen = new Set<TaskId>([root]);
  const chain: TaskId[] = [];
  const queue: TaskId[] = [root];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    chain.push(next);
    for (const child of childrenOf(db, next)) {
      if (seen.has(child)) continue;
      seen.add(child);
      queue.push(child);
    }
  }
  return chain;
}
