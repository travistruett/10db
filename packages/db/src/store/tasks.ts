import {
  cutWhole,
  agentWordsOf,
  TaskAutoChange,
  ACTIVE_STATES,
  BatchState,
  BoardStatus,
  columnNameKey,
  ConflictError,
  DEFAULT_BOARD_COLUMN,
  endedOnBranch,
  Delivery,
  DependencyHold,
  effectiveRigor,
  EventType,
  ExternalKind,
  explainEffectiveRigor,
  InvalidError,
  isTerminal,
  mintId,
  NotFoundError,
  fixedCriterion,
  parseFindings,
  passHoldsTasks,
  PullRequestState,
  TaskInput,
  TaskHasDependentsError,
  TaskMove,
  TaskPatch,
  TaskStartedError,
  TaskStatus,
  taskLandingFor,
  UNFINISHED_BATCH_STATES,
  Title,
  Why,
  WorkstreamId,
  WorkstreamState,
  WorkspaceMode,
  Rigor,
  RigorSource,
  type CriterionMark,
  type BatchFailure,
  type NextAction,
  type OpenTaskMove,
  type WorkstreamFailure,
  type ClaimKind,
  type UnmetDependency,
  type ExternalLink,
  type BatchId,
  type GoalId,
  type InboxItemId,
  type KindDto,
  type BoardColumnId,
  type CiStopped,
  type PassId,
  type ProjectDto,
  type ProjectId,
  type ProposalId,
  type TaskConfig,
  type TaskDto,
  type TaskId,
  type TaskKind,
  type TaskLanding,
  type TaskFiledBy,
  RUNNING_BATCH_STATES,
} from '@10db/contracts';
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  isNull,
  max,
  ne,
  notExists,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import * as schema from '../schema';
import { recordAcceptanceFollowUp } from './acceptance-follow-ups';
import { blockedReason } from './blocked-reason';
import { criterionMarksOf, criterionMarksOfProject } from './criterion-marks';
import { getBoardColumn, listBoardColumns } from './board-columns';
import { checkTaskKinds, listKinds } from './kinds';
import { dropPendingLinearPosts } from './linear-posts';
import { queuedCopyBatchIds } from './local-copies';
import { mergeWaitBatchIds } from './merge-waits';
import { getProject } from './projects';
import { batchOfRun } from './run-batch';
import { skipFollowUpSourceTask } from './skip-follow-ups';
import type { DbReader, WriteContext } from './store';
import { releaseClaims } from './claims';
import { liveHeldCard } from './inbox';
import { leftOutOfPullRequest } from './left-out-run';
import { clearLease, patchWorkstream, transitionWorkstream } from './workstreams';

export interface BoardStatusInput {
  readonly taskStatus: TaskStatus;
  readonly depsDone: boolean;
  readonly workstreamState: WorkstreamState | null;
  /** The state of the batch the task's latest run ships in; null when it is in none. */
  readonly batchState?: BatchState | null;
  /** That batch's pull request: its url, and the state last read (null before the first read). */
  readonly pullRequest?: {
    readonly url: string | null;
    readonly state: PullRequestState | null;
    /** Why 10db stopped fixing its failing required checks; null or absent while it has not. */
    readonly ciStopped?: CiStopped | null;
  } | null;
  /**
   * The task is a page of a pass that still holds it: In progress, as the Workbench works on it,
   * unless its run is paused by a usage limit or held.
   */
  readonly inPass?: boolean;
  /** The latest run failed and its batch shipped without its work: its pull request says nothing of it. */
  readonly leftOut?: boolean;
  /** The task was done by a pull request of its own, outside its runs: their batch says nothing of it. */
  readonly doneElsewhere?: boolean;
}

/**
 * Board column for a task (spec §5.1): Ready means deps done and nothing blocking. A finished task
 * is not Done until its pull request has merged: while its batch ships it is In progress, once the
 * pull request is open it is In review, and when the ship failed, or the pull request closed
 * without merging, it is Blocked, where the builder decides. An open pull request whose CI fixes
 * stopped is Blocked too (CI-decides spec §4).
 */
export function deriveBoardStatus({
  taskStatus,
  depsDone,
  workstreamState,
  batchState = null,
  pullRequest = null,
  inPass = false,
  leftOut = false,
  doneElsewhere = false,
}: BoardStatusInput): BoardStatus {
  if (taskStatus === TaskStatus.Done && doneElsewhere) return BoardStatus.Done;
  const column =
    batchState === BatchState.Shipped && pullRequest?.url
      ? pullRequestColumn(pullRequest.state)
      : null;
  const shipped =
    column === BoardStatus.InReview && (pullRequest?.ciStopped ?? null) !== null
      ? BoardStatus.Blocked
      : column;
  switch (taskStatus) {
    case TaskStatus.Done:
      if (batchState === BatchState.Shipping) return BoardStatus.InProgress;
      if (batchState === BatchState.Failed) return BoardStatus.Blocked;
      return shipped ?? BoardStatus.Done;
    case TaskStatus.Cancelled:
      return BoardStatus.Done;
    case TaskStatus.Open:
      // A run marked failed but shipped anyway is judged by its pull request like a finished one. A
      // run its batch left out has no work in that request, so it stays Blocked below.
      if (workstreamState === WorkstreamState.Failed && !leftOut && shipped) return shipped;
      // A page a pass holds is In progress, as the Workbench works on it: whether it waits on the
      // builder (Ready or asking), failed its turn, has not been spoken to, or has no live run while
      // the pass still holds it. A usage-limit pause and a hold stay Blocked, as for any run.
      if (
        inPass &&
        workstreamState !== WorkstreamState.PausedLimit &&
        workstreamState !== WorkstreamState.Held
      )
        return BoardStatus.InProgress;
      break;
  }
  if (
    workstreamState === WorkstreamState.WaitingHuman ||
    workstreamState === WorkstreamState.PausedLimit ||
    workstreamState === WorkstreamState.Held ||
    workstreamState === WorkstreamState.Failed
  ) {
    return BoardStatus.Blocked;
  }
  if (workstreamState !== null && !isTerminal(workstreamState)) return BoardStatus.InProgress;
  return depsDone ? BoardStatus.Ready : BoardStatus.Backlog;
}

/** Where a shipped pull request puts its tasks; one not yet read, or unreadable, is still open. */
function pullRequestColumn(state: PullRequestState | null): BoardStatus {
  switch (state) {
    case PullRequestState.Merged:
      return BoardStatus.Done;
    case PullRequestState.Closed:
      return BoardStatus.Blocked;
    case PullRequestState.Open:
    case PullRequestState.Unknown:
    case null:
      return BoardStatus.InReview;
  }
}

/** The two columns that hold a task's landing. */
function landingColumns(landing: TaskLanding): {
  landing: TaskLanding['kind'];
  landingBranch: string | null;
} {
  return {
    landing: landing.kind,
    landingBranch: landing.kind === 'branch' ? landing.branch : null,
  };
}

function landingOf(row: {
  landing: TaskLanding['kind'];
  landingBranch: string | null;
}): TaskLanding {
  switch (row.landing) {
    case 'hold':
      return { kind: 'hold' };
    case 'branch':
      return row.landingBranch === null
        ? { kind: 'base' }
        : { kind: 'branch', branch: row.landingBranch };
    case 'base':
      return { kind: 'base' };
  }
}

/**
 * Where a new task works and why. The daemon proposes it (`proposePlacement`) where it builds a task;
 * a caller that passes none gets the placement the task names, else the project's default, with no reason.
 */
export interface Placement {
  readonly workspaceMode: WorkspaceMode;
  readonly reason: string | null;
}

/** The reason stored when the builder sets a task's placement from its control. */
export const BUILDER_CHOSE_PLACEMENT = 'chosen by the builder';

export function insertTask(
  ctx: WriteContext,
  projectId: ProjectId,
  input: TaskInput,
  placement?: Placement,
  /** Who gave the task its rigor, when `input` has one; the builder's, which pins it, when left out. */
  rigorSource?: RigorSource,
  /** The human column to park the task in, where Auto-start and Start leave it; absent, it is planned. */
  boardColumnId?: BoardColumnId | null,
): TaskDto {
  const project = getProject(ctx.tx, projectId);
  const config = TaskInput.parse(input);
  const kinds = checkTaskKinds(ctx.tx, config.kinds);
  refuseUnknownAreas(project, config.areas);
  if (config.dependsOn.length > 0) {
    const deps = ctx.tx
      .select({
        id: schema.tasks.id,
        projectId: schema.tasks.projectId,
        status: schema.tasks.status,
      })
      .from(schema.tasks)
      .where(inArray(schema.tasks.id, config.dependsOn))
      .all();
    if (deps.length !== config.dependsOn.length || deps.some((d) => d.projectId !== projectId)) {
      throw new InvalidError('Every dependency must be an existing task in the same project');
    }
    if (deps.some((d) => d.status === TaskStatus.Cancelled))
      throw new InvalidError('A removed task cannot be a dependency');
  }
  refuseLinkedIssue(ctx.tx, projectId, config.external);
  return writeTask(ctx, projectId, {
    ...config,
    kinds,
    landing: config.landing ?? taskLandingFor(project),
    ...(placement ?? { workspaceMode: placementFor(project, config.workspaceMode), reason: null }),
    builderChecks: config.builderChecks ?? project.builderChecks,
    proposalId: null,
    rigorSource: rigorSource ?? RigorSource.Builder,
    boardColumnId: boardColumnId ?? null,
  });
}

/**
 * The live task of a project that was made from the issue, or null: one issue is one live task. An issue is the
 * same issue by its readable id or, when the link carries it, by the tracker's own id, which survives a move to
 * another team that gives it a new readable id.
 */
export function getTaskByExternal(
  db: DbReader,
  projectId: ProjectId,
  link: Pick<ExternalLink, 'kind' | 'id'> & { readonly issueId?: string },
): TaskDto | null {
  const row = db
    .select()
    .from(schema.tasks)
    .where(
      and(
        eq(schema.tasks.projectId, projectId),
        eq(schema.tasks.externalKind, link.kind),
        link.issueId === undefined
          ? eq(schema.tasks.externalId, link.id)
          : or(
              eq(schema.tasks.externalId, link.id),
              eq(schema.tasks.externalIssueId, link.issueId),
            ),
        ne(schema.tasks.status, TaskStatus.Cancelled),
      ),
    )
    .get();
  return row === undefined ? null : readTask(db, row);
}

/** The live tasks of a project that came from an issue of `kind`, by the issue's readable id and by its own id. */
export function liveTaskIdsByExternal(
  db: DbReader,
  projectId: ProjectId,
  kind: ExternalLink['kind'],
): Map<string, TaskId> {
  const rows = db
    .select({
      id: schema.tasks.id,
      externalId: schema.tasks.externalId,
      externalIssueId: schema.tasks.externalIssueId,
    })
    .from(schema.tasks)
    .where(
      and(
        eq(schema.tasks.projectId, projectId),
        eq(schema.tasks.externalKind, kind),
        ne(schema.tasks.status, TaskStatus.Cancelled),
      ),
    )
    .all();
  return new Map(
    rows.flatMap((row) =>
      [row.externalId, row.externalIssueId].flatMap((name) =>
        name === null ? [] : [[name, row.id] as const],
      ),
    ),
  );
}

/** The open tasks that wait on any of `ids`, as pairs of the waiting task and what it waits on. */
export function openWaitsOn(
  db: DbReader,
  ids: readonly TaskId[],
): { readonly taskId: TaskId; readonly dependsOnId: TaskId }[] {
  if (ids.length === 0) return [];
  return db
    .select({ taskId: schema.taskDeps.taskId, dependsOnId: schema.taskDeps.dependsOnId })
    .from(schema.taskDeps)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.taskDeps.taskId))
    .where(and(inArray(schema.taskDeps.dependsOnId, ids), eq(schema.tasks.status, TaskStatus.Open)))
    .all();
}

/** Refuses an issue a task of the project already carries, naming that task. */
export function refuseLinkedIssue(
  db: DbReader,
  projectId: ProjectId,
  link: ExternalLink | undefined,
): void {
  if (link === undefined) return;
  const existing = getTaskByExternal(db, projectId, link);
  if (existing !== null)
    throw new InvalidError(
      `${link.id} is already the task "${existing.title}" (${existing.id}) in this project`,
    );
}

/**
 * Links a task to an issue, or unlinks it (null). Refuses a removed task and an issue another live task of the
 * project holds; unlinking drops the task's tracker posts still waiting to go out.
 */
export function setTaskExternal(ctx: WriteContext, id: TaskId, link: ExternalLink | null): TaskDto {
  const task = getTask(ctx.tx, id);
  if (task.status === TaskStatus.Cancelled)
    throw new ConflictError('A removed task can no longer be edited');
  if (link !== null) {
    const holder = getTaskByExternal(ctx.tx, task.projectId, link);
    if (holder !== null && holder.id !== id)
      throw new InvalidError(
        `${link.id} is already the task "${holder.title}" (${holder.id}) in this project`,
      );
  }
  ctx.tx
    .update(schema.tasks)
    .set({
      externalKind: link?.kind ?? null,
      externalId: link?.id ?? null,
      externalIssueId: link?.issueId ?? null,
      externalUrl: link?.url ?? null,
      updatedAt: ctx.now,
    })
    .where(eq(schema.tasks.id, id))
    .run();
  if (link === null) dropPendingLinearPosts(ctx, { taskId: id });
  ctx.emit({ type: EventType.TaskChanged, entityType: 'task', entityId: id });
  return getTask(ctx.tx, id);
}

/** The Linear issue keys a project's tasks are linked to, newest first, each once (at most `limit`). */
export function linkedIssueKeys(db: DbReader, projectId: ProjectId, limit = 50): string[] {
  const rows = db
    .select({ id: schema.tasks.externalId })
    .from(schema.tasks)
    .where(
      and(
        eq(schema.tasks.projectId, projectId),
        eq(schema.tasks.externalKind, ExternalKind.Linear),
        isNotNull(schema.tasks.externalId),
      ),
    )
    .orderBy(desc(schema.tasks.updatedAt))
    .limit(limit)
    .all();
  return [...new Set(rows.flatMap((r) => (r.id === null ? [] : [r.id])))];
}

function refuseUnknownAreas(project: ProjectDto, areas: readonly string[]): void {
  const known = new Set([
    ...project.areas.map((a) => a.name),
    ...project.hazards.map((h) => h.name),
  ]);
  const unknown = areas.filter((a) => !known.has(a));
  if (unknown.length > 0)
    throw new InvalidError(`Unknown areas for project ${project.name}: ${unknown.join(', ')}`);
}

/**
 * Writes one of a goal's tasks, with the project's default landing. `dependsOn` names tasks the
 * caller wrote in the same transaction; a brief's task may have no acceptance criteria of its own.
 */
export function insertGoalTask(
  ctx: WriteContext,
  projectId: ProjectId,
  goalId: GoalId,
  input: {
    readonly title: string;
    readonly why?: string;
    readonly description: string;
    readonly acceptanceCriteria: readonly string[];
    readonly areas: readonly string[];
    readonly dependsOn: readonly TaskId[];
    readonly external?: ExternalLink | undefined;
  },
  placement?: Placement,
): TaskDto {
  const project = getProject(ctx.tx, projectId);
  refuseUnknownAreas(project, input.areas);
  refuseLinkedIssue(ctx.tx, projectId, input.external);
  return writeTask(ctx, projectId, {
    ...(input.external === undefined ? {} : { external: input.external }),
    title: Title.parse(input.title),
    why: Why.parse(input.why ?? ''),
    description: input.description,
    acceptanceCriteria: [...input.acceptanceCriteria],
    areas: [...input.areas],
    dependsOn: [...input.dependsOn],
    landing: taskLandingFor(project),
    ...(placement ?? { workspaceMode: placementFor(project, undefined), reason: null }),
    proposalId: null,
    goalId,
  });
}

/**
 * Writes the task a Workbench pass makes for one of its pages (spec §4.2), in the caller's write: the
 * page area alone, no brief and no acceptance criteria, in Your folder, and one of `goalId`'s tasks
 * when one is named. It costs nothing until the builder speaks to it.
 */
export function insertPassPageTask(
  ctx: WriteContext,
  projectId: ProjectId,
  input: { readonly title: string; readonly area: string; readonly goalId: GoalId | null },
): TaskDto {
  const project = getProject(ctx.tx, projectId);
  refuseUnknownAreas(project, [input.area]);
  return writeTask(ctx, projectId, {
    title: Title.parse(input.title),
    description: '',
    acceptanceCriteria: [],
    areas: [input.area],
    dependsOn: [],
    landing: taskLandingFor(project),
    workspaceMode: WorkspaceMode.Shared,
    reason: null,
    proposalId: null,
    ...(input.goalId === null ? {} : { goalId: input.goalId }),
  });
}

