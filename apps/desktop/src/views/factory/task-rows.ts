import {
  BoardStatus,
  RunStopState,
  StepRole,
  TaskStatus,
  WorkstreamState,
  type BatchDto,
  type DigestTeamMember,
  type TaskDto,
  type TaskId,
  type WorkstreamSummaryDto,
} from '@10db/contracts';
import type { MantineColor } from '@mantine/core';
import { withSteps, type RunSteps, type RunWithSteps } from '../../daemon/run-steps';
import { cardLine, CardLineKind, type CardLine } from '../board/card-line';
import { cardName } from '../board/task-card';
import { canCloseRun, canRetryRun, taskState } from '../board/task-state';

const S = WorkstreamState;

/** What a running row says of its step: its role, its place in the plan, then the model it runs on. */
export const STEP_LABEL: Readonly<Record<StepRole, string>> = {
  [StepRole.Plan]: 'Plan',
  [StepRole.PlanReview]: 'Plan Review',
  [StepRole.Implement]: 'Implement',
  [StepRole.Review]: 'Review',
  [StepRole.Qa]: 'QA',
};

const RUNNING_STATES: ReadonlySet<WorkstreamState> = new Set([S.Starting, S.Running, S.Verifying]);

/** Where a task stands, as a goal's list groups its rows and its bar splits them. */
export const TaskGroup = {
  Stopped: 'stopped',
  NeedsYou: 'needs_you',
  InProgress: 'in_progress',
  InReview: 'in_review',
  Ready: 'ready',
  Waiting: 'waiting',
  Merged: 'merged',
} as const;
export type TaskGroup = (typeof TaskGroup)[keyof typeof TaskGroup];

/** The groups in the order the builder acts on them, finished work last. */
export const TASK_GROUP_ORDER: readonly TaskGroup[] = [
  TaskGroup.Stopped,
  TaskGroup.NeedsYou,
  TaskGroup.InProgress,
  TaskGroup.InReview,
  TaskGroup.Ready,
  TaskGroup.Waiting,
  TaskGroup.Merged,
];

export interface TaskRow {
  readonly taskId: TaskId;
  /** The task's title. */
  readonly label: string;
  /** What its Board card calls it. */
  readonly name: string;
  /** What its Board card says under the name; null when where it stands says it all. */
  readonly line: CardLine | null;
  readonly group: TaskGroup;
  readonly color: MantineColor;
  /** The row's one state, such as "In review · Pull request open · checks passing". */
  readonly state: string;
  /** The raw reason behind a failure, for a tooltip. */
  readonly detail: string | null;
  /** The first ready task the digest names as next. */
  readonly next: boolean;
  /** The task's failed latest run, which the Stopped block offers Retry on. */
  readonly failed: RunWithSteps | null;
  /** Whether `retryWorkstream` would accept a retry of `failed`; when not, the row offers no Retry and promises none. */
  readonly retryable: boolean;
  /** Whether the daemon closes the task as it stands. */
  readonly closable: boolean;
  /** What moves a blocked task on, in the daemon's words. */
  readonly moves: string | null;
  readonly prUrl: string | null;
  readonly activity: string | null;
  /** Where the task is in the bar. */
  readonly bucket: 'merged' | 'in_review' | 'in_progress' | 'ready' | 'not_started';
  readonly workstream: RunWithSteps | undefined;
}

export interface TaskRowsInput {
  /** The goal's tasks, in the goal's order. */
  readonly tasks: readonly TaskDto[];
  /** Workstreams of those tasks, any run. */
  readonly workstreams: readonly WorkstreamSummaryDto[];
  /** The steps read for the runs whose rows say a step (`saysStep`); a run not read yet says what it can without. */
  readonly steps: RunSteps;
  readonly batches: readonly BatchDto[];
  /** The digest's next task, when it is ready now. */
  readonly nextTaskId: TaskId | null;
  readonly gateCommand: string | null;
  /** The project's Auto-start setting: a ready task it leaves for the builder says so. */
  readonly autoStart: boolean;
}

/** Each task's latest run: the runs that rows say a step of are these. */
export function latestRuns(
  workstreams: readonly WorkstreamSummaryDto[],
): Map<TaskId, WorkstreamSummaryDto> {
  const latest = new Map<TaskId, WorkstreamSummaryDto>();
  for (const ws of workstreams) {
    const seen = latest.get(ws.taskId);
    if (!seen || seen.createdAt <= ws.createdAt) latest.set(ws.taskId, ws);
  }
  return latest;
}

function runningStep(ws: RunWithSteps): string {
  const step = ws.steps[ws.stepIndex];
  if (!step) return `Building · ${ws.model}`;
  return `${STEP_LABEL[step.role]} ${String(ws.stepIndex + 1)}/${String(ws.steps.length)} · ${step.model}`;
}

/**
 * Where a task sits in the bar, taken from its Board column so Factory and the Board agree. The
 * task's status cannot say it: the daemon marks a shipped task done while its pull request is
 * still open (In review) or its batch still ships (In progress), and a task whose run was
 * cancelled goes back to Ready or Backlog with that run still its latest.
 */
const BUCKET: Readonly<Record<BoardStatus, TaskRow['bucket']>> = {
  [BoardStatus.Done]: 'merged',
  [BoardStatus.InReview]: 'in_review',
  [BoardStatus.InProgress]: 'in_progress',
  [BoardStatus.Blocked]: 'in_progress',
  [BoardStatus.Ready]: 'ready',
  [BoardStatus.Backlog]: 'not_started',
};

