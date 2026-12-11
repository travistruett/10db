import {
  AbandonStep,
  AppVerdict,
  AreaRole,
  BatchState,
  CloseStep,
  ConflictError,
  EventType,
  NotFoundError,
  OPEN_PASS_STATES,
  PassCopyState,
  PassCopyWait,
  PassState,
  passHeldAreas,
  passHoldsTasks,
  passIsLive,
  TaskStatus,
  PassGateState,
  WHOLE_PROJECT_PAGE,
  type AreaDef,
  type BatchDto,
  type BatchId,
  type PassChecksView,
  type PassCloseRequest,
  type PassDto,
  type PassId,
  type AppUrl,
  type CopyId,
  type Effort,
  type PassCopyDependencies,
  type PassCopyStep,
  PassLandStep,
  type PassLandWait,
  type PassNotice,
  type PassPullRequestView,
  type PassSettledHow,
  type ProjectId,
  type TaskDto,
  type TaskId,
} from '@10db/contracts';
import { z } from 'zod';
import { and, asc, eq, inArray, isNotNull, lt, ne, or, sql } from 'drizzle-orm';
import type { Json } from '../json';
import * as schema from '../schema';
import { getBatchRow, insertBatch, transitionBatch } from './batches';
import { takeCopyName } from './copy-names';
import { getProject } from './projects';
import type { DbReader, WriteContext } from './store';
import { dropAllowThisOffers, ensureTaskConversation } from './task-thread';
import { getTask, getTasks } from './tasks';

type PassRow = typeof schema.passes.$inferSelect;

/** A pass row with the folder of its batch, which is the pass's copy while one stands. */
export interface PassJoin {
  readonly pass: PassRow;
  readonly folder: string | null;
  /**
   * The project's last five start-to-ready times as a JSON array (`RECENT_READY_MS`), read only while this
   * copy is on its way to ready; absent from a select that does not ask for them.
   */
  readonly recentReadyMs?: unknown;
}

/** The copy states on the way to `ready`, in which the copy's progress shows the project's usual time. */
const ON_THE_WAY: readonly PassCopyState[] = [
  PassCopyState.Making,
  PassCopyState.NeedsLocalhost,
  PassCopyState.SettingUp,
  PassCopyState.Starting,
  PassCopyState.PuttingBack,
];

/** The copy states that stop a start's clock: what follows is not a start's usual time. */
const UNTIMED: readonly PassCopyState[] = [
  PassCopyState.Failed,
  PassCopyState.NeedsLocalhost,
  PassCopyState.SettingUp,
];

/** How many of the project's latest copies the usual time is the median of. */
const USUAL_READY_OF = 5;

/** The project's latest start-to-ready times, for a pass whose copy is on its way to ready, else null. */
const RECENT_READY_MS = sql<unknown>`case when ${schema.passes.copyState} in (${sql.join(
  ON_THE_WAY.map((state) => sql`${state}`),
  sql`, `,
)}) then (select json_group_array(ms) from (select recent.copy_ready_ms as ms from passes recent where recent.project_id = ${schema.passes.projectId} and recent.copy_ready_ms is not null order by recent.opened_at desc limit ${USUAL_READY_OF})) end`;

const ReadyTimes = z.array(z.number().int().nonnegative());

/** The median of the times read (a JSON array from SQL, a boundary); null with fewer than two. */
function usualReadyMs(recent: unknown): number | null {
  if (typeof recent !== 'string') return null;
  let json: unknown;
  try {
    json = JSON.parse(recent);
  } catch {
    return null;
  }
  const parsed = ReadyTimes.safeParse(json);
  if (!parsed.success || parsed.data.length < 2) return null;
  const sorted = [...parsed.data].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const upper = sorted[mid] ?? 0;
  return sorted.length % 2 === 1 ? upper : Math.round(((sorted[mid - 1] ?? upper) + upper) / 2);
}

/** Thrown when a pass row's stored landing facts are unreadable or half-written. */
export class PassCopyRowError extends Error {
  override readonly name = 'PassCopyRowError';
  readonly passId: PassId;
  constructor(passId: PassId, detail: string) {
    super(`The copy facts of pass ${passId} are unreadable (${detail}).`);
    this.passId = passId;
  }
}

const CopyTried = z.array(z.string());

/**
 * `copy_tried` is JSON on disk, a boundary. It only lists what a failed copy tried, so a damaged list reads
 * as empty rather than failing every pass reader, recovery's included.
 */
function readTried(row: PassRow): string[] {
  const parsed = CopyTried.safeParse(row.copyTried);
  return parsed.success ? parsed.data : [];
}

/** `copy_verdict` is JSON on disk, a boundary: a damaged one reads as none rather than failing every reader. */
function readVerdict(row: PassRow): AppVerdict | null {
  const parsed = AppVerdict.nullable().safeParse(row.copyVerdict);
  return parsed.success ? parsed.data : null;
}

/** `copy_wait` is JSON on disk, a boundary: a damaged one reads as none. */
function readWait(row: PassRow): PassCopyWait | null {
  const parsed = PassCopyWait.nullable().safeParse(row.copyWait);
  return parsed.success ? parsed.data : null;
}

/** Selects passes joined to their batch's folder; add `where` and `orderBy`, then map `toPassDto`. */
function selectPasses(db: DbReader) {
  return db
    .select({
      pass: schema.passes,
      folder: schema.batches.worktreePath,
      recentReadyMs: RECENT_READY_MS,
    })
    .from(schema.passes)
    .leftJoin(schema.batches, eq(schema.batches.id, schema.passes.batchId));
}