const NO_COPY_WITHOUT_PULL_REQUESTS =
  'A separate copy needs pull request delivery; in this project every task works in your folder';

const NO_COPY_AT_CREATION =
  "A separate copy is chosen from the task's placement control once the task exists; it starts in your folder";

/**
 * Where a new task works: the placement it names, else the project's default. A project that delivers
 * by pull request has separate copies, and so does a local one with copies on and a gate command. A
 * local project without both has them only for a task the builder moves into one (`copyRefusal`), so
 * a new task there always starts in the folder (task placement spec, P1).
 */
function placementFor(project: ProjectDto, named: WorkspaceMode | undefined): WorkspaceMode {
  const copies =
    project.delivery === Delivery.PullRequest ||
    (project.localCopies && project.gateCommand !== null);
  if (!copies) {
    if (named === WorkspaceMode.Worktree)
      throw new InvalidError(
        project.localCopies ? NO_COPY_AT_CREATION : NO_COPY_WITHOUT_PULL_REQUESTS,
      );
    return WorkspaceMode.Shared;
  }
  return named ?? project.workspaceMode;
}

/**
 * Why a task of a local project can't work in a separate copy, or null: the project allows copies and
 * has a gate command (a copy lands only after one), and the task lands on the base. That its process
 * runs a review is the playbook's to say, so the daemon checks it where it reads the playbook.
 */
function copyRefusal(project: ProjectDto, landing: TaskLanding): InvalidError | null {
  if (!project.localCopies) return new InvalidError(NO_COPY_WITHOUT_PULL_REQUESTS);
  if (project.gateCommand === null)
    return new InvalidError(
      'A separate copy lands only after the gate runs: set a gate command first',
    );
  if (landing.kind !== 'base')
    return new InvalidError(
      'A separate copy lands on the base branch, and this task lands elsewhere',
    );
  return null;
}

/**
 * The areas a task filed from a proposal works in: those of the task whose session raised it, else
 * the project's only area. Empty when neither says (several areas and no raising task), and then the
 * task can't start until the builder names them. `insertTaskFromProposal` stores these, so the daemon
 * asks here for the areas its placement rule must see.
 */
export function areasForProposal(
  tx: DbReader,
  proposalId: ProposalId,
  project: ProjectDto,
): readonly string[] {
  const raiser = proposalSourceTask(tx, proposalId);
  if (raiser && raiser.areas.length > 0) return raiser.areas;
  const [only, ...others] = project.areas;
  return only && others.length === 0 ? [only.name] : [];
}

/** The task whose lane raised the proposal; null when another source did, or the task is gone. */
export function proposalSourceTask(tx: DbReader, proposalId: ProposalId): TaskDto | null {
  const source = tx
    .select({ ref: schema.sources.ref })
    .from(schema.proposals)
    .innerJoin(schema.sources, eq(schema.sources.id, schema.proposals.sourceId))
    .where(eq(schema.proposals.id, proposalId))
    .get();
  const workstreamId = WorkstreamId.safeParse(source?.ref['workstreamId']);
  if (!workstreamId.success) return null;
  const raiser = tx
    .select({ taskId: schema.workstreams.taskId })
    .from(schema.workstreams)
    .where(eq(schema.workstreams.id, workstreamId.data))
    .get();
  return raiser ? getTask(tx, raiser.taskId) : null;
}

/** The project's Icebox column: its first column when the builder renamed it; null on the derived board. */
export function iceboxColumnId(tx: DbReader, projectId: ProjectId): BoardColumnId | null {
  const iceboxKey = columnNameKey(DEFAULT_BOARD_COLUMN);
  const columns = listBoardColumns(tx, projectId);
  return (columns.find((c) => columnNameKey(c.name) === iceboxKey) ?? columns[0])?.id ?? null;
}

/** A task of the project that names a model of its own: its id, title and that model. */
export interface TaskWithChosenModel {
  readonly id: TaskId;
  readonly title: string;
  readonly model: string;
}

/**
 * The project's tasks with a run in flight that name a model, which only an account that offers it may run.
 * A task that has not started is left out: nothing of it runs yet, and its start checks the account itself.
 */
export function listRunningTasksWithChosenModel(
  db: DbReader,
  projectId: ProjectId,
): TaskWithChosenModel[] {
  return db
    .select({ id: schema.tasks.id, title: schema.tasks.title, setting: schema.tasks.modelSetting })
    .from(schema.tasks)
    .where(
      and(
        eq(schema.tasks.projectId, projectId),
        eq(schema.tasks.status, TaskStatus.Open),
        isNotNull(schema.tasks.modelSetting),
        exists(
          db
            .select({ id: schema.workstreams.id })
            .from(schema.workstreams)
            .where(
              and(
                eq(schema.workstreams.taskId, schema.tasks.id),
                inArray(schema.workstreams.state, [...ACTIVE_STATES]),
              ),
            ),
        ),
      ),
    )
    .all()
    .flatMap((row) =>
      row.setting?.kind === 'model'
        ? [{ id: row.id, title: row.title, model: row.setting.model }]
        : [],
    );
}

/**
 * An open task of the project whose description is `line` or starts with it as its first line, or null.
 * Compared exactly, not with LIKE, so `_` and `%` in the line are literal.
 */
export function findOpenTaskByFirstLine(
  db: DbReader,
  projectId: ProjectId,
  line: string,
): TaskId | null {
  // SQLite's own length, in characters as substr counts them.
  const head = sql`substr(${schema.tasks.description}, 1, length(${line}) + 1)`;
  const row = db
    .select({ id: schema.tasks.id })
    .from(schema.tasks)
    .where(
      and(
        eq(schema.tasks.projectId, projectId),
        eq(schema.tasks.status, TaskStatus.Open),
        or(eq(schema.tasks.description, line), sql`${head} = ${`${line}\n`}`),
      ),
    )
    .limit(1)
    .get();
  return row?.id ?? null;
}

/**
 * The title of an open or done task of the project, other than `except` and created after `after`, whose
 * acceptance criteria include every one of `criteria` word for word, or null. A cancelled task asks for
 * nothing, and an earlier one was not asked about this work, so neither counts.
 */
export function findTaskCarryingCriteria(
  db: DbReader,
  projectId: ProjectId,
  except: TaskId,
  after: string,
  criteria: readonly string[],
): string | null {
  const rows = db
    .select({
      id: schema.tasks.id,
      title: schema.tasks.title,
      criteria: schema.tasks.acceptanceCriteria,
    })
    .from(schema.tasks)
    .where(
      and(
        eq(schema.tasks.projectId, projectId),
        inArray(schema.tasks.status, [TaskStatus.Open, TaskStatus.Done]),
        gt(schema.tasks.createdAt, after),
      ),
    )
    .all();
  const found = rows.find((t) => t.id !== except && criteria.every((c) => t.criteria.includes(c)));
  return found?.title ?? null;
}

/**
 * Files an accepted new-task proposal as an open task linked to it. The proposal names no acceptance
 * criteria, so the task starts with none; its title meets the same rule as a task made by hand. Its
 * areas come from the task that raised it, or the project's only area (`areasForProposal`). With
 * `parkInIcebox` it is parked in the Icebox column, as 10db files a small proposal by itself.
 */
export function insertTaskFromProposal(
  ctx: WriteContext,
  input: {
    readonly proposalId: ProposalId;
    readonly projectId: ProjectId;
    readonly title: string;
    readonly description: string;
    readonly parkInIcebox?: boolean;
    /** The kinds the lane declared when it proposed the task, each a kind that exists; none when left out. */
    readonly kinds?: readonly TaskKind[];
    /** The door it came in by when 10db filed it with nobody asked; left out when the builder accepted it. */
    readonly filedBy?: TaskFiledBy;
  },
  placement?: Placement,
): TaskDto {
  const project = getProject(ctx.tx, input.projectId);
  return writeTask(ctx, input.projectId, {
    boardColumnId: input.parkInIcebox === true ? iceboxColumnId(ctx.tx, input.projectId) : null,
    landing: taskLandingFor(project),
    ...(placement ?? { workspaceMode: placementFor(project, undefined), reason: null }),
    title: Title.parse(input.title),
    description: input.description,
    acceptanceCriteria: [],
    areas: [...areasForProposal(ctx.tx, input.proposalId, project)],
    dependsOn: [],
    kinds: checkTaskKinds(ctx.tx, input.kinds ?? []),
    builderChecks: project.builderChecks,
    proposalId: input.proposalId,
    filedBy: input.filedBy,
  });
}

/** What a step hands over for a follow-up task: the rest comes from the task it was found in. */
export interface FollowUpFields {
  readonly title: string;
  readonly description: string;
  readonly acceptanceCriteria?: readonly string[];
}

/** How a follow-up task came about, which decides how its description names the source. */
export const FollowUpOrigin = {
  /** A step checking the source found it. */
  Found: 'found',
  /** The source's implementer left it out of the source. */
  Left: 'left',
} as const;
export type FollowUpOrigin = (typeof FollowUpOrigin)[keyof typeof FollowUpOrigin];

function originLine(origin: FollowUpOrigin, source: TaskDto): string {
  switch (origin) {
    case FollowUpOrigin.Found:
      return `Found while checking the task "${source.title}" (${source.id}).`;
    case FollowUpOrigin.Left:
      return `Work left from the task "${source.title}" (${source.id}).`;
  }
}

/** The first line `originLine` writes. */
const ORIGIN_LINE = /^(?:Found while checking|Work left from) the task ".*" \([^()\s]+\)\.$/;

/**
 * Whether the builder has yet to say what done means: an open task with no criteria that they wrote themselves. One
 * accepted from a lane's proposal or with a goal, or filed as a follow-up by a step, was written by an agent that knew
 * what it is for.
 */
function owesCriteria(row: typeof schema.tasks.$inferSelect): boolean {
  return (
    row.status === TaskStatus.Open &&
    row.acceptanceCriteria.length === 0 &&
    row.proposalId === null &&
    row.goalId === null &&
    !ORIGIN_LINE.test(row.description.split('\n', 1)[0] ?? '')
  );
}

/**
 * Files a follow-up for `sourceId`: an open task in the same project, parked in the Icebox column
 * (the project's first column when the builder renamed it, the derived board when it has none),
 * landing where the project's tasks land now (`taskLandingFor`, not the source's landing, which may
 * name a branch since retired) and touching the same areas. Its description names the source and
 * says whether a step found it or the source's implementer left it. It depends on nothing, so it
 * never holds the source up. `filedBy` names the door when nobody asked for the filing.
 */
export function insertFollowUpTask(
  ctx: WriteContext,
  sourceId: TaskId,
  fields: FollowUpFields,
  how: FollowUpOrigin = FollowUpOrigin.Found,
  filedBy?: TaskFiledBy,
): TaskDto {
  const source = getTask(ctx.tx, sourceId);
  const origin = originLine(how, source);
  const project = getProject(ctx.tx, source.projectId);
  return writeTask(ctx, source.projectId, {
    landing: taskLandingFor(project),
    workspaceMode: placementFor(project, undefined),
    reason: null,
    title: Title.parse(fields.title),
    description: `${origin}\n\n${fields.description}`,
    acceptanceCriteria: [...(fields.acceptanceCriteria ?? [])],
    areas: source.areas,
    dependsOn: [],
    proposalId: null,
    boardColumnId: iceboxColumnId(ctx.tx, source.projectId),
    filedBy,
  });
}

/** What a step that rejected the work at the retry limit hands over: who it was and its notes. */
export interface RetryLimitFindings {
  /** The role that rejected, as a person reads it: "review" or "QA". */
  readonly role: string;
  /** The rejection's own notes, without any follow-up list 10db appended. */
  readonly notes: string;
}

const LIMIT_TITLE_PREFIX = 'Resolve the open findings of ';
const TITLE_MAX = 200;

/**
 * Files the findings still open after a follow-up also shipped at the limit, as one task for `sourceId`
 * (the task the findings started from), and records it as that task's retry-limit follow-up in place of
 * the earlier one. Its own run, if it ships at the limit, then raises a repeat card instead of filing an
 * ordinary follow-up (`retryLimitSourceOf` finds `sourceId` again).
 * The task lands in the Ready column with one acceptance criterion per finding.
 */
export function insertRepeatFindingsTask(
  ctx: WriteContext,
  sourceId: TaskId,
  found: RetryLimitFindings,
  round: number,
): TaskDto {
  const source = getTask(ctx.tx, sourceId);
  const findings = parseFindings(found.notes);
  const quoted = `"${source.title}"`;
  const title = `${LIMIT_TITLE_PREFIX}${quoted} (round ${String(round)})`;
  const project = getProject(ctx.tx, source.projectId);
  const filed = writeTask(ctx, source.projectId, {
    landing: taskLandingFor(project),
    workspaceMode: placementFor(project, undefined),
    reason: null,
    // Cut by characters, so the title stays one line within its limit however long the source's is.
    title: Title.parse(title.length > TITLE_MAX ? `${cutWhole(title, TITLE_MAX - 1)}…` : title),
    description: [
      `The task ${quoted} (${source.id}) shipped at the retry limit: the ${found.role} step still rejected the work. These findings are open:`,
      found.notes,
    ].join('\n\n'),
    acceptanceCriteria:
      findings.length > 0
        ? findings.map((f) => fixedCriterion(f.text))
        : ['The findings in the description are fixed'],
    areas: source.areas,
    dependsOn: [],
    proposalId: null,
    boardColumnId: null,
    followUpOfTaskId: source.id,
  });
  const runs = ctx.tx
    .select({ id: schema.workstreams.id, steps: schema.workstreams.steps })
    .from(schema.workstreams)
    .where(eq(schema.workstreams.taskId, sourceId))
    .all();
  for (const run of runs) {
    if (!run.steps.some((step) => step.shippedAtLimit !== undefined)) continue;
    patchWorkstream(ctx, run.id, null, {
      steps: run.steps.map((step) =>
        step.shippedAtLimit === undefined
          ? step
          : { ...step, shippedAtLimit: { followUpTaskId: filed.id, followUpTitle: filed.title } },
      ),
    });
  }
  return filed;
}

/**
 * The task whose run shipped at the retry limit and filed `taskId` as its follow-up, or null when
 * `taskId` is no retry-limit follow-up. A step names its follow-up in the write that files it.
 */
export function retryLimitSourceOf(tx: DbReader, taskId: TaskId): TaskDto | null {
  const row = tx
    .select({ taskId: schema.workstreams.taskId })
    .from(schema.workstreams)
    .where(
      sql`EXISTS (SELECT 1 FROM json_each(${schema.workstreams.steps}) WHERE json_extract(value, '$.shippedAtLimit.followUpTaskId') = ${taskId})`,
    )
    .get();
  return row === undefined ? null : getTask(tx, row.taskId);
}

/**
 * The task `taskId` was filed to finish (a retry-limit, acceptance or Look follow-up), or null for any other
 * task. A task made before the parent was recorded finds its retry-limit parent from the run that named it.
 */
export function followUpSourceTask(db: DbReader, taskId: TaskId): TaskId | null {
  const row = db
    .select({ source: schema.tasks.followUpOfTaskId })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, taskId))
    .get();
  return row?.source ?? retryLimitSourceOf(db, taskId)?.id ?? null;
}

const ACCEPTANCE_TITLE_PREFIX = 'Meet the acceptance criteria of ';
const ACCEPTANCE_FOLLOW_UP_LEAD = 'Sent back from the acceptance check of the task ';
const ROUND_SUFFIX = / \(round \d+\)$/;

/** The task `taskId` follows: the one its skipped calls were run for, or the one it was filed to finish. */
export function followUpParentOf(db: DbReader, taskId: TaskId): TaskId | null {
  return skipFollowUpSourceTask(db, taskId) ?? followUpSourceTask(db, taskId);
}

/**
 * The task at the top of `taskId`'s follow-up chain (of any kind, the calls a run skipped included) and how
 * many follow-ups lie between them (0 when `taskId` follows nothing). The walk stops at a repeated task, so a
 * cycle in the links ends it.
 */
function followUpOrigin(tx: DbReader, taskId: TaskId): { original: TaskDto; depth: number } {
  const seen = new Set<TaskId>([taskId]);
  let current = taskId;
  let depth = 0;
  for (
    let parent = followUpParentOf(tx, current);
    parent !== null && !seen.has(parent);
    parent = followUpParentOf(tx, current)
  ) {
    seen.add(parent);
    current = parent;
    depth += 1;
  }
  return { original: getTask(tx, current), depth };
}

/** A title without the loop's wrapping, so a task made before follow-up links were stored names its original. */
function bareTitle(title: string): string {
  let bare = title;
  while (bare.startsWith(ACCEPTANCE_TITLE_PREFIX))
    bare = bare.slice(ACCEPTANCE_TITLE_PREFIX.length).replace(ROUND_SUFFIX, '');
  return bare;
}

