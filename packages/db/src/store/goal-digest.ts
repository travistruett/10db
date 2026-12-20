import {
  ACTIVE_STATES,
  BatchState,
  endedOnBranch,
  GoalStatus,
  InboxState,
  LANE_STATES,
  PullRequestState,
  ROLE_LABEL,
  TaskStatus,
  WorkstreamState,
  Delivery,
  queueOrder,
  type DigestCost,
  type DigestDecision,
  type DigestDeviation,
  type DigestNext,
  type DigestTeamMember,
  type DigestWaitingOn,
  type DigestWaitingOnSomeone,
  type DigestWorkingNow,
  type GoalDigestDto,
  type GoalId,
  type GoalListDto,
  type GoalStatus as GoalStatusValue,
  isWaitingCard,
  NotFoundError,
  type PersonId,
  type ProjectDto,
  type ProjectId,
  type TaskId,
  type UngroupedDigestDto,
  type WorkstreamId,
} from '@10db/contracts';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import * as schema from '../schema';
import { getGoal, lastGoalViews, listGoals, markGoalViewed } from './goals';
import { getProject } from './projects';
import { batchOfRun } from './run-batch';
import type { DbReader, WriteContext } from './store';
import { sentCards, type SentCard } from './waiting-on';
import { leftOutOfPullRequest } from './left-out-run';
import { dependenciesDone, mergedDespiteFailure, startedRun } from './tasks';
import { findPersonByHandle, BUILDER_HANDLE } from './team';

// Goals spec ~/Agents/notes/10db/specs/2026-10-29-10db-goals-design.md §8: the digest is computed
// here, from the rows the daemon already keeps, never stored.

/** How many items a Δ row keeps behind Show Earlier. */
const EARLIER_LIMIT = 50;

type TaskRow = typeof schema.tasks.$inferSelect;
type WorkstreamRow = typeof schema.workstreams.$inferSelect;
type InboxRow = typeof schema.inboxItems.$inferSelect;
type DeviationRow = typeof schema.deviations.$inferSelect;

/** A task's newest workstream and the batch it ran in. */
interface Run {
  readonly workstream: WorkstreamRow;
  readonly batch: {
    readonly state: BatchState;
    readonly prUrl: string | null;
    readonly prState: PullRequestState | null;
  } | null;
}

interface Facts {
  readonly tasks: TaskRow[];
  /** Every workstream of the tasks, oldest first. */
  readonly workstreams: WorkstreamRow[];
  /** The newest run of each task that has one. */
  readonly latest: Map<TaskId, Run>;
  /** The task each workstream belongs to. */
  readonly taskOfWorkstream: Map<WorkstreamId, TaskId>;
}

/** A workstream with the batch it ran in, as the facts read it. */
interface RunRow {
  readonly workstream: WorkstreamRow;
  readonly batchState: BatchState | null;
  readonly prUrl: string | null;
  readonly prState: PullRequestState | null;
}

const runColumns = {
  workstream: schema.workstreams,
  batchState: schema.batches.state,
  prUrl: schema.batches.prUrl,
  prState: schema.batches.prState,
};

function gatherFacts(db: DbReader, tasks: TaskRow[]): Facts {
  const ids = tasks.map((t) => t.id);
  const rows =
    ids.length === 0
      ? []
      : db
          .select(runColumns)
          .from(schema.workstreams)
          .innerJoin(schema.tasks, eq(schema.tasks.id, schema.workstreams.taskId))
          .leftJoin(schema.batches, batchOfRun)
          .where(inArray(schema.workstreams.taskId, ids))
          .orderBy(schema.workstreams.createdAt, schema.workstreams.id)
          .all();
  return factsOf(tasks, rows);
}

