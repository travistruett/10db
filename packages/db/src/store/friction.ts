import {
  FrictionVerdict,
  mintId,
  TaskStatus,
  type FrictionEntryId,
  type FrictionKind,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';

export interface FrictionEntry {
  readonly id: FrictionEntryId;
  readonly kind: FrictionKind;
  readonly text: string;
  readonly count: number;
  readonly firstSeenAt: string;
  readonly lastSeenAt: string;
}

const toEntry = (row: typeof schema.frictionEntries.$inferSelect): FrictionEntry => ({
  id: row.id,
  kind: row.kind,
  text: row.text,
  count: row.count,
  firstSeenAt: row.createdAt,
  lastSeenAt: row.lastSeenAt,
});

/**
 * What two reports of one problem share: the kind and the words, whatever their case, spacing or full stop.
 * The look-behind lets a run of stops match from its first one only, so a long run takes linear time.
 */
const fingerprintOf = (kind: FrictionKind, text: string): string =>
  `${kind}:${text
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/(?<![.!])[.!]+$/, '')}`;

/**
 * Whether a repeat sends the entry back to the batch review: one it passed over, one it took as fixed, or one
 * whose task is done. A proposal the builder left, and one called noise, stay settled.
 */
function cameBack(
  db: DbReader,
  row: { readonly verdict: FrictionVerdict | null; readonly taskId: TaskId | null },
): boolean {
  if (row.verdict === null || row.verdict === FrictionVerdict.Fixed) return true;
  if (row.taskId === null) return false;
  const task = db
    .select({ status: schema.tasks.status })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, row.taskId))
    .get();
  return task?.status === TaskStatus.Done;
}

/** Logs one occurrence: a new entry, or one more on the entry that already says this. */
export function recordFriction(
  ctx: WriteContext,
  input: { readonly projectId: ProjectId; readonly kind: FrictionKind; readonly text: string },
): FrictionEntryId {
  const fingerprint = fingerprintOf(input.kind, input.text);
  const held = ctx.tx
    .select()
    .from(schema.frictionEntries)
    .where(
      and(
        eq(schema.frictionEntries.projectId, input.projectId),
        eq(schema.frictionEntries.fingerprint, fingerprint),
      ),
    )
    .get();
  if (held === undefined) {
    const id = mintId('FrictionEntry');
    ctx.tx
      .insert(schema.frictionEntries)
      .values({
        id,
        projectId: input.projectId,
        kind: input.kind,
        fingerprint,
        text: input.text,
        count: 1,
        lastSeenAt: ctx.now,
        createdAt: ctx.now,
        updatedAt: ctx.now,
      })
      .run();
    return id;
  }
  ctx.tx
    .update(schema.frictionEntries)
    .set({
      count: sql`${schema.frictionEntries.count} + 1`,
      lastSeenAt: ctx.now,
      updatedAt: ctx.now,
      ...(cameBack(ctx.tx, held) ? { reviewedAt: null, verdict: null, taskId: null } : {}),
    })
    .where(eq(schema.frictionEntries.id, held.id))
    .run();
  return held.id;
}

/** The entries waiting for a batch review, the most repeated first. */
export function pendingFriction(
  db: DbReader,
  projectId: ProjectId,
  limit: number,
): FrictionEntry[] {
  return db
    .select()
    .from(schema.frictionEntries)
    .where(
      and(
        eq(schema.frictionEntries.projectId, projectId),
        isNull(schema.frictionEntries.reviewedAt),
      ),
    )
    .orderBy(
      desc(schema.frictionEntries.count),
      desc(schema.frictionEntries.lastSeenAt),
      asc(schema.frictionEntries.id),
    )
    .limit(limit)
    .all()
    .map(toEntry);
}

/** The project's entries among `ids`, in no particular order. */
export function frictionEntries(
  db: DbReader,
  projectId: ProjectId,
  ids: readonly FrictionEntryId[],
): FrictionEntry[] {
  if (ids.length === 0) return [];
  return db
    .select()
    .from(schema.frictionEntries)
    .where(
      and(
        eq(schema.frictionEntries.projectId, projectId),
        inArray(schema.frictionEntries.id, [...ids]),
      ),
    )
    .all()
    .map(toEntry);
}

/** Marks entries read by the review, with what it made of them and the task filed for them, if any. */
export function setFrictionVerdict(
  ctx: WriteContext,
  ids: readonly FrictionEntryId[],
  verdict: FrictionVerdict | null,
  taskId: TaskId | null = null,
): void {
  if (ids.length === 0) return;
  ctx.tx
    .update(schema.frictionEntries)
    .set({ reviewedAt: ctx.now, verdict, taskId, updatedAt: ctx.now })
    .where(inArray(schema.frictionEntries.id, [...ids]))
    .run();
}
