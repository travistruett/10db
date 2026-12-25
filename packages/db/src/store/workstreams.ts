import {
  ACTIVE_STATES,
  BatchState,
  canTransition,
  ConflictError,
  EventType,
  drawArm,
  EvidenceKind,
  HandoffArm,
  isTerminal,
  LANE_STATES,
  lastRevertTold,
  learnsBand,
  mintId,
  NotFoundError,
  LEFT_OUT_NOTICE_KEY,
  passHoldsTasks,
  PARKED_NOTICE_KEY,
  percentPairArm,
  REVERT_COMMIT_LINE,
  REVERTED_NOTICE_KEY,
  revertCommitIn,
  TaskStatus,
  WorkstreamState,
  type AccountId,
  type PassId,
  type BatchId,
  fitNotice,
  type NextAction,
  type Notice,
  type ProjectId,
  type SessionId,
  type TaskId,
  type WorkstreamDto,
  type WorkstreamFailure,
  type Effort,
  type WorkstreamId,
  type WorkstreamStep,
} from '@10db/contracts';
import {
  and,
  asc,
  count,
  countDistinct,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  like,
  lt,
  notExists,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import * as schema from '../schema';
import { getBandTrial } from './band-trial';
import { getBoardColumn } from './board-columns';
import { recordLaneTime } from './lane-times';
import { projectLoop } from './linear-loop';
import { queuedCopyBatchIds } from './local-copies';
import { mergeWaitBatchIds } from './merge-waits';
import { passHoldingTask } from './passes';
import { getProject } from './projects';
import { waitingOnWorkstreams } from './waiting-on';
import type { DbReader, WriteContext } from './store';
import { getTask, mergedDespiteFailure } from './tasks';

export class StaleFenceError extends Error {
  override readonly name = 'StaleFenceError';
  constructor(workstreamId: WorkstreamId) {
    super(`Workstream ${workstreamId} is owned by a newer runner`);
  }
}

export type WorkstreamRow = typeof schema.workstreams.$inferSelect;

export interface WorkstreamPatch {
  readonly nextAction?: NextAction;
  readonly attempt?: number;
  readonly recoveryAttempts?: number;
  readonly currentSessionId?: SessionId | null;
  readonly contextPct?: number | null;
  readonly pausedUntil?: string | null;
  readonly failureReason?: string | null;
  readonly failureKind?: WorkstreamFailure | null;
  readonly lastActivityAt?: string | null;
  readonly runNextAt?: string | null;
  readonly baseHead?: string;
  readonly branch?: string;
  readonly laneBranch?: string;
  readonly gatePid?: number | null;
  readonly gatePidStart?: string | null;
  /** Mutable because drizzle's `.set()` takes the column's own type. */
  readonly steps?: WorkstreamStep[];
  readonly stepIndex?: number;
  readonly model?: string;
  readonly effort?: Effort;
  readonly handoffArm?: string;
  readonly handingOff?: boolean;
}

export function getWorkstreamRow(db: DbReader, id: WorkstreamId): WorkstreamRow {
  const row = db.select().from(schema.workstreams).where(eq(schema.workstreams.id, id)).get();
  if (!row) throw new NotFoundError('workstream', id);
  return row;
}

/** A run whose row is gone, with its deleted project, has ended too. */
export function runHasEnded(db: DbReader, id: WorkstreamId): boolean {
  try {
    return isTerminal(getWorkstreamRow(db, id).state);
  } catch (error) {
    if (error instanceof NotFoundError) return true;
    throw error;
  }
}

/**
 * The runs of the project pinned to lane branch `laneBranch`, oldest first. The branch is named by the
 * last eight characters of a run's id, so two projects can hold the same name.
 */
export function findRunsByLaneBranch(
  db: DbReader,
  projectId: ProjectId,
  laneBranch: string,
): { readonly id: WorkstreamId; readonly taskId: TaskId; readonly createdAt: string }[] {
  return db
    .select({
      id: schema.workstreams.id,
      taskId: schema.workstreams.taskId,
      createdAt: schema.workstreams.createdAt,
    })
    .from(schema.workstreams)
    .where(
      and(
        eq(schema.workstreams.projectId, projectId),
        eq(schema.workstreams.laneBranch, laneBranch),
      ),
    )
    .orderBy(asc(schema.workstreams.createdAt), asc(schema.workstreams.id))
    .all();
}

/** What a run's DTO reads beyond its own row, each read once for every run in the list. */
interface RunFacts {
  readonly taskTitle: string | null;
  readonly sessionCount: number;
  readonly revertRecords: readonly { readonly kind: string; readonly summary: string }[];
  readonly waitingOn: WorkstreamDto['waitingOn'];
}

/**
 * The runs `where` picks, oldest first, in a fixed number of queries however many there are: the
 * session counts, the revert evidence and the cards out with people are each read once for the list.
 */
function readWorkstreams(db: DbReader, where: SQL | undefined): WorkstreamDto[] {
  const rows = db
    .select({ row: schema.workstreams, taskTitle: schema.tasks.title })
    .from(schema.workstreams)
    .leftJoin(schema.tasks, eq(schema.tasks.id, schema.workstreams.taskId))
    .where(where)
    .orderBy(asc(schema.workstreams.createdAt), asc(schema.workstreams.id))
    .all();
  if (rows.length === 0) return [];
  // A subquery rather than a bound list of ids, so a long list never meets SQLite's variable limit.
  const ids = db.select({ id: schema.workstreams.id }).from(schema.workstreams).where(where);
  const sessionCounts = new Map(
    db
      .select({ workstreamId: schema.sessions.workstreamId, n: count() })
      .from(schema.sessions)
      .where(inArray(schema.sessions.workstreamId, ids))
      .groupBy(schema.sessions.workstreamId)
      .all()
      .map((r) => [r.workstreamId, r.n]),
  );
  const revertRecords = new Map<WorkstreamId, { kind: string; summary: string }[]>();
  for (const r of db
    .select({
      workstreamId: schema.evidence.workstreamId,
      kind: schema.evidence.kind,
      summary: schema.evidence.summary,
    })
    .from(schema.evidence)
    .where(
      and(
        inArray(schema.evidence.workstreamId, ids),
        or(
          eq(schema.evidence.kind, EvidenceKind.NoRevert),
          and(
            eq(schema.evidence.kind, EvidenceKind.Builder),
            like(schema.evidence.summary, `%${REVERT_COMMIT_LINE}%`),
          ),
        ),
      ),
    )
    .orderBy(asc(schema.evidence.id))
    .all()) {
    const records = revertRecords.get(r.workstreamId) ?? [];
    records.push({ kind: r.kind, summary: r.summary });
    revertRecords.set(r.workstreamId, records);
  }
  const waitingOn = waitingOnWorkstreams(db);
  return rows.map(({ row, taskTitle }) =>
    toDto(row, {
      taskTitle,
      sessionCount: sessionCounts.get(row.id) ?? 0,
      revertRecords: revertRecords.get(row.id) ?? [],
      waitingOn: waitingOn(row.id),
    }),
  );
}

function toDto(row: WorkstreamRow, facts: RunFacts): WorkstreamDto {
  return {
    id: row.id,
    taskId: row.taskId,
    taskTitle: facts.taskTitle ?? '',
    projectId: row.projectId,
    batchId: row.batchId,
    state: row.state,
    nextAction: row.nextAction,
    attempt: row.attempt,
    recoveryAttempts: row.recoveryAttempts,
    model: row.model,
    effort: row.effort,
    steps: row.steps,
    stepIndex: row.stepIndex,
    currentSessionId: row.currentSessionId,
    sessionCount: facts.sessionCount,
    contextPct: row.contextPct,
    pausedUntil: row.pausedUntil,
    failureReason: row.failureReason,
    failureKind: row.failureKind,
    // What 10db is doing about a failed run is the daemon's record; its services add it.
    stopped: null,
    lastActivityAt: row.lastActivityAt,
    runNextAt: row.runNextAt,
    notice: row.notice,
    // The scheduler holds what a queued run waits for in memory; the daemon's services add it.
    wait: null,
    revertTold: revertTold(row, facts.revertRecords),
    waitingOn: facts.waitingOn,
    loop: row.loop,
    pulledAt: row.pulledAt,
    handingOff: row.handingOff,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Whether a builder note among the run's evidence names a revert commit (a retry or a joined start wrote
 * it) that still stands. A `left-out` notice that names no revert says none does, and so does a
 * `no_revert` record newer than the note: Retry would not tell the run of it. `records` are the run's
 * `no_revert` rows and builder notes with a revert line, oldest first.
 */
function revertTold(
  row: WorkstreamRow,
  records: readonly { readonly kind: string; readonly summary: string }[],
): boolean {
  if (row.notice?.key === LEFT_OUT_NOTICE_KEY && revertCommitIn(row.notice.body) === null)
    return false;
  return lastRevertTold(records) !== null;
}

/** One run, read as `listWorkstreams` reads each of its runs. */
export function getWorkstream(db: DbReader, id: WorkstreamId): WorkstreamDto {
  const dto = readWorkstreams(db, eq(schema.workstreams.id, id))[0];
  if (dto === undefined) throw new NotFoundError('workstream', id);
  return dto;
}

/** The ids of every run that is not done, failed or cancelled: one indexed read, no DTO built. */
export function liveWorkstreamIds(db: DbReader): WorkstreamId[] {
  return db
    .select({ id: schema.workstreams.id })
    .from(schema.workstreams)
    .where(inArray(schema.workstreams.state, [...ACTIVE_STATES]))
    .all()
    .map((r) => r.id);
}

export function listWorkstreams(
  db: DbReader,
  filter: {
    states?: readonly WorkstreamState[];
    projectId?: ProjectId;
    batchId?: BatchId;
    /** The runs of any of these batches, read together; an empty list picks none. */
    batchIds?: readonly BatchId[];
    taskId?: TaskId;
    /** Only these runs, read together; an empty list picks none. */
    ids?: readonly WorkstreamId[];
  } = {},
): WorkstreamDto[] {
  const where: SQL[] = [];
  if (filter.ids) {
    if (filter.ids.length === 0) return [];
    where.push(inArray(schema.workstreams.id, [...filter.ids]));
  }
  if (filter.states) where.push(inArray(schema.workstreams.state, [...filter.states]));
  if (filter.projectId) where.push(eq(schema.workstreams.projectId, filter.projectId));
  if (filter.taskId) where.push(eq(schema.workstreams.taskId, filter.taskId));
  if (filter.batchId) where.push(eq(schema.workstreams.batchId, filter.batchId));
  if (filter.batchIds) {
    if (filter.batchIds.length === 0) return [];
    where.push(inArray(schema.workstreams.batchId, [...filter.batchIds]));
  }
  return readWorkstreams(db, and(...where));
}

/**
 * The runs the filter picks as their stored rows, oldest first as `listWorkstreams` orders them, in one
 * query: for a caller that needs a run's own columns (its state, notice, next action) but not the task
 * title, session count or revert facts a DTO adds.
 */
export function listWorkstreamRows(
  db: DbReader,
  filter: { readonly states: readonly WorkstreamState[] },
): WorkstreamRow[] {
  return db
    .select()
    .from(schema.workstreams)
    .where(inArray(schema.workstreams.state, [...filter.states]))
    .orderBy(asc(schema.workstreams.createdAt), asc(schema.workstreams.id))
    .all();
}

/** The ids of the runs in any of `batchIds`, oldest first: one read, no DTO built. */
export function listWorkstreamIdsInBatches(
  db: DbReader,
  batchIds: readonly BatchId[],
): WorkstreamId[] {
  if (batchIds.length === 0) return [];
  return db
    .select({ id: schema.workstreams.id })
    .from(schema.workstreams)
    .where(inArray(schema.workstreams.batchId, [...batchIds]))
    .orderBy(asc(schema.workstreams.createdAt), asc(schema.workstreams.id))
    .all()
    .map((r) => r.id);
}

/** The ids of the runs delivered in place (no batch) that are Done and last changed at or after `sinceIso`, oldest first. */
export function listInPlaceDoneWorkstreamIdsSince(db: DbReader, sinceIso: string): WorkstreamId[] {
  return db
    .select({ id: schema.workstreams.id })
    .from(schema.workstreams)
    .where(
      and(
        eq(schema.workstreams.state, WorkstreamState.Done),
        isNull(schema.workstreams.batchId),
        gte(schema.workstreams.updatedAt, sinceIso),
      ),
    )
    .orderBy(asc(schema.workstreams.createdAt), asc(schema.workstreams.id))
    .all()
    .map((r) => r.id);
}

/** The ids of the runs with evidence recorded, or whose task changed, at or after `sinceIso`. */
export function listWorkstreamIdsTouchedSince(db: DbReader, sinceIso: string): WorkstreamId[] {
  return db
    .select({ id: schema.workstreams.id })
    .from(schema.workstreams)
    .where(
      or(
        inArray(
          schema.workstreams.id,
          db
            .select({ id: schema.evidence.workstreamId })
            .from(schema.evidence)
            .where(gte(schema.evidence.createdAt, sinceIso)),
        ),
        inArray(
          schema.workstreams.taskId,
          db
            .select({ id: schema.tasks.id })
            .from(schema.tasks)
            .where(gte(schema.tasks.updatedAt, sinceIso)),
        ),
      ),
    )
    .all()
    .map((r) => r.id);
}

/** How many runs are in any of `states`: one count, no rows read. */
export function countWorkstreams(db: DbReader, states: readonly WorkstreamState[]): number {
  return (
    db
      .select({ n: count() })
      .from(schema.workstreams)
      .where(inArray(schema.workstreams.state, [...states]))
      .get()?.n ?? 0
  );
}

/**
 * How many of the project's tasks Auto-start's lane pull started in `[sinceIso, untilIso)`. Tasks, not
 * runs: a pulled run that is replaced by another (a copy diverted to Your folder) is one start.
 */
export function countPulledTasks(
  db: DbReader,
  projectId: ProjectId,
  sinceIso: string,
  untilIso: string,
): number {
  return (
    db
      .select({ n: countDistinct(schema.workstreams.taskId) })
      .from(schema.workstreams)
      .where(
        and(
          eq(schema.workstreams.projectId, projectId),
          gte(schema.workstreams.pulledAt, sinceIso),
          lt(schema.workstreams.pulledAt, untilIso),
        ),
      )
      .get()?.n ?? 0
  );
}

/** Where a run works and what its task is, without the rest of its DTO. */
export interface WorkstreamPlace {
  readonly id: WorkstreamId;
  readonly taskId: TaskId;
  readonly taskStatus: TaskStatus;
  readonly projectId: ProjectId;
  readonly batchId: BatchId | null;
  readonly state: WorkstreamState;
  /** The run's batch's worktree; null with no batch or a batch that shares the project's checkout. */
  readonly worktreePath: string | null;
  /** The project's own checkout. */
  readonly repoPath: string;
}

const placeColumns = {
  id: schema.workstreams.id,
  taskId: schema.workstreams.taskId,
  taskStatus: schema.tasks.status,
  projectId: schema.workstreams.projectId,
  batchId: schema.workstreams.batchId,
  state: schema.workstreams.state,
  worktreePath: schema.batches.worktreePath,
  repoPath: schema.projects.repoPath,
};

/**
 * The places of the runs the filter picks, oldest first as `listWorkstreams` orders them, in one query:
 * for a caller that asks only where runs work and in which state, not for their whole DTOs.
 */
export function listWorkstreamPlaces(
  db: DbReader,
  filter: {
    readonly states?: readonly WorkstreamState[];
    readonly projectId?: ProjectId;
    readonly batchId?: BatchId;
    readonly ids?: readonly WorkstreamId[];
  } = {},
): WorkstreamPlace[] {
  if (filter.ids?.length === 0) return [];
  const where: SQL[] = [];
  if (filter.states) where.push(inArray(schema.workstreams.state, [...filter.states]));
  if (filter.projectId) where.push(eq(schema.workstreams.projectId, filter.projectId));
  if (filter.batchId) where.push(eq(schema.workstreams.batchId, filter.batchId));
  if (filter.ids) where.push(inArray(schema.workstreams.id, [...filter.ids]));
  return db
    .select(placeColumns)
    .from(schema.workstreams)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.workstreams.taskId))
    .innerJoin(schema.projects, eq(schema.projects.id, schema.workstreams.projectId))
    .leftJoin(schema.batches, eq(schema.batches.id, schema.workstreams.batchId))
    .where(and(...where))
    .orderBy(asc(schema.workstreams.createdAt), asc(schema.workstreams.id))
    .all();
}