/** The facts of `tasks` from `rows`, their workstreams oldest first. */
function factsOf(tasks: TaskRow[], rows: readonly RunRow[]): Facts {
  const latest = new Map<TaskId, Run>();
  const taskOfWorkstream = new Map<WorkstreamId, TaskId>();
  for (const row of rows) {
    taskOfWorkstream.set(row.workstream.id, row.workstream.taskId);
    // Oldest first, so a later row replaces an earlier one.
    latest.set(row.workstream.taskId, {
      workstream: row.workstream,
      batch:
        row.batchState === null
          ? null
          : { state: row.batchState, prUrl: row.prUrl, prState: row.prState },
    });
  }
  return { tasks, workstreams: rows.map((r) => r.workstream), latest, taskOfWorkstream };
}

/**
 * A run that has started and is not over: not terminal, not waiting in the queue, not set aside, and
 * not a Workbench page that is Ready, which waits on the builder with nothing running.
 */
function isRunning(run: Run | undefined): boolean {
  const state = run?.workstream.state;
  return (
    state !== undefined &&
    state !== WorkstreamState.Held &&
    state !== WorkstreamState.Queued &&
    run?.workstream.nextAction.kind !== 'pass_review' &&
    ACTIVE_STATES.includes(state)
  );
}

/** A run that has started and waits in the queue for a lane. */
function isQueued(run: Run | undefined): boolean {
  return run?.workstream.state === WorkstreamState.Queued;
}

/**
 * A run that failed and did not ship with its work (a failed run whose work shipped is judged by its
 * pull request; one its batch left out is still failed).
 */
function isFailed(run: Run | undefined): boolean {
  return (
    run?.workstream.state === WorkstreamState.Failed &&
    (run.batch?.state !== BatchState.Shipped ||
      leftOutOfPullRequest({
        state: run.workstream.state,
        noticeKey: run.workstream.notice?.key ?? null,
      }))
  );
}

/**
 * Whether a done task's work has reached its base: no batch to merge, a batch closed with nothing to
 * ship (as delivery's `notOnBase` counts it), or a merged pull request.
 */
function isMerged(run: Run | undefined): boolean {
  if (run?.batch == null) return true;
  if (run.batch.state === BatchState.Closed) return true;
  return run.batch.state === BatchState.Shipped && run.batch.prState === PullRequestState.Merged;
}

/** A shipped pull request that is neither merged nor closed. */
function hasOpenPullRequest(run: Run | undefined): boolean {
  const batch = run?.batch;
  return (
    batch?.state === BatchState.Shipped &&
    batch.prUrl !== null &&
    batch.prState !== PullRequestState.Merged &&
    batch.prState !== PullRequestState.Closed
  );
}

/** The task a card's run belongs to, if the card names a run of these facts. */
function taskOfCard(
  card: { targets: readonly { workstreamId: WorkstreamId }[] },
  facts: Facts,
): TaskId | undefined {
  return card.targets
    .map((t) => facts.taskOfWorkstream.get(t.workstreamId))
    .find((id) => id !== undefined);
}

/** What every digest of a project reads of the project as a whole, read once for all of them. */
interface ProjectReads {
  /** The project's questions out with other people. */
  readonly sent: readonly SentCard[];
  /** The project's open cards, newest first. */
  readonly cards: readonly InboxRow[];
  /** Everyone on the team by handle: whom a card is assigned to. */
  readonly people: ReadonlyMap<string, { readonly id: PersonId; readonly name: string }>;
}

function projectReads(db: DbReader, projectId: ProjectId): ProjectReads {
  return {
    sent: sentCards(db, projectId),
    cards: db
      .select()
      .from(schema.inboxItems)
      .where(
        and(
          eq(schema.inboxItems.projectId, projectId),
          eq(schema.inboxItems.state, InboxState.Open),
        ),
      )
      .orderBy(desc(schema.inboxItems.createdAt), desc(schema.inboxItems.id))
      .all(),
    people: new Map(
      db
        .select({ id: schema.people.id, name: schema.people.name, handle: schema.people.handle })
        .from(schema.people)
        .all()
        .map((p) => [p.handle, { id: p.id, name: p.name }]),
    ),
  };
}