/**
 * Files what the builder sent back from an acceptance card: a task in the project's Ready column (planned, no
 * human column) touching the source's areas, with the criteria the card listed and the builder's note. The source
 * run is untouched. The link to the source is stored with the task (`isAcceptanceFollowUpOf`). Sent back from a
 * follow-up, the title names the original task once, with the round, and the description names both.
 */
export function insertAcceptanceFollowUp(
  ctx: WriteContext,
  sourceId: TaskId,
  input: { readonly criteria: readonly string[]; readonly note: string },
): TaskDto {
  const source = getTask(ctx.tx, sourceId);
  const project = getProject(ctx.tx, source.projectId);
  const { original, depth } = followUpOrigin(ctx.tx, source.id);
  const nested = original.id !== source.id || source.title.startsWith(ACCEPTANCE_TITLE_PREFIX);
  const named = nested ? bareTitle(original.title) : source.title;
  // A source whose title is already wrapped but whose link was never stored is a first follow-up itself.
  const unlinked = original.id === source.id && nested;
  const round = nested ? ` (round ${String(depth + (unlinked ? 2 : 1))})` : '';
  // Cut the name, not the round, so the title keeps its round within the limit.
  const room = TITLE_MAX - ACCEPTANCE_TITLE_PREFIX.length - round.length;
  const title = `${ACCEPTANCE_TITLE_PREFIX}${named.length > room ? `${cutWhole(named, room - 1)}…` : named}${round}`;
  const origin =
    original.id === source.id
      ? ''
      : ` It started as the task "${original.title}" (${original.id}).`;
  const filed = writeTask(ctx, source.projectId, {
    landing: taskLandingFor(project),
    workspaceMode: placementFor(project, undefined),
    reason: null,
    title: Title.parse(title),
    description: `${input.note}\n\n${ACCEPTANCE_FOLLOW_UP_LEAD}"${source.title}" (${source.id}).${origin}`,
    acceptanceCriteria: input.criteria.length > 0 ? [...input.criteria] : [title],
    areas: source.areas,
    dependsOn: [],
    proposalId: null,
    boardColumnId: null,
    followUpOfTaskId: source.id,
  });
  recordAcceptanceFollowUp(ctx, { taskId: filed.id, sourceId: source.id });
  return filed;
}

/**
 * Files what the builder wants fixed in a watched change, from a Look card or the Inbox's Updates: a task in the
 * project's Ready column touching the source's areas, with the builder's note and the watchpoints named. The source
 * run is untouched. A card that held
 * a pull request names it and its branch, which 10db closes, so the follow-up can start from the work on it.
 */
export function insertWatchpointFollowUp(
  ctx: WriteContext,
  sourceId: TaskId,
  input: {
    readonly watchpoints: readonly string[];
    readonly note: string;
    readonly pullRequest?: { readonly url: string; readonly branch: string | null };
  },
): TaskDto {
  const source = getTask(ctx.tx, sourceId);
  const project = getProject(ctx.tx, source.projectId);
  const what = input.watchpoints.length > 0 ? input.watchpoints.join(', ') : 'the watched changes';
  const title = `Revisit ${what} in ${source.title}`;
  const closed =
    input.pullRequest === undefined
      ? ''
      : `\n\nIts pull request ${input.pullRequest.url}${input.pullRequest.branch === null ? '' : ` (branch ${input.pullRequest.branch})`} is being closed; the work is still on that branch.`;
  return writeTask(ctx, source.projectId, {
    landing: taskLandingFor(project),
    workspaceMode: placementFor(project, undefined),
    reason: null,
    title: Title.parse(title.length > TITLE_MAX ? `${cutWhole(title, TITLE_MAX - 1)}…` : title),
    description: `${input.note}\n\nAsked for after a look at ${what} in the task "${source.title}" (${source.id}).${closed}`,
    acceptanceCriteria: [`The note is answered: ${agentWordsOf(input.note)}`],
    areas: source.areas,
    dependsOn: [],
    proposalId: null,
    boardColumnId: null,
    followUpOfTaskId: source.id,
  });
}

/**
 * Takes the named criteria off a task: the builder dropped them from an acceptance card. A task may end with none,
 * which `patchTask` refuses, so this writes the list itself.
 */
export function dropTaskCriteria(ctx: WriteContext, id: TaskId, criteria: readonly string[]): void {
  const dropped = new Set(criteria);
  const { acceptanceCriteria } = getTask(ctx.tx, id);
  const kept = acceptanceCriteria.filter((c) => !dropped.has(c));
  if (kept.length === acceptanceCriteria.length) return;
  ctx.tx
    .update(schema.tasks)
    .set({ acceptanceCriteria: kept, updatedAt: ctx.now })
    .where(eq(schema.tasks.id, id))
    .run();
  ctx.emit({ type: EventType.TaskChanged, entityType: 'task', entityId: id });
}

/** Writes a task the caller has already validated, at the end of the board, and announces it with its proposal, if any. */
function writeTask(
  ctx: WriteContext,
  projectId: ProjectId,
  config: Omit<
    TaskConfig,
    | 'landing'
    | 'workspaceMode'
    | 'why'
    | 'rigor'
    | 'kinds'
    | 'effortPin'
    | 'modelSetting'
    | 'builderChecks'
  > &
    Partial<
      Pick<TaskConfig, 'why' | 'rigor' | 'kinds' | 'effortPin' | 'modelSetting' | 'builderChecks'>
    > &
    Placement & {
      readonly landing: TaskLanding;
      readonly proposalId: ProposalId | null;
      readonly goalId?: GoalId;
      /** Who gave the task its `rigor`; ignored when it has none. */
      readonly rigorSource?: RigorSource;
      /** The human column to park the task in; absent, it is planned. */
      readonly boardColumnId?: BoardColumnId | null;
      /** The task this one is filed to finish; absent for a task that follows none. */
      readonly followUpOfTaskId?: TaskId;
      /** The door it came in by when 10db filed it with nobody asked; absent for a task a person had a say in. */
      readonly filedBy?: TaskFiledBy | undefined;
    },
): TaskDto {
  const order = ctx.tx
    .select({ value: max(schema.tasks.boardOrder) })
    .from(schema.tasks)
    .where(eq(schema.tasks.projectId, projectId))
    .get();
  const row = {
    id: mintId('Task'),
    projectId,
    title: config.title,
    why: config.why ?? '',
    description: config.description,
    acceptanceCriteria: config.acceptanceCriteria,
    areas: config.areas,
    rigor: config.rigor ?? null,
    rigorSource: config.rigor == null ? null : (config.rigorSource ?? RigorSource.Builder),
    kinds: config.kinds ?? [],
    effortPin: config.effortPin ?? null,
    builderChecks: config.builderChecks ?? false,
    modelSetting: config.modelSetting ?? null,
    proposalId: config.proposalId,
    ...landingColumns(config.landing),
    status: TaskStatus.Open,
    boardOrder: (order?.value ?? 0) + 1,
    boardColumnId: config.boardColumnId ?? null,
    workspaceMode: config.workspaceMode,
    placementReason: config.reason,
    goalId: config.goalId ?? null,
    externalKind: config.external?.kind ?? null,
    externalId: config.external?.id ?? null,
    externalIssueId: config.external?.issueId ?? null,
    externalUrl: config.external?.url ?? null,
    followUpOfTaskId: config.followUpOfTaskId ?? null,
    createdAt: ctx.now,
    updatedAt: ctx.now,
  };
  ctx.tx.insert(schema.tasks).values(row).run();
  for (const dependsOnId of config.dependsOn)
    ctx.tx.insert(schema.taskDeps).values({ taskId: row.id, dependsOnId }).run();
  ctx.emit({
    type: EventType.TaskCreated,
    entityType: 'task',
    entityId: row.id,
    data: {
      projectId,
      proposalId: config.proposalId,
      ...(config.filedBy === undefined ? {} : { filedBy: config.filedBy }),
    },
  });
  return getTask(ctx.tx, row.id);
}

export function setTaskStatus(ctx: WriteContext, id: TaskId, status: TaskStatus): void {
  const result = ctx.tx
    .update(schema.tasks)
    // Work to do again is no longer done by the pull request that had done it.
    .set({ status, updatedAt: ctx.now, ...(status === TaskStatus.Open ? { doneByPr: null } : {}) })
    .where(eq(schema.tasks.id, id))
    .run();
  if (result.changes === 0) throw new NotFoundError('task', id);
  ctx.emit({ type: EventType.TaskChanged, entityType: 'task', entityId: id, data: { status } });
}

/**
 * Whether every dependency is done: finished, or an open task whose failed run shipped with its work
 * (its batch did not leave it out) and whose pull request has merged. A finished task whose work is in a separate copy that has not landed,
 * or under pull-request delivery in a batch whose pull request has not merged, is not done, unless the
 * dependent's own latest run is in that same batch: the dependency's work is already on its branch and
 * the batch lands them together.
 */
export function dependenciesDone(db: DbReader, taskId: TaskId): boolean {
  return dependencyWaits(db, taskId).length === 0;
}

/**
 * Why a dependency can't finish by itself: its latest run `failed`; the task or that run was `cancelled`;
 * or it finished but its work will not reach the base (`unmerged`): its pull request closed without
 * merging, or its batch was abandoned.
 */
export type PrerequisiteEnd = 'failed' | 'cancelled' | 'unmerged';

/** The step of a wait cycle that can be taken out: `taskId`, whose run is `runId`, depends on `dependsOnId`. */
export interface WaitCycle {
  readonly taskId: TaskId;
  readonly taskTitle: string;
  readonly dependsOnId: TaskId;
  readonly dependsOnTitle: string;
  readonly runId: WorkstreamId;
}

/** A dependency that is not done yet, and why: the shape `dependencyWaits` answers. */
export interface DependencyWait {
  readonly taskId: TaskId;
  readonly title: string;
  /** Finished, with its work in a separate copy that has not landed. */
  readonly landing: boolean;
  /** The copy's batch it waits to land, when `landing`. */
  readonly landingBatchId: BatchId | null;
  /**
   * Finished in a batch that is not a separate copy, with its work not on the base yet: `ship` while the
   * batch has not shipped, `merge` while its pull request is open (or not read yet).
   */
  readonly merge: 'ship' | 'merge' | null;
  /**
   * The batch it waits to ship or land can't until this task is done, so the wait never ends by itself:
   * `cycle` is set.
   */
  readonly waitsForThis: boolean;
  /**
   * The way back from that batch to this task (`batchCycle`). Set on one queued task of each knot of
   * tasks that wait for each other, so the knot is reported once.
   */
  readonly cycle: WaitCycle | null;
  /** The dependency can't finish by itself, and why (`PrerequisiteEnd`). */
  readonly ended: PrerequisiteEnd | null;
  /** Its latest run, when that run failed. */
  readonly failedRunId: WorkstreamId | null;
  /** The live card of its latest run when that run ended holding only its branch: the wait is on the answer. */
  readonly heldOn: InboxItemId | null;
  /** That held run and the title of its card, when `heldOn`. */
  readonly heldRunId: WorkstreamId | null;
  readonly heldTitle: string | null;
}

/** Why an unfinished dependency can't finish by itself, from its status and its latest run's state. */
function endedUnfinished(
  status: TaskStatus,
  runState: WorkstreamState | undefined,
): 'cancelled' | 'failed' | null {
  if (status === TaskStatus.Cancelled || runState === WorkstreamState.Cancelled) return 'cancelled';
  return runState === WorkstreamState.Failed ? 'failed' : null;
}

/** Each dependency of the task that is not done (`dependenciesDone`), with what it waits for. */
export function dependencyWaits(db: DbReader, taskId: TaskId): DependencyWait[] {
  const deps = db
    .select({ id: schema.tasks.id, status: schema.tasks.status, title: schema.tasks.title })
    .from(schema.taskDeps)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.taskDeps.dependsOnId))
    .where(eq(schema.taskDeps.taskId, taskId))
    .all();
  if (deps.length === 0) return [];
  const ownBatchId = latestRun(db, taskId)?.batchId ?? null;
  const behind = (batchId: BatchId) => {
    const cycle = batchCycle(db, batchId, taskId);
    return { cycle, waitsForThis: cycle !== null };
  };
  return deps.flatMap(({ id, status, title }): DependencyWait[] => {
    const base = {
      taskId: id,
      title,
      landing: false,
      landingBatchId: null,
      merge: null,
      waitsForThis: false,
      cycle: null,
      failedRunId: null,
      heldOn: null,
      heldRunId: null,
      heldTitle: null,
    };
    if (status === TaskStatus.Done) {
      const left = doneWorkLeft(db, id, ownBatchId);
      switch (left.kind) {
        case 'landed':
          return [];
        case 'landing':
          return [
            {
              ...base,
              ...behind(left.batchId),
              landing: true,
              landingBatchId: left.batchId,
              ended: null,
            },
          ];
        case 'ship':
          return [{ ...base, ...behind(left.batchId), merge: 'ship', ended: null }];
        case 'merge':
          return [{ ...base, merge: 'merge', ended: null }];
        case 'unmerged':
          return [{ ...base, ended: 'unmerged' }];
      }
    }
    if (mergedDespiteFailure(db, id)) return [];
    const latest = latestRun(db, id);
    const ended = endedUnfinished(status, latest?.state);
    if (ended !== null)
      return [{ ...base, ended, failedRunId: ended === 'failed' ? (latest?.id ?? null) : null }];
    const card = latest === undefined ? null : liveHeldCard(db, latest);
    if (latest !== undefined && card !== null)
      return [
        { ...base, ended: null, heldOn: card.id, heldRunId: latest.id, heldTitle: card.title },
      ];
    return [{ ...base, ended: null }];
  });
}

/** A task another directly depends on, as its record names it: never its description or thread. */
export interface DirectPrerequisite {
  readonly id: TaskId;
  readonly title: string;
  readonly status: TaskStatus;
  /** Its latest run is in the batch asked about. Says nothing of what that batch's branch holds. */
  readonly sameBatch: boolean;
}

/**
 * The first `limit` tasks of its own project that a task directly depends on, unfinished ones first,
 * and how many there are in all. `batchId` is the dependent run's batch.
 */
export function directPrerequisites(
  db: DbReader,
  of: {
    readonly projectId: ProjectId;
    readonly taskId: TaskId;
    readonly batchId: BatchId | null;
  },
  limit: number,
): { readonly tasks: DirectPrerequisite[]; readonly total: number } {
  const direct = and(
    eq(schema.taskDeps.taskId, of.taskId),
    eq(schema.tasks.projectId, of.projectId),
  );
  const rows = db
    .select({ id: schema.tasks.id, title: schema.tasks.title, status: schema.tasks.status })
    .from(schema.taskDeps)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.taskDeps.dependsOnId))
    .where(direct)
    .orderBy(sql`${schema.tasks.status} = ${TaskStatus.Done}`, asc(schema.tasks.id))
    .limit(limit)
    .all();
  const counted = db
    .select({ total: count() })
    .from(schema.taskDeps)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.taskDeps.dependsOnId))
    .where(direct)
    .get();
  return {
    tasks: rows.map((row) => ({
      ...row,
      sameBatch: of.batchId !== null && latestRun(db, row.id)?.batchId === of.batchId,
    })),
    total: counted?.total ?? 0,
  };
}

/** What stands between a finished dependency's work and the base its dependent starts from. */
type DoneWorkLeft =
  | { readonly kind: 'landed' }
  /** A separate copy that has not landed on the local base. */
  | { readonly kind: 'landing'; readonly batchId: BatchId }
  /** A batch that has not shipped. */
  | { readonly kind: 'ship'; readonly batchId: BatchId }
  /** A pull request that has not merged yet, or whose state has not been read. */
  | { readonly kind: 'merge' }
  /** A pull request closed without merging, or a batch abandoned: the work reaches the base only if the builder acts. */
  | { readonly kind: 'unmerged' };

/** What `doneWorkLeftOf` reads of a finished task's latest run. */
interface DoneRunFacts {
  readonly batchId: BatchId | null;
  readonly batchState: BatchState | null;
  readonly prUrl: string | null;
  readonly prState: PullRequestState | null;
  /** The batch's local copy journal row, when the batch is a separate copy. */
  readonly copy: BatchId | null;
  /** The task's own `done_by_pr`. */
  readonly doneByPr: string | null;
}

/**
 * Where a finished task's latest run left its work, read from its batch alone. A batch that is the
 * dependent's own (`dependentBatchId`) leaves nothing to wait for: the dependency's work is already on
 * its branch and the batch lands them together. A separate copy lands when it ships. Any other batch's
 * work is on the base once it shipped with no pull request (it landed locally, as a pass's batch does at
 * its close) or its pull request merged; a batch closed with no commits beyond the base left nothing
 * out. A run with no batch worked on the base itself.
 */
