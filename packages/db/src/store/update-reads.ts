import {
  BatchState,
  EvidenceKind,
  ReviewerVerdict,
  StoredLoudness,
  TaskStatus,
  WorkstreamState,
  type ProjectId,
  type TaskId,
  type WatchpointLoudness,
  type WorkstreamId,
  type WorkstreamStep,
} from '@10db/contracts';
import { and, asc, eq, gte, inArray, isNull, ne, notInArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import * as schema from '../schema';
import { ofActiveProject } from './projects';
import { getAppSetting, setAppSetting } from './settings';
import type { DbReader, WriteContext } from './store';

/** The app setting that holds, per row of the Inbox's Updates, the news time the builder last read it at. */
const READ_MARKS_KEY = 'updates.read';

const ReadMarks = z.record(z.string(), z.iso.datetime());

/** Each row's last read, by its key. A value that does not parse reads as none, so every row shows as unread. */
export function readUpdateMarks(db: DbReader): ReadonlyMap<string, string> {
  const marks = ReadMarks.safeParse(getAppSetting(db, READ_MARKS_KEY));
  return new Map(marks.success ? Object.entries(marks.data) : []);
}

export function writeUpdateMarks(ctx: WriteContext, marks: ReadonlyMap<string, string>): void {
  setAppSetting(ctx, READ_MARKS_KEY, Object.fromEntries(marks));
}

/** One matched watchpoint of a reading, with only what Updates shows. */
export interface WatchedHit {
  readonly key: string;
  readonly label: string;
  readonly why: string;
  readonly loudness: WatchpointLoudness;
  readonly files: readonly {
    readonly path: string;
    readonly added: number | null;
    readonly removed: number | null;
  }[];
  /** The fresh reviewer's answer on a watchpoint set to Review; null when none was asked. */
  readonly review: {
    readonly verdict: ReviewerVerdict;
    readonly reason: string;
    readonly notes: string | null;
  } | null;
}

/** One watchpoint reading of a run. */
export interface WatchedReading {
  readonly at: string;
  /** The reading could not be read: the diff was skipped, or the stored row does not parse. */
  readonly unreadable: boolean;
  readonly hits: readonly WatchedHit[];
}

/** A run and its watchpoint readings, oldest first. */
export interface WatchedRun {
  readonly projectId: ProjectId;
  readonly taskId: TaskId;
  readonly taskTitle: string;
  readonly workstreamId: WorkstreamId;
  /** When the run was made, so a task's newest run is the one shown. */
  readonly createdAt: string;
  readonly readings: readonly WatchedReading[];
  /** The run's steps, read only when a note in them warns of a problem; empty otherwise. */
  readonly steps: readonly WorkstreamStep[];
}

// The hits, cut to what Updates shows inside SQLite, so a reading's 128 KB of patches is never loaded.
const HITS_JSON = sql<string>`coalesce((SELECT json_group_array(json_object(
    'key', json_extract(h.value, '$.watchpoint.key'),
    'label', json_extract(h.value, '$.watchpoint.label'),
    'why', json_extract(h.value, '$.watchpoint.why'),
    'loudness', json_extract(h.value, '$.watchpoint.loudness'),
    'files', json((SELECT coalesce(json_group_array(json_object(
        'path', json_extract(f.value, '$.path'),
        'added', json_extract(f.value, '$.added'),
        'removed', json_extract(f.value, '$.removed'))), '[]')
      FROM json_each(h.value, '$.files') f))))
  FROM json_each(${schema.evidence.detail}, '$.hits') h), '[]')`;

const REVIEWS_JSON = sql<string>`coalesce((SELECT json_group_array(json_object(
    'key', json_extract(r.value, '$.key'),
    'verdict', json_extract(r.value, '$.verdict'),
    'reason', json_extract(r.value, '$.reason'),
    'notes', json_extract(r.value, '$.notes')))
  FROM json_each(${schema.evidence.detail}, '$.reviews') r), '[]')`;

const HitRows = z.array(
  z.object({
    key: z.string(),
    label: z.string(),
    why: z.string(),
    loudness: StoredLoudness,
    files: z.array(
      z.object({ path: z.string(), added: z.int().nullable(), removed: z.int().nullable() }),
    ),
  }),
);

const ReviewRows = z.array(
  z.object({
    key: z.string(),
    verdict: z.enum(ReviewerVerdict),
    reason: z.string(),
    notes: z.string().nullable(),
  }),
);

/** The mark a reviewer's note opens with when it found a problem, as `watchpoints/notes.ts` reads it. */
const WARNING_MARK = '⚠';

/**
 * Every run whose change was read against the watchpoints since `since`, with all its readings, of active projects and
 * of runs that are in flight or landed. A failed run of an open task, or one in a failed batch, is still in flight, since
 * a retry lands the same change. A cancelled run, or one whose batch was abandoned or closed, never reaches the base.
 */
export function readWatchedRuns(db: DbReader, since: string): WatchedRun[] {
  const rows = db
    .select({
      at: schema.evidence.createdAt,
      skipped: sql<string | null>`json_extract(${schema.evidence.detail}, '$.skipped')`,
      hasHits: sql<number>`json_type(${schema.evidence.detail}, '$.hits') = 'array'`,
      hits: HITS_JSON,
      reviews: REVIEWS_JSON,
      workstreamId: schema.workstreams.id,
      taskId: schema.workstreams.taskId,
      projectId: schema.workstreams.projectId,
      createdAt: schema.workstreams.createdAt,
      taskTitle: schema.tasks.title,
    })
    .from(schema.evidence)
    .innerJoin(schema.workstreams, eq(schema.workstreams.id, schema.evidence.workstreamId))
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.workstreams.taskId))
    .leftJoin(schema.batches, eq(schema.batches.id, schema.workstreams.batchId))
    .where(
      and(
        eq(schema.evidence.kind, EvidenceKind.Watchpoint),
        ofActiveProject(schema.workstreams.projectId),
        ne(schema.workstreams.state, WorkstreamState.Cancelled),
        or(
          ne(schema.workstreams.state, WorkstreamState.Failed),
          eq(schema.tasks.status, TaskStatus.Open),
        ),
        or(
          isNull(schema.batches.state),
          notInArray(schema.batches.state, [BatchState.Abandoned, BatchState.Closed]),
        ),
        inArray(
          schema.evidence.workstreamId,
          db
            .select({ id: schema.evidence.workstreamId })
            .from(schema.evidence)
            .where(
              and(
                eq(schema.evidence.kind, EvidenceKind.Watchpoint),
                gte(schema.evidence.createdAt, since),
              ),
            ),
        ),
      ),
    )
    .orderBy(asc(schema.evidence.createdAt), asc(schema.evidence.id))
    .all();

  const runs = new Map<WorkstreamId, WatchedRun & { readings: WatchedReading[] }>();
  for (const row of rows) {
    const { at, skipped, hasHits, hits, reviews, ...run } = row;
    let entry = runs.get(run.workstreamId);
    if (entry === undefined) {
      entry = { ...run, readings: [], steps: [] };
      runs.set(run.workstreamId, entry);
    }
    // Both are JSON SQLite built from the stored detail: a boundary, so parse them.
    const read = HitRows.safeParse(JSON.parse(hits));
    const answers = ReviewRows.safeParse(JSON.parse(reviews));
    entry.readings.push({
      at,
      unreadable: skipped !== null || !hasHits || !read.success,
      hits: read.success
        ? read.data.map((hit) => {
            const answer = answers.success
              ? answers.data.find((r) => r.key === hit.key)
              : undefined;
            return {
              ...hit,
              review:
                answer === undefined
                  ? null
                  : { verdict: answer.verdict, reason: answer.reason, notes: answer.notes },
            };
          })
        : [],
    });
  }
  if (runs.size === 0) return [];
  const warned = new Map(
    db
      .select({ id: schema.workstreams.id, steps: schema.workstreams.steps })
      .from(schema.workstreams)
      .where(
        and(
          inArray(schema.workstreams.id, [...runs.keys()]),
          sql`instr(${schema.workstreams.steps}, ${WARNING_MARK}) > 0`,
        ),
      )
      .all()
      .map((row) => [row.id, row.steps] as const),
  );
  return [...runs.values()].map((run) => ({ ...run, steps: warned.get(run.workstreamId) ?? [] }));
}