/** Questions out with other people: not the builder's to answer, so not in Needs you. */
function sentRows(reads: ProjectReads, facts: Facts): DigestWaitingOnSomeone[] {
  return reads.sent.flatMap((card) => {
    const taskId = taskOfCard(
      { targets: card.workstreamIds.map((workstreamId) => ({ workstreamId })) },
      facts,
    );
    return taskId === undefined
      ? []
      : [
          {
            inboxItemId: card.inboxItemId,
            taskId,
            title: card.title,
            names: [...card.names],
            at: card.since,
          },
        ];
  });
}

function openCards(reads: ProjectReads, facts: Facts): DigestWaitingOn[] {
  const sent = new Set(reads.sent.map((c) => c.inboxItemId));
  const rows: DigestWaitingOn[] = [];
  for (const card of reads.cards) {
    // A card still waiting for 10db is not in Open, so it is not a question for the builder yet.
    if (sent.has(card.id) || isWaitingCard(card)) continue;
    const taskId = taskOfCard(card, facts);
    if (taskId === undefined) continue;
    const assignee = reads.people.get(card.assignee);
    rows.push({
      inboxItemId: card.id,
      taskId,
      title: card.title,
      assigneeId: assignee?.id ?? null,
      assigneeName: assignee?.name ?? card.assignee,
      at: card.createdAt,
    });
  }
  return rows;
}

/** Items after `since` are recent; the rest wait behind Show Earlier. Newest first. */
function partition<T extends { readonly at: string }>(
  items: readonly T[],
  since: string | null,
): { recent: T[]; earlier: T[] } {
  const recent = items.filter((i) => since === null || i.at > since);
  const earlier = items.filter((i) => since !== null && i.at <= since).slice(0, EARLIER_LIMIT);
  return { recent, earlier };
}

/** What the digests of a set of goals read of those goals, each read once for all of them. */
interface GoalReads {
  /** Each goal's tasks in Board order, cancelled ones included. */
  readonly tasks: ReadonlyMap<GoalId, TaskRow[]>;
  /** Each goal's workstreams with their batches, oldest first. */
  readonly runs: ReadonlyMap<GoalId, RunRow[]>;
  /** Each goal's deviations, newest first. */
  readonly deviations: ReadonlyMap<GoalId, DeviationRow[]>;
  /** Each goal's decisions, newest first. */
  readonly decisions: ReadonlyMap<GoalId, DigestDecision[]>;
  /** Each goal's cost; a goal with no session has none. */
  readonly cost: ReadonlyMap<GoalId, DigestCost>;
}