function doneWorkLeftOf(
  run: DoneRunFacts | undefined,
  dependentBatchId: BatchId | null,
): DoneWorkLeft {
  if (run?.batchId == null || run.batchId === dependentBatchId || run.batchState === null)
    return { kind: 'landed' };
  // Done by a pull request that merged: the work is on the base, whatever the task's own batch holds.
  if (run.doneByPr !== null) return { kind: 'landed' };
  if (run.copy !== null)
    return run.batchState === BatchState.Shipped
      ? { kind: 'landed' }
      : { kind: 'landing', batchId: run.batchId };
  switch (run.batchState) {
    case BatchState.Closed:
      return { kind: 'landed' };
    case BatchState.Abandoned:
      return { kind: 'unmerged' };
    case BatchState.Shipped:
      if (run.prUrl === null || run.prState === PullRequestState.Merged) return { kind: 'landed' };
      return run.prState === PullRequestState.Closed ? { kind: 'unmerged' } : { kind: 'merge' };
    case BatchState.Cutting:
    case BatchState.Open:
    case BatchState.Shipping:
    case BatchState.Failed:
      return { kind: 'ship', batchId: run.batchId };
  }
}

function doneWorkLeft(
  db: DbReader,
  taskId: TaskId,
  dependentBatchId: BatchId | null,
): DoneWorkLeft {
  const latest = db
    .select({
      batchId: schema.workstreams.batchId,
      batchState: schema.batches.state,
      prUrl: schema.batches.prUrl,
      prState: schema.batches.prState,
      copy: schema.localCopies.batchId,
      doneByPr: schema.tasks.doneByPr,
    })
    .from(schema.workstreams)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.workstreams.taskId))
    .leftJoin(schema.batches, batchOfRun)
    .leftJoin(schema.localCopies, eq(schema.localCopies.batchId, schema.workstreams.batchId))
    .where(eq(schema.workstreams.taskId, taskId))
    .orderBy(desc(schema.workstreams.createdAt), desc(schema.workstreams.id))
    .limit(1)
    .get();
  return doneWorkLeftOf(latest, dependentBatchId);
}

/** One task waiting for another to finish, in the graph `batchCycle` walks. */
interface WaitStep {
  readonly to: TaskId;
  /** The dependency of the waiting task that makes it wait for `to`. */
  readonly dependsOnId: TaskId;
  /** `to` is an unfinished member of the batch that holds that dependency's finished work. */
  readonly throughBatch: boolean;
}

/**
 * The run states that stay put while a dependency is not done. A run in any other state is moving, or
 * over, and what its task depends on holds nothing up.
 */
const STANDS_ON_DEPENDENCIES: ReadonlySet<WorkstreamState> = new Set([
  WorkstreamState.Queued,
  WorkstreamState.Held,
  WorkstreamState.PausedLimit,
]);

/** The tasks whose latest run in the batch is not over, in task id order. */
function unfinishedMembers(db: DbReader, batchId: BatchId): TaskId[] {
  const members = new Map<TaskId, WorkstreamState>();
  for (const run of db
    .select({ taskId: schema.workstreams.taskId, state: schema.workstreams.state })
    .from(schema.workstreams)
    .where(eq(schema.workstreams.batchId, batchId))
    .orderBy(asc(schema.workstreams.createdAt), asc(schema.workstreams.id))
    .all())
    members.set(run.taskId, run.state);
  return [...members]
    .filter(([, state]) => !isTerminal(state))
    .map(([id]) => id)
    .sort();
}

/**
 * What the task waits for before it can finish: each open dependency, and for a finished one whose work
 * still sits in a batch that has not shipped or landed, the members that batch waits for.
 */
function waitSteps(db: DbReader, taskId: TaskId): WaitStep[] {
  const task = db
    .select({ status: schema.tasks.status })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, taskId))
    .get();
  if (task?.status !== TaskStatus.Open) return [];
  const run = latestRun(db, taskId);
  if (run !== undefined && !STANDS_ON_DEPENDENCIES.has(run.state)) return [];
  return db
    .select({ id: schema.tasks.id, status: schema.tasks.status })
    .from(schema.taskDeps)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.taskDeps.dependsOnId))
    .where(eq(schema.taskDeps.taskId, taskId))
    .orderBy(asc(schema.tasks.id))
    .all()
    .flatMap(({ id, status }): WaitStep[] => {
      if (status === TaskStatus.Open) return [{ to: id, dependsOnId: id, throughBatch: false }];
      if (status !== TaskStatus.Done) return [];
      const left = doneWorkLeft(db, id, run?.batchId ?? null);
      if (left.kind !== 'ship' && left.kind !== 'landing') return [];
      return unfinishedMembers(db, left.batchId).map((to) => ({
        to,
        dependsOnId: id,
        throughBatch: true,
      }));
    });
}

/**
 * The way back to a queued task from a batch it waits to ship or land. A batch does so only once every
 * member has settled, so when one of its unfinished members waits for the task, directly or through
 * other tasks and batches, the task waits for itself. The answer is the member nearest the task and the
 * dependency of it that leads there. Null when there is no way back, and also when another queued task
 * of the same knot (the tasks that wait for each other) has the lower id and waits through a batch: that
 * one answers for the knot.
 */
function batchCycle(db: DbReader, batchId: BatchId, taskId: TaskId): WaitCycle | null {
  if (latestRun(db, taskId)?.state !== WorkstreamState.Queued) return null;
  const members = unfinishedMembers(db, batchId);
  if (members.length === 0) return null;

  const steps = new Map<TaskId, WaitStep[]>();
  const found = [taskId];
  for (let id = found.pop(); id !== undefined; id = found.pop()) {
    if (steps.has(id)) continue;
    const next = waitSteps(db, id);
    steps.set(id, next);
    found.push(...next.map((step) => step.to));
  }

  // How many steps each task is from `taskId`. Those with a number are its knot: all were reached from it.
  const distance = new Map<TaskId, number>([[taskId, 0]]);
  for (let reached = 1, grew = true; grew; reached++) {
    grew = false;
    for (const [id, next] of steps)
      if (!distance.has(id) && next.some((step) => distance.get(step.to) === reached - 1)) {
        distance.set(id, reached);
        grew = true;
      }
  }

  const [nearest] = members
    .flatMap((id) => {
      const away = distance.get(id);
      return away === undefined ? [] : [{ id, away }];
    })
    .sort((a, b) => a.away - b.away);
  if (nearest === undefined) return null;
  const answersEarlier = [...distance.keys()].some(
    (id) =>
      id < taskId &&
      latestRun(db, id)?.state === WorkstreamState.Queued &&
      steps.get(id)?.some((step) => step.throughBatch && distance.has(step.to)),
  );
  if (answersEarlier) return null;

  const step = steps.get(nearest.id)?.find((s) => distance.get(s.to) === nearest.away - 1);
  const run = latestRun(db, nearest.id);
  if (step === undefined || run === undefined) return null;
  return {
    taskId: nearest.id,
    taskTitle: titleOf(db, nearest.id),
    dependsOnId: step.dependsOnId,
    dependsOnTitle: titleOf(db, step.dependsOnId),
    runId: run.id,
  };
}

/** The title alone: `getTask` reads the task's dependency waits, which would walk the graph again. */
function titleOf(db: DbReader, taskId: TaskId): string {
  const row = db
    .select({ title: schema.tasks.title })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, taskId))
    .get();
  if (row === undefined) throw new NotFoundError('task', taskId);
  return row.title;
}

/**
 * Whether the task's latest run failed but shipped with its work, and its pull request has merged.
 * A run its batch left out did not ship its work, so a merge says nothing of it.
 */
export function mergedDespiteFailure(db: DbReader, taskId: TaskId): boolean {
  const latest = latestRun(db, taskId);
  return (
    latest?.state === WorkstreamState.Failed &&
    !leftOutOfPullRequest(latest) &&
    latest.batchState === BatchState.Shipped &&
    latest.prState === PullRequestState.Merged
  );
}

/** Whether the pass a task names still holds it as a page (`passHoldsTasks`). */
function passHolds(db: DbReader, passId: PassId | null): boolean {
  if (passId === null) return false;
  const pass = db
    .select({ state: schema.passes.state })
    .from(schema.passes)
    .where(eq(schema.passes.id, passId))
    .get();
  return pass !== undefined && passHoldsTasks(pass.state);
}

/** What a task's effective rigor reads besides the task: the kinds and its project's default. */
export interface RigorInputs {
  readonly kinds: readonly KindDto[];
  readonly projectDefault: Rigor;
}

export function rigorInputs(db: DbReader, projectId: ProjectId): RigorInputs {
  const row = db
    .select({ defaultRigor: schema.projects.defaultRigor })
    .from(schema.projects)
    .where(eq(schema.projects.id, projectId))
    .get();
  return { kinds: listKinds(db), projectDefault: row?.defaultRigor ?? Rigor.Standard };
}

/** A task's latest run with the state of its batch and that batch's pull request. */
interface LatestRunFacts {
  readonly id: WorkstreamId;
  readonly state: WorkstreamState;
  /** The key of the run's notice; read here so no query asks for the notice's text. */
  readonly noticeKey: string | null;
  readonly batchState: BatchState | null;
  readonly prUrl: string | null;
  readonly prState: PullRequestState | null;
  readonly ciStopped: CiStopped | null;
  readonly nextAction: NextAction;
  readonly pausedUntil: string | null;
  readonly failureKind: WorkstreamFailure | null;
  readonly batchFailure: BatchFailure | null;
  readonly batchBranch: string | null;
  readonly batchWorktree: string | null;
  readonly batchPassId: PassId | null;
  /** How the task's project delivers now, not when the run was made. */
  readonly delivery: Delivery;
}

const ciRootBatches = alias(schema.batches, 'ci_root_batches');

/**
 * A shipped repair uses its root's current stop only while both rows describe the same project's
 * pull request. The repair keeps every other batch fact of its own.
 */
const effectiveCiStopped = sql<CiStopped | null>`CASE
  WHEN ${ciRootBatches.id} IS NULL THEN ${schema.batches.ciStopped}
  ELSE ${ciRootBatches.ciStopped}
END`;

const ciRootJoin = and(
  eq(ciRootBatches.id, schema.batches.ciFixOf),
  eq(ciRootBatches.projectId, schema.batches.projectId),
  eq(ciRootBatches.prUrl, schema.batches.prUrl),
  eq(schema.batches.state, BatchState.Shipped),
);

/** What a task's DTO reads besides its own row: its dependencies, its latest run and its pass. */
interface TaskFacts {
  readonly dependsOn: readonly TaskId[];
  /** The dependencies that are not done. */
  readonly unmet: readonly UnmetDependency[];
  readonly latest: LatestRunFacts | undefined;
  readonly inPass: boolean;
  /** Why the latest run was held; null when it is not held or no reason was recorded. */
  readonly holdReason: string | null;
  /** The title of the live card a run held on its branch waits on. */
  readonly heldTitle: string | null;
  readonly criterionMarks: readonly CriterionMark[];
}

/** The key of a run's notice, without the notice itself. */
const noticeKey = sql<string | null>`json_extract(${schema.workstreams.notice}, '$.key')`;

const latestRunColumns = {
  id: schema.workstreams.id,
  state: schema.workstreams.state,
  noticeKey,
  batchState: schema.batches.state,
  prUrl: schema.batches.prUrl,
  prState: schema.batches.prState,
  ciStopped: effectiveCiStopped,
  nextAction: schema.workstreams.nextAction,
  pausedUntil: schema.workstreams.pausedUntil,
  failureKind: schema.workstreams.failureKind,
  batchFailure: schema.batches.failure,
  batchBranch: schema.batches.branch,
  batchWorktree: schema.batches.worktreePath,
  batchPassId: schema.batches.passId,
  delivery: schema.projects.delivery,
  doneByPr: schema.tasks.doneByPr,
};

/** The reason each held run was last held with, read from its state changes in one query. */
function holdReasons(
  db: DbReader,
  runs: readonly (LatestRunFacts | undefined)[],
): Map<string, string> {
  const held = runs.flatMap((run) => (run?.state === WorkstreamState.Held ? [run.id] : []));
  if (held.length === 0) return new Map();
  const changes = db
    .select({
      id: schema.events.entityId,
      reason: sql<string | null>`json_extract(${schema.events.data}, '$.reason')`,
    })
    .from(schema.events)
    .where(
      and(
        eq(schema.events.entityType, 'workstream'),
        inArray(schema.events.entityId, held),
        eq(schema.events.type, EventType.WorkstreamChanged),
        sql`json_extract(${schema.events.data}, '$.to') = ${WorkstreamState.Held}`,
        // A notice on a held run emits HELD to HELD; only a real move into HELD carries the reason.
        sql`json_extract(${schema.events.data}, '$.from') IS NOT ${WorkstreamState.Held}`,
      ),
    )
    .orderBy(asc(schema.events.seq))
    .all();
  // A later hold overrides an earlier one.
  return new Map(changes.flatMap((c) => (c.reason === null ? [] : [[c.id, c.reason]])));
}

/** The facts of one task, read with a few queries of its own. */
function taskFacts(db: DbReader, row: typeof schema.tasks.$inferSelect): TaskFacts {
  const deps = db
    .select({ id: schema.taskDeps.dependsOnId })
    .from(schema.taskDeps)
    .where(eq(schema.taskDeps.taskId, row.id))
    .all();
  const latest = db
    .select(latestRunColumns)
    .from(schema.workstreams)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.workstreams.taskId))
    .innerJoin(schema.projects, eq(schema.projects.id, schema.tasks.projectId))
    .leftJoin(schema.batches, batchOfRun)
    .leftJoin(ciRootBatches, ciRootJoin)
    .where(eq(schema.workstreams.taskId, row.id))
    .orderBy(desc(schema.workstreams.createdAt), desc(schema.workstreams.id))
    .limit(1)
    .get();
  return {
    dependsOn: deps.map((d) => d.id),
    unmet: dependencyWaits(db, row.id).map((wait) => ({
      taskId: wait.taskId,
      title: wait.title,
      hold:
        wait.ended ??
        (wait.landing || wait.merge !== null ? DependencyHold.Unlanded : DependencyHold.Unfinished),
    })),
    latest,
    inPass: passHolds(db, row.passId),
    holdReason: (latest && holdReasons(db, [latest]).get(latest.id)) ?? null,
    heldTitle: (latest && liveHeldCard(db, latest)?.title) ?? null,
    criterionMarks: criterionMarksOf(db, row.id),
  };
}