export function toPassDto({ pass: row, folder, recentReadyMs }: PassJoin): PassDto {
  // The batch is written in the pass's own insert, so a committed row always names one.
  if (row.batchId === null) throw new NotFoundError('batch of pass', row.id);
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    state: row.state,
    batchId: row.batchId,
    pageCap: row.pageCap,
    returnBranch: row.returnBranch,
    startSha: row.startSha,
    copy: {
      state: row.copyState,
      failedStep: row.copyFailedStep,
      problem: row.copyProblem,
      tried: readTried(row),
      tail: row.copyTail,
      folder,
      appUrl: row.appUrl,
      startedAt: row.copyStartedAt,
      dependencies: row.copyDependencies,
      usualReadyMs: usualReadyMs(recentReadyMs),
      verdict: readVerdict(row),
      phaseAt: row.copyPhaseAt,
      wait: readWait(row),
    },
    openedAt: row.openedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function getPass(db: DbReader, id: PassId): PassDto {
  const pass = findPass(db, id);
  if (!pass) throw new NotFoundError('pass', id);
  return pass;
}

/** The pass with this id, or undefined when no row has it. */
export function findPass(db: DbReader, id: PassId): PassDto | undefined {
  const row = selectPasses(db).where(eq(schema.passes.id, id)).get();
  return row ? toPassDto(row) : undefined;
}

/** The project's pass that is open, closing or abandoning: at most one. */
export function findOpenPass(db: DbReader, projectId: ProjectId): PassDto | undefined {
  const row = selectPasses(db)
    .where(
      and(
        eq(schema.passes.projectId, projectId),
        inArray(schema.passes.state, [...OPEN_PASS_STATES]),
      ),
    )
    .get();
  return row ? toPassDto(row) : undefined;
}

/**
 * Every project's passes the Workbench shows, oldest first: an open, closing or abandoning one, and a
 * closed one whose work is not yet in the base.
 */
export function listLivePasses(db: DbReader): PassDto[] {
  return selectPasses(db)
    .where(inArray(schema.passes.state, [...OPEN_PASS_STATES, PassState.Closed]))
    .orderBy(asc(schema.passes.openedAt), asc(schema.passes.id))
    .all()
    .map(toPassDto);
}

/**
 * The pass that still holds `task` as a pass task (`passHoldsTasks`), or undefined: a task of a
 * closed, settled or abandoned pass is ordinary work again.
 */
export function passHoldingTask(db: DbReader, task: Pick<TaskDto, 'passId'>): PassDto | undefined {
  if (task.passId == null) return undefined;
  const pass = getPass(db, task.passId);
  return passHoldsTasks(pass.state) ? pass : undefined;
}

/** The model and effort the builder picked for the pass; null where they picked none. */
export function getPassChoice(
  db: DbReader,
  passId: PassId,
): { readonly model: string | null; readonly effort: Effort | null } {
  const row = db
    .select({ model: schema.passes.model, effort: schema.passes.effort })
    .from(schema.passes)
    .where(eq(schema.passes.id, passId))
    .get();
  if (!row) throw new NotFoundError('pass', passId);
  return row;
}

export interface PassInsert {
  readonly id: PassId;
  readonly projectId: ProjectId;
  readonly name: string;
  readonly pageCap: number;
  /** The model and effort the builder picked for the pass; null or absent leaves each task's own. */
  readonly model?: string | null;
  readonly effort?: Effort | null;
  /** The branch HEAD named and the commit it was at when the pass opened. */
  readonly returnBranch: string;
  readonly startSha: string;
  /** The pass's copy: its id and state when written, and the teardown pinned at the start commit. */
  readonly copyId: CopyId | null;
  readonly copyState: PassCopyState;
  readonly teardownCommand: string | null;
  readonly teardownSha: string | null;
  /** The pass's branch, made at `startSha`; its batch's branch. */
  readonly branch: string;
  /** The branch the pass's pull request targets: the project's base. */
  readonly baseBranch: string;
  /** The GitHub `owner/name` read from origin, or null when there is none. */
  readonly repo: string | null;
  readonly taskIds: readonly TaskId[];
  /**
   * The pass's batch id and the folder of its copy, when the open cuts one: the batch is then CUTTING at
   * that path. Absent for a pass with no copy, whose batch is OPEN in the project's own checkout.
   */
  readonly batchId?: BatchId;
  readonly worktreePath?: string;
}

/**
 * Writes an OPEN pass, its batch on the pass's branch with `base_sha` at the start and each task's
 * `pass_id`, in the caller's write. Refused for a task of another project or one a pass still holds,
 * and while the project has a pass open, closing or abandoning.
 */
export function insertPass(
  ctx: WriteContext,
  input: PassInsert,
): { readonly pass: PassDto; readonly batch: BatchDto } {
  for (const taskId of input.taskIds) {
    const task = getTask(ctx.tx, taskId);
    if (task.projectId !== input.projectId)
      throw new ConflictError(`Task ${task.title} belongs to another project`);
    const holding = passHoldingTask(ctx.tx, task);
    if (holding) throw new ConflictError(`Task ${task.title} is already in pass "${holding.name}"`);
  }
  const open = findOpenPass(ctx.tx, input.projectId);
  if (open) throw new ConflictError(`Pass "${open.name}" is still ${open.state.toLowerCase()}`);
  ctx.tx
    .insert(schema.passes)
    .values({
      id: input.id,
      projectId: input.projectId,
      name: input.name,
      state: PassState.Open,
      batchId: null,
      pageCap: input.pageCap,
      model: input.model ?? null,
      effort: input.effort ?? null,
      returnBranch: input.returnBranch,
      startSha: input.startSha,
      copyId: input.copyId,
      copyName:
        input.copyId === null
          ? null
          : takeCopyName(ctx, {
              projectId: input.projectId,
              title: input.name,
              copyId: input.copyId,
            }),
      copyState: input.copyState,
      copyEverReady: false,
      // A copy made from the open starts the clock its start-to-ready time is read from.
      copyStartedAt: input.copyState === PassCopyState.Making ? ctx.now : null,
      copyPhaseAt: ctx.now,
      teardownCommand: input.teardownCommand,
      teardownSha: input.teardownSha,
      openedAt: ctx.now,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    })
    .run();
  const batch = insertBatch(ctx, {
    projectId: input.projectId,
    title: input.name,
    baseBranch: input.baseBranch,
    // A pass's pull request is a review record: it never merges by itself.
    autoMerge: false,
    ...(input.batchId === undefined ? {} : { id: input.batchId }),
    pass: {
      id: input.id,
      branch: input.branch,
      baseSha: input.startSha,
      repo: input.repo,
      ...(input.worktreePath === undefined ? {} : { worktreePath: input.worktreePath }),
    },
  });
  ctx.tx
    .update(schema.passes)
    .set({ batchId: batch.id })
    .where(eq(schema.passes.id, input.id))
    .run();
  for (const taskId of input.taskIds) {
    ctx.tx
      .update(schema.tasks)
      .set({ passId: input.id, updatedAt: ctx.now })
      .where(eq(schema.tasks.id, taskId))
      .run();
    // A page's thread is its task's conversation, which the page reads and writes from the start.
    ensureTaskConversation(ctx, taskId);
    ctx.emit({ type: EventType.TaskChanged, entityType: 'task', entityId: taskId });
  }
  ctx.emit({
    type: EventType.PassOpened,
    entityType: 'pass',
    entityId: input.id,
    data: { projectId: input.projectId, batchId: batch.id },
  });
  return { pass: getPass(ctx.tx, input.id), batch };
}

/**
 * Records that `passId` made these tasks for pages, so abandoning the pass can remove them. It runs
 * after the pass row exists, because the column references it.
 */
export function markTasksMadeByPass(
  ctx: WriteContext,
  passId: PassId,
  taskIds: readonly TaskId[],
): void {
  for (const taskId of taskIds)
    ctx.tx
      .update(schema.tasks)
      .set({ madeByPassId: passId })
      .where(eq(schema.tasks.id, taskId))
      .run();
}

/** Whether `passId` made the task for one of its pages, rather than the task joining from the Board. */
export function madeByPass(db: DbReader, passId: PassId, taskId: TaskId): boolean {
  const row = db
    .select({ madeByPassId: schema.tasks.madeByPassId })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, taskId))
    .get();
  return row?.madeByPassId === passId;
}

