import {
  CriterionCheck,
  CriterionState,
  EventType,
  GoalBrief,
  GoalState,
  InvalidError,
  mintId,
  NotFoundError,
  TaskStatus,
  type GoalBriefTask,
  type GoalCriterionDto,
  type GoalCriterionId,
  type GoalDto,
  type GoalId,
  type GoalPatch,
  type PersonId,
  type ProjectId,
  type TaskDto,
  type TaskId,
} from '@10db/contracts';
import type { z } from 'zod';
import { and, asc, eq, inArray } from 'drizzle-orm';
import * as schema from '../schema';
import { getProject } from './projects';
import type { DbReader, WriteContext } from './store';
import { getTasks, insertGoalTask, type Placement } from './tasks';
import { BUILDER_HANDLE, getPerson } from './team';

// Goals spec ~/Agents/notes/10db/specs/2026-10-29-10db-goals-design.md §4, §5, §8 (phase 1).

export interface GoalInsert {
  /** The brief's front matter; its `people` are proposals and are not written here. */
  readonly brief: z.input<typeof GoalBrief>;
  /** The notes below the front matter. */
  readonly description?: string;
  /** Absent means the builder. */
  readonly ownerId?: PersonId;
  /**
   * Tasks outside the brief, by the key the caller knows them by: Shape's loose tasks, another
   * goal's tasks, or tasks a conversation converted earlier (Shape spec §6, §11). Absent means none.
   */
  readonly outsideKeys?: ReadonlyMap<string, TaskId>;
  /** For a brief task's key, the outside keys it also depends on (a draft's `dependsOnOutside`). */
  readonly dependsOnOutside?: Readonly<Record<string, readonly string[]>>;
  /**
   * Where a brief task works, given its areas: the daemon's placement rule (`proposePlacement`).
   * Absent means the project's default with no reason.
   */
  readonly placeTask?: (areas: readonly string[]) => Placement;
}

/** What `insertGoal` wrote: the goal, and the task it made for each brief key, in the order written. */
export interface GoalInserted {
  readonly goal: GoalDto;
  readonly taskIds: ReadonlyMap<string, TaskId>;
}

/**
 * Writes a `draft` goal with its tasks, their dependencies and its `unproven` criteria. Brief keys
 * become the TaskIds made here. A brief that breaks a rule (a repeated or unknown key, a dependency
 * cycle, an unknown area or person, an outside key that names nothing) throws, and the caller's
 * transaction leaves nothing behind.
 */
export function insertGoal(
  ctx: WriteContext,
  projectId: ProjectId,
  input: GoalInsert,
): GoalInserted {
  getProject(ctx.tx, projectId);
  const brief = GoalBrief.parse(input.brief);
  const outside = outsideDependencies(ctx.tx, projectId, brief.tasks, input);
  const ownerId = input.ownerId ?? builderId(ctx.tx);
  getPerson(ctx.tx, ownerId);

  const goalId = mintId('Goal');
  ctx.tx
    .insert(schema.goals)
    .values({
      id: goalId,
      projectId,
      title: brief.title,
      objective: brief.objective,
      caresMost: brief.cares_most ?? null,
      description: input.description ?? '',
      ownerId,
      state: GoalState.Draft,
      budget: brief.budget ?? null,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    })
    .run();

  const taskIds = new Map<string, TaskId>();
  for (const task of inDependencyOrder(brief.tasks)) {
    const written = insertGoalTask(
      ctx,
      projectId,
      goalId,
      {
        title: task.title,
        why: task.why,
        description: task.description,
        acceptanceCriteria: task.criteria,
        areas: task.areas,
        external: task.external,
        // inDependencyOrder put every task this one depends on before it.
        dependsOn: [
          ...task.depends_on.flatMap((key) => taskIds.get(key) ?? []),
          ...(outside.get(task.key) ?? []),
        ],
      },
      input.placeTask?.(task.areas),
    );
    taskIds.set(task.key, written.id);
  }

  brief.criteria.forEach((criterion, position) => {
    const where = `Criterion ${String(position + 1)}`;
    let taskId: TaskId | null = null;
    if ('task' in criterion) {
      const named = taskIds.get(criterion.task);
      if (named === undefined)
        throw new InvalidError(`${where}: no task has the key ${criterion.task}`);
      taskId = named;
    }
    ctx.tx
      .insert(schema.goalCriteria)
      .values({
        id: mintId('GoalCriterion'),
        goalId,
        position,
        text: criterion.text,
        check: criterion.check,
        taskId,
        command: criterion.check === CriterionCheck.Command ? (criterion.command ?? null) : null,
        commandApproved: false,
        personId:
          criterion.check === CriterionCheck.Accept && criterion.person !== undefined
            ? personNamed(ctx.tx, criterion.person, where)
            : null,
        state: CriterionState.Unproven,
        proof: [],
        createdAt: ctx.now,
        updatedAt: ctx.now,
      })
      .run();
  });

  ctx.emit({
    type: EventType.GoalCreated,
    entityType: 'goal',
    entityId: goalId,
    data: { projectId },
  });
  return { goal: getGoal(ctx.tx, goalId), taskIds };
}