function toTaskDto(
  row: typeof schema.tasks.$inferSelect,
  inputs: RigorInputs,
  { dependsOn, unmet, latest, inPass, holdReason, heldTitle, criterionMarks }: TaskFacts,
): TaskDto {
  const boardStatus = deriveBoardStatus({
    taskStatus: row.status,
    depsDone: unmet.length === 0,
    workstreamState: latest?.state ?? null,
    batchState: latest?.batchState ?? null,
    pullRequest: latest
      ? { url: latest.prUrl, state: latest.prState, ciStopped: latest.ciStopped }
      : null,
    inPass,
    leftOut: latest !== undefined && leftOutOfPullRequest(latest),
    doneElsewhere: row.doneByPr !== null,
  });
  // Every Blocked task has a run: it is that run, or its batch, that blocks it.
  const blocked =
    boardStatus === BoardStatus.Blocked && latest
      ? blockedReason({
          taskStatus: row.status,
          parked: row.boardColumnId !== null,
          workspaceMode: row.workspaceMode,
          delivery: latest.delivery,
          run: { ...latest, holdReason, heldTitle },
          batch:
            latest.batchState === null
              ? null
              : {
                  state: latest.batchState,
                  failure: latest.batchFailure,
                  branch: latest.batchBranch,
                  worktreePath: latest.batchWorktree,
                  passId: latest.batchPassId,
                  prUrl: latest.prUrl,
                  prState: latest.prState,
                  ciStopped: latest.ciStopped,
                },
        })
      : undefined;
  const rigorInput = {
    rigor: row.rigor,
    projectDefault: inputs.projectDefault,
    taskKinds: row.kinds,
    kinds: inputs.kinds,
  };
  const explained = explainEffectiveRigor({
    ...rigorInput,
    rigorSource: row.rigorSource,
    rigorReason: row.rigorReason,
  });
  return {
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    ...(row.shortTitle?.of === row.title ? { shortTitle: row.shortTitle.name } : {}),
    why: row.why,
    description: row.description,
    acceptanceCriteria: row.acceptanceCriteria,
    ...(owesCriteria(row) ? { criteriaOwed: true as const } : {}),
    criterionMarks: [...criterionMarks],
    areas: row.areas,
    rigor: row.rigor,
    effectiveRigor: effectiveRigor(rigorInput),
    rigorSource: row.rigor === null ? null : (row.rigorSource ?? RigorSource.Builder),
    effectiveRigorSource: explained.source,
    effectiveRigorReason: explained.reason,
    kindsOff: row.kindsOff,
    sizedByRules: row.sizingCalls.rigor === null && Object.keys(row.sizingCalls.kinds).length === 0,
    kinds: row.kinds,
    effortPin: row.effortPin,
    builderChecks: row.builderChecks,
    landing: landingOf(row),
    workspaceMode: row.workspaceMode,
    placementReason: row.placementReason,
    status: row.status,
    ...(row.doneByPr === null ? {} : { doneByPr: row.doneByPr }),
    ...(row.maybeDoneBy === null || row.status !== TaskStatus.Open
      ? {}
      : { maybeDoneBy: row.maybeDoneBy }),
    boardOrder: row.boardOrder,
    boardColumnId: row.boardColumnId,
    dependsOn: [...dependsOn],
    ...(row.status === TaskStatus.Open && unmet.length > 0
      ? { unmetDependencies: [...unmet].sort((a, b) => a.taskId.localeCompare(b.taskId)) }
      : {}),
    boardStatus,
    ...(blocked === undefined ? {} : { blocked }),
    workstreamId: latest?.id ?? null,
    goalId: row.goalId,
    landingGroupId: row.landingGroupId,
    passId: row.passId,
    keptWork: row.keptWorkSha !== null,
    modelSetting: row.modelSetting,
    external:
      row.externalKind === null ||
      row.externalId === null ||
      row.externalIssueId === null ||
      row.externalUrl === null
        ? null
        : {
            kind: row.externalKind,
            id: row.externalId,
            issueId: row.externalIssueId,
            url: row.externalUrl,
          },
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function readTask(
  db: DbReader,
  row: typeof schema.tasks.$inferSelect,
  inputs: RigorInputs = rigorInputs(db, row.projectId),
): TaskDto {
  return toTaskDto(row, inputs, taskFacts(db, row));
}

export function getTask(db: DbReader, id: TaskId): TaskDto {
  const row = db.select().from(schema.tasks).where(eq(schema.tasks.id, id)).get();
  if (!row) throw new NotFoundError('task', id);
  return readTask(db, row);
}

/**
 * The tasks with these ids, in that order, reading the kinds and each project's default once for the whole
 * list rather than once per task.
 */
export function getTasks(db: DbReader, ids: readonly TaskId[]): TaskDto[] {
  const inputs = new Map<ProjectId, RigorInputs>();
  return ids.map((id) => {
    const row = db.select().from(schema.tasks).where(eq(schema.tasks.id, id)).get();
    if (!row) throw new NotFoundError('task', id);
    const known = inputs.get(row.projectId) ?? rigorInputs(db, row.projectId);
    inputs.set(row.projectId, known);
    return readTask(db, row, known);
  });
}

/**
 * The titles of a project's tasks that are not done or removed, newest first, and how many there are in all: what
 * a Radar run is told is on the builder's Board, without building each task's whole DTO.
 */
export function listOpenTaskTitles(
  db: DbReader,
  projectId: ProjectId,
  limit: number,
): { readonly titles: string[]; readonly total: number } {
  const open = and(
    eq(schema.tasks.projectId, projectId),
    eq(schema.tasks.status, TaskStatus.Open),
    isNull(schema.tasks.copySetupPassId),
    isNull(schema.tasks.onboardingProjectId),
  );
  const titles = db
    .select({ title: schema.tasks.title })
    .from(schema.tasks)
    .where(open)
    .orderBy(desc(schema.tasks.createdAt), desc(schema.tasks.id))
    .limit(limit)
    .all()
    .map((row) => row.title);
  const total = db.select({ n: count() }).from(schema.tasks).where(open).get()?.n ?? 0;
  return { titles, total };
}

/** The titles of the project's finished tasks, the most lately changed first. */
export function listDoneTaskTitles(db: DbReader, projectId: ProjectId, limit: number): string[] {
  return db
    .select({ title: schema.tasks.title })
    .from(schema.tasks)
    .where(and(eq(schema.tasks.projectId, projectId), eq(schema.tasks.status, TaskStatus.Done)))
    .orderBy(desc(schema.tasks.updatedAt), desc(schema.tasks.id))
    .limit(limit)
    .all()
    .map((row) => row.title);
}

/**
 * The project's tasks in board order. A removed (cancelled) task keeps its row but is not listed, nor is a pass copy's setup task or an onboarding repair's.
 * However many tasks there are, it reads in the same few queries: the tasks, the project and kinds, the
 * dependency edges, every task's latest run with its batch, and the project's passes.
 */
const listedTask = and(
  ne(schema.tasks.status, TaskStatus.Cancelled),
  isNull(schema.tasks.copySetupPassId),
  isNull(schema.tasks.onboardingProjectId),
);

const isOpenTask = eq(schema.tasks.status, TaskStatus.Open);

/** The visible tasks that hold their own complete Linear link, in Board order. */
export function listOwnLinearTaskIds(db: DbReader, projectId: ProjectId): TaskId[] {
  return db
    .select({ id: schema.tasks.id })
    .from(schema.tasks)
    .where(
      and(
        eq(schema.tasks.projectId, projectId),
        listedTask,
        eq(schema.tasks.externalKind, ExternalKind.Linear),
        isNotNull(schema.tasks.externalId),
        isNotNull(schema.tasks.externalIssueId),
        isNotNull(schema.tasks.externalUrl),
      ),
    )
    .orderBy(asc(schema.tasks.boardOrder), asc(schema.tasks.id))
    .all()
    .map((row) => row.id);
}

export function listTasks(db: DbReader, projectId: ProjectId): TaskDto[] {
  const inputs = rigorInputs(db, projectId);
  const rows = listedTaskRows(db, projectId);
  const facts = projectTaskFacts(db, projectId);
  return rows.map((row) => toTaskDto(row, inputs, facts.of(row)));
}

/**
 * The project's open tasks as `listTasks` builds them, in board order, without reading its finished ones: a
 * project's done tasks only grow, and what picks work (`proposeCandidates`) reads none of them.
 */
export function listOpenTasks(db: DbReader, projectId: ProjectId): TaskDto[] {
  const inputs = rigorInputs(db, projectId);
  const rows = listedTaskRows(db, projectId, isOpenTask);
  if (rows.length === 0) return [];
  const facts = projectTaskFacts(db, projectId, isOpenTask);
  return rows.map((row) => toTaskDto(row, inputs, facts.of(row)));
}

function listedTaskRows(db: DbReader, projectId: ProjectId, only?: SQL) {
  return db
    .select()
    .from(schema.tasks)
    .where(and(eq(schema.tasks.projectId, projectId), listedTask, only))
    .orderBy(asc(schema.tasks.boardOrder), asc(schema.tasks.id))
    .all();
}

function countListedTasks(db: DbReader, where: SQL): number {
  const row = db.select({ n: count() }).from(schema.tasks).where(and(listedTask, where)).get();
  return row?.n ?? 0;
}

/** How many tasks are in a column the builder added. */
export function countTasksInColumn(db: DbReader, id: BoardColumnId): number {
  return countListedTasks(db, eq(schema.tasks.boardColumnId, id));
}

/** How many tasks of any project name the kind, by its key. */
export function countTasksOfKind(db: DbReader, key: string): number {
  return countListedTasks(
    db,
    sql`EXISTS (SELECT 1 FROM json_each(${schema.tasks.kinds}) WHERE json_extract(value, '$.key') = ${key})`,
  );
}

/**
 * `taskFacts` for every task of a project at once. A dependency is read whatever its status, since a
 * removed task still holds up the one that waits on it.
 */
function projectTaskFacts(db: DbReader, projectId: ProjectId, only?: SQL) {
  const dependsOnOf = projectDependencies(db, projectId, only);
  const latestOf = projectLatestRuns(db, projectId, only);

  const passStates = new Map(
    db
      .select({ id: schema.passes.id, state: schema.passes.state })
      .from(schema.passes)
      .where(eq(schema.passes.projectId, projectId))
      .all()
      .map((pass) => [pass.id, pass.state]),
  );
  const taskOf = new Map(
    db
      .select({ id: schema.tasks.id, status: schema.tasks.status, title: schema.tasks.title })
      .from(schema.tasks)
      .where(
        only === undefined
          ? eq(schema.tasks.projectId, projectId)
          : inArray(schema.tasks.id, withDependencies(db, projectId, only)),
      )
      .all()
      .map((task) => [task.id, task]),
  );
  const heldWith = holdReasons(db, [...latestOf.values()]);
  const marksOf = criterionMarksOfProject(db, projectId, only);

  /** `dependencyWaits` for one dependency, from the rows already read: empty once it is done. */
  const unmetBy = (dependencyId: TaskId, dependentBatch: BatchId | null): UnmetDependency[] => {
    const task = taskOf.get(dependencyId);
    if (task === undefined) return [];
    const latest = latestOf.get(dependencyId);
    const wait = (hold: DependencyHold) => [{ taskId: dependencyId, title: task.title, hold }];
    if (task.status === TaskStatus.Done) {
      const { kind } = doneWorkLeftOf(latest, dependentBatch);
      if (kind === 'landed') return [];
      return wait(kind === 'unmerged' ? DependencyHold.Unmerged : DependencyHold.Unlanded);
    }
    const mergedAnyway =
      latest?.state === WorkstreamState.Failed &&
      !leftOutOfPullRequest(latest) &&
      latest.batchState === BatchState.Shipped &&
      latest.prState === PullRequestState.Merged;
    if (mergedAnyway) return [];
    return wait(endedUnfinished(task.status, latest?.state) ?? DependencyHold.Unfinished);
  };

  const of = (row: typeof schema.tasks.$inferSelect): TaskFacts => {
    const dependsOn = dependsOnOf.get(row.id) ?? [];
    const latest = latestOf.get(row.id);
    const passState = row.passId === null ? undefined : passStates.get(row.passId);
    return {
      dependsOn,
      unmet: dependsOn.flatMap((id) => unmetBy(id, latest?.batchId ?? null)),
      latest,
      inPass: passState !== undefined && passHoldsTasks(passState),
      holdReason: (latest && heldWith.get(latest.id)) ?? null,
      heldTitle: (latest && liveHeldCard(db, latest)?.title) ?? null,
      criterionMarks: marksOf.get(row.id) ?? [],
    };
  };
  return { dependsOnOf, latestOf, of };
}

/** The tasks of the project, the removed ones too, as a subquery. */
function projectTaskIds(db: DbReader, projectId: ProjectId, only?: SQL) {
  return db
    .select({ id: schema.tasks.id })
    .from(schema.tasks)
    .where(and(eq(schema.tasks.projectId, projectId), only));
}

/** Those tasks and what they depend on, whatever its status: every task a fact of theirs is read from. */
function withDependencies(db: DbReader, projectId: ProjectId, only?: SQL) {
  const ids = projectTaskIds(db, projectId, only);
  if (only === undefined) return ids;
  return ids.union(
    db
      .select({ id: schema.taskDeps.dependsOnId })
      .from(schema.taskDeps)
      .where(inArray(schema.taskDeps.taskId, projectTaskIds(db, projectId, only))),
  );
}

/** What each task of the project waits on, read in one query. */
function projectDependencies(
  db: DbReader,
  projectId: ProjectId,
  only?: SQL,
): Map<TaskId, TaskId[]> {
  const edges = db
    .select({
      taskId: schema.taskDeps.taskId,
      dependsOnId: schema.taskDeps.dependsOnId,
    })
    .from(schema.taskDeps)
    .where(inArray(schema.taskDeps.taskId, projectTaskIds(db, projectId, only)))
    .orderBy(asc(schema.taskDeps.taskId), asc(schema.taskDeps.dependsOnId))
    .all();
  const dependsOnOf = new Map<TaskId, TaskId[]>();
  for (const edge of edges) {
    const list = dependsOnOf.get(edge.taskId) ?? [];
    list.push(edge.dependsOnId);
    dependsOnOf.set(edge.taskId, list);
  }
  return dependsOnOf;
}

/** The latest run of every task of the project, the removed ones too, as the newest by creation and id. */
function projectLatestRuns(db: DbReader, projectId: ProjectId, only?: SQL) {
  const newer = alias(schema.workstreams, 'newer_workstreams');
  const runs = db
    .select({
      ...latestRunColumns,
      taskId: schema.workstreams.taskId,
      batchId: schema.workstreams.batchId,
      copy: schema.localCopies.batchId,
    })
    .from(schema.workstreams)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.workstreams.taskId))
    .innerJoin(schema.projects, eq(schema.projects.id, schema.tasks.projectId))
    .leftJoin(schema.batches, batchOfRun)
    .leftJoin(ciRootBatches, ciRootJoin)
    .leftJoin(schema.localCopies, eq(schema.localCopies.batchId, schema.workstreams.batchId))
    .where(
      and(
        inArray(schema.workstreams.taskId, withDependencies(db, projectId, only)),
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
    .all();
  return new Map(runs.map((run) => [run.taskId, run]));
}

/** What a list's window reads of a task: whether it is settled, its goal, what it waits on and its age. */
export interface TaskWindowPlace {
  readonly id: TaskId;
  readonly goalId: GoalId | null;
  readonly dependsOn: readonly TaskId[];
  readonly updatedAt: string;
  /** Done and merged: the task list sends it as a settled row, and only the newest of those by default. */
  readonly settled: boolean;
}

function taskWindowPlace(
  row: Pick<typeof schema.tasks.$inferSelect, 'id' | 'status' | 'goalId' | 'updatedAt'>,
  dependsOn: readonly TaskId[],
  latest: ReturnType<typeof projectLatestRuns> extends Map<TaskId, infer Latest>
    ? Latest | undefined
    : never,
): TaskWindowPlace {
  // For a Done task the board status reads only its latest run's batch and pull request: whether its
  // dependencies are done and whether a pass holds it do not count.
  const settled =
    row.status === TaskStatus.Done &&
    deriveBoardStatus({
      taskStatus: row.status,
      depsDone: true,
      workstreamState: latest?.state ?? null,
      batchState: latest?.batchState ?? null,
      pullRequest: latest
        ? { url: latest.prUrl, state: latest.prState, ciStopped: latest.ciStopped }
        : null,
      doneElsewhere: latest !== undefined && latest.doneByPr !== null,
    }) === BoardStatus.Done;
  return {
    id: row.id,
    goalId: row.goalId,
    dependsOn,
    updatedAt: row.updatedAt,
    settled,
  };
}

/** One request's shared Board ranking facts and selective DTO hydration. */
export function readTaskWindow(
  db: DbReader,
  projectId: ProjectId,
): {
  readonly places: TaskWindowPlace[];
  readonly descriptions: readonly Pick<TaskDto, 'id' | 'description'>[];
  tasks(ids?: ReadonlySet<TaskId>): TaskDto[];
} {
  const inputs = rigorInputs(db, projectId);
  const rows = listedTaskRows(db, projectId);
  const facts = projectTaskFacts(db, projectId);
  return {
    places: rows.map((row) =>
      taskWindowPlace(row, facts.dependsOnOf.get(row.id) ?? [], facts.latestOf.get(row.id)),
    ),
    descriptions: rows.map((row) => ({ id: row.id, description: row.description })),
    tasks(ids) {
      return rows
        .filter((row) => ids === undefined || ids.has(row.id))
        .map((row) => toTaskDto(row, inputs, facts.of(row)));
    },
  };
}

/**
 * The project's listed tasks (not removed, in board order) as a list's window reads them, without building
 * each task's whole row: the tasks, their dependency edges and their latest runs with their batches, in three
 * queries however many tasks there are.
 */
export function listTaskWindowPlaces(db: DbReader, projectId: ProjectId): TaskWindowPlace[] {
  const rows = db
    .select({
      id: schema.tasks.id,
      status: schema.tasks.status,
      goalId: schema.tasks.goalId,
      updatedAt: schema.tasks.updatedAt,
    })
    .from(schema.tasks)
    .where(and(eq(schema.tasks.projectId, projectId), listedTask))
    .orderBy(asc(schema.tasks.boardOrder), asc(schema.tasks.id))
    .all();
  const dependsOnOf = projectDependencies(db, projectId);
  const latestOf = projectLatestRuns(db, projectId);
  return rows.map((row) =>
    taskWindowPlace(row, dependsOnOf.get(row.id) ?? [], latestOf.get(row.id)),
  );
}

/**
 * Removes a task that never started: it keeps its row, history and id, with status cancelled, and
 * drops out of the project's task list. A task with any workstream, finished or not, goes through
 * the workstream's own cancel; a task that open tasks wait on is refused. Removing a removed task
 * answers it again and emits nothing. A task with no workstream holds no claims (claims belong to
 * workstreams), so there is nothing to release.
 */
export function cancelTask(ctx: WriteContext, id: TaskId): TaskDto {
  return removeUnstarted(ctx, id, false, false, false).task;
}

/**
 * Remove from the Board, the builder's `remove_task` tool and a removal Plan converts: as `cancelTask`,
 * and also a task with
 * nothing left in it (`isSpentTask`), whose runs were all cancelled, as one an abandoned pass sent
 * back leaves. Every other refusal of `cancelTask` holds: an open task waiting on it, a batch being
 * cut, a task not open. A task whose runs all ended, one of them failed or finished and the latest
 * cancelled (`endedAndCancelled`), is marked done when a finished run's work merged or landed, and
 * otherwise retired as `closeTask` retires a failed one, keeping its runs and its batch's branch.
 * With `releaseDependents` the open tasks waiting on it are released as `closeTask` releases them,
 * instead of refusing; the answer then names them.
 */
export function removeTaskFromBoard(
  ctx: WriteContext,
  id: TaskId,
  opts: ReleaseOption = {},
): ClosedTask {
  const release = opts.releaseDependents === true;
  const task = getTask(ctx.tx, id);
  if (task.status === TaskStatus.Cancelled)
    return { task, released: release ? releaseDependents(ctx, id) : [] };
  switch (endedAndCancelled(ctx.tx, id)) {
    case EndedTask.Landed:
      // A parked card sits in its own column whatever its status.
      ctx.tx.update(schema.tasks).set({ boardColumnId: null }).where(eq(schema.tasks.id, id)).run();
      setTaskStatus(ctx, id, TaskStatus.Done);
      return { task: getTask(ctx.tx, id), released: [] };
    case EndedTask.Unshipped: {
      const released = settleDependents(ctx, task, 'remove', release);
      return { task: retireTask(ctx, id), released };
    }
    case null:
      break;
  }
  return removeUnstarted(ctx, id, false, isSpentTask(ctx.tx, id), release);
}

/**
 * The first of a task's runs that really began: it got past the queue, or it was cancelled after a
 * session. A run only queued, held or cancelled before any session has not begun. Pass every run, not
 * the latest, since a task can start again after a run that ended. This one rule is the goal digest's
 * reading of a goal as not started and Remove Draft Goal's refusal, so the offer and the refusal agree.
 */
export function startedRun<
  Run extends {
    readonly id: WorkstreamId;
    readonly state: WorkstreamState;
    readonly nextAction: NextAction;
  },
>(db: DbReader, runs: readonly Run[]): Run | undefined {
  const notBegun: readonly WorkstreamState[] = [
    WorkstreamState.Queued,
    WorkstreamState.Held,
    WorkstreamState.Cancelled,
  ];
  // A run that ended holding its branch ran: only a hold the builder set before it started never did.
  const begun = runs.find((run) => !notBegun.includes(run.state) || endedOnBranch(run));
  if (begun) return begun;
  const cancelled = runs.filter((run) => run.state === WorkstreamState.Cancelled);
  if (cancelled.length === 0) return undefined;
  const session = db
    .select({ workstreamId: schema.sessions.workstreamId })
    .from(schema.sessions)
    .where(
      inArray(
        schema.sessions.workstreamId,
        cancelled.map((run) => run.id),
      ),
    )
    .limit(1)
    .get();
  return cancelled.find((run) => run.id === session?.workstreamId);
}

/**
 * Removes a task of a draft goal that never started: as `removeUnstarted`, except that the rule is
 * `startedRun` over all the task's runs, so a run that began refuses it even behind a later run held
 * or cancelled while queued. A latest run still queued is refused as `cancelTask` refuses it.
 */
export function cancelNeverStartedTask(ctx: WriteContext, id: TaskId): TaskDto {
  const task = getTask(ctx.tx, id);
  if (task.status === TaskStatus.Cancelled) return task;
  const runs = ctx.tx
    .select({
      id: schema.workstreams.id,
      state: schema.workstreams.state,
      nextAction: schema.workstreams.nextAction,
    })
    .from(schema.workstreams)
    .where(eq(schema.workstreams.taskId, id))
    .all();
  const started = startedRun(ctx.tx, runs);
  if (started)
    throw new TaskStartedError(task.title, {
      id: started.id,
      live: !isTerminal(started.state),
    });
  return removeUnstarted(ctx, id, true, false, false).task;
}

/**
 * Removes a task from a refused start's Cancel task answer: as `cancelTask`, except that a latest run
 * cancelled before it ever had a session does not count as a start. A pull-request start inserts its
 * runs with the CUTTING batch, and a refused cut cancels them with it, so the task never ran. A task
 * started again after a run that failed is closed as `closeTask` does, and refused on the same terms.
 * A task started again after a run that finished (a reopened task) or was cancelled after a session
 * (cancelled in Factory) is refused before it gets a new run, so that terminal run is still its
 * latest: it is retired the same way, refused only while an open task waits on it.
 */
export function cancelRefusedStartTask(ctx: WriteContext, id: TaskId): TaskDto {
  const task = getTask(ctx.tx, id);
  const run = task.status === TaskStatus.Open ? latestRun(ctx.tx, id) : undefined;
  if (run?.state === WorkstreamState.Failed) return closeTask(ctx, id).task;
  const finished = run?.state === WorkstreamState.Done;
  const cancelledAfterSession =
    run?.state === WorkstreamState.Cancelled && hadSession(ctx.tx, run.id);
  if (!finished && !cancelledAfterSession) return removeUnstarted(ctx, id, true, false, false).task;
  // A finished run whose pull request is still open or merged is judged as `closeTask` judges it.
  const pr = finished ? latestPullRequest(ctx.tx, id) : null;
  if (pr && pr.state !== PullRequestState.Closed)
    throw new ConflictError(
      `Task ${task.title} finished and its pull request is ${pr.state === PullRequestState.Merged ? 'merged' : 'open'}, so it can't be removed`,
    );
  // The run is terminal, so it holds no claims and nothing runs; its row and history stay.
  settleDependents(ctx, task, 'remove', false);
  return retireTask(ctx, id);
}

function removeUnstarted(
  ctx: WriteContext,
  id: TaskId,
  refusedStart: boolean,
  spent: boolean,
  release: boolean,
): ClosedTask {
  const task = getTask(ctx.tx, id);
  if (task.status === TaskStatus.Cancelled) return { task, released: [] };
  const run = latestRun(ctx.tx, id);
  // A run the builder held before it began never ran, so it goes with its task; any other run belongs
  // to the workstream's own cancel. A run held on its branch did run: it is cancelled as the run cancel
  // path cancels it: claims released, lease cleared; the daemon withdraws its card.
  const held = run?.state === WorkstreamState.Held ? run : undefined;
  const onBranch = held !== undefined && endedOnBranch(held);
  const refusedRun =
    refusedStart && run?.state === WorkstreamState.Cancelled && !hadSession(ctx.tx, run.id);
  if (task.status !== TaskStatus.Open || (run && !held && !refusedRun && !spent)) {
    // Saved work is the builder's to drop: a cancelled task that holds some is told the way out.
    if (
      task.status === TaskStatus.Open &&
      task.keptWork === true &&
      run?.state === WorkstreamState.Cancelled
    )
      throw new ConflictError(
        `Task ${task.title} holds saved work, so it can't be removed; Remove on the Board discards the saved work and removes it`,
      );
    throw new TaskStartedError(
      task.title,
      run ? { id: run.id, live: !isTerminal(run.state) } : null,
    );
  }
  // A pull-request start inserts its workstreams only once its batch is cut; removing a task in that
  // window would abort the cut. A copy waiting for its turn, and a batch waiting for a prerequisite to
  // merge, have begun no cut.
  const queued = new Set([...queuedCopyBatchIds(ctx.tx), ...mergeWaitBatchIds(ctx.tx)]);
  const cutting = ctx.tx
    .select({ id: schema.batches.id, title: schema.batches.title })
    .from(schema.batches)
    .where(
      and(
        eq(schema.batches.projectId, task.projectId),
        eq(schema.batches.state, BatchState.Cutting),
        // A pass's batch stays CUTTING while its copy is made or has failed, and aborts no start.
        isNull(schema.batches.passId),
      ),
    )
    .all()
    .find((batch) => !queued.has(batch.id));
  if (cutting)
    throw new ConflictError(
      `Batch "${cutting.title}" is being cut; remove ${task.title} once it has started`,
    );
  const released = settleDependents(ctx, task, 'remove', release);
  if (held)
    transitionWorkstream(ctx, held.id, {
      to: WorkstreamState.Cancelled,
      fence: null,
      reason: 'removed by the builder',
    });
  if (held && onBranch) {
    // A lane run's claims cover its files in Your folder: its owed park puts them out, then releases.
    if (held.laneBranch === null) releaseClaims(ctx, held.id);
    clearLease(ctx, held.id);
  }
  return { task: retireTask(ctx, id), released };
}

/**
 * Closes a task whose latest run failed: the same soft remove as `cancelTask`, so it keeps its row,
 * id and edges and drops out of the project's list. Its workstreams are left as they are, so the
 * Factory still shows the failed run, and nothing here touches the branch or worktree its batch holds.
 * A failed run released its claims when it failed. A task taken out of a pass whose latest run is
 * the cancelled one that pass left (`leftByPass`) is finished instead: it is Done, out of any column
 * it was parked in, and keeps any saved work. Nothing is refused for what waits on it, since a done
 * task holds nothing up. A task whose latest run is anything else is
 * refused: an unstarted one is removed, a live or cancelled run is cancelled or restarted. A
 * finished task, or a failed run shipped anyway, is closed only once its pull request closed
 * without merging; while it is open or merged it is refused. A task
 * that open tasks wait on is refused, naming them, unless `releaseDependents` is set: then every
 * dependency edge naming the task, both ways, is deleted in the same write and each task that
 * waited on it gets a `TaskChanged`; the answer names them. Closing a closed task answers it and
 * emits nothing, except that with `releaseDependents` any edges it still has are deleted, so a
 * half-done close can be repaired.
 */
export function closeTask(ctx: WriteContext, id: TaskId, opts: ReleaseOption = {}): ClosedTask {
  const release = opts.releaseDependents === true;
  const task = getTask(ctx.tx, id);
  if (task.status === TaskStatus.Cancelled)
    return { task, released: release ? releaseDependents(ctx, id) : [] };
  if (leftByPass(ctx.tx, task)) {
    const released = release ? releaseDependents(ctx, id) : [];
    // A parked card sits in its own column whatever its status.
    ctx.tx.update(schema.tasks).set({ boardColumnId: null }).where(eq(schema.tasks.id, id)).run();
    setTaskStatus(ctx, id, TaskStatus.Done);
    return { task: getTask(ctx.tx, id), released };
  }
  if (task.status === TaskStatus.Done) {
    if (!pullRequestClosed(ctx.tx, id))
      throw new ConflictError(`Task ${task.title} is finished and can't be closed`);
  } else if (latestRun(ctx.tx, id)?.state !== WorkstreamState.Failed) {
    throw new ConflictError(
      `Task ${task.title} hasn't failed, so it can't be closed; a task that never started is removed, one whose run was cancelled is removed, and a running one is cancelled first`,
    );
  } else {
    // A failed run shipped anyway is judged by its pull request, like a finished one.
    const pr = latestPullRequest(ctx.tx, id);
    if (pr && pr.state !== PullRequestState.Closed)
      throw new ConflictError(
        `Task ${task.title} shipped anyway and its pull request is ${pr.state === PullRequestState.Merged ? 'merged' : 'open'}, so it can't be closed`,
      );
  }
  const released = settleDependents(ctx, task, 'close', release);
  return { task: retireTask(ctx, id), released };
}

/**
 * Whether the task is open, in no pass, and its latest run is the cancelled one a pass left it with,
 * as a take-out or an Abandon does. The Board shows such a task as one with no run and offers Close,
 * so it keeps in step with the desktop's `boardRun`.
 */
function leftByPass(db: DbReader, task: Pick<TaskDto, 'id' | 'status' | 'passId'>): boolean {
  if (task.status !== TaskStatus.Open || task.passId != null) return false;
  const run = latestRun(db, task.id);
  if (run?.state !== WorkstreamState.Cancelled || run.batchId === null) return false;
  const batch = db
    .select({ passId: schema.batches.passId })
    .from(schema.batches)
    .where(eq(schema.batches.id, run.batchId))
    .get();
  return batch?.passId != null;
}

/**
 * Opens a finished task again after its pull request closed without merging, or after a pull request
 * 10db did not open was wrongly said to have done it, so it is planned work once more: Ready, or
 * Backlog while a dependency is unfinished, and the builder starts it afresh. Its earlier run and
 * batch stay as history. Any other task is refused.
 */
export function reopenTask(ctx: WriteContext, id: TaskId): TaskDto {
  const task = getTask(ctx.tx, id);
  const reopenable = task.doneByPr !== undefined || pullRequestClosed(ctx.tx, id);
  if (task.status !== TaskStatus.Done || !reopenable)
    throw new ConflictError(
      `Task ${task.title} can be reopened only once its pull request closed without merging, or when another pull request marked it done`,
    );
  ctx.tx
    .update(schema.tasks)
    .set({ status: TaskStatus.Open, doneByPr: null, updatedAt: ctx.now })
    .where(eq(schema.tasks.id, id))
    .run();
  ctx.emit({
    type: EventType.TaskChanged,
    entityType: 'task',
    entityId: id,
    data: { status: TaskStatus.Open },
  });
  return getTask(ctx.tx, id);
}

/**
 * Whether the task's latest run shipped in a batch whose pull request closed without merging. The
 * latest run is taken first, batch or not, so a reopened task's newer run hides the old pull request.
 */
function pullRequestClosed(db: DbReader, taskId: TaskId): boolean {
  return latestPullRequest(db, taskId)?.state === PullRequestState.Closed;
}

/**
 * The pull request the task's latest run shipped in: its state last read (null before the first
 * read). Null when that run is in no batch, or its batch has not shipped one.
 */
function latestPullRequest(
  db: DbReader,
  taskId: TaskId,
): { readonly state: PullRequestState | null } | null {
  const batch = db
    .select({
      state: schema.batches.state,
      prUrl: schema.batches.prUrl,
      prState: schema.batches.prState,
    })
    .from(schema.workstreams)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.workstreams.taskId))
    .leftJoin(schema.batches, batchOfRun)
    .where(eq(schema.workstreams.taskId, taskId))
    .orderBy(desc(schema.workstreams.createdAt), desc(schema.workstreams.id))
    .limit(1)
    .get();
  return batch?.state === BatchState.Shipped && batch.prUrl ? { state: batch.prState } : null;
}