/** A failed run Retry can still pick up, with what it said as it failed. */
export interface RetryableFailedRun extends WorkstreamPlace {
  readonly taskTitle: string;
  readonly failureReason: string | null;
  readonly updatedAt: string;
}

/**
 * The project's failed runs that Retry can still pick up, oldest first, in one query: the task is open
 * and the run is its latest (no run of the task is newer by `createdAt`, then `id`, as a task's
 * `workstreamId` is chosen).
 */
export function listRetryableFailedRuns(db: DbReader, projectId: ProjectId): RetryableFailedRun[] {
  const newer = alias(schema.workstreams, 'newer');
  return db
    .select({
      ...placeColumns,
      taskTitle: schema.tasks.title,
      failureReason: schema.workstreams.failureReason,
      updatedAt: schema.workstreams.updatedAt,
    })
    .from(schema.workstreams)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.workstreams.taskId))
    .innerJoin(schema.projects, eq(schema.projects.id, schema.workstreams.projectId))
    .leftJoin(schema.batches, eq(schema.batches.id, schema.workstreams.batchId))
    .where(
      and(
        eq(schema.workstreams.projectId, projectId),
        eq(schema.workstreams.state, WorkstreamState.Failed),
        eq(schema.tasks.status, TaskStatus.Open),
        notExists(
          db
            .select({ id: newer.id })
            .from(newer)
            .where(
              and(
                eq(newer.taskId, schema.workstreams.taskId),
                or(
                  gt(newer.createdAt, schema.workstreams.createdAt),
                  and(
                    eq(newer.createdAt, schema.workstreams.createdAt),
                    gt(newer.id, schema.workstreams.id),
                  ),
                ),
              ),
            ),
        ),
      ),
    )
    .orderBy(asc(schema.workstreams.createdAt), asc(schema.workstreams.id))
    .all();
}