/** The pass that made the task for one of its pages, even after the task left it; null when none did. */
export function passThatMadeTask(db: DbReader, taskId: TaskId): PassId | null {
  const row = db
    .select({ madeByPassId: schema.tasks.madeByPassId })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, taskId))
    .get();
  return row?.madeByPassId ?? null;
}

/** The tasks in the pass now, oldest first: a task that left it is not one. */
export function listPassTasks(db: DbReader, passId: PassId): TaskDto[] {
  const rows = db
    .select({ id: schema.tasks.id })
    .from(schema.tasks)
    .where(and(eq(schema.tasks.passId, passId), ne(schema.tasks.status, TaskStatus.Cancelled)))
    .orderBy(asc(schema.tasks.createdAt), asc(schema.tasks.id))
    .all();
  return getTasks(
    db,
    rows.map((row) => row.id),
  );
}

/**
 * Adds open tasks to an open pass (Add Page), in the caller's write: each task's `pass_id`, and one
 * `pass.changed` naming them. Refused for a pass that is not open, a task of another project or one a
 * pass still holds; the caller makes each task's run in the pass's batch.
 */
export function joinPass(ctx: WriteContext, passId: PassId, taskIds: readonly TaskId[]): void {
  const pass = getPass(ctx.tx, passId);
  if (pass.state !== PassState.Open)
    throw new ConflictError(
      `Pass "${pass.name}" is ${pass.state.toLowerCase()}: a page joins only an open pass`,
    );
  for (const taskId of taskIds) {
    const task = getTask(ctx.tx, taskId);
    if (task.projectId !== pass.projectId)
      throw new ConflictError(`Task ${task.title} belongs to another project`);
    const holding = passHoldingTask(ctx.tx, task);
    if (holding) throw new ConflictError(`Task ${task.title} is already in pass "${holding.name}"`);
    ctx.tx
      .update(schema.tasks)
      .set({ passId, updatedAt: ctx.now })
      .where(eq(schema.tasks.id, taskId))
      .run();
    ensureTaskConversation(ctx, taskId);
    ctx.emit({ type: EventType.TaskChanged, entityType: 'task', entityId: taskId });
  }
  ctx.emit({
    type: EventType.PassChanged,
    entityType: 'pass',
    entityId: passId,
    data: { joined: [...taskIds] },
  });
}

/**
 * Names the pass anew, and its batch, whose title its pull request takes, in the caller's write; the
 * pass's branch keeps the name it was made with. Refused once the pass is settled or abandoned.
 */
