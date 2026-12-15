import {
  BatchFailure,
  BRANCH_HOLD_ACTIONS,
  BatchState,
  canBatchTransition,
  ConflictError,
  Delivery,
  EvidenceKind,
  EventType,
  isTerminal,
  mintId,
  NotFoundError,
  PullRequestState,
  UNFINISHED_BATCH_STATES,
  WorkspaceMode,
  WorkstreamState,
  type BatchDto,
  fitNotice,
  type BatchId,
  type CiStopped,
  type FixBatchKind,
  type LandingGroupId,
  type Notice,
  type PassId,
  type ProjectId,
  type PullRequestMergeBlocked,
  type PullRequestStatusDto,
  type RequiredChecksDto,
} from '@10db/contracts';
import {
  and,
  asc,
  desc,
  eq,
  exists,
  gte,
  inArray,
  isNotNull,
  isNull,
  notInArray,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import type { Json } from '../json';
import * as schema from '../schema';
import { releaseMergeWait } from './merge-waits';
import { getProject, ofActiveProject } from './projects';
import { insertPullRequestCopy } from './pull-request-copies';
import type { DbReader, WriteContext } from './store';
import { detachFromBatch, listWorkstreams, transitionWorkstream } from './workstreams';

export type BatchRow = typeof schema.batches.$inferSelect;

export interface BatchPatch {
  readonly branch?: string;
  readonly baseSha?: string;
  readonly repo?: string;
  readonly prUrl?: string;
  readonly gateExitCode?: number | null;
  readonly gateLogPath?: string | null;
  readonly gatePid?: number | null;
  readonly gatePidStart?: string | null;
  readonly failure?: BatchFailure | null;
  readonly worktreePath?: string | null;
  readonly returnBranch?: string | null;
  readonly returnSha?: string | null;
  readonly prRequired?: RequiredChecksDto | null;
  readonly prMergeBlocked?: PullRequestMergeBlocked | null;
  readonly ciStopped?: CiStopped | null;
  /** Null gives up the batch's place as its head's one fix of that kind. */
  readonly ciFixKind?: FixBatchKind | null;
}

/** The pull request status a batch row holds; null until the watcher has read it once. */
function toPullRequestStatus(row: BatchRow): PullRequestStatusDto | null {
  if (row.prCheckedAt === null || row.prState === null || row.prChecks === null) return null;
  return {
    state: row.prState,
    checks: row.prChecks,
    failingChecks: row.prFailingChecks ?? [],
    checkedAt: row.prCheckedAt,
    unknownReason: row.prUnknownReason,
  };
}

/** The gate pid and the checkout's return place stay internal: only delivery reads them. */
export function toBatchDto(row: BatchRow): BatchDto {
  return {
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    state: row.state,
    branch: row.branch,
    baseBranch: row.baseBranch,
    autoMerge: row.autoMerge,
    baseSha: row.baseSha,
    repo: row.repo,
    prUrl: row.prUrl,
    pr: toPullRequestStatus(row),
    prRequired:
      row.prRequired === null
        ? null
        : { ...row.prRequired, cancelled: row.prRequired.cancelled ?? [] },
    prMergeBlocked: row.prMergeBlocked,
    // Not stored: the daemon fills both in where it serves a batch.
    landingProtection: null,
    landingInLine: false,
    ciFixOf: row.ciFixOf,
    ciFixHead: row.ciFixHead,
    ciStopped: row.ciStopped,
    passId: row.passId,
    gateExitCode: row.gateExitCode,
    gateLogPath: row.gateLogPath,
    failure: row.failure,
    worktreePath: row.worktreePath,
    notices: row.notices,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function emitBatch(ctx: WriteContext, id: BatchId, data: Record<string, Json>): void {
  ctx.emit({ type: EventType.BatchUpdated, entityType: 'batch', entityId: id, data });
}

export function getBatchRow(db: DbReader, id: BatchId): BatchRow {
  const row = db.select().from(schema.batches).where(eq(schema.batches.id, id)).get();
  if (!row) throw new NotFoundError('batch', id);
  return row;
}

export function getBatch(db: DbReader, id: BatchId): BatchDto {
  return toBatchDto(getBatchRow(db, id));
}

const unfinished = inArray(schema.batches.state, [...UNFINISHED_BATCH_STATES]);

/**
 * The project's unfinished shared batch. A worktree batch holds its path from its CUTTING insert
 * until it has finished, so an unfinished row without a path is a shared one.
 */
export function findUnfinishedBatch(db: DbReader, projectId: ProjectId): BatchDto | undefined {
  const row = db
    .select()
    .from(schema.batches)
    .where(
      and(eq(schema.batches.projectId, projectId), unfinished, isNull(schema.batches.worktreePath)),
    )
    .get();
  return row ? toBatchDto(row) : undefined;
}

/**
 * Whether a lane has ever run in the project's own checkout: a workstream made to work there that
 * left QUEUED (never ran) and HELD before it began, or any session, which a cancelled workstream keeps. Where it
 * worked is the workstream's own placement, so moving its task to a copy afterwards changes nothing;
 * a row older than that column falls back to its task's. A shared lane's writes to the checkout's
 * ignored directories outlive its batch, so this stays true for good; a workstream a refused cut
 * cancelled before it ran does not count. A copy's seed asks it (task placement spec §7).
 */
export function sharedLaneRan(db: DbReader, projectId: ProjectId): boolean {
  const ran = db
    .select({ id: schema.workstreams.id })
    .from(schema.workstreams)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.workstreams.taskId))
    .where(
      and(
        eq(schema.workstreams.projectId, projectId),
        eq(
          sql`coalesce(${schema.workstreams.workspaceMode}, ${schema.tasks.workspaceMode})`,
          WorkspaceMode.Shared,
        ),
        or(
          notInArray(schema.workstreams.state, [
            WorkstreamState.Queued,
            WorkstreamState.Held,
            WorkstreamState.Cancelled,
          ]),
          // A run held on its branch worked in the folder before it stopped.
          and(
            eq(schema.workstreams.state, WorkstreamState.Held),
            inArray(sql`json_extract(${schema.workstreams.nextAction}, '$.kind')`, [
              ...BRANCH_HOLD_ACTIONS,
            ]),
          ),
          exists(
            db
              .select({ one: schema.sessions.id })
              .from(schema.sessions)
              .where(eq(schema.sessions.workstreamId, schema.workstreams.id)),
          ),
        ),
      ),
    )
    .limit(1)
    .get();
  return ran !== undefined;
}

/**
 * The batches a landing group's tasks have run in, newest first, each once (Shape spec §10.4). A
 * task not yet started has none; a task that ran twice (a retry) can appear in two.
 */
export function landingBatches(db: DbReader, groupId: LandingGroupId): BatchDto[] {
  return db
    .selectDistinct({ batch: schema.batches })
    .from(schema.tasks)
    .innerJoin(schema.workstreams, eq(schema.workstreams.taskId, schema.tasks.id))
    .innerJoin(schema.batches, eq(schema.batches.id, schema.workstreams.batchId))
    .where(eq(schema.tasks.landingGroupId, groupId))
    .orderBy(desc(schema.batches.createdAt), desc(schema.batches.id))
    .all()
    .map((r) => toBatchDto(r.batch));
}

/** Every unfinished batch of the project in any mode, newest first. */
export function listUnfinishedBatches(db: DbReader, projectId: ProjectId): BatchDto[] {
  return db
    .select()
    .from(schema.batches)
    .where(and(eq(schema.batches.projectId, projectId), unfinished))
    .orderBy(desc(schema.batches.createdAt), desc(schema.batches.id))
    .all()
    .map(toBatchDto);
}

/**
 * The batch a project view shows (task placement spec, P5): the unfinished shared batch, else the
 * newest finished one, else none. Never a copy's unfinished batch: `openBatches` lists those.
 */
export function currentBatch(db: DbReader, projectId: ProjectId): BatchDto | null {
  const shared = findUnfinishedBatch(db, projectId);
  if (shared) return shared;
  const latest = db
    .select()
    .from(schema.batches)
    .where(
      and(
        eq(schema.batches.projectId, projectId),
        notInArray(schema.batches.state, [...UNFINISHED_BATCH_STATES]),
      ),
    )
    .orderBy(desc(schema.batches.createdAt), desc(schema.batches.id))
    .limit(1)
    .get();
  return latest ? toBatchDto(latest) : null;
}

/** Batches whose worktree path is still set, in any state: the worktrees the daemon still owns. */
export function listLiveWorktrees(db: DbReader): BatchDto[] {
  return db
    .select()
    .from(schema.batches)
    .where(isNotNull(schema.batches.worktreePath))
    .orderBy(asc(schema.batches.createdAt), asc(schema.batches.id))
    .all()
    .map(toBatchDto);
}

/**
 * Finished batches whose checkout still waits to be switched back, newest first: a batch cut while
 * the checkout was on an earlier one's branch goes back there before the earlier one goes back.
 */
export function listCheckoutReturns(db: DbReader): BatchRow[] {
  return db
    .select()
    .from(schema.batches)
    .where(
      and(
        isNotNull(schema.batches.returnSha),
        inArray(schema.batches.state, [
          BatchState.Shipped,
          BatchState.Closed,
          BatchState.Abandoned,
        ]),
      ),
    )
    .orderBy(desc(schema.batches.createdAt), desc(schema.batches.id))
    .all();
}

export function findBatchByWorktreePath(db: DbReader, path: string): BatchDto | undefined {
  const row = db.select().from(schema.batches).where(eq(schema.batches.worktreePath, path)).get();
  return row ? toBatchDto(row) : undefined;
}

/** A batch's branches and pull request, as the sweep of pushed branches reads them. */
export interface BatchBranchRow {
  readonly id: BatchId;
  readonly state: BatchState;
  readonly branch: string | null;
  readonly baseBranch: string;
  readonly repo: string | null;
  readonly prUrl: string | null;
  readonly prState: PullRequestState | null;
  readonly passId: PassId | null;
}

/** The branches and pull request of each of a project's batches, oldest first: no DTO built. */
export function listBatchBranches(db: DbReader, projectId: ProjectId): BatchBranchRow[] {
  return db
    .select({
      id: schema.batches.id,
      state: schema.batches.state,
      branch: schema.batches.branch,
      baseBranch: schema.batches.baseBranch,
      repo: schema.batches.repo,
      prUrl: schema.batches.prUrl,
      prState: schema.batches.prState,
      passId: schema.batches.passId,
    })
    .from(schema.batches)
    .where(eq(schema.batches.projectId, projectId))
    .orderBy(asc(schema.batches.createdAt), asc(schema.batches.id))
    .all();
}

/** The ids of the batches in any of `states`, oldest first: one indexed read, no DTO built. */
export function listBatchIds(db: DbReader, states: readonly BatchState[]): BatchId[] {
  return db
    .select({ id: schema.batches.id })
    .from(schema.batches)
    .where(inArray(schema.batches.state, [...states]))
    .orderBy(asc(schema.batches.createdAt), asc(schema.batches.id))
    .all()
    .map((r) => r.id);
}

/**
 * The batches that failed because their checkout was off their branch, oldest first. A pass's batch
 * and an archived project's are left out: archiving leaves a failed batch alone, so it never ships
 * on its own.
 */
export function listBatchesFailedOffBranch(db: DbReader): { batch: BatchDto; repoPath: string }[] {
  return db
    .select({ batch: schema.batches, repoPath: schema.projects.repoPath })
    .from(schema.batches)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.batches.projectId))
    .where(
      and(
        isNull(schema.projects.archivedAt),
        eq(schema.batches.state, BatchState.Failed),
        eq(schema.batches.failure, BatchFailure.WrongBranch),
        isNull(schema.batches.passId),
      ),
    )
    .orderBy(asc(schema.batches.createdAt), asc(schema.batches.id))
    .all()
    .map(({ batch, repoPath }) => ({ batch: toBatchDto(batch), repoPath }));
}