function pushTo<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function goalReads(db: DbReader, goalIds: readonly GoalId[]): GoalReads {
  const ids = [...goalIds];
  const tasks = new Map<GoalId, TaskRow[]>();
  for (const task of db
    .select()
    .from(schema.tasks)
    .where(inArray(schema.tasks.goalId, ids))
    .orderBy(schema.tasks.boardOrder, schema.tasks.id)
    .all())
    if (task.goalId !== null) pushTo(tasks, task.goalId, task);

  const runs = new Map<GoalId, RunRow[]>();
  const goalOfRun = new Map<string, GoalId>();
  for (const { goalId, ...run } of db
    .select({ ...runColumns, goalId: schema.tasks.goalId })
    .from(schema.workstreams)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.workstreams.taskId))
    .leftJoin(schema.batches, batchOfRun)
    .where(inArray(schema.tasks.goalId, ids))
    .orderBy(schema.workstreams.createdAt, schema.workstreams.id)
    .all()) {
    if (goalId === null) continue;
    pushTo(runs, goalId, run);
    goalOfRun.set(run.workstream.id, goalId);
  }
  // A subquery rather than a bound list of run ids, so a long list never meets SQLite's variable limit.
  const runIds = db
    .select({ id: schema.workstreams.id })
    .from(schema.workstreams)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.workstreams.taskId))
    .where(inArray(schema.tasks.goalId, ids));

  const deviations = new Map<GoalId, DeviationRow[]>();
  for (const d of db
    .select()
    .from(schema.deviations)
    .where(inArray(schema.deviations.workstreamId, runIds))
    .orderBy(desc(schema.deviations.createdAt), desc(schema.deviations.id))
    .all()) {
    const goalId = d.workstreamId === null ? undefined : goalOfRun.get(d.workstreamId);
    if (goalId !== undefined) pushTo(deviations, goalId, d);
  }

  // The decisions the goals' own tasks recorded: those whose source names one of a goal's workstreams.
  // A decision the builder or another task made in the same project is no goal's.
  const sourceRun = sql<string>`json_extract(${schema.sources.ref}, '$.workstreamId')`;
  const decisions = new Map<GoalId, DigestDecision[]>();
  for (const { decision: d, workstreamId } of db
    .select({ decision: schema.decisions, workstreamId: sourceRun })
    .from(schema.decisions)
    .innerJoin(schema.sources, eq(schema.sources.id, schema.decisions.sourceId))
    .where(inArray(sourceRun, runIds))
    .orderBy(desc(schema.decisions.createdAt), desc(schema.decisions.id))
    .all()) {
    const goalId = goalOfRun.get(workstreamId);
    if (goalId !== undefined)
      pushTo(decisions, goalId, {
        id: d.id,
        question: d.question,
        choice: d.choice,
        at: d.createdAt,
      });
  }

  const cost = new Map<GoalId, DigestCost>();
  for (const row of db
    .select({
      goalId: schema.tasks.goalId,
      tokens: sql<number>`coalesce(sum(${schema.sessions.inputTokens} + ${schema.sessions.outputTokens}), 0)`,
      dollars: sql<number | null>`sum(${schema.sessions.costUsd})`,
      sessions: sql<number>`count(*)`,
    })
    .from(schema.sessions)
    .innerJoin(schema.workstreams, eq(schema.workstreams.id, schema.sessions.workstreamId))
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.workstreams.taskId))
    .where(inArray(schema.tasks.goalId, ids))
    .groupBy(schema.tasks.goalId)
    .all())
    if (row.goalId !== null)
      cost.set(row.goalId, { tokens: row.tokens, dollars: row.dollars, sessions: row.sessions });

  return { tasks, runs, deviations, decisions, cost };
}

function deviationsOf(rows: readonly DeviationRow[], facts: Facts): DigestDeviation[] {
  return rows.map((d) => ({
    id: d.id,
    taskId: d.workstreamId === null ? null : (facts.taskOfWorkstream.get(d.workstreamId) ?? null),
    summary: `${d.cause}: ${d.signedReason}`,
    at: d.createdAt,
  }));
}

function workingNowOf(tasks: readonly TaskRow[], facts: Facts): DigestWorkingNow[] {
  const rows: DigestWorkingNow[] = [];
  for (const task of tasks) {
    const run = facts.latest.get(task.id);
    if (!run || !LANE_STATES.includes(run.workstream.state)) continue;
    const ws = run.workstream;
    const step = ws.steps[ws.stepIndex];
    rows.push({
      workstreamId: ws.id,
      taskId: task.id,
      taskTitle: task.title,
      persona: step?.personaName ?? ROLE_LABEL.implement,
      model: step?.model ?? ws.model,
      effort: step?.effort ?? ws.effort,
      stepNumber: Math.min(ws.stepIndex + 1, Math.max(1, ws.steps.length)),
      stepCount: Math.max(1, ws.steps.length),
    });
  }
  return rows;
}

/** The personas and models of the steps of every workstream that has started, each once. */
function teamOf(tasks: readonly TaskRow[], facts: Facts): DigestTeamMember[] {
  const seen = new Set<string>();
  const team: DigestTeamMember[] = [];
  for (const task of tasks) {
    const ws = facts.latest.get(task.id)?.workstream;
    if (!ws || ws.state === WorkstreamState.Queued) continue;
    // A run the builder held before it began has no team; one held on its branch worked.
    if (ws.state === WorkstreamState.Held && !endedOnBranch(ws)) continue;
    for (const step of ws.steps) {
      const key = `${step.personaName}\0${step.model}\0${step.effort}`;
      if (seen.has(key)) continue;
      seen.add(key);
      team.push({ persona: step.personaName, model: step.model, effort: step.effort });
    }
  }
  return team;
}