export function renamePass(ctx: WriteContext, passId: PassId, name: string): PassDto {
  const pass = getPass(ctx.tx, passId);
  if (!passIsLive(pass.state))
    throw new ConflictError(
      `Pass "${pass.name}" is ${pass.state.toLowerCase()}: it keeps its name`,
    );
  ctx.tx
    .update(schema.passes)
    .set({ name, updatedAt: ctx.now })
    .where(eq(schema.passes.id, passId))
    .run();
  ctx.tx
    .update(schema.batches)
    .set({ title: name, updatedAt: ctx.now })
    .where(eq(schema.batches.id, pass.batchId))
    .run();
  ctx.emit({
    type: EventType.BatchUpdated,
    entityType: 'batch',
    entityId: pass.batchId,
    data: { title: name },
  });
  ctx.emit({ type: EventType.PassChanged, entityType: 'pass', entityId: passId, data: { name } });
  return getPass(ctx.tx, passId);
}

/**
 * Ends the task's membership of its pass (a take-out, an Abandon, a close): the pass no longer holds
 * it, so the scheduler, `countLanes` and the guard treat it as ordinary work, and its Allow this offers
 * go. A task in no pass is left as it is.
 */
export function leavePass(ctx: WriteContext, taskId: TaskId): void {
  const task = getTask(ctx.tx, taskId);
  if (task.passId == null) return;
  // A go-ahead is for the session that made the call; once the task leaves, no open pass's page
  // session made it, and a later one would take it as the builder's word.
  dropAllowThisOffers(ctx, [taskId]);
  ctx.tx
    .update(schema.tasks)
    .set({ passId: null, updatedAt: ctx.now })
    .where(eq(schema.tasks.id, taskId))
    .run();
  ctx.emit({
    type: EventType.TaskChanged,
    entityType: 'task',
    entityId: taskId,
    data: { leftPassId: task.passId },
  });
}

/**
 * Whether the pass is a pass of one: a task of it, or one it made that has since left it (an Abandon
 * retires it), names the whole-project page.
 */
export function isWholeProjectPass(db: DbReader, passId: PassId): boolean {
  return db
    .select({ areas: schema.tasks.areas })
    .from(schema.tasks)
    .where(or(eq(schema.tasks.passId, passId), eq(schema.tasks.madeByPassId, passId)))
    .all()
    .some((task) => task.areas.includes(WHOLE_PROJECT_PAGE.name));
}

/**
 * The areas every rule of the pass reads: the whole-project page alone for a pass of one, else the
 * project's areas. A pass of one is named by its task, never by a project's own areas.
 */
export function passAreasOf(db: DbReader, passId: PassId): readonly AreaDef[] {
  if (isWholeProjectPass(db, passId)) return [WHOLE_PROJECT_PAGE];
  return getProject(db, getPass(db, passId).projectId).areas;
}

/**
 * The areas that are pages in the pass (spec §7.1, §7.3): every page area of the project, and each area
 * with no role that a task of the pass holds. A file under one belongs to the task holding it alone.
 */
export function passPageAreas(db: DbReader, passId: PassId): string[] {
  const areas = passAreasOf(db, passId);
  const pages = new Set(areas.filter((a) => a.role === AreaRole.Page).map((a) => a.name));
  for (const task of listPassTasks(db, passId))
    for (const name of passHeldAreas(areas, task)) pages.add(name);
  return [...pages].sort();
}

/** The last step of the pass's Abandon that finished, or null while it is not abandoning. */
export function getAbandonStep(db: DbReader, passId: PassId): AbandonStep | null {
  const row = db
    .select({ step: schema.passes.abandonStep })
    .from(schema.passes)
    .where(eq(schema.passes.id, passId))
    .get();
  if (!row) throw new NotFoundError('pass', passId);
  return row.step;
}

/**
 * Records a finished step of the pass's Abandon (spec §5.4), so a restart goes on from the next. The
 * first step moves an open pass to `ABANDONING`, and a closing one too until its close is about to
 * move the return branch (D23: step 7 is recorded before the move, and from then on the pass is
 * landing); a step is never recorded below the last one.
 * The last, the folder's index refreshed, follows step 7's `abandonPassAndBatch` and leaves the pass
 * `ABANDONED`.
 */
export function setAbandonStep(ctx: WriteContext, passId: PassId, step: AbandonStep): void {
  const pass = getPass(ctx.tx, passId);
  const last = getAbandonStep(ctx.tx, passId);
  const from: readonly PassState[] =
    step === AbandonStep.Abandoning
      ? [PassState.Open, PassState.Closing, PassState.Abandoning]
      : step === AbandonStep.IndexRefreshed
        ? [PassState.Abandoned]
        : [PassState.Abandoning];
  const state = step === AbandonStep.IndexRefreshed ? PassState.Abandoned : PassState.Abandoning;
  if (!from.includes(pass.state))
    throw new ConflictError(`Pass "${pass.name}" is ${pass.state.toLowerCase()}`);
  // A landing in a wait writes nothing in Your folder, so Discard ends it; one at `promoting` may be
  // writing there now.
  const landing = getPassLanding(ctx.tx, passId);
  if (
    pass.state === PassState.Closing &&
    landing?.step === PassLandStep.Promoting &&
    landing.wait === null
  )
    throw new ConflictError(
      `Pass "${pass.name}" is landing: its close is moving the base branch in Your folder`,
    );
  if (last !== null && step < last)
    throw new ConflictError(
      `Pass "${pass.name}" has finished step ${String(last)} of its Abandon, past step ${String(step)}`,
    );
  ctx.tx
    .update(schema.passes)
    .set({ state, abandonStep: step, updatedAt: ctx.now })
    .where(eq(schema.passes.id, passId))
    .run();
  ctx.emit({
    type: EventType.PassChanged,
    entityType: 'pass',
    entityId: passId,
    data: { projectId: pass.projectId, state, abandonStep: step },
  });
}