/**
 * Each brief task's outside dependencies as TaskIds. Refuses outside dependencies for a key no task
 * of the brief has, an outside key with no entry, one that is also a brief key, and one naming a
 * task that isn't in the project or was removed.
 */
function outsideDependencies(
  db: DbReader,
  projectId: ProjectId,
  tasks: readonly GoalBriefTask[],
  input: GoalInsert,
): Map<string, TaskId[]> {
  const keys = input.outsideKeys ?? new Map<string, TaskId>();
  const briefKeys = new Set(tasks.map((t) => t.key));
  for (const key of keys.keys())
    if (briefKeys.has(key))
      throw new InvalidError(`The outside key ${key} is also a key of the brief`);
  const resolved = new Map<string, TaskId[]>();
  for (const [taskKey, named] of Object.entries(input.dependsOnOutside ?? {})) {
    if (!briefKeys.has(taskKey))
      throw new InvalidError(`No task of the brief has the key ${taskKey}`);
    if (new Set(named.map((key) => keys.get(key) ?? key)).size !== named.length)
      throw new InvalidError(`Task ${taskKey} depends on the same outside task twice`);
    resolved.set(
      taskKey,
      named.map((key) => {
        const id = keys.get(key);
        if (id === undefined)
          throw new InvalidError(`Task ${taskKey} depends on ${key}, and no task has that key`);
        const task = db
          .select({ projectId: schema.tasks.projectId, status: schema.tasks.status })
          .from(schema.tasks)
          .where(eq(schema.tasks.id, id))
          .get();
        if (task?.projectId !== projectId || task.status === TaskStatus.Cancelled)
          throw new InvalidError(
            `Task ${taskKey} depends on ${key}, which is not a task of this project`,
          );
        return id;
      }),
    );
  }
  return resolved;
}

function builderId(db: DbReader): PersonId {
  const builder = db
    .select({ id: schema.people.id })
    .from(schema.people)
    .where(eq(schema.people.handle, BUILDER_HANDLE))
    .get();
  if (!builder) throw new InvalidError('No owner was given and there is no builder to default to');
  return builder.id;
}

/**
 * An exact handle (unique) wins. Otherwise the name must belong to exactly one person: a name
 * is not unique, and guessing between two people would hand the acceptance to the wrong one.
 */
function personNamed(db: DbReader, name: string, where: string): PersonId {
  const byHandle = db
    .select({ id: schema.people.id })
    .from(schema.people)
    .where(eq(schema.people.handle, name))
    .get();
  if (byHandle) return byHandle.id;
  const byName = db
    .select({ id: schema.people.id })
    .from(schema.people)
    .where(eq(schema.people.name, name))
    .limit(2)
    .all();
  const [person, other] = byName;
  if (!person) throw new InvalidError(`${where}: nobody is called ${name}`);
  if (other)
    throw new InvalidError(
      `${where}: more than one person is called ${name}; name them by handle instead`,
    );
  return person.id;
}

/**
 * The brief's tasks, each after the tasks it depends on and otherwise in brief order. Refuses a
 * repeated key, a dependency on a key no task has, a dependency listed twice, and a cycle.
 */