function latestRun(db: DbReader, taskId: TaskId) {
  return db
    .select({
      id: schema.workstreams.id,
      state: schema.workstreams.state,
      nextAction: schema.workstreams.nextAction,
      laneBranch: schema.workstreams.laneBranch,
      batchId: schema.workstreams.batchId,
      noticeKey,
      batchState: schema.batches.state,
      prState: schema.batches.prState,
    })
    .from(schema.workstreams)
    .leftJoin(schema.batches, eq(schema.batches.id, schema.workstreams.batchId))
    .where(eq(schema.workstreams.taskId, taskId))
    .orderBy(desc(schema.workstreams.createdAt), desc(schema.workstreams.id))
    .limit(1)
    .get();
}

function hadSession(db: DbReader, workstreamId: WorkstreamId): boolean {
  return (
    db
      .select({ id: schema.sessions.id })
      .from(schema.sessions)
      .where(eq(schema.sessions.workstreamId, workstreamId))
      .limit(1)
      .get() !== undefined
  );
}

/** What a close or remove with `releaseDependents` asks of the store. */
export interface ReleaseOption {
  readonly releaseDependents?: boolean;
}

/** A task whose wait on the closed task ended. */
export interface ReleasedTask {
  readonly id: TaskId;
  readonly title: string;
}

/** A closed or removed task, with the tasks released from waiting on it. */
export interface ClosedTask {
  readonly task: TaskDto;
  readonly released: readonly ReleasedTask[];
}

/**
 * A cancelled dependency is never done, so an open dependent would wait for ever: refuse, or with
 * `release` delete the edges and name the tasks that waited.
 */
function settleDependents(
  ctx: WriteContext,
  task: Pick<TaskDto, 'id' | 'title'>,
  how: 'remove' | 'close',
  release: boolean,
): ReleasedTask[] {
  if (release) return releaseDependents(ctx, task.id);
  const dependents = openDependentTitles(ctx.tx, task.id);
  if (dependents.length > 0) throw new TaskHasDependentsError(task.title, dependents, how);
  return [];
}

