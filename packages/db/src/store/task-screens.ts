import type { Provider } from '@10db/contracts';
import {
  EventType,
  mintId,
  NotFoundError,
  ScreenKind,
  TaskStatus,
  type BatchId,
  type GoalId,
  type LiveBox,
  type PassTurnId,
  type SessionId,
  type ScreenTheme,
  type ScreenViewport,
  type TaskId,
  type TaskScreenDto,
  type TaskScreenId,
} from '@10db/contracts';
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader, WriteContext } from './store';
import { compositeNamed } from './picture-verdicts';
import { getTask } from './tasks';

// Workbench spec ~/Agents/notes/10db/specs/2026-11-09-10db-workbench-design.md §10, §11: a task's pictures
// as rows. The daemon writes a picture's file, named by its hash, before it calls these.

export type TaskScreenRow = typeof schema.taskScreens.$inferSelect;

/** A picture whose file is already written, at `storedPath`. */
export interface NewTaskScreen {
  readonly taskId: TaskId;
  readonly turnId: PassTurnId | null;
  readonly kind: ScreenKind;
  readonly route: string;
  readonly viewport: ScreenViewport;
  readonly theme: ScreenTheme;
  readonly sha256: string;
  readonly size: number;
  readonly width: number;
  readonly height: number;
  readonly storedPath: string;
  readonly keptSha: string | null;
  /** The page was ready when it was taken; a picture left unsettled is kept but never paired or sent. */
  readonly settled?: boolean;
  readonly settleReason?: string | null;
  /** The date the page read all through the shot. */
  readonly pageTime?: string | null;
  /** The grid cells that moved by themselves while it settled. */
  readonly motionCells?: readonly number[];
  /** The hash of the full-page PNG kept beside this viewport shot, and the page's aria snapshot text. */
  readonly fullSha256?: string | null;
  readonly ariaText?: string | null;
  /** The page's live-text boxes. */
  readonly liveBoxes?: readonly LiveBox[];
  /** Set only for a `lane` picture, taken by a lane's own browser. */
  readonly lane?: {
    readonly url: string;
    readonly title: string;
    readonly note: string | null;
    /** The session the picture went to as an image block; null when it went as a path only. */
    readonly sentSessionId: SessionId | null;
  };
}

const columns = {
  row: schema.taskScreens,
  turnSeq: schema.passTurns.seq,
};

function toDto(row: TaskScreenRow, turnSeq: number | null): TaskScreenDto {
  return {
    id: row.id,
    taskId: row.taskId,
    turnId: row.turnId,
    turnSeq,
    kind: row.kind,
    route: row.route,
    viewport: row.viewport,
    theme: row.theme,
    width: row.width,
    height: row.height,
    size: row.size,
    sha256: row.sha256,
    keptSha: row.keptSha,
    url: row.url,
    title: row.title,
    note: row.note,
    createdAt: row.createdAt,
  };
}

/**
 * Keeps a picture's row and appends `task.screen_added`, in the caller's write. A turn picture with the
 * same hash as the newest unpruned turn picture of its task, route, viewport and theme is not kept:
 * answers null and writes nothing. A lane picture is always kept.
 */
export function insertTaskScreen(ctx: WriteContext, input: NewTaskScreen): TaskScreenDto | null {
  getTask(ctx.tx, input.taskId);
  if (input.kind === ScreenKind.Turn) {
    const last = ctx.tx
      .select({ sha256: schema.taskScreens.sha256, viewport: schema.taskScreens.viewport })
      .from(schema.taskScreens)
      .where(
        and(
          eq(schema.taskScreens.taskId, input.taskId),
          eq(schema.taskScreens.kind, ScreenKind.Turn),
          eq(schema.taskScreens.route, input.route),
          eq(schema.taskScreens.theme, input.theme),
          isNull(schema.taskScreens.prunedAt),
        ),
      )
      .orderBy(desc(schema.taskScreens.createdAt), desc(schema.taskScreens.id))
      .all()
      .find(
        (s) =>
          s.viewport.width === input.viewport.width && s.viewport.height === input.viewport.height,
      );
    if (last?.sha256 === input.sha256) return null;
  }
  const {
    lane,
    settled,
    settleReason,
    pageTime,
    motionCells,
    fullSha256,
    ariaText,
    liveBoxes,
    ...stored
  } = input;
  const row: TaskScreenRow = {
    id: mintId('TaskScreen'),
    ...stored,
    settled: settled ?? true,
    settleReason: settleReason ?? null,
    pageTime: pageTime ?? null,
    motionCells: [...(motionCells ?? [])],
    fullSha256: fullSha256 ?? null,
    ariaText: ariaText ?? null,
    liveBoxes: [...(liveBoxes ?? [])],
    url: lane?.url ?? null,
    title: lane?.title ?? null,
    note: lane?.note ?? null,
    sentSessionId: lane?.sentSessionId ?? null,
    createdAt: ctx.now,
    prunedAt: null,
  };
  ctx.tx.insert(schema.taskScreens).values(row).run();
  ctx.emit({
    type: EventType.TaskScreenAdded,
    entityType: 'task',
    entityId: input.taskId,
    data: { taskId: input.taskId, screenId: row.id, turnId: row.turnId, kind: row.kind },
  });
  const turnSeq =
    row.turnId === null
      ? null
      : (ctx.tx
          .select({ seq: schema.passTurns.seq })
          .from(schema.passTurns)
          .where(eq(schema.passTurns.id, row.turnId))
          .get()?.seq ?? null);
  return toDto(row, turnSeq);
}