function inDependencyOrder(tasks: readonly GoalBriefTask[]): GoalBriefTask[] {
  const byKey = new Map<string, GoalBriefTask>();
  for (const task of tasks) {
    if (byKey.has(task.key)) throw new InvalidError(`Two tasks have the key ${task.key}`);
    byKey.set(task.key, task);
  }
  for (const task of tasks) {
    const seen = new Set<string>();
    for (const key of task.depends_on) {
      if (!byKey.has(key))
        throw new InvalidError(`Task ${task.key} depends on ${key}, and no task has that key`);
      if (seen.has(key)) throw new InvalidError(`Task ${task.key} depends on ${key} twice`);
      seen.add(key);
    }
  }

  const ordered: GoalBriefTask[] = [];
  const done = new Set<string>();
  const visiting = new Set<string>();
  const visit = (task: GoalBriefTask): void => {
    if (done.has(task.key)) return;
    if (visiting.has(task.key))
      throw new InvalidError(`The tasks' dependencies form a cycle through ${task.key}`);
    visiting.add(task.key);
    for (const key of task.depends_on) {
      const dependency = byKey.get(key);
      if (dependency) visit(dependency);
    }
    visiting.delete(task.key);
    done.add(task.key);
    ordered.push(task);
  };
  tasks.forEach(visit);
  return ordered;
}

type GoalRow = typeof schema.goals.$inferSelect;
type CriterionRow = typeof schema.goalCriteria.$inferSelect;

const criterionDto = (row: CriterionRow): GoalCriterionDto => ({
  id: row.id,
  goalId: row.goalId,
  text: row.text,
  check: row.check,
  taskId: row.taskId,
  command: row.command,
  commandApproved: row.commandApproved,
  personId: row.personId,
  state: row.state,
  proof: row.proof,
  provenAt: row.provenAt,
  provenBy: row.provenBy,
});