/**
 * `first` is the model and effort of the plan's first step, which the workstream shows until routing sets the next.
 * `selfStarted` marks a run 10db filed and started itself, for life: false for every start the builder asked for.
 * `pulled` marks the one Auto-start's lane pull made; such a run is `selfStarted` too.
 */
export function insertWorkstream(
  ctx: WriteContext,
  taskId: TaskId,
  opts: {
    readonly batchId?: BatchId | null;
    readonly first: { readonly model: string; readonly effort: Effort };
    readonly selfStarted?: boolean;
    readonly pulled?: boolean;
  },
): WorkstreamDto {
  const task = getTask(ctx.tx, taskId);
  if (task.status !== TaskStatus.Open)
    throw new ConflictError(`Task ${task.title} is ${task.status}`);
  if (task.boardColumnId !== null) {
    const column = getBoardColumn(ctx.tx, task.boardColumnId);
    throw new ConflictError(
      `Task ${task.title} is parked in ${column.name}; move it to Backlog or Ready to start it`,
    );
  }
  // A queued task waits for its dependencies; one parked in a human column would never finish.
  for (const dependencyId of task.dependsOn) {
    const dependency = getTask(ctx.tx, dependencyId);
    if (dependency.status === TaskStatus.Open && dependency.boardColumnId !== null) {
      const column = getBoardColumn(ctx.tx, dependency.boardColumnId);
      throw new ConflictError(
        `Task ${task.title} waits on ${dependency.title}, which is parked in ${column.name}; move it to Backlog or Ready first`,
      );
    }
  }
  const active = ctx.tx
    .select({ id: schema.workstreams.id })
    .from(schema.workstreams)
    .where(
      and(
        eq(schema.workstreams.taskId, taskId),
        inArray(schema.workstreams.state, [...ACTIVE_STATES]),
      ),
    )
    .get();
  if (active) throw new ConflictError(`Task ${task.title} already has an active workstream`);
  // A pass task runs only in its pass's batch, by the pass's turns, until the pass lets it go.
  const pass = passHoldingTask(ctx.tx, task);
  if (pass && pass.batchId !== (opts.batchId ?? null))
    throw new ConflictError(
      `Task ${task.title} is in the Workbench pass "${pass.name}"; it runs there until the pass takes it out or ends`,
    );
  const project = getProject(ctx.tx, task.projectId);
  const row: WorkstreamRow = {
    id: mintId('Workstream'),
    taskId,
    projectId: project.id,
    batchId: opts.batchId ?? null,
    workspaceMode: task.workspaceMode,
    state: WorkstreamState.Queued,
    handingOff: false,
    nextAction: { kind: 'start' },
    attempt: 0,
    recoveryAttempts: 0,
    model: opts.first.model,
    effort: opts.first.effort,
    steps: [],
    stepIndex: 0,
    baseHead: null,
    branch: null,
    laneBranch: null,
    leaseOwner: null,
    leaseExpiresAt: null,
    fence: 0,
    gatePid: null,
    gatePidStart: null,
    currentSessionId: null,
    contextPct: null,
    pausedUntil: null,
    failureReason: null,
    failureKind: null,
    lastActivityAt: null,
    runNextAt: null,
    notice: null,
    selfStarted: opts.selfStarted ?? false,
    autoRerun: false,
    // A project that has tuned nothing runs a band, drawn at random under the trial's weights; its
    // sessions' windows decide whether they can, and mark the row `percent` when one can't. A pass
    // task is no part of the trial, so it keeps the control band.
    handoffArm: learnsBand(project)
      ? pass
        ? HandoffArm.Control
        : drawArm(getBandTrial(ctx.tx).weights, Math.random())
      : percentPairArm(project.handoffPct, project.nudgePct),
    loop: projectLoop(ctx.tx, project.id) !== null,
    pulledAt: opts.pulled === true ? ctx.now : null,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  ctx.tx.insert(schema.workstreams).values(row).run();
  ctx.emit({
    type: EventType.WorkstreamCreated,
    entityType: 'workstream',
    entityId: row.id,
    data: { taskId, projectId: project.id, batchId: opts.batchId ?? null },
  });
  return getWorkstream(ctx.tx, row.id);
}

/** The task's newest workstream, whatever its state; undefined for a task that never started. */
export function latestWorkstreamOf(db: DbReader, taskId: TaskId): WorkstreamRow | undefined {
  return db
    .select()
    .from(schema.workstreams)
    .where(eq(schema.workstreams.taskId, taskId))
    .orderBy(desc(schema.workstreams.createdAt), desc(schema.workstreams.id))
    .limit(1)
    .get();
}

/** The task's most recent DONE workstream: where its code was finished, and in which batch. */
export function latestDoneWorkstream(db: DbReader, taskId: TaskId): WorkstreamRow | undefined {
  return db
    .select()
    .from(schema.workstreams)
    .where(
      and(
        eq(schema.workstreams.taskId, taskId),
        eq(schema.workstreams.state, WorkstreamState.Done),
      ),
    )
    .orderBy(desc(schema.workstreams.createdAt), desc(schema.workstreams.id))
    .limit(1)
    .get();
}

/**
 * When the run first became Done: the time of its first state change to Done, or null when it has none (a row
 * written before state changes were recorded). Later patches to the row never move it.
 */
export function workstreamDoneAt(db: DbReader, id: WorkstreamId): string | null {
  return (
    db
      .select({ at: schema.events.at })
      .from(schema.events)
      .where(
        and(
          eq(schema.events.entityType, 'workstream'),
          eq(schema.events.entityId, id),
          eq(schema.events.type, EventType.WorkstreamChanged),
          sql`json_extract(${schema.events.data}, '$.to') = ${WorkstreamState.Done}`,
        ),
      )
      .orderBy(asc(schema.events.seq))
      .limit(1)
      .get()?.at ?? null
  );
}

/** What a run's move into PAUSED_LIMIT says first when it parks on a prerequisite (`wait_on_prerequisite`). */
export const PREREQUISITE_PARK_REASON = 'waiting on a prerequisite';

/**
 * Whether the run parked on a prerequisite at or after `since`: its move into PAUSED_LIMIT gave
 * `PREREQUISITE_PARK_REASON`.
 */
export function parkedOnPrerequisiteSince(db: DbReader, id: WorkstreamId, since: string): boolean {
  return (
    db
      .select({ seq: schema.events.seq })
      .from(schema.events)
      .where(
        and(
          eq(schema.events.entityType, 'workstream'),
          eq(schema.events.entityId, id),
          eq(schema.events.type, EventType.WorkstreamChanged),
          gte(schema.events.at, since),
          sql`json_extract(${schema.events.data}, '$.to') = ${WorkstreamState.PausedLimit}`,
          sql`json_extract(${schema.events.data}, '$.reason') LIKE ${`${PREREQUISITE_PARK_REASON}%`}`,
        ),
      )
      .limit(1)
      .get() !== undefined
  );
}

function checkFence(row: WorkstreamRow, fence: number | null): void {
  if (fence !== null && row.fence !== fence) throw new StaleFenceError(row.id);
}

export function transitionWorkstream(
  ctx: WriteContext,
  id: WorkstreamId,
  opts: {
    readonly to: WorkstreamState;
    readonly fence: number | null;
    readonly patch?: WorkstreamPatch;
    readonly reason?: string;
  },
): WorkstreamDto {
  const row = getWorkstreamRow(ctx.tx, id);
  checkFence(row, opts.fence);
  if (!canTransition(row.state, opts.to))
    throw new ConflictError(`Cannot move workstream from ${row.state} to ${opts.to}`);
  // A run that starts (first, or again after an answer, a review or a pause) begins work now, so its
  // silence counts from here, not from its last activity before it waited.
  const started = opts.to === WorkstreamState.Starting ? { lastActivityAt: ctx.now } : {};
  // Handing off belongs to one stretch of RUNNING: a move to any state ends it unless the patch sets it.
  const handoff = opts.to !== row.state ? { handingOff: false } : {};
  ctx.tx
    .update(schema.workstreams)
    .set({ ...started, ...handoff, ...opts.patch, state: opts.to, updatedAt: ctx.now })
    .where(eq(schema.workstreams.id, id))
    .run();
  ctx.emit({
    type: EventType.WorkstreamChanged,
    entityType: 'workstream',
    entityId: id,
    data: { from: row.state, to: opts.to, reason: opts.reason ?? null },
  });
  // Lane time is stored once, as the workstream finishes (Shape spec §8).
  if (opts.to === WorkstreamState.Done) recordLaneTime(ctx, id);
  return getWorkstream(ctx.tx, id);
}

/**
 * Marks a running workstream as handing off, or as no longer. Emits `workstream.changed` with the state
 * unchanged, so a view that follows the run refreshes as it did when handing off was a state.
 */
export function setHandingOff(
  ctx: WriteContext,
  id: WorkstreamId,
  fence: number | null,
  handingOff: boolean,
  reason: string,
): void {
  const row = getWorkstreamRow(ctx.tx, id);
  checkFence(row, fence);
  if (row.state !== WorkstreamState.Running || row.handingOff === handingOff) return;
  ctx.tx
    .update(schema.workstreams)
    .set({ handingOff, updatedAt: ctx.now })
    .where(eq(schema.workstreams.id, id))
    .run();
  ctx.emit({
    type: EventType.WorkstreamChanged,
    entityType: 'workstream',
    entityId: id,
    data: { from: row.state, to: row.state, reason, handingOff },
  });
}

/**
 * Puts the task's queued workstream first in line for the next free lane, ahead of work the
 * builder pressed Run Next on earlier. Answers the titles of the dependencies still open: the
 * workstream runs once they finish. Throws ConflictError for a task whose latest workstream isn't
 * waiting for a lane.
 */
export function runNext(
  ctx: WriteContext,
  taskId: TaskId,
): { readonly workstream: WorkstreamDto; readonly waitingOn: string[] } {
  const task = getTask(ctx.tx, taskId);
  const latest = ctx.tx
    .select()
    .from(schema.workstreams)
    .where(eq(schema.workstreams.taskId, taskId))
    .orderBy(desc(schema.workstreams.createdAt), desc(schema.workstreams.id))
    .limit(1)
    .get();
  if (latest?.state !== WorkstreamState.Queued)
    throw new ConflictError(`Task ${task.title} isn't waiting for a lane`);
  // A pass's page starts a turn when the builder writes to it, whatever its place in the line.
  const pass = passHoldingTask(ctx.tx, task);
  if (pass)
    throw new ConflictError(
      `${task.title} is a page of the UI Workbench pass "${pass.name}": it runs when you write to it there`,
    );
  ctx.tx
    .update(schema.workstreams)
    .set({ runNextAt: ctx.now, updatedAt: ctx.now })
    .where(eq(schema.workstreams.id, latest.id))
    .run();
  ctx.emit({
    type: EventType.WorkstreamChanged,
    entityType: 'workstream',
    entityId: latest.id,
    data: { from: latest.state, to: latest.state, reason: 'run next' },
  });
  const waitingOn = task.dependsOn
    .map((id) => getTask(ctx.tx, id))
    .filter(
      (dependency) =>
        dependency.status !== TaskStatus.Done && !mergedDespiteFailure(ctx.tx, dependency.id),
    )
    .map((dependency) => dependency.title);
  return { workstream: getWorkstream(ctx.tx, latest.id), waitingOn };
}

/** Frees every workstream of a batch that is about to be deleted. */
export function detachFromBatch(ctx: WriteContext, batchId: BatchId): void {
  ctx.tx
    .update(schema.workstreams)
    .set({ batchId: null, updatedAt: ctx.now })
    .where(eq(schema.workstreams.batchId, batchId))
    .run();
}

export function patchWorkstream(
  ctx: WriteContext,
  id: WorkstreamId,
  fence: number | null,
  patch: WorkstreamPatch,
): void {
  checkFence(getWorkstreamRow(ctx.tx, id), fence);
  ctx.tx
    .update(schema.workstreams)
    .set({ ...patch, updatedAt: ctx.now })
    .where(eq(schema.workstreams.id, id))
    .run();
}

function emitWorkstreamNotice(ctx: WriteContext, row: WorkstreamRow): void {
  ctx.emit({
    type: EventType.WorkstreamChanged,
    entityType: 'workstream',
    entityId: row.id,
    data: { from: row.state, to: row.state, reason: 'notice' },
  });
}

/**
 * Sets what the run waits for besides the builder, or clears it with null. Writes, and tells clients,
 * only when that changes what the run says. It is not fenced: a wait is written by the session's tool
 * call, not the lane that holds the lease. Resolves whether it changed.
 */
export function setWorkstreamNotice(
  ctx: WriteContext,
  id: WorkstreamId,
  given: Notice | null,
): boolean {
  const notice = given === null ? null : fitNotice(given);
  const row = getWorkstreamRow(ctx.tx, id);
  if (JSON.stringify(row.notice) === JSON.stringify(notice)) return false;
  ctx.tx
    .update(schema.workstreams)
    .set({ notice, updatedAt: ctx.now })
    .where(eq(schema.workstreams.id, id))
    .run();
  emitWorkstreamNotice(ctx, row);
  return true;
}

/**
 * Clears every run's notice, as a daemon start does: the waits they describe ended with the last one.
 * A parked run keeps its own: it records what the builder answered, not a wait. So does a run left
 * out of its batch's pull request, because the body reads that notice, and so does a retried run
 * whose commits are still reverted, because its drawer says so across a restart.
 */
export function clearWorkstreamNotices(ctx: WriteContext): WorkstreamId[] {
  const rows = ctx.tx
    .select()
    .from(schema.workstreams)
    .where(isNotNull(schema.workstreams.notice))
    .all()
    .filter(
      (row) =>
        row.notice?.key !== PARKED_NOTICE_KEY &&
        row.notice?.key !== LEFT_OUT_NOTICE_KEY &&
        row.notice?.key !== REVERTED_NOTICE_KEY,
    );
  for (const row of rows) {
    ctx.tx
      .update(schema.workstreams)
      .set({ notice: null, updatedAt: ctx.now })
      .where(eq(schema.workstreams.id, row.id))
      .run();
    emitWorkstreamNotice(ctx, row);
  }
  return rows.map((r) => r.id);
}

export function acquireLease(
  ctx: WriteContext,
  id: WorkstreamId,
  owner: string,
  expiresAt: string,
): number {
  const fence = getWorkstreamRow(ctx.tx, id).fence + 1;
  ctx.tx
    .update(schema.workstreams)
    .set({ leaseOwner: owner, leaseExpiresAt: expiresAt, fence, updatedAt: ctx.now })
    .where(eq(schema.workstreams.id, id))
    .run();
  return fence;
}

export function renewLeases(ctx: WriteContext, owner: string, expiresAt: string): number {
  return ctx.tx
    .update(schema.workstreams)
    .set({ leaseExpiresAt: expiresAt, updatedAt: ctx.now })
    .where(eq(schema.workstreams.leaseOwner, owner))
    .run().changes;
}

export function clearLease(ctx: WriteContext, id: WorkstreamId): void {
  ctx.tx
    .update(schema.workstreams)
    .set({ leaseOwner: null, leaseExpiresAt: null, updatedAt: ctx.now })
    .where(eq(schema.workstreams.id, id))
    .run();
}

export interface LaneCounts {
  readonly global: number;
  /** A project's lanes outside its passes: what its `maxLanes` holds. */
  readonly byProject: ReadonlyMap<ProjectId, number>;
  readonly byAccount: ReadonlyMap<AccountId, number>;
  /** A pass's lanes, held to its page cap instead of the project's `maxLanes` (W11). */
  readonly byPass: ReadonlyMap<PassId, number>;
}

/** Which workstreams hold a lane: those in a lane state, and one waiting on a card with its session still live. */
function holdsLane(): SQL | undefined {
  return or(
    inArray(schema.workstreams.state, [...LANE_STATES]),
    and(
      eq(schema.workstreams.state, WorkstreamState.WaitingHuman),
      isNotNull(schema.workstreams.currentSessionId),
    ),
  );
}

/**
 * The lanes held now: every one counts for the daemon and its project's account; the lane of a task
 * a pass still holds (`passHoldsTasks`) counts for that pass and not for its project.
 */
export function countLanes(db: DbReader): LaneCounts {
  const rows = db
    .select({
      projectId: schema.workstreams.projectId,
      accountId: schema.projects.accountId,
      passId: schema.passes.id,
      passState: schema.passes.state,
    })
    .from(schema.workstreams)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.workstreams.projectId))
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.workstreams.taskId))
    .leftJoin(schema.passes, eq(schema.passes.id, schema.tasks.passId))
    .where(holdsLane())
    .all();
  const byProject = new Map<ProjectId, number>();
  const byAccount = new Map<AccountId, number>();
  const byPass = new Map<PassId, number>();
  for (const r of rows) {
    if (r.passId !== null && r.passState !== null && passHoldsTasks(r.passState))
      byPass.set(r.passId, (byPass.get(r.passId) ?? 0) + 1);
    else byProject.set(r.projectId, (byProject.get(r.projectId) ?? 0) + 1);
    byAccount.set(r.accountId, (byAccount.get(r.accountId) ?? 0) + 1);
  }
  return { global: rows.length, byProject, byAccount, byPass };
}