/**
 * Every pass whose Abandon has not finished, oldest first: `ABANDONING`, or `ABANDONED` before the
 * folder's index was refreshed. Start-up goes on with each.
 */
export function listUnfinishedAbandons(db: DbReader): PassDto[] {
  return selectPasses(db)
    .where(
      or(
        eq(schema.passes.state, PassState.Abandoning),
        and(
          eq(schema.passes.state, PassState.Abandoned),
          lt(schema.passes.abandonStep, AbandonStep.IndexRefreshed),
        ),
      ),
    )
    .orderBy(asc(schema.passes.openedAt))
    .all()
    .map(toPassDto);
}

/**
 * Step 7 of an Abandon: the pass and its batch both become `ABANDONED` in the caller's write, or neither
 * does. The batch moves from `OPEN` or `FAILED`, the edges that exist.
 */
export function abandonPassAndBatch(ctx: WriteContext, passId: PassId): void {
  const pass = getPass(ctx.tx, passId);
  if (pass.state !== PassState.Abandoning)
    throw new ConflictError(`Pass "${pass.name}" is ${pass.state.toLowerCase()}, not abandoning`);
  ctx.tx
    .update(schema.passes)
    .set({ state: PassState.Abandoned, abandonStep: AbandonStep.Abandoned, updatedAt: ctx.now })
    .where(eq(schema.passes.id, passId))
    .run();
  // A copy never cut leaves its batch CUTTING, which ends through OPEN like any cut that stopped.
  if (getBatchRow(ctx.tx, pass.batchId).state === BatchState.Cutting)
    transitionBatch(ctx, pass.batchId, {
      to: BatchState.Open,
      reason: 'pass abandoned before its cut',
    });
  transitionBatch(ctx, pass.batchId, { to: BatchState.Abandoned, reason: 'pass abandoned' });
  ctx.emit({
    type: EventType.PassChanged,
    entityType: 'pass',
    entityId: passId,
    data: { projectId: pass.projectId, state: PassState.Abandoned },
  });
}

// Workbench spec §5.3, §5.4, §8.3, §11, D21, D22, D24: what a pass's close, its pull request and its
// header keep on its row. Every write appends `pass.changed`; a close's writes each hold only while the
// pass is still closing, and answer whether they wrote, so an Abandon that took the pass over stops
// the close at its next write.

/** What a pass's row holds for its close, beside `PassDto`. */
export interface PassProgress {
  /** The highest shared-change number the branch has landed or passed over; 0 for none. */
  readonly sharedLanded: number;
  readonly closeStep: CloseStep | null;
  readonly closePlan: PassCloseRequest | null;
  readonly stackedOn: PassId | null;
  readonly closedAt: string | null;
  readonly settledAt: string | null;
  readonly reviewedSha: string | null;
  readonly notices: readonly PassNotice[];
}

export function getPassProgress(db: DbReader, passId: PassId): PassProgress {
  const row = db
    .select({
      sharedLanded: schema.passes.sharedLanded,
      closeStep: schema.passes.closeStep,
      closePlan: schema.passes.closePlan,
      stackedOn: schema.passes.stackedOn,
      closedAt: schema.passes.closedAt,
      settledAt: schema.passes.settledAt,
      reviewedSha: schema.passes.reviewedSha,
      notices: schema.passes.notices,
    })
    .from(schema.passes)
    .where(eq(schema.passes.id, passId))
    .get();
  if (!row) throw new NotFoundError('pass', passId);
  return row;
}

function emitPass(ctx: WriteContext, pass: PassDto, data: Record<string, Json>): void {
  ctx.emit({
    type: EventType.PassChanged,
    entityType: 'pass',
    entityId: pass.id,
    data: { projectId: pass.projectId, ...data },
  });
}

/** Updates the pass only while it is closing; answers whether it did. */
function whileClosing(
  ctx: WriteContext,
  passId: PassId,
  set: Partial<typeof schema.passes.$inferInsert>,
): boolean {
  const written = ctx.tx
    .update(schema.passes)
    .set({ ...set, updatedAt: ctx.now })
    .where(and(eq(schema.passes.id, passId), eq(schema.passes.state, PassState.Closing)))
    .run();
  return written.changes > 0;
}

/**
 * Close Pass, confirmed (spec §5.4, D25): the open pass becomes `CLOSING` with the lists the builder
 * confirmed as its plan, step 1 done. Refused for a pass that is not open.
 */
export function setClosePlan(ctx: WriteContext, passId: PassId, plan: PassCloseRequest): void {
  const pass = getPass(ctx.tx, passId);
  if (pass.state !== PassState.Open)
    throw new ConflictError(`Pass "${pass.name}" is ${pass.state.toLowerCase()}, not open`);
  ctx.tx
    .update(schema.passes)
    .set({
      state: PassState.Closing,
      closeStep: CloseStep.Confirmed,
      closePlan: plan,
      updatedAt: ctx.now,
    })
    .where(eq(schema.passes.id, passId))
    .run();
  emitPass(ctx, pass, { state: PassState.Closing, closeStep: CloseStep.Confirmed });
}

/**
 * Records a finished step of the close while the pass is closing, and answers whether it did. A step
 * is never recorded below the last one.
 */
