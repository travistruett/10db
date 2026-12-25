import {
  ConflictError,
  InvalidError,
  JudgeCallId,
  JudgeDecision,
  JudgeOutcome,
  ShapeId,
  ShapeMessageAuthor,
  ShapeMessageKind,
  ShapeProposalBody,
  ShapeProposalId,
  ShapeProposalKind,
  ShapeProposalState,
  TaskSize,
  TaskStatus,
  TITLE_MAX,
  type GoalBrief,
  type GoalBriefTask,
  type PlanGoal,
  type PlanGoalTask,
  type ShapeMergedTaskDto,
  type TaskId,
} from '@10db/contracts';
import {
  deleteAppSetting,
  getAppSetting,
  getGoal,
  getProject,
  getShape,
  getShapeProposal,
  getTask,
  getTaskByExternal,
  insertGoalTask,
  insertShapeMessage,
  latestWorkstreamOf,
  listShapeAttachments,
  listShapeLinks,
  listShapeProposals,
  openDependentsOf,
  recordJudgeCallTask,
  recordJudgeOutcome,
  repointShapeLink,
  rewriteUnstartedTask,
  setAppSetting,
  setGoalCriterionTask,
  setTaskDependencies,
  type DbReader,
  type ShapeProposalRow,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';
import { oneLine } from '../folders';
import type { Judge, NoulQuestion } from '../judge';
import { proposePlacement } from '../placement';
import { PIN_IMPORTED, PIN_WHOLE_ROW } from './rounds';
import { proposedSizes } from './sizing';

// Right-sized work §11. At Convert the judge may say that some of a goal's small tasks are one task.
// Rules go first: only size S tasks of the same areas that nothing else names or pins are asked about.
// The merge is recorded beside the task, and Split Back writes the plan's tasks again.

/** What a call's row records: the group is one task, or its tasks stay as proposed. */
export const TaskMergeAnswer = { OneTask: 'one_task', Separate: 'separate' } as const;
export type TaskMergeAnswer = (typeof TaskMergeAnswer)[keyof typeof TaskMergeAnswer];

/** A merged task stays under this many hours: the most a medium one takes. */
const MERGED_HOURS_MAX = 3;

export type TaskMergeJudge = Pick<Judge, 'assess' | 'ready' | 'off'>;

/** A group of one goal proposal's tasks that the judge said are one task. */
export interface TaskMerge {
  readonly proposalId: ShapeProposalId;
  /** The plan's task keys, in plan order; the task is written under the first. */
  readonly keys: readonly string[];
  readonly callId: JudgeCallId;
  /** The row as it was asked about, so a row that changed since is not merged. */
  readonly asked: string;
}

/** The row's content and pins, as one string to compare. */
export const askedAbout = (row: ShapeProposalRow): string => JSON.stringify([row.body, row.pinned]);

const MergeRecord = z.object({
  callId: JudgeCallId,
  shapeId: ShapeId,
  proposalId: ShapeProposalId,
  keys: z.array(z.string()).min(2),
});

const mergeSetting = (taskId: TaskId): string => `task-merge:${taskId}`;
/** The keys of a goal proposal the builder split back; they are not asked about again. */
const splitSetting = (proposalId: ShapeProposalId): string => `task-merge-split:${proposalId}`;

function mergeRecordOf(db: DbReader, taskId: TaskId): z.infer<typeof MergeRecord> | null {
  const parsed = MergeRecord.safeParse(getAppSetting(db, mergeSetting(taskId)));
  return parsed.success ? parsed.data : null;
}

function splitKeysOf(db: DbReader, proposalId: ShapeProposalId): readonly string[] {
  const parsed = z.array(z.string()).safeParse(getAppSetting(db, splitSetting(proposalId)));
  return parsed.success ? parsed.data : [];
}

/** Whether the goal's own dependencies stay free of cycles with each group as one task. */
function acyclic(
  tasks: readonly PlanGoalTask[],
  groups: readonly (readonly PlanGoalTask[])[],
): boolean {
  const merged = new Map<string, string>();
  for (const group of groups)
    for (const task of group) merged.set(task.key, group.map((t) => t.key).join('\n'));
  const node = (key: string): string => merged.get(key) ?? key;
  const edges = new Map<string, string[]>();
  for (const task of tasks) {
    const from = node(task.key);
    const to = task.depends_on.map(node).filter((n) => n !== from);
    edges.set(from, [...(edges.get(from) ?? []), ...to]);
  }
  const done = new Set<string>();
  const visiting = new Set<string>();
  const visit = (n: string): boolean => {
    if (done.has(n)) return true;
    if (visiting.has(n)) return false;
    visiting.add(n);
    if (!(edges.get(n) ?? []).every(visit)) return false;
    visiting.delete(n);
    done.add(n);
    return true;
  };
  return [...edges.keys()].every(visit);
}

/** The groups of a goal proposal's tasks the rules let the judge be asked about. */
function candidateGroups(db: DbReader, row: ShapeProposalRow, goal: PlanGoal): PlanGoalTask[][] {
  if (row.pinned.includes(PIN_WHOLE_ROW) || row.pinned.includes(PIN_IMPORTED)) return [];
  if (row.pinned.includes('tasks')) return [];
  // A task something else names by its key keeps that key as its own.
  const named = new Set<string>(splitKeysOf(db, row.id));
  for (const other of listShapeProposals(db, row.shapeId)) {
    if (other.state !== ShapeProposalState.Pending) continue;
    if (other.kind === ShapeProposalKind.Landing)
      for (const key of ShapeProposalBody.landing.parse(other.body).keys) named.add(key);
    if (other.kind === ShapeProposalKind.Question) {
      const { about } = ShapeProposalBody.question.parse(other.body);
      if (about !== undefined) named.add(about);
    }
  }
  for (const attachment of listShapeAttachments(db, row.shapeId)) named.add(attachment.key);

  const sizes = proposedSizes(db, getShape(db, row.shapeId).projectId, row);
  const byAreas = new Map<string, { task: PlanGoalTask; hours: number }[]>();
  for (const task of goal.tasks) {
    const sized = sizes.get(task.key);
    if (sized?.size !== TaskSize.S) continue;
    if (task.external !== undefined || task.planRef !== undefined || named.has(task.key)) continue;
    if (row.pinned.some((pin) => pin.startsWith(`tasks.${task.key}.`))) continue;
    const areas = [...new Set(task.areas)].sort().join('\n');
    byAreas.set(areas, [...(byAreas.get(areas) ?? []), { task, hours: sized.hours }]);
  }

  const groups: PlanGoalTask[][] = [];
  for (const alike of byAreas.values()) {
    const chunks: { tasks: PlanGoalTask[]; hours: number }[] = [];
    for (const { task, hours } of alike) {
      const last = chunks.at(-1);
      if (last !== undefined && last.hours + hours < MERGED_HOURS_MAX) {
        last.tasks.push(task);
        last.hours += hours;
      } else chunks.push({ tasks: [task], hours });
    }
    for (const { tasks } of chunks)
      if (tasks.length > 1 && acyclic(goal.tasks, [...groups, tasks])) groups.push(tasks);
  }
  return groups;
}

const ONE_TASK: NoulQuestion = {
  instructions:
    'A plan splits one goal into the small tasks in `tasks`, which touch the same areas. Should they be one task, done by one agent and reviewed as one change?',
  criteria: {
    true: 'They are parts of one change: doing or reviewing one without the others makes little sense.',
    false: 'Each is worth doing, reviewing and landing on its own.',
  },
};

/**
 * Asks about each group of the selected goal proposals and answers those to merge. With no judge to
 * ask, none: the tasks are made as proposed.
 */
export async function askTaskMerges(
  judge: TaskMergeJudge,
  db: DbReader,
  shapeId: ShapeId,
  proposalIds: ReadonlySet<ShapeProposalId>,
): Promise<TaskMerge[]> {
  if (judge.off) return [];
  const asking = listShapeProposals(db, shapeId)
    .filter(
      (row) =>
        proposalIds.has(row.id) &&
        row.kind === ShapeProposalKind.Goal &&
        row.state === ShapeProposalState.Pending,
    )
    .flatMap((row) => {
      const goal = ShapeProposalBody.goal.parse(row.body);
      return candidateGroups(db, row, goal).map((tasks) => ({ row, goal, tasks }));
    });
  if (asking.length === 0) return [];
  const { projectId } = getShape(db, shapeId);
  if (!(await judge.ready(JudgeDecision.TaskMerge, { projectId }))) return [];

  const answers = await Promise.all(
    asking.map(async ({ row, goal, tasks }): Promise<TaskMerge | null> => {
      const answer = await judge.assess({
        decision: JudgeDecision.TaskMerge,
        state: {
          goal: { title: goal.title, objective: goal.objective },
          tasks: tasks.map((t) => ({
            title: t.title,
            why: t.why,
            description: t.description,
            criteria: t.criteria,
            areas: t.areas,
          })),
        },
        questions: { [TaskMergeAnswer.OneTask]: ONE_TASK },
        read: (probabilities, floor) => {
          // An unanswered question is no evidence either way.
          const p = probabilities[TaskMergeAnswer.OneTask] ?? 0.5;
          if (p >= floor)
            return { answer: TaskMergeAnswer.OneTask, confidence: p, outcome: JudgeOutcome.Acted };
          return {
            answer: TaskMergeAnswer.Separate,
            confidence: 1 - p,
            outcome: 1 - p >= floor ? JudgeOutcome.Acted : JudgeOutcome.BelowFloor,
          };
        },
        projectId,
      });
      if (answer.kind !== 'answered') return null;
      if ((answer.probabilities[TaskMergeAnswer.OneTask] ?? 0.5) < answer.floor) return null;
      return {
        proposalId: row.id,
        keys: tasks.map((t) => t.key),
        callId: answer.callId,
        asked: askedAbout(row),
      };
    }),
  );
  return answers.flatMap((merge) => merge ?? []);
}

/** One task's words, made from the plan tasks it stands for. */
function joined(first: GoalBriefTask, members: readonly GoalBriefTask[]): GoalBriefTask {
  const why = members.find((m) => m.why !== '')?.why ?? '';
  return {
    key: first.key,
    areas: first.areas,
    title: oneLine(members.map((m) => m.title).join('; '), TITLE_MAX),
    why,
    description: members
      .map((m) =>
        [`## ${m.title}`, m.why === why ? '' : m.why, m.description]
          .filter((part) => part !== '')
          .join('\n\n'),
      )
      .join('\n\n'),
    criteria: [...new Set(members.flatMap((m) => m.criteria))],
    depends_on: [],
  };
}

/**
 * The brief and its outside dependencies with each merge's tasks written as one under its first key,
 * and every mention of the others pointing there.
 */
export function mergedBrief(
  brief: GoalBrief,
  outside: Readonly<Record<string, readonly string[]>>,
  merges: readonly TaskMerge[],
): { brief: GoalBrief; outside: Record<string, string[]> } {
  const into = new Map<string, string>();
  for (const { keys } of merges) {
    const [first] = keys;
    if (first !== undefined) for (const key of keys) into.set(key, first);
  }
  const to = (key: string): string => into.get(key) ?? key;
  const tasks = brief.tasks.flatMap((task) => {
    if (to(task.key) !== task.key) return [];
    const members = brief.tasks.filter((m) => to(m.key) === task.key);
    const dependsOn = [...new Set(members.flatMap((m) => m.depends_on).map(to))].filter(
      (key) => key !== task.key,
    );
    return [{ ...(members.length === 1 ? task : joined(task, members)), depends_on: dependsOn }];
  });
  const merged: Record<string, string[]> = {};
  for (const [key, named] of Object.entries(outside))
    merged[to(key)] = [...new Set([...(merged[to(key)] ?? []), ...named])];
  return {
    brief: {
      ...brief,
      tasks,
      criteria: brief.criteria.map((c) => ('task' in c ? { ...c, task: to(c.task) } : c)),
    },
    outside: merged,
  };
}

/** Records what a merge made, so Split Back can take it apart and the call names its task. */
export function recordTaskMerge(
  ctx: WriteContext,
  shapeId: ShapeId,
  taskId: TaskId,
  merge: TaskMerge,
): void {
  setAppSetting(ctx, mergeSetting(taskId), {
    callId: merge.callId,
    shapeId,
    proposalId: merge.proposalId,
    keys: [...merge.keys],
  });
  recordJudgeCallTask(ctx, merge.callId, taskId);
  insertShapeMessage(ctx, shapeId, {
    author: ShapeMessageAuthor.Note,
    kind: ShapeMessageKind.Event,
    body: `Made one task of ${String(merge.keys.length)}: “${getTask(ctx.tx, taskId).title}”. Split Back on its goal takes them apart.`,
  });
}

/** Marks calls whose merge was never written: Convert was refused, or the row changed meanwhile. */
export function stopTaskMerges(ctx: WriteContext, merges: readonly TaskMerge[]): void {
  for (const { callId } of merges) recordJudgeOutcome(ctx, callId, JudgeOutcome.Stopped);
}

const unstarted = (db: DbReader, taskId: TaskId): boolean =>
  getTask(db, taskId).status === TaskStatus.Open && latestWorkstreamOf(db, taskId) === undefined;

/** The merged tasks among a goal proposal's, for its card. */
export function mergedTasks(db: DbReader, taskIds: readonly TaskId[]): ShapeMergedTaskDto[] {
  return taskIds.flatMap((taskId) => {
    const record = mergeRecordOf(db, taskId);
    if (record === null || getTask(db, taskId).status === TaskStatus.Cancelled) return [];
    return [{ taskId, keys: record.keys, canSplit: unstarted(db, taskId) }];
  });
}

/**
 * Split Back: the builder's override of a merge, while nothing has started the task. The merged task
 * becomes the first plan task again, the others are written beside it, and what waited on the one
 * waits on the parts the plan named.
 */
export function splitBack(
  ctx: WriteContext,
  shapeId: ShapeId,
  taskId: TaskId,
  joiningProblem: (taskId: TaskId) => string | null,
): void {
  const record = mergeRecordOf(ctx.tx, taskId);
  if (record?.shapeId !== shapeId)
    throw new InvalidError(`${taskId} is not a task this plan made from several`);
  const merged = getTask(ctx.tx, taskId);
  if (!unstarted(ctx.tx, taskId))
    throw new ConflictError(`${merged.title} has started, so it stays one task`);
  const joining = joiningProblem(taskId);
  if (joining !== null) throw new ConflictError(joining);
  const { goalId } = merged;
  if (goalId === null || goalId === undefined)
    throw new ConflictError(`${merged.title} is no longer in its goal, so it stays one task`);

  const row = getShapeProposal(ctx.tx, record.proposalId);
  const plan = ShapeProposalBody.goal.parse(row.body);
  const members = record.keys.flatMap((key) => plan.tasks.find((t) => t.key === key) ?? []);
  const [first, ...rest] = members;
  if (first === undefined) throw new InvalidError('The plan no longer holds those tasks');
  const project = getProject(ctx.tx, merged.projectId);

  rewriteUnstartedTask(ctx, taskId, {
    title: first.title,
    why: first.why,
    description: first.description,
    acceptanceCriteria: first.criteria,
  });
  const parts = new Map<string, TaskId>([[first.key, taskId]]);
  for (const member of rest) {
    const written = insertGoalTask(
      ctx,
      project.id,
      goalId,
      {
        title: member.title,
        why: member.why,
        description: member.description,
        acceptanceCriteria: member.criteria,
        areas: member.areas,
        dependsOn: [],
      },
      proposePlacement(project, { areas: member.areas, kinds: [] }),
    );
    parts.set(member.key, written.id);
  }
  const links = listShapeLinks(ctx.tx, shapeId);
  for (const link of links) {
    const part = parts.get(link.key);
    if (link.proposalId === row.id && link.taskId === taskId && part !== undefined)
      repointShapeLink(ctx, link.id, part);
  }

  // Each part waits on what its plan task named, of what the one task waited on and the other parts.
  // What the one task waited on that no plan task named, every part waits on.
  const keyed = new Map<string, TaskId>();
  for (const link of links) if (link.taskId !== null) keyed.set(link.key, link.taskId);
  for (const [key, id] of parts) keyed.set(key, id);
  // A plan task whose issue was already on the Board got no link: Accept let its key stand for that card.
  for (const proposal of listShapeProposals(ctx.tx, shapeId)) {
    const planned =
      proposal.kind === ShapeProposalKind.Goal
        ? ShapeProposalBody.goal.parse(proposal.body).tasks
        : proposal.kind === ShapeProposalKind.Task
          ? [{ key: proposal.key, external: ShapeProposalBody.task.parse(proposal.body).external }]
          : [];
    for (const { key, external } of planned) {
      if (keyed.has(key) || external === undefined) continue;
      const card = getTaskByExternal(ctx.tx, project.id, external);
      if (card !== null) keyed.set(key, card.id);
    }
  }
  const wanted = (member: PlanGoalTask): TaskId[] =>
    [...member.depends_on, ...member.dependsOnOutside].flatMap((key) => keyed.get(key) ?? []);
  const named = new Set(members.flatMap(wanted));
  const may = new Set([...merged.dependsOn, ...parts.values()]);
  const unnamed = merged.dependsOn.filter((id) => !named.has(id));
  for (const member of members) {
    const id = parts.get(member.key);
    if (id !== undefined)
      setTaskDependencies(ctx, id, [...wanted(member).filter((d) => may.has(d)), ...unnamed]);
  }

  const made = new Set(parts.values());
  const rows = new Map(listShapeProposals(ctx.tx, shapeId).map((p) => [p.id, p]));
  /** The keys the plan says a task waits on, from the proposal that made it. */
  const planDependencies = (id: TaskId): string[] =>
    listShapeLinks(ctx.tx, shapeId)
      .filter((l) => l.taskId === id)
      .flatMap((link) => {
        const from = rows.get(link.proposalId);
        if (from?.kind === ShapeProposalKind.Task)
          return ShapeProposalBody.task.parse(from.body).dependsOn;
        if (from?.kind !== ShapeProposalKind.Goal) return [];
        const task = ShapeProposalBody.goal.parse(from.body).tasks.find((t) => t.key === link.key);
        return task === undefined ? [] : [...task.depends_on, ...task.dependsOnOutside];
      });
  for (const { id: dependent } of openDependentsOf(ctx.tx, taskId)) {
    if (made.has(dependent)) continue;
    const on = planDependencies(dependent).flatMap((key) => parts.get(key) ?? []);
    setTaskDependencies(ctx, dependent, [
      ...getTask(ctx.tx, dependent).dependsOn.filter((id) => id !== taskId),
      ...(on.length > 0 ? on : made),
    ]);
  }

  for (const criterion of getGoal(ctx.tx, goalId).criteria) {
    if (criterion.taskId !== taskId) continue;
    const stated = plan.criteria.find(
      (c) => 'task' in c && c.text === criterion.text && parts.has(c.task),
    );
    const part = stated !== undefined && 'task' in stated ? parts.get(stated.task) : undefined;
    if (part !== undefined) setGoalCriterionTask(ctx, criterion.id, part);
  }

  deleteAppSetting(ctx, mergeSetting(taskId));
  setAppSetting(ctx, splitSetting(row.id), [
    ...new Set([...splitKeysOf(ctx.tx, row.id), ...record.keys]),
  ]);
  recordJudgeOutcome(ctx, record.callId, JudgeOutcome.Overridden);
  insertShapeMessage(ctx, shapeId, {
    author: ShapeMessageAuthor.Note,
    kind: ShapeMessageKind.Event,
    body: `Split “${merged.title}” back into ${String(members.length)} tasks`,
  });
}