/** A QUEUED run of a project, with what tells whether it could take one of the project's lanes. */
export interface QueuedProjectRun {
  readonly id: WorkstreamId;
  readonly taskId: TaskId;
  readonly batchId: BatchId | null;
  /** Its task sits in a Board column the builder parked it in, so it never launches. */
  readonly parked: boolean;
  /** Auto-start's lane pull started it, and it has not launched yet. */
  readonly pulledUnstarted: boolean;
}

/**
 * The project's runs that are QUEUED for one of its own lanes. The page of a pass that still holds its
 * tasks is left out, as `countLanes` leaves it out: it waits for the builder to write to it, and runs
 * in one of the pass's lanes.
 */
export function listQueuedProjectRuns(db: DbReader, projectId: ProjectId): QueuedProjectRun[] {
  return db
    .select({
      id: schema.workstreams.id,
      taskId: schema.workstreams.taskId,
      batchId: schema.workstreams.batchId,
      pulledAt: schema.workstreams.pulledAt,
      stepIndex: schema.workstreams.stepIndex,
      nextAction: schema.workstreams.nextAction,
      boardColumnId: schema.tasks.boardColumnId,
      passState: schema.passes.state,
    })
    .from(schema.workstreams)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.workstreams.taskId))
    .leftJoin(schema.passes, eq(schema.passes.id, schema.tasks.passId))
    .where(
      and(
        eq(schema.workstreams.projectId, projectId),
        eq(schema.workstreams.state, WorkstreamState.Queued),
      ),
    )
    .all()
    .filter((r) => r.passState === null || !passHoldsTasks(r.passState))
    .map((r) => ({
      id: r.id,
      taskId: r.taskId,
      batchId: r.batchId,
      parked: r.boardColumnId !== null,
      pulledUnstarted: r.pulledAt !== null && r.stepIndex === 0 && r.nextAction.kind === 'start',
    }));
}