export function setCloseStep(ctx: WriteContext, passId: PassId, step: CloseStep): boolean {
  const pass = getPass(ctx.tx, passId);
  const last = getPassProgress(ctx.tx, passId).closeStep;
  if (pass.state === PassState.Closing && last !== null && step < last)
    throw new ConflictError(
      `Pass "${pass.name}" has finished step ${String(last)} of its close, past step ${String(step)}`,
    );
  if (!whileClosing(ctx, passId, { closeStep: step })) return false;
  emitPass(ctx, pass, { closeStep: step });
  return true;
}

/**
 * A close's gate failed (spec §5.4): the closing pass is open again, with no close step, and answers
 * whether it was closing.
 */
export function reopenClosingPass(ctx: WriteContext, passId: PassId): boolean {
  const pass = getPass(ctx.tx, passId);
  if (
    !whileClosing(ctx, passId, {
      state: PassState.Open,
      closeStep: null,
      landStep: null,
      landBase: null,
      landCandidate: null,
      landAttempt: null,
      landWait: null,
      landWaitDetail: null,
      landRetryAt: null,
    })
  )
    return false;
  emitPass(ctx, pass, { state: PassState.Open });
  return true;
}

/**
 * The close's last step: the closing pass is `CLOSED`, or `SETTLED` at once when nothing is left to
 * wait for (a `local` project, or no `origin` or `gh`). Answers whether the pass was closing.
 */
export function closePass(
  ctx: WriteContext,
  passId: PassId,
  input: { readonly settled: boolean },
): boolean {
  const pass = getPass(ctx.tx, passId);
  const state = input.settled ? PassState.Settled : PassState.Closed;
  const wrote = whileClosing(ctx, passId, {
    state,
    closeStep: CloseStep.Closed,
    closedAt: ctx.now,
    ...(input.settled ? { settledAt: ctx.now } : {}),
  });
  if (!wrote) return false;
  emitPass(ctx, pass, { state, closeStep: CloseStep.Closed });
  ctx.emit({
    type: EventType.PassClosed,
    entityType: 'pass',
    entityId: passId,
    data: { passId, settled: input.settled },
  });
  if (input.settled)
    ctx.emit({
      type: EventType.PassSettled,
      entityType: 'pass',
      entityId: passId,
      data: { passId, how: 'local' },
    });
  return true;
}

/** A closed pass settles (D22): realigned with the base, or moved by the builder. Answers whether it was closed. */
export function settlePass(ctx: WriteContext, passId: PassId, how: PassSettledHow): boolean {
  const pass = getPass(ctx.tx, passId);
  const written = ctx.tx
    .update(schema.passes)
    .set({ state: PassState.Settled, settledAt: ctx.now, updatedAt: ctx.now })
    .where(and(eq(schema.passes.id, passId), eq(schema.passes.state, PassState.Closed)))
    .run();
  if (written.changes === 0) return false;
  emitPass(ctx, pass, { state: PassState.Settled });
  ctx.emit({
    type: EventType.PassSettled,
    entityType: 'pass',
    entityId: passId,
    data: { passId, how },
  });
  return true;
}

function setPassFields(
  ctx: WriteContext,
  passId: PassId,
  set: Partial<typeof schema.passes.$inferInsert>,
  data: Record<string, Json>,
): void {
  const pass = getPass(ctx.tx, passId);
  ctx.tx
    .update(schema.passes)
    .set({ ...set, updatedAt: ctx.now })
    .where(eq(schema.passes.id, passId))
    .run();
  emitPass(ctx, pass, data);
}

/** The closed, unsettled pass this one was opened on (D24), or null once it no longer stacks. */
export function setStackedOn(ctx: WriteContext, passId: PassId, on: PassId | null): void {
  setPassFields(ctx, passId, { stackedOn: on }, { stackedOn: on });
}

/** The tip the pass's one review read (D21), so an unchanged tip is not reviewed again. */
export function setReviewedSha(ctx: WriteContext, passId: PassId, sha: string): void {
  setPassFields(ctx, passId, { reviewedSha: sha }, { reviewedSha: sha });
}

/** Adds a notice to the pass's header, replacing the one with the same id. */
export function setPassNotice(ctx: WriteContext, passId: PassId, notice: PassNotice): void {
  const others = getPassProgress(ctx.tx, passId).notices.filter((n) => n.id !== notice.id);
  setPassFields(ctx, passId, { notices: [...others, notice] }, { notice: notice.id });
}

/** Removes the header's notice with this id; answers whether there was one. */
export function clearPassNotice(ctx: WriteContext, passId: PassId, id: string): boolean {
  const notices = getPassProgress(ctx.tx, passId).notices;
  const rest = notices.filter((n) => n.id !== id);
  if (rest.length === notices.length) return false;
  setPassFields(ctx, passId, { notices: rest }, { noticeCleared: id });
  return true;
}

/**
 * The process group of the pass's running turn check and its start time, or null once it ended, so
 * start-up stops a check a stopped daemon left running.
 */
export function setPassCheckPid(
  ctx: WriteContext,
  passId: PassId,
  check: { readonly pid: number; readonly start: string } | null,
): void {
  setPassFields(
    ctx,
    passId,
    { checkPid: check?.pid ?? null, checkPidStart: check?.start ?? null },
    { checkRunning: check !== null },
  );
}