/** The open tasks a task waits on, in Board order. */
function openDependenciesOf(db: DbReader, taskId: TaskId): { taskId: TaskId; title: string }[] {
  return db
    .select({
      taskId: schema.tasks.id,
      title: schema.tasks.title,
      status: schema.tasks.status,
    })
    .from(schema.taskDeps)
    .innerJoin(schema.tasks, eq(schema.tasks.id, schema.taskDeps.dependsOnId))
    .where(eq(schema.taskDeps.taskId, taskId))
    .orderBy(schema.tasks.boardOrder, schema.tasks.id)
    .all()
    .filter((d) => d.status !== TaskStatus.Done && !mergedDespiteFailure(db, d.taskId))
    .map(({ taskId: id, title }) => ({ taskId: id, title }));
}

/**
 * The first task that can start now, else the first that cannot yet and what it waits on. With no
 * unstarted task left, the queued task the scheduler would start: the first in line whose
 * dependencies are done (it skips a queued task that waits, even one the builder ran next), else
 * the first in line with the open dependencies it waits on. A parked queued task is passed over
 * while one that isn't parked is queued.
 */
function nextOf(db: DbReader, tasks: readonly TaskRow[], facts: Facts): DigestNext | null {
  const unstarted = tasks.filter((t) => {
    if (t.status !== TaskStatus.Open) return false;
    const state = facts.latest.get(t.id)?.workstream.state;
    return state === undefined || state === WorkstreamState.Cancelled;
  });
  const ready = unstarted.find((t) => dependenciesDone(db, t.id));
  if (ready) return nextEntry(ready, []);
  const blocked = unstarted[0];
  if (!blocked) {
    const queued: { task: TaskRow; ws: WorkstreamRow }[] = [];
    for (const task of tasks) {
      const run = facts.latest.get(task.id);
      if (task.status === TaskStatus.Open && run && isQueued(run)) {
        queued.push({ task, ws: run.workstream });
      }
    }
    // The scheduler never starts a parked task, so one that isn't parked leads when there is one.
    const unparked = queued.filter((q) => q.task.boardColumnId === null);
    const inLine = (unparked.length > 0 ? unparked : queued).toSorted((x, y) =>
      queueOrder(x.ws, y.ws),
    );
    const startable = inLine.find((q) => dependenciesDone(db, q.task.id));
    if (startable) return nextEntry(startable.task, []);
    const first = inLine[0];
    return first ? nextEntry(first.task, openDependenciesOf(db, first.task.id)) : null;
  }
  return nextEntry(blocked, openDependenciesOf(db, blocked.id));
}

function nextEntry(task: TaskRow, waitsOn: DigestNext['waitsOn']): DigestNext {
  return { taskId: task.id, title: task.title, waitsOn };
}

/**
 * Whether any task of the goal has ever run: one is done, or one of its runs began (`startedRun`,
 * which Remove Draft Goal's refusal shares, so the UI's offer and the daemon agree). Only tasks that
 * are not removed count, as in Remove Draft Goal, which ignores a removed task however far it got.
 */
function hasRun(db: DbReader, tasks: readonly TaskRow[], facts: Facts): boolean {
  if (tasks.some((t) => t.status === TaskStatus.Done)) return true;
  const live = new Set(tasks.map((t) => t.id));
  const runs = facts.workstreams.filter((w) => live.has(w.taskId));
  return startedRun(db, runs) !== undefined;
}

/**
 * A goal's status, progress and rows. Status, first match wins: failed, waiting on you, running,
 * queued (nothing runs, an open task waits for a lane), shipping (every task done, a pull request unmerged), idle (some task has run or finished, nothing runs or is queued), not started (no task has ever run), done. `since` is the builder's
 * previous view of the goal; Δ rows hold what is newer, and null counts everything.
 */