/**
 * How many lanes run on each account now. A lane holds a lane exactly as `countLanes` counts it, and
 * runs on the account of its live session, which stays the account it started on when its project is
 * moved; a lane with no live session yet (a start in progress) runs on its project's account.
 */
export function lanesByAccount(db: DbReader): ReadonlyMap<AccountId, number> {
  const lanes = db
    .select({ id: schema.workstreams.id, accountId: schema.projects.accountId })
    .from(schema.workstreams)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.workstreams.projectId))
    .where(holdsLane())
    .all();
  // A conversation's session has no workstream, and a session that ended runs nothing.
  const live = new Map<string, AccountId>();
  for (const s of db
    .select({ workstreamId: schema.sessions.workstreamId, accountId: schema.sessions.accountId })
    .from(schema.sessions)
    .where(and(isNotNull(schema.sessions.workstreamId), isNull(schema.sessions.endedAt)))
    .all()) {
    if (s.workstreamId !== null) live.set(s.workstreamId, s.accountId);
  }
  const byAccount = new Map<AccountId, number>();
  for (const lane of lanes) {
    const account = live.get(lane.id) ?? lane.accountId;
    byAccount.set(account, (byAccount.get(account) ?? 0) + 1);
  }
  return byAccount;
}

/**
 * How many things a restart would cut off: workstreams that hold a lane (as `countLanes` counts
 * them) or run a gate process, and batches being cut or shipped. Work that is queued, paused or
 * waiting for the builder is not counted: recovery keeps its place across a restart.
 *
 * A lane waiting on a card whose session is still live holds a lane, but runs nothing: a restart
 * ends the session and recovery parks the lane on its card to resume with the answer. It counts
 * unless `waitingOnCard` is false, which a drain passes so one unanswered card does not hold the
 * install, and every lane behind it, until the builder comes back.
 */