/** Every pass with a turn check's process group recorded, with its name. */
export function listPassCheckPids(db: DbReader): {
  readonly passId: PassId;
  readonly name: string;
  readonly pid: number;
  readonly start: string;
}[] {
  return db
    .select({
      passId: schema.passes.id,
      name: schema.passes.name,
      pid: schema.passes.checkPid,
      start: schema.passes.checkPidStart,
    })
    .from(schema.passes)
    .where(and(isNotNull(schema.passes.checkPid), isNotNull(schema.passes.checkPidStart)))
    .orderBy(asc(schema.passes.createdAt))
    .all()
    .flatMap((row) =>
      row.pid === null || row.start === null
        ? []
        : [{ passId: row.passId, name: row.name, pid: row.pid, start: row.start }],
    );
}

/** Records the pass's pull request on its batch: its url, and whether it is a draft, as made or read. */
export function setPassPullRequest(
  ctx: WriteContext,
  passId: PassId,
  pr: { readonly url: string; readonly draft: boolean },
): void {
  const pass = getPass(ctx.tx, passId);
  ctx.tx
    .update(schema.batches)
    .set({ prUrl: pr.url, prDraft: pr.draft, updatedAt: ctx.now })
    .where(eq(schema.batches.id, pass.batchId))
    .run();
  emitPass(ctx, pass, { prUrl: pr.url, draft: pr.draft });
}

/**
 * Forgets the pass's pull request and what was read of it (spec §5.5): one closed unmerged while the
 * pass is open, so the next Open Pull Request opens another.
 */
export function forgetPassPullRequest(ctx: WriteContext, passId: PassId): void {
  const pass = getPass(ctx.tx, passId);
  ctx.tx
    .update(schema.batches)
    .set({
      prUrl: null,
      prDraft: null,
      prState: null,
      prChecks: null,
      prFailingChecks: null,
      prCheckedAt: null,
      prUnknownReason: null,
      prRequired: null,
      prMergeBlocked: null,
      updatedAt: ctx.now,
    })
    .where(eq(schema.batches.id, pass.batchId))
    .run();
  emitPass(ctx, pass, { prUrl: null });
}

/** Every pass in `state`, oldest first. */
export function listPassesIn(db: DbReader, state: PassState): PassDto[] {
  return selectPasses(db)
    .where(eq(schema.passes.state, state))
    .orderBy(asc(schema.passes.createdAt))
    .all()
    .map(toPassDto);
}

/** The pass's pull request as last made or read, or null before it has one. */
export function getPassPullRequest(db: DbReader, passId: PassId): PassPullRequestView | null {
  const row = getBatchRow(db, getPass(db, passId).batchId);
  if (row.prUrl === null) return null;
  return {
    url: row.prUrl,
    draft: row.prDraft,
    state: row.prState,
    failingChecks: row.prFailingChecks ?? [],
  };
}

/** The gate on the pass's tip, as its batch row holds it, and the tip its review last read. */
export function getPassChecks(db: DbReader, passId: PassId): PassChecksView {
  const row = getBatchRow(db, getPass(db, passId).batchId);
  const state =
    row.gatePid !== null
      ? PassGateState.Running
      : row.gateExitCode === null
        ? PassGateState.NotRun
        : row.gateExitCode === 0
          ? PassGateState.Passed
          : PassGateState.Failed;
  return {
    gate: { state, logPath: row.gateLogPath },
    review: { reviewedSha: getPassProgress(db, passId).reviewedSha },
  };
}

/** What a change to a pass's copy writes: only the fields given. */
export interface PassCopyPatch {
  readonly state?: PassCopyState;
  readonly failedStep?: PassCopyStep | null;
  readonly problem?: string | null;
  readonly tried?: readonly string[];
  readonly tail?: string | null;
  readonly appPort?: number | null;
  readonly appUrl?: AppUrl | null;
  /** What the app's check found; null clears it. */
  readonly verdict?: AppVerdict | null;
  /** What the copy waits for; null clears it. */
  readonly wait?: PassCopyWait | null;
  readonly teardownCommand?: string | null;
  readonly teardownSha?: string | null;
  readonly dependencies?: PassCopyDependencies | null;
  /** Whether the copy's app starts from a proved draft in place of the project's file. */
  readonly ranDraft?: boolean;
}

/**
 * Writes the fields given of the pass's copy and returns the pass. Writing `ready` records that the copy
 * has been ready. It emits nothing: the caller emits `pass.changed` in its own write.
 */
export function patchPassCopy(w: WriteContext, passId: PassId, patch: PassCopyPatch): PassDto {
  const set: Partial<typeof schema.passes.$inferInsert> = { updatedAt: w.now };
  if (patch.state !== undefined) {
    const was = w.tx
      .select({
        state: schema.passes.copyState,
        everReady: schema.passes.copyEverReady,
        startedAt: schema.passes.copyStartedAt,
      })
      .from(schema.passes)
      .where(eq(schema.passes.id, passId))
      .get();
    set.copyState = patch.state;
    if (was?.state !== patch.state) set.copyPhaseAt = w.now;
    // A making that begins again starts the clock the project's usual time is read from. A start that
    // waits on the builder (a failure, Allow Localhost) or runs the one-time setup stops it, so its time
    // never enters the usual one.
    if (patch.state === PassCopyState.Making && was?.state !== PassCopyState.Making) {
      set.copyStartedAt = w.now;
      set.copyDependencies = null;
    }
    if (UNTIMED.includes(patch.state)) set.copyStartedAt = null;
    if (patch.state === PassCopyState.Ready) {
      set.copyEverReady = true;
      if (was?.everReady === false && was.startedAt != null)
        set.copyReadyMs = Math.max(0, Date.parse(w.now) - Date.parse(was.startedAt));
    }
  }
  if (patch.dependencies !== undefined) set.copyDependencies = patch.dependencies;
  if (patch.failedStep !== undefined) set.copyFailedStep = patch.failedStep;
  if (patch.problem !== undefined) set.copyProblem = patch.problem;
  if (patch.tried !== undefined) set.copyTried = [...patch.tried];
  if (patch.tail !== undefined) set.copyTail = patch.tail;
  if (patch.appPort !== undefined) set.appPort = patch.appPort;
  if (patch.appUrl !== undefined) set.appUrl = patch.appUrl;
  if (patch.verdict !== undefined) set.copyVerdict = patch.verdict;
  if (patch.wait !== undefined) set.copyWait = patch.wait;
  if (patch.teardownCommand !== undefined) set.teardownCommand = patch.teardownCommand;
  if (patch.teardownSha !== undefined) set.teardownSha = patch.teardownSha;
  if (patch.ranDraft !== undefined) set.copyRanDraft = patch.ranDraft;
  const changed = w.tx
    .update(schema.passes)
    .set(set)
    .where(eq(schema.passes.id, passId))
    .run().changes;
  if (changed === 0) throw new NotFoundError('pass', passId);
  return getPass(w.tx, passId);
}