/** The ids of the batches that shipped since `sinceIso` (by `updatedAt`), oldest first: no DTO built. */
export function listShippedBatchIdsSince(db: DbReader, sinceIso: string): BatchId[] {
  return db
    .select({ id: schema.batches.id })
    .from(schema.batches)
    .where(
      and(
        eq(schema.batches.state, BatchState.Shipped),
        gte(schema.batches.updatedAt, sinceIso),
        ofActiveProject(schema.batches.projectId),
      ),
    )
    .orderBy(asc(schema.batches.createdAt), asc(schema.batches.id))
    .all()
    .map((r) => r.id);
}

/**
 * Recent merged roots reached by a finished run in the root or one of its shipped fixes that has no
 * landing row yet. The delivery reader rechecks batch membership and parses any surviving evidence.
 */
export function listMergedRootIdsMissingLandingSince(db: DbReader, sinceIso: string): BatchId[] {
  const roots = alias(schema.batches, 'landing_roots');
  const landing = alias(schema.evidence, 'landing_evidence');
  const rootId = sql<BatchId>`coalesce(${schema.batches.ciFixOf}, ${schema.batches.id})`;
  return db
    .selectDistinct({ id: roots.id })
    .from(schema.workstreams)
    .innerJoin(schema.batches, eq(schema.batches.id, schema.workstreams.batchId))
    .innerJoin(roots, eq(roots.id, rootId))
    .leftJoin(
      landing,
      and(eq(landing.workstreamId, schema.workstreams.id), eq(landing.kind, EvidenceKind.Landing)),
    )
    .where(
      and(
        ofActiveProject(roots.projectId),
        eq(roots.state, BatchState.Shipped),
        gte(roots.updatedAt, sinceIso),
        isNull(roots.ciFixOf),
        isNotNull(roots.prUrl),
        eq(roots.prState, PullRequestState.Merged),
        eq(schema.batches.projectId, roots.projectId),
        eq(schema.batches.prUrl, roots.prUrl),
        eq(schema.batches.state, BatchState.Shipped),
        eq(schema.workstreams.state, WorkstreamState.Done),
        isNull(landing.id),
      ),
    )
    .orderBy(asc(roots.createdAt), asc(roots.id))
    .all()
    .map((row) => row.id);
}