/** The goals' DTOs in the rows' order, their criteria and their tasks each read once for the list. */
function toGoalDtos(db: DbReader, rows: readonly GoalRow[]): GoalDto[] {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const criteria = new Map<GoalId, CriterionRow[]>();
  for (const c of db
    .select()
    .from(schema.goalCriteria)
    .where(inArray(schema.goalCriteria.goalId, ids))
    .orderBy(asc(schema.goalCriteria.goalId), asc(schema.goalCriteria.position))
    .all())
    criteria.set(c.goalId, [...(criteria.get(c.goalId) ?? []), c]);
  const taskIds = new Map<GoalId, TaskId[]>();
  for (const t of db
    .select({ id: schema.tasks.id, goalId: schema.tasks.goalId })
    .from(schema.tasks)
    .where(inArray(schema.tasks.goalId, ids))
    .orderBy(asc(schema.tasks.boardOrder), asc(schema.tasks.id))
    .all())
    if (t.goalId !== null) taskIds.set(t.goalId, [...(taskIds.get(t.goalId) ?? []), t.id]);
  return rows.map((row) => ({
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    objective: row.objective,
    caresMost: row.caresMost,
    description: row.description,
    ownerId: row.ownerId,
    state: row.state,
    budget: row.budget,
    criteria: (criteria.get(row.id) ?? []).map(criterionDto),
    taskIds: taskIds.get(row.id) ?? [],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));
}

/** A goal's tasks in board order, cancelled ones included: the digest lists them apart. */
function goalTaskRows(db: DbReader, goalId: GoalId) {
  return db
    .select({ id: schema.tasks.id })
    .from(schema.tasks)
    .where(eq(schema.tasks.goalId, goalId))
    .orderBy(asc(schema.tasks.boardOrder), asc(schema.tasks.id))
    .all();
}

export function getGoal(db: DbReader, id: GoalId): GoalDto {
  const row = db.select().from(schema.goals).where(eq(schema.goals.id, id)).get();
  if (!row) throw new NotFoundError('goal', id);
  const [dto] = toGoalDtos(db, [row]);
  if (dto === undefined) throw new NotFoundError('goal', id);
  return dto;
}

/**
 * Changes a goal's words in one transaction (`GoalPatch`). Criteria keep their order; removals close
 * the gap and added ones go last, so `position` stays contiguous. Throws NotFoundError for an unknown
 * goal and InvalidError for a criterion that is not the goal's or is already proven.
 */
export function updateGoal(ctx: WriteContext, goalId: GoalId, patch: GoalPatch): GoalDto {
  const goal = getGoal(ctx.tx, goalId);
  const changes = {
    ...(patch.title === undefined ? {} : { title: patch.title }),
    ...(patch.objective === undefined ? {} : { objective: patch.objective }),
    ...(patch.caresMost === undefined ? {} : { caresMost: patch.caresMost || null }),
    ...(patch.description === undefined ? {} : { description: patch.description }),
  };
  if (patch.criteria !== undefined) editCriteria(ctx, goal, patch.criteria);
  ctx.tx
    .update(schema.goals)
    .set({ ...changes, updatedAt: ctx.now })
    .where(eq(schema.goals.id, goalId))
    .run();
  ctx.emit({
    type: EventType.GoalChanged,
    entityType: 'goal',
    entityId: goalId,
    data: { projectId: goal.projectId },
  });
  return getGoal(ctx.tx, goalId);
}

function editCriteria(
  ctx: WriteContext,
  goal: GoalDto,
  entries: NonNullable<GoalPatch['criteria']>,
): void {
  const byId = new Map(goal.criteria.map((c) => [c.id, c]));
  const kept = new Set<string>();
  for (const entry of entries) {
    if (entry.id === undefined) continue;
    const found = byId.get(entry.id);
    if (found === undefined)
      throw new InvalidError(`Criterion ${entry.id} is not a criterion of this goal`);
    if (found.state !== CriterionState.Unproven)
      throw new InvalidError(`"${found.text}" is already proven, so it can't be changed`);
    if (kept.has(entry.id)) throw new InvalidError(`Criterion ${entry.id} is listed twice`);
    kept.add(entry.id);
  }
  const removed = goal.criteria.filter(
    (c) => c.state === CriterionState.Unproven && !kept.has(c.id),
  );
  if (removed.length > 0)
    ctx.tx
      .delete(schema.goalCriteria)
      .where(
        inArray(
          schema.goalCriteria.id,
          removed.map((c) => c.id),
        ),
      )
      .run();
  for (const entry of entries)
    if (entry.id !== undefined)
      ctx.tx
        .update(schema.goalCriteria)
        .set({ text: entry.text, updatedAt: ctx.now })
        .where(eq(schema.goalCriteria.id, entry.id))
        .run();

  const survivors = goal.criteria.filter((c) => !removed.includes(c));
  // The unique (goal, position) index forbids two rows sharing a slot mid-update, so park each row
  // out of range first.
  const park = goal.criteria.length + entries.length;
  survivors.forEach((c, i) =>
    ctx.tx
      .update(schema.goalCriteria)
      .set({ position: park + i })
      .where(eq(schema.goalCriteria.id, c.id))
      .run(),
  );
  survivors.forEach((c, i) =>
    ctx.tx
      .update(schema.goalCriteria)
      .set({ position: i })
      .where(eq(schema.goalCriteria.id, c.id))
      .run(),
  );
  entries
    .filter((e) => e.id === undefined)
    .forEach((entry, i) =>
      ctx.tx
        .insert(schema.goalCriteria)
        .values({
          id: mintId('GoalCriterion'),
          goalId: goal.id,
          position: survivors.length + i,
          text: entry.text,
          check: CriterionCheck.Accept,
          taskId: null,
          command: null,
          commandApproved: false,
          personId: null,
          state: CriterionState.Unproven,
          proof: [],
          createdAt: ctx.now,
          updatedAt: ctx.now,
        })
        .run(),
    );
}

/** Names another task as the one that proves a criterion, as Split Back does. */
export function setGoalCriterionTask(
  ctx: WriteContext,
  criterionId: GoalCriterionId,
  taskId: TaskId,
): void {
  const rows = ctx.tx
    .update(schema.goalCriteria)
    .set({ taskId, updatedAt: ctx.now })
    .where(eq(schema.goalCriteria.id, criterionId))
    .returning({ goalId: schema.goalCriteria.goalId })
    .all();
  for (const { goalId } of rows)
    ctx.emit({
      type: EventType.GoalChanged,
      entityType: 'goal',
      entityId: goalId,
      data: { projectId: getGoal(ctx.tx, goalId).projectId },
    });
}

/** The project's goals, oldest first. */
export function listGoals(db: DbReader, projectId: ProjectId): GoalDto[] {
  return toGoalDtos(
    db,
    db
      .select()
      .from(schema.goals)
      .where(eq(schema.goals.projectId, projectId))
      .orderBy(asc(schema.goals.createdAt), asc(schema.goals.id))
      .all(),
  );
}

/**
 * A project's goals that are being worked (running or waiting) as a title and an objective, oldest first: what a
 * Radar run is told the builder is after, without building each goal's whole DTO.
 */
export function listActiveGoalLines(
  db: DbReader,
  projectId: ProjectId,
): { readonly title: string; readonly objective: string }[] {
  return db
    .select({ title: schema.goals.title, objective: schema.goals.objective })
    .from(schema.goals)
    .where(
      and(
        eq(schema.goals.projectId, projectId),
        inArray(schema.goals.state, [GoalState.Running, GoalState.Waiting]),
      ),
    )
    .orderBy(asc(schema.goals.createdAt), asc(schema.goals.id))
    .all();
}

/** When the person last opened each of the goals, read in one query; a goal never opened has no entry. */
export function lastGoalViews(
  db: DbReader,
  goalIds: readonly GoalId[],
  personId: PersonId,
): Map<GoalId, string> {
  if (goalIds.length === 0) return new Map();
  return new Map(
    db
      .select({ goalId: schema.goalViews.goalId, openedAt: schema.goalViews.openedAt })
      .from(schema.goalViews)
      .where(
        and(
          inArray(schema.goalViews.goalId, [...goalIds]),
          eq(schema.goalViews.personId, personId),
        ),
      )
      .all()
      .map((row) => [row.goalId, row.openedAt]),
  );
}

/** A goal's tasks in board order, cancelled ones included (progress lists them apart, §8). */
export function listGoalTasks(db: DbReader, goalId: GoalId): TaskDto[] {
  getGoal(db, goalId);
  return getTasks(
    db,
    goalTaskRows(db, goalId).map(({ id }) => id),
  );
}

/** When the person last opened the goal in Factory; null before the first time. */
export function lastGoalView(db: DbReader, goalId: GoalId, personId: PersonId): string | null {
  const row = db
    .select({ openedAt: schema.goalViews.openedAt })
    .from(schema.goalViews)
    .where(and(eq(schema.goalViews.goalId, goalId), eq(schema.goalViews.personId, personId)))
    .get();
  return row?.openedAt ?? null;
}

/**
 * A visit lasts while the goal is opened again within this long of its last opening. A refetch or
 * a remount during it answers the window the visit began with; after a quiet spell the next
 * opening starts a new visit.
 */
export const VISIT_GAP_MS = 30 * 60_000;

/**
 * A visit also ends this long after it began, however often the goal is opened in between (every
 * row click opens it), so 'since you left' never reaches back past hours of viewing.
 */
export const VISIT_MAX_MS = 2 * 60 * 60_000;

/**
 * Marks the goal opened by the person now and answers where the Δ window starts: the mark before
 * this visit began (null on the first visit). An opening within `VISIT_GAP_MS` of the last one
 * continues its visit, so a refresh keeps the rows the builder was reading (§8), unless the visit
 * began more than `VISIT_MAX_MS` ago; otherwise the last mark closes and the window starts there.
 * `openedAt` always moves to now, which keeps the goal list's count of new items at zero after an
 * opening.
 */
export function markGoalViewed(
  ctx: WriteContext,
  goalId: GoalId,
  personId: PersonId,
): string | null {
  getGoal(ctx.tx, goalId);
  getPerson(ctx.tx, personId);
  const row = ctx.tx
    .select()
    .from(schema.goalViews)
    .where(and(eq(schema.goalViews.goalId, goalId), eq(schema.goalViews.personId, personId)))
    .get();
  const now = Date.parse(ctx.now);
  const continuing =
    row !== undefined &&
    now - Date.parse(row.openedAt) <= VISIT_GAP_MS &&
    now - Date.parse(row.visitStartedAt ?? row.openedAt) <= VISIT_MAX_MS;
  const since = row === undefined ? null : continuing ? row.visitSince : row.openedAt;
  const visitStartedAt = continuing ? (row.visitStartedAt ?? row.openedAt) : ctx.now;
  ctx.tx
    .insert(schema.goalViews)
    .values({ goalId, personId, openedAt: ctx.now, visitSince: since, visitStartedAt })
    .onConflictDoUpdate({
      target: [schema.goalViews.goalId, schema.goalViews.personId],
      set: { openedAt: ctx.now, visitSince: since, visitStartedAt },
    })
    .run();
  return since;
}