export function goalDigest(db: DbReader, goalId: GoalId, since: string | null): GoalDigestDto {
  const goal = getGoal(db, goalId);
  const project = getProject(db, goal.projectId);
  const reads = projectReads(db, project.id);
  const digest = goalDigests(db, project, [goalId], () => since, reads)[0];
  if (digest === undefined) throw new NotFoundError('goal', goalId);
  return { ...digest, ungrouped: ungroupedOf(db, project.id, reads) };
}

/**
 * The digests of the project's goals `goalIds`, in that order, without the Ungrouped group: each of
 * their facts is read once for all of them and then split by goal, so one goal or many read alike.
 */
function goalDigests(
  db: DbReader,
  project: ProjectDto,
  goalIds: readonly GoalId[],
  sinceOf: (goalId: GoalId) => string | null,
  reads: ProjectReads,
): GoalDigestDto[] {
  if (goalIds.length === 0) return [];
  const read = goalReads(db, goalIds);
  return goalIds.map((goalId) => {
    const all = read.tasks.get(goalId) ?? [];
    return digestOf(db, project, goalId, sinceOf(goalId), {
      all,
      facts: factsOf(all, read.runs.get(goalId) ?? []),
      reads,
      deviations: read.deviations.get(goalId) ?? [],
      decisions: read.decisions.get(goalId) ?? [],
      cost: read.cost.get(goalId) ?? { tokens: 0, dollars: null, sessions: 0 },
    });
  });
}

function digestOf(
  db: DbReader,
  project: ProjectDto,
  goalId: GoalId,
  since: string | null,
  read: {
    readonly all: TaskRow[];
    readonly facts: Facts;
    readonly reads: ProjectReads;
    readonly deviations: readonly DeviationRow[];
    readonly decisions: readonly DigestDecision[];
    readonly cost: DigestCost;
  },
): GoalDigestDto {
  const { all, facts } = read;
  const tasks = all.filter((t) => t.status !== TaskStatus.Cancelled);

  const done = tasks.filter((t) => t.status === TaskStatus.Done);
  // A done task is in review until its work reaches the base; with no pull requests it lands at once.
  const merged = done.filter(
    (t) => project.delivery !== Delivery.PullRequest || isMerged(facts.latest.get(t.id)),
  );
  const waitingOn = openCards(read.reads, facts).filter((c) =>
    tasks.some((t) => t.id === c.taskId),
  );
  const waitingOnSomeone = sentRows(read.reads, facts).filter((c) =>
    tasks.some((t) => t.id === c.taskId),
  );
  const open = tasks.filter((t) => t.status === TaskStatus.Open);

  let status: GoalStatusValue;
  if (open.some((t) => isFailed(facts.latest.get(t.id)))) status = GoalStatus.Failed;
  else if (waitingOn.length > 0) status = GoalStatus.WaitingOnYou;
  else if (waitingOnSomeone.length > 0) status = GoalStatus.WaitingOnSomeone;
  else if (open.some((t) => isRunning(facts.latest.get(t.id)))) status = GoalStatus.Running;
  else if (open.some((t) => isQueued(facts.latest.get(t.id)))) status = GoalStatus.Queued;
  else if (tasks.length > 0 && open.length === 0) {
    status = merged.length === done.length ? GoalStatus.Done : GoalStatus.Shipping;
  } else status = hasRun(db, tasks, facts) ? GoalStatus.Idle : GoalStatus.NotStarted;

  const openBatches = new Set<string>();
  for (const task of tasks) {
    const run = facts.latest.get(task.id);
    if (run?.workstream.batchId && hasOpenPullRequest(run)) openBatches.add(run.workstream.batchId);
  }

  return {
    goalId,
    status,
    since,
    progress: {
      merged: merged.length,
      inReview: done.length - merged.length,
      total: tasks.length,
      cancelled: all
        .filter((t) => t.status === TaskStatus.Cancelled)
        .map((t) => ({ taskId: t.id, title: t.title })),
    },
    openPullRequests: openBatches.size,
    workingNow: workingNowOf(tasks, facts),
    team: teamOf(tasks, facts),
    waitingOn: partition(waitingOn, since),
    waitingOnSomeone,
    next: nextOf(db, tasks, facts),
    deviations: partition(deviationsOf(read.deviations, facts), since),
    decisions: partition(read.decisions, since),
    cost: read.cost,
    ungrouped: null,
  };
}

