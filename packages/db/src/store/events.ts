import {
  EventType,
  type DaemonEvent,
  type ProjectId,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import { and, asc, desc, eq, gt, inArray, max, sql } from 'drizzle-orm';
import * as schema from '../schema';
import type { Json } from '../json';
import { toDaemonEvent, type DbReader, type WriteContext } from './store';

export function listEventsAfter(db: DbReader, afterSeq: number, limit: number): DaemonEvent[] {
  return db
    .select()
    .from(schema.events)
    .where(gt(schema.events.seq, afterSeq))
    .orderBy(asc(schema.events.seq))
    .limit(limit)
    .all()
    .map(toDaemonEvent);
}

/**
 * The title the newest sign-off that gave the task one gave it, in any pass of the project
 * (`pass.page_signed_off`'s `title`); null when none did. The project's passes keep the read on
 * `events_entity_idx`.
 */
export function lastSignOffTitle(
  db: DbReader,
  projectId: ProjectId,
  taskId: TaskId,
): string | null {
  const row = db
    .select({ data: schema.events.data })
    .from(schema.events)
    .where(
      and(
        eq(schema.events.entityType, 'pass'),
        inArray(
          schema.events.entityId,
          db
            .select({ id: schema.passes.id })
            .from(schema.passes)
            .where(eq(schema.passes.projectId, projectId)),
        ),
        eq(schema.events.type, EventType.PassPageSignedOff),
        sql`json_extract(${schema.events.data}, '$.taskId') = ${taskId}`,
        sql`json_extract(${schema.events.data}, '$.title') IS NOT NULL`,
      ),
    )
    .orderBy(desc(schema.events.seq))
    .limit(1)
    .get();
  const title = row?.data['title'];
  return typeof title === 'string' ? title : null;
}

/**
 * The commits a workstream made through the commit tool, oldest first: the `sha` of each `commit.recorded`
 * event for it. A commit that was already there (`alreadyCommitted`) is listed too, once per recording.
 */
export function listWorkstreamCommitShas(db: DbReader, workstreamId: string): string[] {
  return db
    .select({ data: schema.events.data })
    .from(schema.events)
    .where(commitsRecordedBy(workstreamId))
    .orderBy(asc(schema.events.seq))
    .all()
    .flatMap(({ data }) => (typeof data['sha'] === 'string' ? [data['sha']] : []));
}

const commitsRecordedBy = (workstreamId: string) =>
  and(
    eq(schema.events.type, EventType.CommitRecorded),
    eq(schema.events.entityType, 'workstream'),
    eq(schema.events.entityId, workstreamId),
  );

/**
 * What each commit a workstream made through the commit tool after event `afterSeq` was asked to
 * take, oldest first: the `paths` of its `commit.recorded` event, as stored.
 */
export function listWorkstreamCommitPaths(
  db: DbReader,
  workstreamId: WorkstreamId,
  afterSeq: number,
): { seq: number; paths: Json | undefined }[] {
  return db
    .select({ seq: schema.events.seq, data: schema.events.data })
    .from(schema.events)
    .where(and(commitsRecordedBy(workstreamId), gt(schema.events.seq, afterSeq)))
    .orderBy(asc(schema.events.seq))
    .all()
    .map(({ seq, data }) => ({ seq, paths: data['paths'] }));
}

/**
 * The `session.activity` data of every session of the workstream whose tool call is one of `tools`
 * (by the agent's own tool name), oldest first. A row the retention sweep has deleted is not here.
 */
export function listToolActivity(
  db: DbReader,
  workstreamId: WorkstreamId,
  tools: readonly string[],
): Record<string, Json>[] {
  if (tools.length === 0) return [];
  return db
    .select({ data: schema.events.data })
    .from(schema.sessions)
    .innerJoin(
      schema.events,
      and(
        eq(schema.events.entityType, 'session'),
        eq(schema.events.entityId, schema.sessions.id),
        eq(schema.events.type, EventType.SessionActivity),
      ),
    )
    .where(
      and(
        eq(schema.sessions.workstreamId, workstreamId),
        inArray(sql`json_extract(${schema.events.data}, '$.tool.name')`, [...tools]),
      ),
    )
    .orderBy(asc(schema.events.seq))
    .all()
    .map(({ data }) => data);
}

export function latestEventSeq(db: DbReader): number {
  return (
    db
      .select({ seq: max(schema.events.seq) })
      .from(schema.events)
      .get()?.seq ?? 0
  );
}

/**
 * Deletes up to `limit` session.context and session.activity rows of sessions whose task was done or cancelled
 * before `cutoff` (ISO) and that ended before it or never ended; answers how many. A row is also kept unless
 * `e.at < cutoff`, so no young event goes whatever the task and session rows say. The joins are `CROSS JOIN`
 * from `tasks` to pin the order (tasks, workstreams, sessions, then `events_entity_idx`) without table
 * statistics, so the planner never scans `events` first inside the write lock.
 */
export function deleteSessionEventsEndedBefore(
  ctx: WriteContext,
  cutoff: string,
  limit: number,
): number {
  return ctx.tx.run(sql`
    DELETE FROM events WHERE seq IN (
      SELECT e.seq FROM tasks t
      CROSS JOIN workstreams w ON w.task_id = t.id
      CROSS JOIN sessions s ON s.workstream_id = w.id
      CROSS JOIN events e ON e.entity_type = 'session' AND e.entity_id = s.id
        AND e.type IN (${EventType.SessionContext}, ${EventType.SessionActivity})
      WHERE t.status IN ('done', 'cancelled') AND t.updated_at < ${cutoff}
        AND (s.ended_at IS NULL OR s.ended_at < ${cutoff})
        AND e.at < ${cutoff}
      LIMIT ${limit}
    )`).changes;
}
