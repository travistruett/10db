import {
  EvidenceKind,
  StoredWatchpointDetail,
  type ProjectId,
  type TaskId,
  type WatchpointChange,
  type WatchpointLoudness,
  type WorkstreamId,
} from '@10db/contracts';
import { and, eq, gte, sql } from 'drizzle-orm';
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

/** One watchpoint hit of a task's newest reading, with the task it belongs to. */
export interface ReportReadingRow {
  readonly taskId: TaskId;
  readonly workstreamId: WorkstreamId;
  readonly taskTitle: string;
  readonly projectId: ProjectId;
  readonly at: string;
  readonly key: string;
  readonly label: string;
  readonly loudness: WatchpointLoudness;
  /** Absent on a reading from before hits were classed. */
  readonly change: WatchpointChange | undefined;
  readonly paths: readonly string[];
}

/**
 * The watchpoint hits of readings taken in the window, one row per hit: each run's newest reading only, as
 * `watchpointStats` counts, so a run read twice shows once.
 */
export function readWatchpointReadings(
  db: DbReader,
  window: { since: string; until: string },
): ReportReadingRow[] {
  const rows = db
    .select({
      detail: schema.evidence.detail,
      at: schema.evidence.createdAt,
      workstreamId: schema.workstreams.id,
      taskId: schema.workstreams.taskId,
      projectId: schema.workstreams.projectId,
      taskTitle: schema.tasks.title,
    })
    .from(schema.evidence)
    .innerJoin(schema.workstreams, eq(schema.workstreams.id, schema.evidence.workstreamId))
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.workstreams.taskId))
    .where(
      and(
        eq(schema.evidence.kind, EvidenceKind.Watchpoint),
        gte(schema.evidence.createdAt, window.since),
        sql`${schema.evidence.createdAt} < ${window.until}`,
        sql`${schema.evidence.id} = (SELECT max(e2.id) FROM evidence e2
          WHERE e2.workstream_id = ${schema.evidence.workstreamId} AND e2.kind = ${EvidenceKind.Watchpoint})`,
      ),
    )
    .orderBy(schema.evidence.createdAt)
    .all();
  return rows.flatMap((row) =>
    StoredWatchpointDetail.parse(row.detail).hits.map((hit) => ({
      taskId: row.taskId,
      workstreamId: row.workstreamId,
      taskTitle: row.taskTitle,
      projectId: row.projectId,
      at: row.at,
      key: hit.watchpoint.key,
      label: hit.watchpoint.label,
      loudness: hit.watchpoint.loudness,
      change: hit.change,
      paths: hit.files.map((f) => f.path),
    })),
  );
}