/** Tasks of the project with no goal that are running or failed, under the status rule of a goal. */
export function ungroupedDigest(db: DbReader, projectId: ProjectId): UngroupedDigestDto | null {
  return ungroupedOf(db, projectId, projectReads(db, projectId));
}

function ungroupedOf(
  db: DbReader,
  projectId: ProjectId,
  reads: ProjectReads,
): UngroupedDigestDto | null {
  const tasks = db
    .select()
    .from(schema.tasks)
    .where(
      and(
        eq(schema.tasks.projectId, projectId),
        isNull(schema.tasks.goalId),
        eq(schema.tasks.status, TaskStatus.Open),
      ),
    )
    .orderBy(schema.tasks.boardOrder, schema.tasks.id)
    .all();
  const facts = gatherFacts(db, tasks);
  const shown: { task: TaskRow; run: Run; failed: boolean }[] = [];
  for (const task of tasks) {
    const run = facts.latest.get(task.id);
    if (!run) continue;
    if (isFailed(run)) shown.push({ task, run, failed: true });
    else if (isRunning(run)) shown.push({ task, run, failed: false });
  }
  if (shown.length === 0) return null;
  const failed = shown.filter((s) => s.failed).length;
  const running = shown.length - failed;
  const shownIds = new Set(shown.map((s) => s.task.id));
  const waiting = openCards(reads, facts).some((c) => shownIds.has(c.taskId));
  return {
    goalId: null,
    status: failed > 0 ? GoalStatus.Failed : waiting ? GoalStatus.WaitingOnYou : GoalStatus.Running,
    running,
    failed,
    workstreams: shown
      .sort((a, b) => a.run.workstream.createdAt.localeCompare(b.run.workstream.createdAt))
      .map(({ task, run }) => ({
        workstreamId: run.workstream.id,
        taskId: task.id,
        taskTitle: task.title,
        state: run.workstream.state,
      })),
  };
}

/** How many items a digest's Δ rows hold. */
export const newItemCount = (digest: GoalDigestDto): number =>
  digest.waitingOn.recent.length + digest.deviations.recent.length + digest.decisions.recent.length;

function builderId(db: DbReader): PersonId | null {
  return findPersonByHandle(db, BUILDER_HANDLE)?.id ?? null;
}

/**
 * The digest of a goal the builder is opening: its Δ rows run from the previous view, and the
 * view advances to now. Without a builder there is no view to read or mark.
 */
export function openGoalDigest(ctx: WriteContext, goalId: GoalId): GoalDigestDto {
  getGoal(ctx.tx, goalId);
  const person = builderId(ctx.tx);
  const since = person === null ? null : markGoalViewed(ctx, goalId, person);
  return goalDigest(ctx.tx, goalId, since);
}

/**
 * The project's goals, oldest first, each with its digest and count of new items since the
 * builder last opened it, and the Ungrouped group. Reading the list leaves every view as it was.
 */
export function listGoalSummaries(db: DbReader, projectId: ProjectId): GoalListDto {
  const project = getProject(db, projectId);
  const person = builderId(db);
  const goals = listGoals(db, projectId);
  const ids = goals.map((goal) => goal.id);
  const views = person === null ? new Map<GoalId, string>() : lastGoalViews(db, ids, person);
  const reads = projectReads(db, projectId);
  const digests = goalDigests(db, project, ids, (id) => views.get(id) ?? null, reads);
  return {
    goals: goals.flatMap((goal, i) => {
      const digest = digests[i];
      return digest === undefined ? [] : [{ goal, digest, newItems: newItemCount(digest) }];
    }),
    ungrouped: ungroupedOf(db, projectId, reads),
  };
}
