import {
  effectiveRigor,
  EventType,
  JudgeDecision,
  JudgeOutcome,
  Rigor,
  TaskStatus,
  ALL_RIGORS,
  type GoalId,
  type ProjectId,
  type RigorFiguresDto,
  type RigorFiguresPeriod,
  type RigorFiguresRowDto,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import { and, asc, count, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import * as schema from '../schema';
import type { DbReader } from './store';
import { rigorInputs } from './tasks';

// What each rigor's finished work took, computed from the tasks, their workstreams' steps, sessions,
// batches and the judge's call log. Nothing is stored: the figures are recomputed on each read, in a
// fixed number of queries however many tasks are done: each table is read once for the whole window,
// grouped where the figure is a count.

const DAY_MS = 86_400_000;

/** What `step.changed` records as `sentBackBy` when the builder, not a reviewer, sent the work back. */
const BUILDER_SENT_BACK = 'builder';
/** What it records when the acceptance check sent the work back: not a reviewer's send-back either. */
const ACCEPTANCE_SENT_BACK = 'acceptance';

/** A task done in the window and what its figures read from it. */
interface DoneTask {
  readonly id: TaskId;
  readonly goalId: GoalId | null;
  readonly updatedAt: string;
  readonly effectiveRigor: Rigor;
}

/** What one done task took. */
interface TaskWork {
  readonly task: DoneTask;
  readonly steps: number;
  readonly sessions: number;
  readonly sentBack: number;
  readonly shippedWithFindings: boolean;
  readonly pullRequests: ReadonlySet<string>;
}

function average(values: readonly number[]): number | null {
  return values.length === 0 ? null : values.reduce((sum, v) => sum + v, 0) / values.length;
}

/**
 * The tasks that could have become done in the window: done, outside every pass, and last updated in it.
 * A task still in a Workbench pass never ran a rigor's plan, so it measures nothing about the rigor.
 */
function doneCandidates(projectId: ProjectId, from: number) {
  return and(
    eq(schema.tasks.projectId, projectId),
    eq(schema.tasks.status, TaskStatus.Done),
    isNull(schema.tasks.passId),
    gte(schema.tasks.updatedAt, new Date(from).toISOString()),
  );
}

/**
 * When each task became done: its last logged change to done (a task reopened by a merge run and done
 * again counts when it finished), else its last update, for a task whose change was never logged.
 */
function doneTimes(
  db: DbReader,
  tasks: readonly DoneTask[],
  candidates: ReturnType<typeof doneCandidates>,
): Map<TaskId, number> {
  const out = new Map<TaskId, number>();
  if (tasks.length === 0) return out;
  const events = db
    .select({ entityId: schema.events.entityId, at: schema.events.at })
    .from(schema.events)
    .where(
      and(
        eq(schema.events.entityType, 'task'),
        eq(schema.events.type, EventType.TaskChanged),
        sql`json_extract(${schema.events.data}, '$.status') = ${TaskStatus.Done}`,
        inArray(
          schema.events.entityId,
          db.select({ id: schema.tasks.id }).from(schema.tasks).where(candidates),
        ),
      ),
    )
    .orderBy(asc(schema.events.seq))
    .all();
  const last = new Map<string, number>();
  for (const event of events) last.set(event.entityId, Date.parse(event.at));
  for (const task of tasks) out.set(task.id, last.get(task.id) ?? Date.parse(task.updatedAt));
  return out;
}

/**
 * The steps, sessions, send-backs, findings and pull requests of each task's workstreams. The runs are
 * read for every candidate task and the figures built for `tasks` alone, so a run of a task that was done
 * but not in the window is read and ignored.
 */
function workOf(
  db: DbReader,
  tasks: readonly DoneTask[],
  candidates: ReturnType<typeof doneCandidates>,
): TaskWork[] {
  if (tasks.length === 0) return [];
  // A run in a pass's batch is the pass's, not the rigor's: a task taken out of a pass keeps it on the task.
  const ownRun = and(
    inArray(
      schema.workstreams.taskId,
      db.select({ id: schema.tasks.id }).from(schema.tasks).where(candidates),
    ),
    isNull(schema.batches.passId),
  );
  const workstreams = db
    .select({
      id: schema.workstreams.id,
      taskId: schema.workstreams.taskId,
      steps: schema.workstreams.steps,
      prUrl: schema.batches.prUrl,
    })
    .from(schema.workstreams)
    .leftJoin(schema.batches, eq(schema.batches.id, schema.workstreams.batchId))
    .where(ownRun)
    .all();

  const sessionsOf = new Map<WorkstreamId, number>();
  for (const s of db
    .select({ workstreamId: schema.sessions.workstreamId, n: count() })
    .from(schema.sessions)
    .innerJoin(schema.workstreams, eq(schema.workstreams.id, schema.sessions.workstreamId))
    .leftJoin(schema.batches, eq(schema.batches.id, schema.workstreams.batchId))
    .where(ownRun)
    .groupBy(schema.sessions.workstreamId)
    .all()) {
    if (s.workstreamId !== null) sessionsOf.set(s.workstreamId, s.n);
  }

  // A reviewer's send-back is logged with the role that sent it; a builder's own send-back and a gate
  // failure are not the rigor's reviews. `sentBack` on the step is reset by a retry, so it is not read.
  const sentBackBy = sql`json_extract(${schema.events.data}, '$.sentBackBy')`;
  const reviewerSendBacks = new Map<string, number>();
  for (const s of db
    .select({ entityId: schema.events.entityId, n: count() })
    .from(schema.events)
    .innerJoin(schema.workstreams, eq(schema.workstreams.id, schema.events.entityId))
    .leftJoin(schema.batches, eq(schema.batches.id, schema.workstreams.batchId))
    .where(
      and(
        eq(schema.events.entityType, 'workstream'),
        eq(schema.events.type, EventType.StepChanged),
        sql`json_type(${schema.events.data}, '$.sentBackBy') = 'text'`,
        sql`${sentBackBy} <> ${BUILDER_SENT_BACK}`,
        sql`${sentBackBy} <> ${ACCEPTANCE_SENT_BACK}`,
        ownRun,
      ),
    )
    .groupBy(schema.events.entityId)
    .all())
    reviewerSendBacks.set(s.entityId, s.n);

  const runsOf = new Map<TaskId, typeof workstreams>();
  for (const w of workstreams) runsOf.set(w.taskId, [...(runsOf.get(w.taskId) ?? []), w]);
  return tasks.map((task) => {
    const own = runsOf.get(task.id) ?? [];
    const steps = own.flatMap((w) => w.steps);
    return {
      task,
      steps: steps.filter((s) => s.startedAt !== null).length,
      sessions: own.reduce((n, w) => n + (sessionsOf.get(w.id) ?? 0), 0),
      sentBack: own.reduce((n, w) => n + (reviewerSendBacks.get(w.id) ?? 0), 0),
      shippedWithFindings: steps.some((s) => s.shippedAtLimit !== undefined),
      pullRequests: new Set(own.flatMap((w) => (w.prUrl ? [w.prUrl] : []))),
    };
  });
}

/** The tasks' own average of `figure`; null with no task. */
const perTask = (work: readonly TaskWork[], figure: (w: TaskWork) => number): number | null =>
  average(work.map(figure));

/**
 * For each goal with a task in `work`, the goal's tasks in `work` summed by `total`, averaged over those
 * goals; null when no task is in a goal.
 */
function perGoal(
  work: readonly TaskWork[],
  total: (tasks: readonly TaskWork[]) => number,
): number | null {
  const byGoal = new Map<GoalId, TaskWork[]>();
  for (const w of work) {
    const goalId = w.task.goalId;
    if (goalId === null) continue;
    byGoal.set(goalId, [...(byGoal.get(goalId) ?? []), w]);
  }
  return average([...byGoal.values()].map(total));
}

const sum = (tasks: readonly TaskWork[], figure: (w: TaskWork) => number): number =>
  tasks.reduce((n, w) => n + figure(w), 0);

const distinctPullRequests = (tasks: readonly TaskWork[]): number =>
  new Set(tasks.flatMap((w) => [...w.pullRequests])).size;

function row(rigor: RigorFiguresRowDto['rigor'], work: readonly TaskWork[]): RigorFiguresRowDto {
  return {
    rigor,
    tasksDone: work.length,
    stepsPerTask: perTask(work, (w) => w.steps),
    sessionsPerTask: perTask(work, (w) => w.sessions),
    pullRequestsPerTask: perTask(work, (w) => w.pullRequests.size),
    stepsPerGoal: perGoal(work, (t) => sum(t, (w) => w.steps)),
    sessionsPerGoal: perGoal(work, (t) => sum(t, (w) => w.sessions)),
    pullRequestsPerGoal: perGoal(work, distinctPullRequests),
    sentBackPerTask: perTask(work, (w) => w.sentBack),
    shippedWithFindings: perTask(work, (w) => (w.shippedWithFindings ? 1 : 0)),
  };
}

/**
 * What the project's tasks that became done in the last `days` days took, one row per rigor (by the
 * rigor each has now) and one for all of them, and how often the builder overrode the judge's sizing
 * in the same period, over the project's own sizing calls.
 */
export function rigorFigures(
  db: DbReader,
  projectId: ProjectId,
  now: Date,
  days: RigorFiguresPeriod,
): RigorFiguresDto {
  const nowMs = now.getTime();
  const from = nowMs - days * DAY_MS;
  const candidates = doneCandidates(projectId, from);
  const inputs = rigorInputs(db, projectId);
  const done = db
    .select({
      id: schema.tasks.id,
      goalId: schema.tasks.goalId,
      updatedAt: schema.tasks.updatedAt,
      rigor: schema.tasks.rigor,
      kinds: schema.tasks.kinds,
    })
    .from(schema.tasks)
    .where(candidates)
    .all()
    .map(({ rigor, kinds, ...task }): DoneTask => ({
      ...task,
      effectiveRigor: effectiveRigor({
        rigor,
        projectDefault: inputs.projectDefault,
        taskKinds: kinds,
        kinds: inputs.kinds,
      }),
    }));
  const doneAt = doneTimes(db, done, candidates);
  const inWindow = done.filter((t) => {
    const at = doneAt.get(t.id) ?? 0;
    return at >= from && at <= nowMs;
  });
  const work = workOf(db, inWindow, candidates);

  const calls = new Map(
    db
      .select({ outcome: schema.judgeCalls.outcome, n: count() })
      .from(schema.judgeCalls)
      .innerJoin(schema.tasks, eq(schema.tasks.id, schema.judgeCalls.taskId))
      .where(
        and(
          eq(schema.tasks.projectId, projectId),
          eq(schema.judgeCalls.decision, JudgeDecision.TaskRigor),
          inArray(schema.judgeCalls.outcome, [JudgeOutcome.Acted, JudgeOutcome.Overridden]),
          gte(schema.judgeCalls.createdAt, new Date(from).toISOString()),
          lte(schema.judgeCalls.createdAt, now.toISOString()),
        ),
      )
      .groupBy(schema.judgeCalls.outcome)
      .all()
      .map((c) => [c.outcome, c.n]),
  );
  const acted = calls.get(JudgeOutcome.Acted) ?? 0;
  const overridden = calls.get(JudgeOutcome.Overridden) ?? 0;
  return {
    period: days,
    rows: [
      ...Object.values(Rigor).map((rigor) =>
        row(
          rigor,
          work.filter((w) => w.task.effectiveRigor === rigor),
        ),
      ),
      row(ALL_RIGORS, work),
    ],
    judgeOverride: acted + overridden === 0 ? null : { calls: acted + overridden, overridden },
  };
}