/** The summed size of unpruned lane screens sent as image blocks to any of these sessions. */
export function laneScreenBytesSentTo(db: DbReader, sessionIds: readonly SessionId[]): number {
  if (sessionIds.length === 0) return 0;
  return (
    db
      .select({ bytes: sql<number>`coalesce(sum(${schema.taskScreens.size}), 0)` })
      .from(schema.taskScreens)
      .where(
        and(
          eq(schema.taskScreens.kind, ScreenKind.Lane),
          inArray(schema.taskScreens.sentSessionId, [...sessionIds]),
          isNull(schema.taskScreens.prunedAt),
        ),
      )
      .get()?.bytes ?? 0
  );
}

/**
 * A before or after picture that was shot before its page settled: kept as a row, left out of every list of
 * the task's pictures, and read only by the verdict.
 */
const settledOrNotPaired = or(
  eq(schema.taskScreens.settled, true),
  inArray(schema.taskScreens.kind, [ScreenKind.Turn, ScreenKind.Lane, ScreenKind.Review]),
);

/** A task's unpruned pictures, oldest first, each with its turn's number; a before or after that never settled is left out. */
export function listTaskScreens(db: DbReader, taskId: TaskId): TaskScreenDto[] {
  return db
    .select(columns)
    .from(schema.taskScreens)
    .leftJoin(schema.passTurns, eq(schema.passTurns.id, schema.taskScreens.turnId))
    .where(
      and(
        eq(schema.taskScreens.taskId, taskId),
        isNull(schema.taskScreens.prunedAt),
        settledOrNotPaired,
      ),
    )
    .orderBy(asc(schema.taskScreens.createdAt), asc(schema.taskScreens.id))
    .all()
    .map((r) => toDto(r.row, r.turnSeq));
}

/** A before or after row without its aria text, which only the verdict and the composite read. */
export type PairedScreenRow = Omit<TaskScreenRow, 'ariaText'>;

function pairedWhere(taskId: TaskId) {
  return and(
    eq(schema.taskScreens.taskId, taskId),
    inArray(schema.taskScreens.kind, [ScreenKind.Before, ScreenKind.After]),
    isNull(schema.taskScreens.prunedAt),
  );
}

const pairedColumns = {
  id: schema.taskScreens.id,
  taskId: schema.taskScreens.taskId,
  turnId: schema.taskScreens.turnId,
  kind: schema.taskScreens.kind,
  route: schema.taskScreens.route,
  viewport: schema.taskScreens.viewport,
  theme: schema.taskScreens.theme,
  sha256: schema.taskScreens.sha256,
  size: schema.taskScreens.size,
  width: schema.taskScreens.width,
  height: schema.taskScreens.height,
  storedPath: schema.taskScreens.storedPath,
  keptSha: schema.taskScreens.keptSha,
  settled: schema.taskScreens.settled,
  settleReason: schema.taskScreens.settleReason,
  pageTime: schema.taskScreens.pageTime,
  motionCells: schema.taskScreens.motionCells,
  fullSha256: schema.taskScreens.fullSha256,
  liveBoxes: schema.taskScreens.liveBoxes,
  url: schema.taskScreens.url,
  title: schema.taskScreens.title,
  note: schema.taskScreens.note,
  sentSessionId: schema.taskScreens.sentSessionId,
  createdAt: schema.taskScreens.createdAt,
  prunedAt: schema.taskScreens.prunedAt,
};

/** A task's unpruned before and after rows, settled or not, oldest first, without their aria text. */
export function listPairedScreenRows(db: DbReader, taskId: TaskId): PairedScreenRow[] {
  return db
    .select(pairedColumns)
    .from(schema.taskScreens)
    .where(pairedWhere(taskId))
    .orderBy(asc(schema.taskScreens.createdAt), asc(schema.taskScreens.id))
    .all();
}