/** The fix batches made for one root, oldest first. */
export function listFixBatches(db: DbReader, projectId: ProjectId, rootId: BatchId): BatchDto[] {
  return db
    .select()
    .from(schema.batches)
    .where(and(eq(schema.batches.projectId, projectId), eq(schema.batches.ciFixOf, rootId)))
    .orderBy(asc(schema.batches.createdAt), asc(schema.batches.id))
    .all()
    .map(toBatchDto);
}

export function listBatches(
  db: DbReader,
  filter: { readonly projectId?: ProjectId; readonly states?: readonly BatchState[] } = {},
): BatchDto[] {
  const where: SQL[] = [];
  if (filter.projectId) where.push(eq(schema.batches.projectId, filter.projectId));
  if (filter.states) where.push(inArray(schema.batches.state, [...filter.states]));
  return db
    .select()
    .from(schema.batches)
    .where(and(...where))
    .orderBy(asc(schema.batches.createdAt), asc(schema.batches.id))
    .all()
    .map(toBatchDto);
}

/**
 * A new batch is CUTTING: the row exists before any git side effect (batch delivery spec §5). A pass's
 * batch is the exception: the pass made its branch first, so it is OPEN from the start.
 */
export function insertBatch(
  ctx: WriteContext,
  input: {
    readonly projectId: ProjectId;
    readonly title: string;
    readonly baseBranch: string;
    /** Whether the pull request merges by itself once its checks pass; absent means it does. */
    readonly autoMerge?: boolean;
    readonly id?: BatchId;
    /** A worktree batch names its worktree here; a shared batch leaves it out and runs alone. */
    readonly worktreePath?: string;
    /** A fix batch names the root batch it fixes, the pull request head it fixes and its kind. */
    readonly ciFix?: { readonly of: BatchId; readonly head: string; readonly kind: FixBatchKind };
    /**
     * A Workbench pass's batch, on the pass's branch with `baseSha` as its start. With `worktreePath` it is
     * CUTTING until the pass's copy is cut; without, it is OPEN with nothing to cut.
     */
    readonly pass?: {
      readonly id: PassId;
      readonly branch: string;
      readonly baseSha: string;
      readonly repo: string | null;
      readonly worktreePath?: string;
    };
  },
): BatchDto {
  const worktreePath = input.worktreePath ?? input.pass?.worktreePath;
  if (worktreePath === undefined) {
    const open = findUnfinishedBatch(ctx.tx, input.projectId);
    if (open) {
      throw new ConflictError(
        `Batch "${open.title}" is still ${open.state.toLowerCase()}; a project runs one batch at a time`,
      );
    }
  }
  const row: BatchRow = {
    id: input.id ?? mintId('Batch'),
    projectId: input.projectId,
    title: input.title,
    state:
      input.pass && input.pass.worktreePath === undefined ? BatchState.Open : BatchState.Cutting,
    branch: input.pass?.branch ?? null,
    baseBranch: input.baseBranch,
    autoMerge: input.autoMerge ?? true,
    baseSha: input.pass?.baseSha ?? null,
    repo: input.pass?.repo ?? null,
    prUrl: null,
    prDraft: null,
    gateExitCode: null,
    gateLogPath: null,
    gatePid: null,
    gatePidStart: null,
    failure: null,
    worktreePath: worktreePath ?? null,
    returnBranch: null,
    returnSha: null,
    prState: null,
    prChecks: null,
    prFailingChecks: null,
    prCheckedAt: null,
    prUnknownReason: null,
    prRequired: null,
    prMergeBlocked: null,
    ciFixOf: input.ciFix?.of ?? null,
    ciFixHead: input.ciFix?.head ?? null,
    ciFixKind: input.ciFix?.kind ?? null,
    ciStopped: null,
    passId: input.pass?.id ?? null,
    notices: [],
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  ctx.tx.insert(schema.batches).values(row).run();
  // A pull-request worktree is a separate copy only in a project that set a Teardown Command: one
  // whose commands make a copy's own databases and drop them. Elsewhere its commands act on the
  // builder's stack, so it has no copy id and the judge is told nothing of a copy. A local copy's
  // journal and a pass carry their own.
  if (input.worktreePath !== undefined && input.pass === undefined) {
    const project = getProject(ctx.tx, input.projectId);
    const teardown = project.copyTeardownCommand?.trim() ?? '';
    if (project.delivery === Delivery.PullRequest && teardown !== '')
      insertPullRequestCopy(ctx, {
        batchId: row.id,
        projectId: row.projectId,
        title: row.title,
        teardownCommand: teardown,
      });
  }
  emitBatch(ctx, row.id, { from: null, to: row.state, reason: null });
  return toBatchDto(row);
}

export function transitionBatch(
  ctx: WriteContext,
  id: BatchId,
  opts: { readonly to: BatchState; readonly patch?: BatchPatch; readonly reason?: string },
): BatchDto {
  const row = getBatchRow(ctx.tx, id);
  if (!canBatchTransition(row.state, opts.to))
    throw new ConflictError(`Cannot move batch "${row.title}" from ${row.state} to ${opts.to}`);
  ctx.tx
    .update(schema.batches)
    .set({ ...opts.patch, state: opts.to, updatedAt: ctx.now })
    .where(eq(schema.batches.id, id))
    .run();
  emitBatch(ctx, id, { from: row.state, to: opts.to, reason: opts.reason ?? null });
  return getBatch(ctx.tx, id);
}

export function patchBatch(ctx: WriteContext, id: BatchId, patch: BatchPatch): BatchDto {
  getBatchRow(ctx.tx, id);
  ctx.tx
    .update(schema.batches)
    .set({ ...patch, updatedAt: ctx.now })
    .where(eq(schema.batches.id, id))
    .run();
  emitBatch(ctx, id, { changed: Object.keys(patch) });
  return getBatch(ctx.tx, id);
}

/**
 * Puts `notice` among the batch's notices, replacing the one with its key. Writes, and tells clients,
 * only when that changes what the batch says, so a gate that finds the same thing again changes nothing.
 * Resolves whether it changed.
 */
export function setBatchNotice(ctx: WriteContext, id: BatchId, given: Notice): boolean {
  const notice = fitNotice(given);
  const { notices } = getBatchRow(ctx.tx, id);
  const at = notices.findIndex((n) => n.key === notice.key);
  const current = notices[at];
  if (current !== undefined && JSON.stringify(current) === JSON.stringify(notice)) return false;
  const next = at < 0 ? [...notices, notice] : notices.map((n, i) => (i === at ? notice : n));
  ctx.tx
    .update(schema.batches)
    .set({ notices: next, updatedAt: ctx.now })
    .where(eq(schema.batches.id, id))
    .run();
  emitBatch(ctx, id, { changed: ['notices'] });
  return true;
}

/** Takes the notice with this key off the batch; resolves whether there was one. */
export function clearBatchNotice(ctx: WriteContext, id: BatchId, key: string): boolean {
  const { notices } = getBatchRow(ctx.tx, id);
  if (!notices.some((n) => n.key === key)) return false;
  ctx.tx
    .update(schema.batches)
    .set({ notices: notices.filter((n) => n.key !== key), updatedAt: ctx.now })
    .where(eq(schema.batches.id, id))
    .run();
  emitBatch(ctx, id, { changed: ['notices'] });
  return true;
}

/** What the PR watcher read of a pull request; stored whole, so a read is never half a status. */
export type PullRequestStatusInput = PullRequestStatusDto;

/** Whether a read says anything the stored status does not, `checkedAt` aside. */
function prStatusChanged(row: BatchRow, status: PullRequestStatusInput): boolean {
  return (
    row.prState !== status.state ||
    row.prChecks !== status.checks ||
    row.prUnknownReason !== status.unknownReason ||
    JSON.stringify(row.prFailingChecks ?? []) !== JSON.stringify(status.failingChecks)
  );
}

/**
 * Stores the latest read of a batch's pull request. A read that changes the status bumps
 * `updatedAt` and tells the UI with `batch.updated {changed:['pr']}`; one that changes nothing
 * only advances `checkedAt`, so a poll every two minutes leaves no event row behind.
 */
export function recordPullRequestStatus(
  ctx: WriteContext,
  id: BatchId,
  status: PullRequestStatusInput,
): BatchDto {
  const row = getBatchRow(ctx.tx, id);
  if (row.prCheckedAt !== null && !prStatusChanged(row, status)) {
    ctx.tx
      .update(schema.batches)
      .set({ prCheckedAt: status.checkedAt })
      .where(eq(schema.batches.id, id))
      .run();
    return getBatch(ctx.tx, id);
  }
  ctx.tx
    .update(schema.batches)
    .set({
      prState: status.state,
      prChecks: status.checks,
      prFailingChecks: status.failingChecks,
      prCheckedAt: status.checkedAt,
      prUnknownReason: status.unknownReason,
      updatedAt: ctx.now,
    })
    .where(eq(schema.batches.id, id))
    .run();
  emitBatch(ctx, id, { changed: ['pr'] });
  return getBatch(ctx.tx, id);
}

/**
 * The batches whose pull request the watcher still follows, oldest first: one with a pull request url
 * whose state was never read, or reads open or unknown. Merged and closed are final. A shipped batch is
 * followed, and a Workbench pass's batch while it is open or failed too (spec §5.5): its pull request
 * is opened before the pass closes. An archived project's batches are left out.
 */
export function listWatchedPullRequests(db: DbReader): BatchDto[] {
  return db
    .select()
    .from(schema.batches)
    .where(
      and(
        ofActiveProject(schema.batches.projectId),
        or(
          eq(schema.batches.state, BatchState.Shipped),
          and(
            isNotNull(schema.batches.passId),
            inArray(schema.batches.state, [BatchState.Open, BatchState.Failed]),
          ),
        ),
        isNotNull(schema.batches.prUrl),
        or(
          isNull(schema.batches.prState),
          inArray(schema.batches.prState, [PullRequestState.Open, PullRequestState.Unknown]),
        ),
      ),
    )
    .orderBy(asc(schema.batches.createdAt), asc(schema.batches.id))
    .all()
    .map(toBatchDto);
}

/**
 * Workbench passes' batches recorded merged with no required checks stored, oldest first. A merge ends
 * the watch, so `listWatchedPullRequests` never lists them again. An archived project's are left out.
 */
export function listMergedPassBatchesWithoutRequired(db: DbReader): BatchDto[] {
  return db
    .select()
    .from(schema.batches)
    .where(
      and(
        ofActiveProject(schema.batches.projectId),
        isNotNull(schema.batches.passId),
        isNotNull(schema.batches.prUrl),
        eq(schema.batches.prState, PullRequestState.Merged),
        isNull(schema.batches.prRequired),
      ),
    )
    .orderBy(asc(schema.batches.createdAt), asc(schema.batches.id))
    .all()
    .map(toBatchDto);
}

/** Forgets the worktree of a finished batch, so the daemon stops treating it as live. */
export function clearWorktreePath(ctx: WriteContext, id: BatchId): BatchDto {
  return patchBatch(ctx, id, { worktreePath: null });
}

/**
 * A refused or interrupted cut leaves nothing behind: its workstreams are cancelled and detached,
 * so nothing references the row.
 */
export function deleteCuttingBatch(ctx: WriteContext, id: BatchId, reason: string): void {
  const row = getBatchRow(ctx.tx, id);
  if (row.state !== BatchState.Cutting)
    throw new ConflictError(
      `Batch "${row.title}" is ${row.state}; only a cutting batch is deleted`,
    );
  for (const ws of listWorkstreams(ctx.tx, { batchId: id })) {
    if (!isTerminal(ws.state))
      transitionWorkstream(ctx, ws.id, { to: WorkstreamState.Cancelled, fence: null, reason });
  }
  detachFromBatch(ctx, id);
  releaseMergeWait(ctx, id);
  ctx.tx.delete(schema.batches).where(eq(schema.batches.id, id)).run();
  emitBatch(ctx, id, { from: BatchState.Cutting, to: null, reason });
}