/**
 * Moves the pass's start, and its batch's `base_sha`, to the commit its copy was cut at: the open writes the
 * start as last read, and the cut fetches the base first.
 */
export function setPassStart(w: WriteContext, passId: PassId, sha: string): void {
  const pass = getPass(w.tx, passId);
  w.tx
    .update(schema.passes)
    .set({ startSha: sha, updatedAt: w.now })
    .where(eq(schema.passes.id, passId))
    .run();
  w.tx
    .update(schema.batches)
    .set({ baseSha: sha, updatedAt: w.now })
    .where(eq(schema.batches.id, pass.batchId))
    .run();
}

/** The pass whose batch this is, or undefined for a batch no pass owns. */
export function passOfBatch(db: DbReader, batchId: BatchId): PassDto | undefined {
  const row = selectPasses(db).where(eq(schema.passes.batchId, batchId)).get();
  return row ? toPassDto(row) : undefined;
}

export interface PassCopyFacts {
  /** Null while the pass has no copy. */
  readonly copyId: CopyId | null;
  readonly appPort: number | null;
  readonly teardownCommand: string | null;
  readonly teardownSha: string | null;
  /** True once the copy has been `ready`; it never leaves `ready` while the pass is open after that. */
  readonly everReady: boolean;
  /** Whether the copy's app last started from a proved draft; null where it was never recorded. */
  readonly ranDraft: boolean | null;
}

/** The copy facts commands and teardown need, which the pass's DTO leaves out. */
export function passCopyFacts(db: DbReader, passId: PassId): PassCopyFacts {
  const row = db
    .select({
      copyId: schema.passes.copyId,
      appPort: schema.passes.appPort,
      teardownCommand: schema.passes.teardownCommand,
      teardownSha: schema.passes.teardownSha,
      everReady: schema.passes.copyEverReady,
      ranDraft: schema.passes.copyRanDraft,
    })
    .from(schema.passes)
    .where(eq(schema.passes.id, passId))
    .get();
  if (!row) throw new NotFoundError('pass', passId);
  return row;
}

/** Where a pass's local close stands in landing into Your folder (spec §6.4). */
export interface PassLanding {
  readonly step: PassLandStep;
  readonly base: string;
  readonly candidate: string;
  readonly attempt: number;
  readonly wait: PassLandWait | null;
  readonly waitDetail: readonly string[];
  readonly retryAt: string | null;
}

const LandWaitDetail = z.array(z.string());

/** The pass's landing, or null while it is not landing. */
export function getPassLanding(db: DbReader, passId: PassId): PassLanding | null {
  const row = db
    .select({
      step: schema.passes.landStep,
      base: schema.passes.landBase,
      candidate: schema.passes.landCandidate,
      attempt: schema.passes.landAttempt,
      wait: schema.passes.landWait,
      waitDetail: schema.passes.landWaitDetail,
      retryAt: schema.passes.landRetryAt,
    })
    .from(schema.passes)
    .where(eq(schema.passes.id, passId))
    .get();
  if (!row) throw new NotFoundError('pass', passId);
  if (row.step === null) return null;
  const detail = LandWaitDetail.safeParse(row.waitDetail ?? []);
  if (!detail.success) throw new PassCopyRowError(passId, 'land_wait_detail');
  // setPassLanding writes the step with its base, candidate and attempt, so one without them is damage.
  if (row.base === null || row.candidate === null || row.attempt === null)
    throw new PassCopyRowError(passId, 'land_step without its base, candidate or attempt');
  return {
    step: row.step,
    base: row.base,
    candidate: row.candidate,
    attempt: row.attempt,
    wait: row.wait,
    waitDetail: detail.data,
    retryAt: row.retryAt,
  };
}

/** Writes the pass's landing, or clears it with null. Emits nothing; the caller emits `pass.changed`. */
export function setPassLanding(w: WriteContext, passId: PassId, landing: PassLanding | null): void {
  const changed = w.tx
    .update(schema.passes)
    .set({
      landStep: landing?.step ?? null,
      landBase: landing?.base ?? null,
      landCandidate: landing?.candidate ?? null,
      landAttempt: landing?.attempt ?? null,
      landWait: landing?.wait ?? null,
      landWaitDetail: landing ? [...landing.waitDetail] : null,
      landRetryAt: landing?.retryAt ?? null,
      updatedAt: w.now,
    })
    .where(eq(schema.passes.id, passId))
    .run().changes;
  if (changed === 0) throw new NotFoundError('pass', passId);
}