/** The same rows with their aria text: what the verdict and the composite read. */
export function listPairedScreenRowsWithText(db: DbReader, taskId: TaskId): TaskScreenRow[] {
  return db
    .select()
    .from(schema.taskScreens)
    .where(pairedWhere(taskId))
    .orderBy(asc(schema.taskScreens.createdAt), asc(schema.taskScreens.id))
    .all();
}

/** One picture's row, pruned or not, with where its file is. */
export function getTaskScreenRow(db: DbReader, id: TaskScreenId): TaskScreenRow {
  const row = db.select().from(schema.taskScreens).where(eq(schema.taskScreens.id, id)).get();
  if (!row) throw new NotFoundError('task screen', id);
  return row;
}

/**
 * Whether an unpruned picture (its viewport shot or its full page) or a composite names the file of
 * `sha256`; a file no such row names may be deleted.
 */
export function hashNamed(db: DbReader, sha256: string): boolean {
  return (
    db
      .select({ id: schema.taskScreens.id })
      .from(schema.taskScreens)
      .where(
        and(
          or(eq(schema.taskScreens.sha256, sha256), eq(schema.taskScreens.fullSha256, sha256)),
          isNull(schema.taskScreens.prunedAt),
        ),
      )
      .get() !== undefined || compositeNamed(db, sha256)
  );
}

/** Whether the task has an unpruned picture of `kind`. */
export function hasTaskScreen(db: DbReader, taskId: TaskId, kind: ScreenKind): boolean {
  return (
    db
      .select({ id: schema.taskScreens.id })
      .from(schema.taskScreens)
      .where(
        and(
          eq(schema.taskScreens.taskId, taskId),
          eq(schema.taskScreens.kind, kind),
          isNull(schema.taskScreens.prunedAt),
        ),
      )
      .get() !== undefined
  );
}

/**
 * What the before rule reads of a task: its pass turns and sessions on every run, or only on the runs of
 * `inBatch` when given, and its kept work.
 */
export function taskStartFacts(
  db: DbReader,
  taskId: TaskId,
  inBatch?: BatchId,
): { readonly turns: number; readonly sessions: number; readonly keptWorkSha: string | null } {
  const turns =
    db
      .select({ n: count() })
      .from(schema.passTurns)
      .innerJoin(schema.workstreams, eq(schema.workstreams.id, schema.passTurns.workstreamId))
      .where(
        and(
          eq(schema.passTurns.taskId, taskId),
          inBatch === undefined ? undefined : eq(schema.workstreams.batchId, inBatch),
        ),
      )
      .get()?.n ?? 0;
  const sessions =
    db
      .select({ n: count() })
      .from(schema.sessions)
      .innerJoin(schema.workstreams, eq(schema.workstreams.id, schema.sessions.workstreamId))
      .where(
        and(
          eq(schema.workstreams.taskId, taskId),
          inBatch === undefined ? undefined : eq(schema.workstreams.batchId, inBatch),
        ),
      )
      .get()?.n ?? 0;
  const task = getTask(db, taskId);
  const keptWorkSha =
    db
      .select({ sha: schema.tasks.keptWorkSha })
      .from(schema.tasks)
      .where(eq(schema.tasks.id, task.id))
      .get()?.sha ?? null;
  return { turns, sessions, keptWorkSha };
}

/** The tool calls the task's sessions reported up to `until`, on every run or only `inBatch`'s, oldest first. */
export function listTaskToolCalls(
  db: DbReader,
  taskId: TaskId,
  until: string,
  inBatch?: BatchId,
): { readonly tool: string; readonly at: string }[] {
  const sessions = db
    .select({ id: schema.sessions.id })
    .from(schema.sessions)
    .innerJoin(schema.workstreams, eq(schema.workstreams.id, schema.sessions.workstreamId))
    .where(
      and(
        eq(schema.workstreams.taskId, taskId),
        inBatch === undefined ? undefined : eq(schema.workstreams.batchId, inBatch),
      ),
    )
    .all()
    .map((s) => s.id);
  if (sessions.length === 0) return [];
  return db
    .select({
      tool: sql<string | null>`json_extract(${schema.events.data}, '$.tool.name')`,
      at: schema.events.at,
    })
    .from(schema.events)
    .where(
      and(
        eq(schema.events.entityType, 'session'),
        inArray(schema.events.entityId, sessions),
        eq(schema.events.type, EventType.SessionActivity),
        lte(schema.events.at, until),
      ),
    )
    .orderBy(asc(schema.events.seq))
    .all()
    .flatMap((r) => (r.tool === null ? [] : [{ tool: r.tool, at: r.at }]));
}