function openDependentTitles(db: DbReader, id: TaskId): string[] {
  return db
    .select({ title: schema.tasks.title })
    .from(schema.taskDeps)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.taskDeps.taskId))
    .where(and(eq(schema.taskDeps.dependsOnId, id), eq(schema.tasks.status, TaskStatus.Open)))
    .orderBy(asc(schema.tasks.boardOrder))
    .all()
    .map((d) => d.title);
}

/**
 * Deletes every dependency edge naming the task, both ways, so nothing waits on it and it waits on
 * nothing. Each open task that waited on it gets a `TaskChanged` and is returned, in board order: a
 * finished or cancelled one loses its edge too, but was not waiting, so it is not named as released.
 */
function releaseDependents(ctx: WriteContext, id: TaskId): ReleasedTask[] {
  const released = ctx.tx
    .select({ id: schema.tasks.id, title: schema.tasks.title })
    .from(schema.taskDeps)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.taskDeps.taskId))
    .where(and(eq(schema.taskDeps.dependsOnId, id), eq(schema.tasks.status, TaskStatus.Open)))
    .orderBy(asc(schema.tasks.boardOrder))
    .all();
  ctx.tx
    .delete(schema.taskDeps)
    .where(or(eq(schema.taskDeps.taskId, id), eq(schema.taskDeps.dependsOnId, id)))
    .run();
  for (const task of released)
    ctx.emit({ type: EventType.TaskChanged, entityType: 'task', entityId: task.id });
  return released;
}

/**
 * Detaches the questions stored under a task that is being cancelled, so none points at a dead task.
 * Each stays stored and linked, now about nothing. Every route that sets a task to Cancelled goes
 * through `retireTask`, so through this: a plan removal (a converted remove_task), the Board's
 * Remove, Close of a failed or finished task, Cancel task on a refused start card, and Remove Draft
 * Goal. Remove Draft Goal finds nothing here: `releaseShapeLinksOfGoal` has already deleted the
 * goal's questions before its tasks are cancelled, and must run first, because a question detached
 * here would hide from it.
 */
function detachShapeQuestionsOfTask(ctx: WriteContext, taskId: TaskId): void {
  ctx.tx
    .update(schema.shapeQuestions)
    .set({ taskId: null })
    .where(eq(schema.shapeQuestions.taskId, taskId))
    .run();
}

/**
 * The soft remove every route to Cancelled ends in: status cancelled, parked column cleared, the
 * questions stored under the task detached, one event.
 */
function retireTask(ctx: WriteContext, id: TaskId): TaskDto {
  ctx.tx
    .update(schema.tasks)
    .set({ status: TaskStatus.Cancelled, boardColumnId: null, updatedAt: ctx.now })
    .where(eq(schema.tasks.id, id))
    .run();
  detachShapeQuestionsOfTask(ctx, id);
  ctx.emit({
    type: EventType.TaskChanged,
    entityType: 'task',
    entityId: id,
    data: { status: TaskStatus.Cancelled },
  });
  return getTask(ctx.tx, id);
}

/**
 * Retires a task as `retireTask` does and never refuses, for an Abandon, which must finish: a task the
 * pass made for one of its pages. Its dependency edges go both ways, so nothing waits on it and it
 * waits on nothing. Retiring a retired task answers it and emits nothing.
 */
export function retireTaskUnconditionally(ctx: WriteContext, id: TaskId): TaskDto {
  const task = getTask(ctx.tx, id);
  if (task.status === TaskStatus.Cancelled) return task;
  ctx.tx
    .delete(schema.taskDeps)
    .where(or(eq(schema.taskDeps.taskId, id), eq(schema.taskDeps.dependsOnId, id)))
    .run();
  return retireTask(ctx, id);
}

/** What Remove does with an open task whose runs have all ended and whose latest was cancelled. */
const EndedTask = {
  /** A finished run's work merged or landed: the task is done. */
  Landed: 'landed',
  /** No run's work shipped or is on its way: the task is retired, keeping its runs and branch. */
  Unshipped: 'unshipped',
} as const;
type EndedTask = (typeof EndedTask)[keyof typeof EndedTask];

/**
 * How an open task stands whose runs have all ended, at least one of them failed or finished, and whose
 * latest was cancelled: Close refuses it, since its latest run didn't fail, and `isSpentTask` does, since
 * not every run was cancelled. A task a pass made, whose turn finished and shipped and whose later turns
 * were cancelled, is one. Null for any other task, and for one with a run whose batch is still open,
 * being cut or shipping, or whose pull request is open: that work is on its way.
 */
function endedAndCancelled(db: DbReader, id: TaskId): EndedTask | null {
  const task = getTask(db, id);
  if (task.status !== TaskStatus.Open || task.passId != null || task.keptWork === true) return null;
  if (latestRun(db, id)?.state !== WorkstreamState.Cancelled) return null;
  const runs = db
    .select({
      state: schema.workstreams.state,
      batchState: schema.batches.state,
      prUrl: schema.batches.prUrl,
      prState: schema.batches.prState,
    })
    .from(schema.workstreams)
    .leftJoin(schema.batches, eq(schema.batches.id, schema.workstreams.batchId))
    .where(eq(schema.workstreams.taskId, id))
    .all();
  if (!runs.every((run) => isTerminal(run.state))) return null;
  if (runs.every((run) => run.state === WorkstreamState.Cancelled)) return null;
  const onItsWay: readonly (string | null)[] = RUNNING_BATCH_STATES;
  const prSettled: readonly (string | null)[] = [PullRequestState.Merged, PullRequestState.Closed];
  const pending = runs.some(
    (run) =>
      onItsWay.includes(run.batchState) ||
      (run.batchState === BatchState.Shipped &&
        run.prUrl !== null &&
        !prSettled.includes(run.prState)),
  );
  if (pending) return null;
  const landed = runs.some(
    (run) =>
      run.state === WorkstreamState.Done &&
      (run.batchState === BatchState.Closed ||
        (run.batchState === BatchState.Shipped && run.prState === PullRequestState.Merged)),
  );
  return landed ? EndedTask.Landed : EndedTask.Unshipped;
}

/**
 * Whether the task is open with nothing left in it: it has runs and every one is cancelled, it is in no
 * pass and it has no saved work. `removeTaskFromBoard` removes such a task, and Plan may propose its
 * removal.
 */
export function isSpentTask(db: DbReader, id: TaskId): boolean {
  const row = db
    .select({
      status: schema.tasks.status,
      passId: schema.tasks.passId,
      keptWorkSha: schema.tasks.keptWorkSha,
    })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, id))
    .get();
  if (!row) throw new NotFoundError('task', id);
  if (row.status !== TaskStatus.Open || row.passId !== null || row.keptWorkSha !== null)
    return false;
  const runs = db
    .select({ state: schema.workstreams.state })
    .from(schema.workstreams)
    .where(eq(schema.workstreams.taskId, id))
    .all();
  return runs.length > 0 && runs.every((run) => run.state === WorkstreamState.Cancelled);
}

/**
 * `proposed` is the placement the daemon's rule gives the task as the patch leaves it. It is taken
 * only when the patch doesn't set the placement itself, the builder has not chosen this task's
 * placement, and the task could still be moved (see `placementRefusal`); a task with no reason takes it
 * only if the rule matched, one whose reason the rule proposed follows the rule (see
 * `movedByProposal`). Otherwise it is ignored, so a task that has started, or that the builder placed,
 * is never moved by an edit.
 */
export function patchTask(
  ctx: WriteContext,
  id: TaskId,
  patch: TaskPatch,
  proposed?: Placement,
  /** Who gave the rigor the patch sets, when it sets one; the builder's, which pins it, when left out. */
  rigorSource?: RigorSource,
): TaskDto {
  const changes = TaskPatch.parse(patch);
  if (changes.kinds !== undefined)
    changes.kinds = checkTaskKinds(ctx.tx, changes.kinds, getTask(ctx.tx, id).kinds);
  if (getTask(ctx.tx, id).status === TaskStatus.Cancelled)
    throw new ConflictError('A removed task can no longer be edited');
  const { landing, dependsOn, ...fields } = changes;
  if (dependsOn !== undefined) checkDependencyEdit(ctx.tx, getTask(ctx.tx, id), dependsOn);
  if (landing !== undefined) {
    // The branch is cut and the pull request opened for the task's batch, so once the task has run
    // its landing is its batch's.
    const started = ctx.tx
      .select({ id: schema.workstreams.id })
      .from(schema.workstreams)
      .where(eq(schema.workstreams.taskId, id))
      .get();
    if (started)
      throw new ConflictError(
        `${getTask(ctx.tx, id).title} has already started, so where its work lands is fixed`,
      );
  }
  if (fields.areas !== undefined) checkAreasCanChange(ctx.tx, getTask(ctx.tx, id), fields.areas);
  if (fields.workspaceMode !== undefined) checkPlacementCanChange(ctx.tx, getTask(ctx.tx, id));
  // A task that is in a copy of a local project, or is moving into one, meets the copy's rules again
  // whenever its landing or placement changes, so an edit can't leave a copy that never lands.
  if (fields.workspaceMode !== undefined || landing !== undefined) {
    const task = getTask(ctx.tx, id);
    const project = getProject(ctx.tx, task.projectId);
    if (
      (fields.workspaceMode ?? task.workspaceMode) === WorkspaceMode.Worktree &&
      project.delivery !== Delivery.PullRequest
    ) {
      const refusal = copyRefusal(project, landing ?? task.landing);
      if (refusal) throw refusal;
    }
  }
  const moved =
    fields.workspaceMode === undefined && proposed !== undefined
      ? movedByProposal(ctx.tx, getTask(ctx.tx, id), proposed)
      : null;
  ctx.tx
    .update(schema.tasks)
    .set({
      ...fields,
      // A rigor the patch sets is pinned by whoever set it, with no reason of its own; clearing it hands the task back to sizing.
      ...(fields.rigor === undefined
        ? {}
        : {
            rigorSource: fields.rigor === null ? null : (rigorSource ?? RigorSource.Builder),
            rigorReason: null,
            // The next edit event sizes the task again: its fingerprint no longer matches.
            ...(fields.rigor === null ? { sizedFor: null } : {}),
          }),
      ...(landing === undefined ? {} : landingColumns(landing)),
      // The patch is the builder's placement control: the reason says so, replacing a proposed one.
      ...(fields.workspaceMode === undefined ? {} : { placementReason: BUILDER_CHOSE_PLACEMENT }),
      ...(moved ?? {}),
      updatedAt: ctx.now,
    })
    .where(eq(schema.tasks.id, id))
    .run();
  if (dependsOn !== undefined) setTaskDependencies(ctx, id, dependsOn);
  // A rename names the new title, so a client writes it into the task's run rows without reading them.
  ctx.emit({
    type: EventType.TaskChanged,
    entityType: 'task',
    entityId: id,
    ...(fields.title === undefined ? {} : { data: { title: fields.title } }),
  });
  return getTask(ctx.tx, id);
}

/**
 * Refuses a new list of what `task` waits on: for a finished task or one with an active run, and for a
 * list that names the task itself, an unknown, removed or another project's task, or one that already
 * waits on it, however far off, which would leave both waiting for ever.
 */
function checkDependencyEdit(db: DbReader, task: TaskDto, dependsOn: readonly TaskId[]): void {
  if (task.status === TaskStatus.Done)
    throw new ConflictError(`Task ${task.title} is finished, so what it waits on is fixed`);
  const run = latestRun(db, task.id);
  if (run !== undefined && !isTerminal(run.state))
    throw new ConflictError(
      `Task ${task.title} has already started, so cancel its run first; then what it waits on can change`,
    );
  const waitsOn = projectDependencies(db, task.projectId);
  for (const id of dependsOn) {
    if (id === task.id) throw new InvalidError(`Task ${task.title} can't wait on itself`);
    const other = db
      .select({
        title: schema.tasks.title,
        projectId: schema.tasks.projectId,
        status: schema.tasks.status,
      })
      .from(schema.tasks)
      .where(eq(schema.tasks.id, id))
      .get();
    if (!other) throw new InvalidError(`There is no task ${id} to wait on`);
    if (other.projectId !== task.projectId)
      throw new InvalidError(
        `${other.title} is in another project, and a task waits only on tasks in its own`,
      );
    if (other.status === TaskStatus.Cancelled)
      throw new InvalidError(`${other.title} was removed, so nothing can wait on it`);
    const behind = [id];
    const seen = new Set<TaskId>();
    for (let next = behind.pop(); next !== undefined; next = behind.pop()) {
      if (next === task.id)
        throw new InvalidError(
          `${other.title} already waits on ${task.title}, so waiting on it would make a circle`,
        );
      if (seen.has(next)) continue;
      seen.add(next);
      behind.push(...(waitsOn.get(next) ?? []));
    }
  }
}

/**
 * Gives a task that has not started the words of one of the plan tasks it was made from, as Split Back
 * does. Unlike `patchTask` it may leave the task with no acceptance criteria, as the plan task had none.
 * The caller has checked that nothing started it.
 */
export function rewriteUnstartedTask(
  ctx: WriteContext,
  id: TaskId,
  words: {
    readonly title: string;
    readonly why: string;
    readonly description: string;
    readonly acceptanceCriteria: readonly string[];
  },
): void {
  const title = Title.parse(words.title);
  const result = ctx.tx
    .update(schema.tasks)
    .set({
      title,
      why: Why.parse(words.why),
      description: words.description,
      acceptanceCriteria: [...words.acceptanceCriteria],
      updatedAt: ctx.now,
    })
    .where(eq(schema.tasks.id, id))
    .run();
  if (result.changes === 0) throw new NotFoundError('task', id);
  ctx.emit({ type: EventType.TaskChanged, entityType: 'task', entityId: id, data: { title } });
}

/** Replaces what a task waits on. The caller keeps the dependencies free of cycles. */
export function setTaskDependencies(
  ctx: WriteContext,
  id: TaskId,
  dependsOn: readonly TaskId[],
): void {
  ctx.tx.delete(schema.taskDeps).where(eq(schema.taskDeps.taskId, id)).run();
  for (const dependsOnId of new Set(dependsOn))
    ctx.tx.insert(schema.taskDeps).values({ taskId: id, dependsOnId }).run();
  ctx.emit({ type: EventType.TaskChanged, entityType: 'task', entityId: id });
}

/**
 * Places a task where the placement rule proposes when it starts, with the rule's reason: a start
 * while a Workbench pass holds Your folder sends a folder task to a separate copy. Refused as the
 * builder's own placement change is, for a task that can no longer move.
 */
export function placeTaskByRule(ctx: WriteContext, id: TaskId, proposed: Placement): TaskDto {
  checkPlacementCanChange(ctx.tx, getTask(ctx.tx, id));
  ctx.tx
    .update(schema.tasks)
    .set({
      workspaceMode: proposed.workspaceMode,
      placementReason: proposed.reason,
      updatedAt: ctx.now,
    })
    .where(eq(schema.tasks.id, id))
    .run();
  ctx.emit({ type: EventType.TaskChanged, entityType: 'task', entityId: id });
  return getTask(ctx.tx, id);
}

/** Why an open task stays where it is when the project's tasks move, or null when it may move. */
function stayReason(
  db: DbReader,
  project: ProjectDto,
  task: TaskDto,
  skip: (taskId: TaskId) => string | null,
): string | null {
  if (task.placementReason === BUILDER_CHOSE_PLACEMENT) return 'placed by hand';
  // A rule's reason that sends a task to a copy stays with it: the rule would send it back at its next edit.
  if (project.workspaceMode === WorkspaceMode.Shared && task.placementReason !== null)
    return `placed in a separate copy: ${task.placementReason}`;
  const run = latestRun(db, task.id);
  if (run && ACTIVE_STATES.includes(run.state)) return 'running';
  if (getTaskKeptWork(db, task.id) !== null || run?.laneBranch != null)
    return 'its work is in the folder';
  if (run?.batchState != null && UNFINISHED_BATCH_STATES.includes(run.batchState))
    return 'its work is in a batch that has not finished';
  if (passHolds(db, task.passId ?? null)) return 'it is open in the UI Workbench';
  const refusal =
    placementRefusal(db, task) ??
    (project.workspaceMode === WorkspaceMode.Worktree && project.delivery !== Delivery.PullRequest
      ? copyRefusal(project, task.landing)
      : null);
  if (refusal) return refusal.message;
  return skip(task.id);
}

/**
 * The open tasks that move to the project's Where Tasks Work and those that stay, in board order.
 * A task already there is in neither list.
 */
