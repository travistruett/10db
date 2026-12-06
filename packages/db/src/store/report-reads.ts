import {
  BatchState,
  EvidenceKind,
  WatchpointChange,
  WatchpointLoudness,
  WorkstreamState,
  type ProjectId,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import { and, eq, gte, inArray, notInArray, or, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import * as schema from '../schema';
import { getAppSetting, setAppSetting } from './settings';
import type { DbReader, WriteContext } from './store';

/** The app setting that holds when the builder last marked the Report read. */
export const REPORT_LAST_READ_KEY = 'report-last-read';

/** When the Report was last marked read, as an ISO timestamp; null before the first time. */
export function getReportLastRead(db: DbReader): string | null {
  const value = getAppSetting(db, REPORT_LAST_READ_KEY);
  return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : null;
}

export function setReportLastRead(ctx: WriteContext, at: string): void {
  setAppSetting(ctx, REPORT_LAST_READ_KEY, at);
}

/** One matched watchpoint of a reading, with only what the Report shows. */
export interface ReportHit {
  readonly key: string;
  readonly label: string;
  readonly loudness: WatchpointLoudness;
  /** Absent on a reading from before hits were classed. */
  readonly change: WatchpointChange | undefined;
  readonly paths: readonly string[];
  /** The reason a fresh reviewer gave for clearing the hit; absent when it was not cleared by one. */
  readonly clearedBecause?: string | undefined;
}

/** One watchpoint reading of a run, oldest first within its run. */
export interface ReportEvidenceRow {
  readonly taskId: TaskId;
  readonly workstreamId: WorkstreamId;
  readonly taskTitle: string;
  readonly projectId: ProjectId;
  /** When the run was made, so a task's newest run is the one shown. */
  readonly runCreatedAt: string;
  readonly at: string;
  /** The reading could not be read: the diff was skipped, or the stored row does not parse. */
  readonly unreadable: boolean;
  readonly hits: readonly ReportHit[];
}

// The hits, cut to what the Report shows inside SQLite, so a reading's 128 KB of patches is never loaded.
const HITS_JSON = sql`coalesce((SELECT json_group_array(json_object(
    'key', json_extract(h.value, '$.watchpoint.key'),
    'label', json_extract(h.value, '$.watchpoint.label'),
    'loudness', json_extract(h.value, '$.watchpoint.loudness'),
    'change', json_extract(h.value, '$.change'),
    'paths', json((SELECT coalesce(json_group_array(json_extract(f.value, '$.path')), '[]')
      FROM json_each(h.value, '$.files') f))))
  FROM json_each(${schema.evidence.detail}, '$.hits') h), '[]')`;

// The reasons of the reviews that cleared a hit, by watchpoint key.
const CLEARED_JSON = sql`coalesce((SELECT json_group_array(json_object(
    'key', json_extract(r.value, '$.key'), 'reason', json_extract(r.value, '$.reason')))
  FROM json_each(${schema.evidence.detail}, '$.reviews') r
  WHERE json_extract(r.value, '$.verdict') = 'clean'), '[]')`;

const ClearedRow = z.array(z.object({ key: z.string(), reason: z.string() }));

const HitsRow = z.array(
  z.object({
    key: z.string(),
    label: z.string(),
    loudness: z.enum(WatchpointLoudness),
    change: z.enum(WatchpointChange).nullable(),
    paths: z.array(z.string()),
  }),
);

/**
 * Every watchpoint reading of the runs that read one in the window, oldest first, of runs that are in flight or
 * landed: a cancelled or failed run, or one whose batch was abandoned, closed or failed, never reached the base.
 * Which reading of a run counts, and which run of a task, is the Report's rule (`groupReadings`).
 */
export function readWatchpointReadings(
  db: DbReader,
  window: { since: string; until: string },
): ReportEvidenceRow[] {
  const rows = db
    .select({
      at: schema.evidence.createdAt,
      skipped: sql<string | null>`json_extract(${schema.evidence.detail}, '$.skipped')`,
      hasHits: sql<number>`json_type(${schema.evidence.detail}, '$.hits') = 'array'`,
      hits: sql<string>`${HITS_JSON}`,
      cleared: sql<string>`${CLEARED_JSON}`,
      workstreamId: schema.workstreams.id,
      taskId: schema.workstreams.taskId,
      projectId: schema.workstreams.projectId,
      runCreatedAt: schema.workstreams.createdAt,
      taskTitle: schema.tasks.title,
    })
    .from(schema.evidence)
    .innerJoin(schema.workstreams, eq(schema.workstreams.id, schema.evidence.workstreamId))
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.workstreams.taskId))
    .leftJoin(schema.batches, eq(schema.batches.id, schema.workstreams.batchId))
    .where(
      and(
        eq(schema.evidence.kind, EvidenceKind.Watchpoint),
        sql`${schema.evidence.createdAt} < ${window.until}`,
        notInArray(schema.workstreams.state, [WorkstreamState.Cancelled, WorkstreamState.Failed]),
        or(
          isNull(schema.batches.state),
          notInArray(schema.batches.state, [
            BatchState.Abandoned,
            BatchState.Closed,
            BatchState.Failed,
          ]),
        ),
        inArray(
          schema.evidence.workstreamId,
          db
            .select({ id: schema.evidence.workstreamId })
            .from(schema.evidence)
            .where(
              and(
                eq(schema.evidence.kind, EvidenceKind.Watchpoint),
                gte(schema.evidence.createdAt, window.since),
                sql`${schema.evidence.createdAt} < ${window.until}`,
              ),
            ),
        ),
      ),
    )
    .orderBy(schema.evidence.createdAt, schema.evidence.id)
    .all();
  return rows.map((row) => {
    // The hits are JSON SQLite built from the stored detail: a boundary, so parse it.
    const hits = HitsRow.safeParse(JSON.parse(row.hits));
    const cleared = ClearedRow.safeParse(JSON.parse(row.cleared));
    const reason = (key: string): string | undefined =>
      cleared.success ? cleared.data.find((c) => c.key === key)?.reason : undefined;
    return {
      taskId: row.taskId,
      workstreamId: row.workstreamId,
      taskTitle: row.taskTitle,
      projectId: row.projectId,
      runCreatedAt: row.runCreatedAt,
      at: row.at,
      unreadable: row.skipped !== null || !row.hasHits || !hits.success,
      hits: hits.success
        ? hits.data.map((h) => ({
            ...h,
            change: h.change ?? undefined,
            clearedBecause: h.loudness === WatchpointLoudness.Review ? reason(h.key) : undefined,
          }))
        : [],
    };
  });
}