export function countMidSession(
  db: DbReader,
  opts: { readonly waitingOnCard?: boolean } = {},
): number {
  const rows = db
    .select({
      state: schema.workstreams.state,
      gatePid: schema.workstreams.gatePid,
      currentSessionId: schema.workstreams.currentSessionId,
    })
    .from(schema.workstreams)
    .where(inArray(schema.workstreams.state, [...ACTIVE_STATES]))
    .all();
  const withCards = opts.waitingOnCard ?? true;
  const live = rows.filter(
    (r) => LANE_STATES.includes(r.state) || r.gatePid !== null || (withCards && isWaitingOnCard(r)),
  );
  return live.length + countBatchesInFlight(db);
}

/**
 * The lanes and gates `countMidSession` counts for a drain (`waitingOnCard` false), each with its
 * task's title.
 */
export function listLanesAtWork(
  db: DbReader,
): readonly { readonly id: WorkstreamId; readonly title: string }[] {
  return db
    .select({
      id: schema.workstreams.id,
      title: schema.tasks.title,
      state: schema.workstreams.state,
      gatePid: schema.workstreams.gatePid,
    })
    .from(schema.workstreams)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.workstreams.taskId))
    .where(inArray(schema.workstreams.state, [...ACTIVE_STATES]))
    .all()
    .filter((r) => LANE_STATES.includes(r.state) || r.gatePid !== null)
    .map((r) => ({ id: r.id, title: r.title }));
}