export function openTasksToMove(
  db: DbReader,
  projectId: ProjectId,
  skip: (taskId: TaskId) => string | null,
): OpenTaskMove {
  const project = getProject(db, projectId);
  const answer: OpenTaskMove = { moved: [], stayed: [] };
  for (const task of listTasks(db, projectId)) {
    if (task.status !== TaskStatus.Open || task.workspaceMode === project.workspaceMode) continue;
    const reason = stayReason(db, project, task, skip);
    if (reason === null) answer.moved.push(task.id);
    else answer.stayed.push({ taskId: task.id, reason });
  }
  return answer;
}

/**
 * Moves every open task that may move to the project's saved Where Tasks Work, never to another
 * placement, so a later sizing or areas edit agrees with it. Each move is a rule placement with no
 * reason. `skip` is the daemon's pending-join check: a reason keeps the task where it is.
 */
export function moveOpenTasks(
  ctx: WriteContext,
  projectId: ProjectId,
  skip: (taskId: TaskId) => string | null,
): OpenTaskMove {
  const answer = openTasksToMove(ctx.tx, projectId, skip);
  const { workspaceMode } = getProject(ctx.tx, projectId);
  for (const id of answer.moved) placeTaskByRule(ctx, id, { workspaceMode, reason: null });
  return answer;
}

/**
 * Sets where a task lands, started or not. `patchTask` refuses a task that has run, because its
 * batch's branch and pull request are already cut; the daemon calls this for a task whose landing
 * names a branch that no longer exists and that no open batch uses, which `patchTask` could never
 * move off it.
 */
export function resetTaskLanding(ctx: WriteContext, id: TaskId, landing: TaskLanding): TaskDto {
  if (getTask(ctx.tx, id).status === TaskStatus.Cancelled)
    throw new ConflictError('A removed task can no longer be edited');
  ctx.tx
    .update(schema.tasks)
    .set({ ...landingColumns(landing), updatedAt: ctx.now })
    .where(eq(schema.tasks.id, id))
    .run();
  ctx.emit({ type: EventType.TaskChanged, entityType: 'task', entityId: id });
  return getTask(ctx.tx, id);
}

/**
 * A task's areas change while it is open, none of its runs holds a claim, it has no saved work and no
 * pass holds it: each launch claims the task's areas as they are then, so a run between lanes (queued,
 * failed, waiting with its claims let go) takes the new ones at its next launch. A held claim keeps the
 * areas it was granted; saved work goes back into the folder under the areas it was made in; a pass
 * reads its pages' areas for its life. A finished task's areas are history. Every area must be one the
 * project has.
 */
function checkAreasCanChange(db: DbReader, task: TaskDto, areas: readonly string[]): void {
  if (task.status !== TaskStatus.Open)
    throw new ConflictError(`${task.title} is finished, so its areas are fixed`);
  if (holdsClaims(db, task.id))
    throw new ConflictError(
      `${task.title} holds its areas now, so they can't change until its run lets them go`,
    );
  if (getTaskKeptWork(db, task.id) !== null)
    throw new ConflictError(
      `${task.title} has saved work from an earlier run, which goes back under the areas it was made in, so they can't change`,
    );
  if (passHolds(db, task.passId ?? null))
    throw new ConflictError(
      `${task.title} is open in the UI Workbench, which keeps its areas until you finish or remove it`,
    );
  refuseUnknownAreas(getProject(db, task.projectId), areas);
}

function holdsClaims(db: DbReader, id: TaskId): boolean {
  const held = db
    .select({ id: schema.claims.id })
    .from(schema.claims)
    .innerJoin(schema.workstreams, eq(schema.workstreams.id, schema.claims.workstreamId))
    .where(and(eq(schema.workstreams.taskId, id), isNull(schema.claims.releasedAt)))
    .get();
  return held !== undefined;
}

/**
 * A task's placement changes exactly while Start could start it (task placement spec, P3): it is
 * open and its latest run, if any, is not active. Parking doesn't count, since a parked task has not
 * started. Only a project that delivers by pull request has separate copies. The daemon adds the
 * pending-join test on top.
 */
function checkPlacementCanChange(db: DbReader, task: TaskDto): void {
  const refusal = placementRefusal(db, task);
  if (refusal) throw refusal;
}

function placementRefusal(db: DbReader, task: TaskDto): InvalidError | ConflictError | null {
  const project = getProject(db, task.projectId);
  // A task already in a copy may always move back to the folder; one in the folder needs copies on.
  if (
    project.delivery !== Delivery.PullRequest &&
    !project.localCopies &&
    task.workspaceMode !== WorkspaceMode.Worktree
  )
    return new InvalidError(NO_COPY_WITHOUT_PULL_REQUESTS);
  if (task.status !== TaskStatus.Open)
    return new ConflictError(`${task.title} is finished, so where it worked can't change`);
  const run = latestRun(db, task.id);
  if (run && ACTIVE_STATES.includes(run.state))
    return new ConflictError(
      `${task.title} has started, so where it works can't change until its run ends`,
    );
  return null;
}

/**
 * Whether the rule's proposal would move the task to the other placement: it is not the builder's own, it
 * differs from where the task is, and a task with no reason takes it only when the rule matched. The store's
 * own check of whether the task can still move comes after (`movedByProposal`); a caller that must not move
 * a task whose join into a batch is pending asks this first.
 */
export function placementRuleMoves(
  task: Pick<TaskDto, 'workspaceMode' | 'placementReason'>,
  proposed: Placement | undefined,
): boolean {
  return (
    proposed !== undefined &&
    proposed.workspaceMode !== task.workspaceMode &&
    task.placementReason !== BUILDER_CHOSE_PLACEMENT &&
    (task.placementReason !== null || proposed.reason !== null)
  );
}

/**
 * The columns an edit sets when the placement rule gives the task a different placement (the task's
 * areas or risk tags changed after it was made). Null when the task stays as it is: the builder chose
 * its placement, or Start could no longer start it. Otherwise:
 *
 * - A task with no reason takes the proposal only when the rule matched, so the proposal has a reason.
 *   A proposal with none is just the project's default, which says nothing about this task.
 * - A task whose reason the rule proposed (anything but the builder's) follows the rule: the reason
 *   is refreshed to match the new tags and areas, and when the rule no longer matches, the task goes
 *   back to the proposed placement (the project's default) with no reason, since only the rule had
 *   sent it to a copy. It is always the default, never what the creator asked for: the store keeps
 *   no record of the request (task placement spec, P2).
 */
export function movedByProposal(
  db: DbReader,
  task: TaskDto,
  proposed: Placement,
): { workspaceMode: WorkspaceMode; placementReason: string | null } | null {
  if (task.placementReason === BUILDER_CHOSE_PLACEMENT) return null;
  if (task.placementReason === null && proposed.reason === null) return null;
  if (placementRefusal(db, task) !== null) return null;
  return { workspaceMode: proposed.workspaceMode, placementReason: proposed.reason };
}

/** Below this gap a midpoint loses precision, so the project is renumbered first. */
const MIN_ORDER_GAP = 1e-6;

/** Only planned and parked work moves; the rest follows its workstream. */
const MOVABLE: readonly BoardStatus[] = [BoardStatus.Backlog, BoardStatus.Ready];

const STALE_BOARD = 'The board changed while you were dragging; try again';

/** The orders of the project's open tasks other than `except`: a move takes none of them. */
function openOrders(db: DbReader, projectId: ProjectId, except: TaskId): number[] {
  return db
    .select({ boardOrder: schema.tasks.boardOrder })
    .from(schema.tasks)
    .where(
      and(
        eq(schema.tasks.projectId, projectId),
        eq(schema.tasks.status, TaskStatus.Open),
        ne(schema.tasks.id, except),
      ),
    )
    .all()
    .map((row) => row.boardOrder);
}

/** Rewrites the open tasks' orders as 1…n in their current order; finished tasks keep theirs, as the Done column sorts by finish time. Each changed task announces it. */
function renumberBoard(ctx: WriteContext, projectId: ProjectId): void {
  const rows = ctx.tx
    .select({ id: schema.tasks.id, boardOrder: schema.tasks.boardOrder })
    .from(schema.tasks)
    .where(and(eq(schema.tasks.projectId, projectId), eq(schema.tasks.status, TaskStatus.Open)))
    .orderBy(asc(schema.tasks.boardOrder), asc(schema.tasks.id))
    .all();
  rows.forEach((row, index) => {
    const boardOrder = index + 1;
    if (row.boardOrder === boardOrder) return;
    ctx.tx
      .update(schema.tasks)
      .set({ boardOrder, updatedAt: ctx.now })
      .where(eq(schema.tasks.id, row.id))
      .run();
    ctx.emit({
      type: EventType.TaskChanged,
      entityType: 'task',
      entityId: row.id,
      // The task a person moved announces its own move after this.
      data: { boardOrder, auto: TaskAutoChange.Renumber },
    });
  });
}

/** Places a task in a column, between its new neighbours there (spec §10: drag and drop sets priority). */
export function moveTask(ctx: WriteContext, id: TaskId, move: TaskMove): TaskDto {
  const { to, after, before } = TaskMove.parse(move);
  const task = getTask(ctx.tx, id);
  if (task.status === TaskStatus.Cancelled)
    throw new ConflictError('A removed task can no longer be moved');
  // An older run can still be live while the latest one has ended, so look at every run.
  const live = ctx.tx
    .select({ id: schema.workstreams.id })
    .from(schema.workstreams)
    .where(
      and(eq(schema.workstreams.taskId, id), inArray(schema.workstreams.state, [...ACTIVE_STATES])),
    )
    .get();
  if (live || !MOVABLE.includes(task.boardStatus))
    throw new ConflictError(
      `${task.title} follows its workstream; only planned and parked tasks move`,
    );
  if (to !== null && getBoardColumn(ctx.tx, to).projectId !== task.projectId)
    throw new InvalidError('The column must belong to the same project');
  if (to !== null) {
    // A parked task never finishes, so a dependent that has already started would stay queued for ever.
    const started = ctx.tx
      .select({ title: schema.tasks.title })
      .from(schema.taskDeps)
      .innerJoin(schema.tasks, eq(schema.tasks.id, schema.taskDeps.taskId))
      .innerJoin(schema.workstreams, eq(schema.workstreams.taskId, schema.taskDeps.taskId))
      .where(
        and(
          eq(schema.taskDeps.dependsOnId, id),
          inArray(schema.workstreams.state, [...ACTIVE_STATES]),
        ),
      )
      .orderBy(asc(schema.tasks.boardOrder))
      .get();
    if (started)
      throw new ConflictError(
        `Task ${started.title} waits on ${task.title} and has started; ${task.title} can't be parked until ${started.title} finishes`,
      );
  }
  const orderOf = (neighbour: TaskId | null): number | null => {
    if (neighbour === null) return null;
    if (neighbour === id) throw new InvalidError('A task cannot be its own neighbour');
    const other = getTask(ctx.tx, neighbour);
    if (other.projectId !== task.projectId)
      throw new InvalidError('Both neighbours must be tasks in the same project');
    if (other.boardColumnId !== to)
      throw new InvalidError('A neighbour must be in the column the task moves to');
    // The board lists only planned and parked work among these cards; anything else moved on.
    if (other.status !== TaskStatus.Open || !MOVABLE.includes(other.boardStatus))
      throw new ConflictError(STALE_BOARD);
    return other.boardOrder;
  };
  // Orders are project-wide, so a new one is chosen against every open task, not only the column's: no two
  // open tasks share an order, and neighbours always leave a gap between them.
  const orders = () => openOrders(ctx.tx, task.projectId, id);
  /** The least open order above `lo`, or `hi` when none sits between them. */
  const nextAbove = (lo: number, hi: number) =>
    orders().reduce((least, o) => (o > lo && o < least ? o : least), hi);
  const first = { lo: orderOf(after), hi: orderOf(before) };
  if (first.lo !== null && first.hi !== null) {
    if (first.lo > first.hi) throw new ConflictError(STALE_BOARD);
    // Neighbours that share an order, or sit too close for a precise midpoint, are spread out first.
    if (nextAbove(first.lo, first.hi) - first.lo < MIN_ORDER_GAP)
      renumberBoard(ctx, task.projectId);
  }
  const lo = orderOf(after);
  const hi = orderOf(before);
  if (lo !== null && hi !== null && lo >= hi) throw new ConflictError(STALE_BOARD);
  const boardOrder =
    lo !== null && hi !== null
      ? (lo + nextAbove(lo, hi)) / 2
      : lo !== null
        ? orders().reduce((most, o) => Math.max(most, o), lo) + 1
        : hi !== null
          ? orders().reduce((least, o) => Math.min(least, o), hi) - 1
          : task.boardOrder;
  // The column the view placed the task in: the human column, or the derived column of its planned neighbours.
  const derived = [after, before].flatMap((n) =>
    n === null ? [] : [getTask(ctx.tx, n).boardStatus],
  );
  if (derived.length > 0) {
    const column = listTasks(ctx.tx, task.projectId).filter(
      (t) =>
        t.id !== id &&
        t.status === TaskStatus.Open &&
        t.boardColumnId === to &&
        (to !== null || derived.includes(t.boardStatus)),
    );
    // A view that missed a task now between the neighbours, or past the one neighbour of a move to an end, is stale.
    const stale = column.some(
      (t) => (lo === null || t.boardOrder > lo) && (hi === null || t.boardOrder < hi),
    );
    if (stale) throw new ConflictError(STALE_BOARD);
  }
  ctx.tx
    .update(schema.tasks)
    .set({ boardOrder, boardColumnId: to, updatedAt: ctx.now })
    .where(eq(schema.tasks.id, id))
    .run();
  ctx.emit({
    type: EventType.TaskChanged,
    entityType: 'task',
    entityId: id,
    data: { boardOrder, boardColumnId: to },
  });
  return getTask(ctx.tx, id);
}

/** A task's saved Workbench work: its kept commit and the pass branch tip it was kept on. */
export interface TaskKeptWork {
  readonly keptSha: string;
  readonly keptBaseSha: string;
  /** The claims that own the kept paths; a start asks for them. Empty for work kept before this column. */
  readonly claims: readonly { readonly kind: ClaimKind; readonly name: string }[];
}

/** The work a take-out saved for the task, or null when it has none. */
export function getTaskKeptWork(db: DbReader, id: TaskId): TaskKeptWork | null {
  const row = db
    .select({
      keptSha: schema.tasks.keptWorkSha,
      keptBaseSha: schema.tasks.keptBaseSha,
      claims: schema.tasks.keptClaims,
    })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, id))
    .get();
  if (!row) throw new NotFoundError('task', id);
  return row.keptSha === null || row.keptBaseSha === null
    ? null
    : { keptSha: row.keptSha, keptBaseSha: row.keptBaseSha, claims: row.claims };
}

/** What is left of a saved-work record once its work went back into a checkout and before it landed. */
export type TaskPutBackWork = Pick<TaskKeptWork, 'keptBaseSha' | 'claims'>;

/** The base and claims of saved work that went back and is not yet landed or forgotten; else null. */
export function getTaskPutBackWork(db: DbReader, id: TaskId): TaskPutBackWork | null {
  const row = db
    .select({
      keptSha: schema.tasks.keptWorkSha,
      keptBaseSha: schema.tasks.keptBaseSha,
      claims: schema.tasks.keptClaims,
    })
    .from(schema.tasks)
    .where(eq(schema.tasks.id, id))
    .get();
  if (!row) throw new NotFoundError('task', id);
  return row.keptSha !== null || row.keptBaseSha === null
    ? null
    : { keptBaseSha: row.keptBaseSha, claims: row.claims };
}

/**
 * The task's saved work went back into a checkout: it has none saved any more (`getTaskKeptWork` is
 * null), and the record's base and claims stay for a landing that turns out not to hold the work.
 */
export function markTaskKeptWorkPutBack(ctx: WriteContext, id: TaskId): void {
  getTask(ctx.tx, id);
  ctx.tx
    .update(schema.tasks)
    .set({ keptWorkSha: null, updatedAt: ctx.now })
    .where(eq(schema.tasks.id, id))
    .run();
  ctx.emit({ type: EventType.TaskChanged, entityType: 'task', entityId: id });
}

/** Records the work a take-out saved for the task, or clears it with null. */
export function setTaskKeptWork(ctx: WriteContext, id: TaskId, kept: TaskKeptWork | null): void {
  getTask(ctx.tx, id);
  ctx.tx
    .update(schema.tasks)
    .set({
      keptWorkSha: kept?.keptSha ?? null,
      keptBaseSha: kept?.keptBaseSha ?? null,
      keptClaims: kept === null ? [] : kept.claims.map((c) => ({ kind: c.kind, name: c.name })),
      updatedAt: ctx.now,
    })
    .where(eq(schema.tasks.id, id))
    .run();
  ctx.emit({ type: EventType.TaskChanged, entityType: 'task', entityId: id });
}
