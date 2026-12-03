import type { DeviationId, SessionId, TaskId, WorkstreamId } from '@10db/contracts';
import { eq } from 'drizzle-orm';
import * as schema from '../schema';
import type { StartDirtEntry } from '../schema';

export type { StartDirtEntry } from '../schema';
import type { DbReader, WriteContext } from './store';

/** What the task's checkout held uncommitted that is not its work, or null before it first launched. */
export function getTaskStartDirt(db: DbReader, taskId: TaskId): readonly StartDirtEntry[] | null {
  const row = db
    .select({ entries: schema.taskStartDirt.entries })
    .from(schema.taskStartDirt)
    .where(eq(schema.taskStartDirt.taskId, taskId))
    .get();
  return row?.entries ?? null;
}

/** Records it once: a task that already has a record keeps its first. */
export function recordTaskStartDirt(
  ctx: WriteContext,
  taskId: TaskId,
  entries: readonly StartDirtEntry[],
): void {
  ctx.tx
    .insert(schema.taskStartDirt)
    .values({ taskId, entries: [...entries], createdAt: ctx.now })
    .onConflictDoNothing()
    .run();
}

/**
 * Adds `paths` to the task's record as named in deviation `left.by` by session `left.in`, keeping
 * every other entry. A path the record already holds is named again; a task with no record gets one
 * holding only these.
 */
export function leaveTaskPaths(
  ctx: WriteContext,
  taskId: TaskId,
  paths: readonly string[],
  left: { readonly by: DeviationId; readonly in: SessionId },
): void {
  if (paths.length === 0) return;
  const named = new Set(paths);
  const kept = (getTaskStartDirt(ctx.tx, taskId) ?? []).filter((entry) => !named.has(entry.path));
  const entries = [
    ...kept,
    ...[...named].map((path) => ({ path, fingerprint: null, leftBy: left.by, leftIn: left.in })),
  ];
  ctx.tx
    .insert(schema.taskStartDirt)
    .values({ taskId, entries, createdAt: ctx.now })
    .onConflictDoUpdate({ target: schema.taskStartDirt.taskId, set: { entries } })
    .run();
}

/**
 * Adds `entries` to the task's record as another task's uncommitted edits, handed over with a claim
 * this task was granted. A path a session of the task named as someone else's keeps that entry; any
 * other entry for the path is replaced; a task with no record gets one holding only these.
 */
export function handTaskPaths(
  ctx: WriteContext,
  taskId: TaskId,
  handed: readonly {
    readonly path: string;
    readonly fingerprint: string | null;
    readonly handedBy: WorkstreamId;
  }[],
): void {
  if (handed.length === 0) return;
  const before = getTaskStartDirt(ctx.tx, taskId) ?? [];
  const left = new Set(before.filter((e) => e.leftBy !== undefined).map((e) => e.path));
  const added = handed.filter((e) => !left.has(e.path));
  const replaced = new Set(added.map((e) => e.path));
  const entries = [...before.filter((e) => !replaced.has(e.path)), ...added];
  ctx.tx
    .insert(schema.taskStartDirt)
    .values({ taskId, entries, createdAt: ctx.now })
    .onConflictDoUpdate({ target: schema.taskStartDirt.taskId, set: { entries } })
    .run();
}

/**
 * Adds `set` to the task's record as edits another writer made, files the task's last session could
 * not have written, each as the file stands when judged: the task is not charged for them while they
 * stay so, and a further write to one is judged again. A path a session of the task named as someone
 * else's keeps that entry; any other entry for the path is replaced; a task with no record gets one
 * holding only these.
 */
export function setAsideTaskPaths(
  ctx: WriteContext,
  taskId: TaskId,
  set: readonly { readonly path: string; readonly fingerprint: string | null }[],
): void {
  if (set.length === 0) return;
  const before = getTaskStartDirt(ctx.tx, taskId) ?? [];
  const left = new Set(before.filter((e) => e.leftBy !== undefined).map((e) => e.path));
  const added = set.filter((e) => !left.has(e.path));
  const replaced = new Set(added.map((e) => e.path));
  const entries = [...before.filter((e) => !replaced.has(e.path)), ...added];
  ctx.tx
    .insert(schema.taskStartDirt)
    .values({ taskId, entries, createdAt: ctx.now })
    .onConflictDoUpdate({ target: schema.taskStartDirt.taskId, set: { entries } })
    .run();
}

/**
 * Whether any session has run for the task, in any of its workstreams, a pass page's included: once
 * one has, what the checkout holds uncommitted may be the task's own work.
 */
export function taskHasRunASession(db: DbReader, taskId: TaskId): boolean {
  const row = db
    .select({ id: schema.sessions.id })
    .from(schema.sessions)
    .innerJoin(schema.workstreams, eq(schema.workstreams.id, schema.sessions.workstreamId))
    .where(eq(schema.workstreams.taskId, taskId))
    .limit(1)
    .get();
  return row !== undefined;
}