/**
 * The batches being cut or shipped: the part of `countMidSession` that is no lane or gate. A separate
 * copy whose landing waits on the builder's folder runs nothing and has no end date, so it is parked,
 * not in flight: a drain must not wait on it.
 */
export function countBatchesInFlight(db: DbReader): number {
  const parked = new Set(
    db
      .select({ batchId: schema.localCopies.batchId })
      .from(schema.localCopies)
      .where(isNotNull(schema.localCopies.wait))
      .all()
      .map((r) => r.batchId),
  );
  // A copy waiting for its turn, or a batch held for a merge, has begun no cut and may wait for hours.
  const queued = new Set([...queuedCopyBatchIds(db), ...mergeWaitBatchIds(db)]);
  const batches = db
    .select({ id: schema.batches.id, state: schema.batches.state })
    .from(schema.batches)
    .where(
      and(
        inArray(schema.batches.state, [BatchState.Cutting, BatchState.Shipping]),
        // A pass's batch is its copy's: a failed copy is no session in flight.
        isNull(schema.batches.passId),
      ),
    )
    .all();
  return batches.filter(
    (b) => !queued.has(b.id) && !(b.state === BatchState.Shipping && parked.has(b.id)),
  ).length;
}

function isWaitingOnCard(r: {
  readonly state: WorkstreamState;
  readonly currentSessionId: SessionId | null;
}): boolean {
  return r.state === WorkstreamState.WaitingHuman && r.currentSessionId !== null;
}

/**
 * Whether this lane is only waiting on a card (as `countWaitingOnCard` counts it): it runs nothing and
 * frees no claim until the builder answers. False for a lane that is not there.
 */
export function isLaneWaitingOnCard(db: DbReader, id: WorkstreamId): boolean {
  const row = db
    .select({
      state: schema.workstreams.state,
      gatePid: schema.workstreams.gatePid,
      currentSessionId: schema.workstreams.currentSessionId,
    })
    .from(schema.workstreams)
    .where(eq(schema.workstreams.id, id))
    .get();
  return row?.gatePid === null && isWaitingOnCard(row);
}

/**
 * How many of `countMidSession`'s lanes are only waiting on a card: parked on a permission or ask
 * with a live session and no gate process. These are the ones a drain stops waiting for.
 */
export function countWaitingOnCard(db: DbReader): number {
  return db
    .select({
      state: schema.workstreams.state,
      gatePid: schema.workstreams.gatePid,
      currentSessionId: schema.workstreams.currentSessionId,
    })
    .from(schema.workstreams)
    .where(eq(schema.workstreams.state, WorkstreamState.WaitingHuman))
    .all()
    .filter((r) => r.gatePid === null && isWaitingOnCard(r)).length;
}