const GROUP_OF: Readonly<Record<TaskRow['bucket'], TaskGroup>> = {
  merged: TaskGroup.Merged,
  in_review: TaskGroup.InReview,
  in_progress: TaskGroup.InProgress,
  ready: TaskGroup.Ready,
  not_started: TaskGroup.Waiting,
};

/**
 * The goal's task list: one row per task that is not cancelled, each with its state said once. The
 * state is the Board card's own line (`taskState`), shortened where the row has a better place for
 * it: a failure is said in Stopped, a step only on a row that is running.
 */
export function taskRows(input: TaskRowsInput): TaskRow[] {
  const runs = new Map(
    [...latestRuns(input.workstreams)].map(([id, run]) => [id, withSteps(run, input.steps)]),
  );
  const batchById = new Map(input.batches.map((b) => [b.id, b] as const));
  const open = input.tasks.filter((t) => t.status !== TaskStatus.Cancelled);
  const unmet = (task: TaskDto): number =>
    task.dependsOn.filter((id) => {
      const dep = open.find((t) => t.id === id);
      return dep !== undefined && dep.boardStatus !== BoardStatus.Done;
    }).length;

  const names = new Map(input.tasks.map((t) => [t.id, cardName(t)] as const));

  return open.map((task): TaskRow => {
    const ws = runs.get(task.id);
    const batch = ws?.batchId ? batchById.get(ws.batchId) : undefined;
    const bucket = BUCKET[task.boardStatus];
    const label = task.title;
    const next = bucket === 'ready' && task.id === input.nextTaskId;
    const line = cardLine({
      task,
      run: ws,
      batch,
      batches: input.batches,
      startNote: null,
      place: undefined,
      autoStart: input.autoStart,
      names,
      evals: [],
    });
    const common = {
      taskId: task.id,
      label,
      name: cardName(task),
      line,
      group: line?.kind === CardLineKind.Asks ? TaskGroup.NeedsYou : GROUP_OF[bucket],
      closable: ws !== undefined && canCloseRun(ws, batch),
      moves: task.blocked?.next ?? null,
      next,
      prUrl: batch?.prUrl ?? null,
      bucket,
      workstream: ws,
      activity: ws?.lastActivityAt ?? null,
    };

    // A task with no run, or one whose run ended without finishing it (cancelled), is said by its
    // column alone; the old run's state would contradict the Board.
    if (!ws || bucket === 'ready' || bucket === 'not_started') {
      const waits = unmet(task);
      const state =
        bucket === 'ready'
          ? next
            ? 'Ready · next'
            : 'Ready'
          : waits > 0
            ? `Waits on ${String(waits)}`
            : 'Not Started';
      return {
        ...common,
        color: 'gray',
        state,
        detail: null,
        failed: null,
        retryable: false,
      };
    }
    if (RUNNING_STATES.has(ws.state)) {
      return {
        ...common,
        color: 'blue',
        state: runningStep(ws),
        detail: null,
        failed: null,
        retryable: false,
      };
    }
    if (ws.state === S.Failed && !(batch?.prUrl && batch.state === 'SHIPPED')) {
      if (ws.stopped?.state === RunStopState.Working)
        return {
          ...common,
          color: 'blue',
          state: 'Stopped · 10db is working out why',
          detail: null,
          failed: null,
          retryable: false,
        };
      return {
        ...common,
        color: ws.stopped === null ? 'red' : 'gray',
        state: ws.stopped === null ? 'Failed' : "Couldn't finish",
        detail: ws.stopped?.why ?? ws.failureReason,
        group: TaskGroup.Stopped,
        failed: ws,
        retryable: canRetryRun(task, ws, batch),
      };
    }
    const said = taskState(ws, batch, input.gateCommand, undefined, input.batches, task);
    // One shipped anyway is judged by its pull request, so its column is In review or Done.
    const failed = ws.state === S.Failed && bucket === 'in_progress' ? ws : null;
    let state: string;
    let color: MantineColor = said?.color ?? 'gray';
    if (said) {
      state = bucket === 'in_review' ? `In review · ${said.line}` : said.line;
    } else if (bucket === 'merged') {
      state = ws.batchId ? 'Merged' : 'Done';
      color = 'green';
    } else {
      state = bucket === 'in_review' ? 'In Review' : 'In Progress';
    }
    return {
      ...common,
      color,
      state,
      detail: said?.detail ?? null,
      ...(failed === null ? {} : { group: TaskGroup.Stopped }),
      failed,
      retryable: failed !== null && canRetryRun(task, failed, batch),
    };
  });
}

/** One entry per persona, each followed by its profiles as model@effort: "Implementer <model>@high, <model>@medium · Reviewer <model>@medium". */
export function teamLine(team: readonly DigestTeamMember[]): string {
  const byPersona = new Map<string, string[]>();
  for (const member of team) {
    const profile = `${member.model}@${member.effort}`;
    const seen = byPersona.get(member.persona) ?? [];
    if (!seen.includes(profile)) seen.push(profile);
    byPersona.set(member.persona, seen);
  }
  return [...byPersona]
    .map(([persona, profiles]) => `${persona} ${profiles.join(', ')}`)
    .join(' · ');
}