/**
 * The unpruned turn and lane pictures of tasks done or cancelled, each with when its task finished (its last
 * update, read as the moment it was done), for the pruning sweep.
 */
export function listFinishedTurnScreens(db: DbReader): {
  readonly id: TaskScreenId;
  readonly taskId: TaskId;
  readonly kind: ScreenKind;
  readonly sha256: string;
  readonly doneAt: string;
}[] {
  return db
    .select({
      id: schema.taskScreens.id,
      taskId: schema.taskScreens.taskId,
      kind: schema.taskScreens.kind,
      sha256: schema.taskScreens.sha256,
      doneAt: schema.tasks.updatedAt,
    })
    .from(schema.taskScreens)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.taskScreens.taskId))
    .where(
      and(
        inArray(schema.taskScreens.kind, [ScreenKind.Turn, ScreenKind.Lane]),
        isNull(schema.taskScreens.prunedAt),
        inArray(schema.tasks.status, [TaskStatus.Done, TaskStatus.Cancelled]),
      ),
    )
    .orderBy(asc(schema.taskScreens.createdAt), asc(schema.taskScreens.id))
    .all();
}

/**
 * Marks pictures pruned: their rows stay as a record, and their files may go once no unpruned row
 * names them. Appends `task.changed` once per task whose pictures it pruned.
 */
export function markScreensPruned(ctx: WriteContext, ids: readonly TaskScreenId[]): void {
  if (ids.length === 0) return;
  const rows = ctx.tx
    .select({ taskId: schema.taskScreens.taskId })
    .from(schema.taskScreens)
    .where(and(inArray(schema.taskScreens.id, [...ids]), isNull(schema.taskScreens.prunedAt)))
    .all();
  ctx.tx
    .update(schema.taskScreens)
    .set({ prunedAt: ctx.now })
    .where(and(inArray(schema.taskScreens.id, [...ids]), isNull(schema.taskScreens.prunedAt)))
    .run();
  for (const taskId of new Set(rows.map((r) => r.taskId)))
    ctx.emit({
      type: EventType.TaskChanged,
      entityType: 'task',
      entityId: taskId,
      data: { screensPruned: rows.filter((r) => r.taskId === taskId).length },
    });
}

/** When each of the task's sessions on one of `providers` started, on every run or only `inBatch`'s, oldest first. */
export function listTaskSessionStarts(
  db: DbReader,
  taskId: TaskId,
  providers: readonly Provider[],
  inBatch?: BatchId,
): string[] {
  if (providers.length === 0) return [];
  return db
    .select({ startedAt: schema.sessions.startedAt })
    .from(schema.sessions)
    .innerJoin(schema.workstreams, eq(schema.workstreams.id, schema.sessions.workstreamId))
    .where(
      and(
        eq(schema.workstreams.taskId, taskId),
        inArray(schema.sessions.provider, [...providers]),
        inBatch === undefined ? undefined : eq(schema.workstreams.batchId, inBatch),
      ),
    )
    .orderBy(asc(schema.sessions.startedAt))
    .all()
    .map((s) => s.startedAt);
}

/** The unpruned befores and afters of the goal's tasks on `route`, oldest first, with each one's task. */
export function listGoalRouteScreens(db: DbReader, goalId: GoalId, route: string): TaskScreenDto[] {
  return db
    .select(columns)
    .from(schema.taskScreens)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.taskScreens.taskId))
    .leftJoin(schema.passTurns, eq(schema.passTurns.id, schema.taskScreens.turnId))
    .where(
      and(
        eq(schema.tasks.goalId, goalId),
        eq(schema.taskScreens.route, route),
        inArray(schema.taskScreens.kind, [ScreenKind.Before, ScreenKind.After]),
        isNull(schema.taskScreens.prunedAt),
        eq(schema.taskScreens.settled, true),
      ),
    )
    .orderBy(asc(schema.taskScreens.createdAt), asc(schema.taskScreens.id))
    .all()
    .map((r) => toDto(r.row, r.turnSeq));
}

/** Every hash a pruned picture names, once each: the files a sweep may still have to remove. */
export function listPrunedHashes(db: DbReader): string[] {
  const rows = db
    .select({ sha256: schema.taskScreens.sha256, full: schema.taskScreens.fullSha256 })
    .from(schema.taskScreens)
    .where(isNotNull(schema.taskScreens.prunedAt))
    .all();
  return [...new Set(rows.flatMap((r) => (r.full === null ? [r.sha256] : [r.sha256, r.full])))];
}
