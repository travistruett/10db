import {
  mintId,
  NotFoundError,
  StoryRehearsal,
  StoryStep,
  type PassTurnId,
  type TaskId,
  type TaskPageReportId,
  type WorkstreamId,
} from '@10db/contracts';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';

// Workbench spec ~/Agents/notes/10db/specs/2026-11-09-10db-workbench-design.md §10 "Which pages": the
// routes an agent names with `report_pages`, kept for the pictures of its turn or its run.

type StoredReport = typeof schema.taskPageReports.$inferSelect;

/** A report with its story and rehearsal read back through zod: one that fails to parse reads as none. */
export type TaskPageReportRow = Omit<StoredReport, 'story' | 'rehearsal'> & {
  readonly story: StoryStep[] | null;
  readonly rehearsal: StoryRehearsal | null;
};

const StoredSteps = z.array(StoryStep);

function readReport(row: StoredReport): TaskPageReportRow {
  const steps = StoredSteps.safeParse(row.story);
  const rehearsal = StoryRehearsal.safeParse(row.rehearsal);
  const story = steps.success ? steps.data : null;
  return {
    ...row,
    story,
    storyAt: story === null ? null : row.storyAt,
    rehearsal: story !== null && rehearsal.success ? rehearsal.data : null,
  };
}

/** Keeps the routes an agent reported, in the caller's write; appends no event, as tool records don't. */
export function insertTaskPageReports(
  ctx: WriteContext,
  input: {
    readonly taskId: TaskId;
    readonly workstreamId: WorkstreamId;
    /** The pass turn the call was made in; null for a task outside a pass. */
    readonly turnId: PassTurnId | null;
    readonly routes: readonly string[];
  },
): void {
  for (const route of input.routes)
    ctx.tx
      .insert(schema.taskPageReports)
      .values({
        id: mintId('TaskPageReport'),
        taskId: input.taskId,
        workstreamId: input.workstreamId,
        turnId: input.turnId,
        route,
        createdAt: ctx.now,
      })
      .run();
}

/** The routes reported in one turn of the task, or in one of its runs, oldest first. */
export function listTaskPageReports(
  db: DbReader,
  of:
    | { readonly taskId: TaskId; readonly turnId: PassTurnId }
    | { readonly taskId: TaskId; readonly workstreamId: WorkstreamId },
): TaskPageReportRow[] {
  return db
    .select()
    .from(schema.taskPageReports)
    .where(
      and(
        eq(schema.taskPageReports.taskId, of.taskId),
        'turnId' in of
          ? eq(schema.taskPageReports.turnId, of.turnId)
          : eq(schema.taskPageReports.workstreamId, of.workstreamId),
      ),
    )
    .orderBy(asc(schema.taskPageReports.createdAt), asc(schema.taskPageReports.id))
    .all()
    .map(readReport);
}

/** One reported route; throws when it does not exist. */
export function getTaskPageReport(db: DbReader, id: TaskPageReportId): TaskPageReportRow {
  const row = db
    .select()
    .from(schema.taskPageReports)
    .where(eq(schema.taskPageReports.id, id))
    .get();
  if (row === undefined) throw new NotFoundError('page report', id);
  return readReport(row);
}

/**
 * Keeps a route's story, replacing an earlier one and clearing its rehearsal; answers the new
 * `storyAt`, which a rehearsal's result must carry to be kept.
 */
export function setTaskPageStory(
  ctx: WriteContext,
  input: { readonly reportId: TaskPageReportId; readonly steps: readonly StoryStep[] },
): string {
  ctx.tx
    .update(schema.taskPageReports)
    .set({ story: [...input.steps], storyAt: ctx.now, rehearsal: null })
    .where(eq(schema.taskPageReports.id, input.reportId))
    .run();
  return ctx.now;
}

/** Takes a route's story and its rehearsal away, as a story the agent was told was refused. */
export function clearTaskPageStory(
  ctx: WriteContext,
  input: { readonly reportId: TaskPageReportId },
): void {
  ctx.tx
    .update(schema.taskPageReports)
    .set({ story: null, storyAt: null, rehearsal: null })
    .where(eq(schema.taskPageReports.id, input.reportId))
    .run();
}

/** Keeps a rehearsal's result; false, writing nothing, when the story changed since it ran. */
export function keepStoryRehearsal(
  ctx: WriteContext,
  input: { readonly reportId: TaskPageReportId; readonly rehearsal: StoryRehearsal },
): boolean {
  const result = ctx.tx
    .update(schema.taskPageReports)
    .set({ rehearsal: input.rehearsal })
    .where(
      and(
        eq(schema.taskPageReports.id, input.reportId),
        eq(schema.taskPageReports.storyAt, input.rehearsal.storyAt),
      ),
    )
    .run();
  return result.changes > 0;
}
