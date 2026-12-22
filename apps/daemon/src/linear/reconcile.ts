import {
  BoardStatus,
  ExternalKind,
  LinearEventKind,
  LinearTransition,
  TaskStatus,
  WorkstreamState,
  endedOnBranch,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import {
  enqueueLinearPost,
  followUpChainOf,
  getTask,
  latestWorkstreamOf,
  listActiveProjects,
  listLinearPosts,
  listOwnLinearTaskIds,
  pendingLinearPosts,
} from '@10db/db';
import { z } from 'zod';
import type { Clock, Timer } from '../clock';
import type { StateStore } from '../events';
import { CardTier, type InboxService } from '../inbox';
import type { Logger } from '../log';
import { isStopDue } from '../team';
import type { ReconciledCheck } from './reporter';
import { isLoopTask } from './loop';
import { reporterBlockedBy } from './reporter-events';
import { reporterSettings } from './reporter-settings';
import { canMove, type StatusMove } from './reporter-status';
import { linearLinkOf } from './task-link';

// The daily check of every linked issue against its task's state. It owns no Linear client: for each linked
// task whose state names a step, it queues one `reconcile` row, and the reporter's own run reads the issue and
// moves it when it drifted. What the runs changed comes back through `settled`, and one Inbox line per project
// names the issues.

/** How long after the daemon starts the first check runs, and how long between checks. */
export const FIRST_CHECK_MS = 5 * 60_000;
export const CHECK_EVERY_MS = 24 * 60 * 60_000;
/** The checks of one sweep are due this far apart, so their sessions do not all start at once. */
export const CHECK_STAGGER_MS = 60_000;
/** A task whose step is an end (landed, failed, cancelled) is checked for this long after its last update. */
export const ENDED_CHECK_MS = 7 * 24 * 60 * 60_000;

/** The steps a task can leave again: checked for as long as the task is in them. */
const LIVE: ReadonlySet<LinearTransition> = new Set([
  LinearTransition.Started,
  LinearTransition.Waiting,
  LinearTransition.Review,
]);

const LANDING: ReadonlySet<LinearEventKind> = new Set([
  LinearEventKind.PrMerged,
  LinearEventKind.Landed,
]);

/**
 * Pure: the step a task's state puts its issue at, or null when the state names none. A task that is done
 * names a landing only when one was told: its batch may not have shipped. One not started, set aside or never
 * run names nothing, so its issue stays where the builder put it.
 */
export function taskTransition(task: {
  readonly status: TaskStatus;
  readonly boardStatus: BoardStatus;
  /** The state of the task's newest run; null when it has none. */
  readonly run: WorkstreamState | null;
  /** The run ended holding only its branch on a card: it waits on the builder like one in WAITING_HUMAN. */
  readonly onBranch?: boolean;
  /** A landing was told on the issue: a pull request merged, or a direct commit. */
  readonly landed: boolean;
}): LinearTransition | null {
  if (task.status === TaskStatus.Cancelled) return LinearTransition.Cancelled;
  if (task.boardStatus === BoardStatus.InReview) return LinearTransition.Review;
  if (task.status === TaskStatus.Done) return task.landed ? LinearTransition.Landed : null;
  switch (task.run) {
    case WorkstreamState.WaitingHuman:
      return LinearTransition.Waiting;
    case WorkstreamState.Failed:
      return LinearTransition.Failed;
    case WorkstreamState.Cancelled:
      return LinearTransition.Cancelled;
    case WorkstreamState.Starting:
    case WorkstreamState.Running:
    case WorkstreamState.Verifying:
    case WorkstreamState.PausedLimit:
      return LinearTransition.Started;
    case WorkstreamState.Held:
      return task.onBranch === true ? LinearTransition.Waiting : null;
    case WorkstreamState.Queued:
    case WorkstreamState.Done:
    case null:
      return null;
  }
}

/** One issue a check changed: its Linear key and what Linear took. */
export interface CheckChange {
  readonly issue: string;
  readonly set: StatusMove;
}

const changeText = ({ issue, set }: CheckChange): string => {
  if (set.state === null) return `${issue} given the label ${set.label ?? ''}`;
  return set.label === null
    ? `${issue} to ${set.state}`
    : `${issue} to ${set.state} with the label ${set.label}`;
};

/** Pure: the one Inbox line that names every issue a sweep changed. */
export function changeLine(changes: readonly CheckChange[]): string {
  const what =
    changes.length === 1
      ? "1 issue back to its task's state"
      : `${String(changes.length)} issues back to their tasks' state`;
  return `The daily Linear check moved ${what}: ${changes.map(changeText).join(', ')}.`;
}

const dedupeKeyOf = (taskId: TaskId, day: string): string => `reconcile:${taskId}:${day}`;
const noticeKeyOf = (projectId: ProjectId): string => `linear-reconcile:${projectId}`;

export interface LinearReconciler {
  /** Arms the first check; each check arms the next. */
  start(): void;
  stop(): void;
  /** A check's row left the queue; the reporter tells it. */
  settled(check: ReconciledCheck): void;
}

export function createLinearReconciler(deps: {
  readonly state: StateStore;
  readonly clock: Clock;
  readonly log: Logger;
  readonly inbox: Pick<InboxService, 'notice'>;
  /** The reporter's poke: a row was queued for the task. */
  readonly poke: (taskId: TaskId) => void;
}): LinearReconciler {
  const { state, clock, log } = deps;
  let timer: Timer | null = null;
  let stopped = false;
  /** Per project, what the checks of its current sweep changed and no Inbox line has named yet. */
  const changes = new Map<ProjectId, CheckChange[]>();

  /** Posts the project's line when its checks changed anything. */
  const flush = (projectId: ProjectId): void => {
    const changed = changes.get(projectId);
    changes.delete(projectId);
    if (changed === undefined || changed.length === 0) return;
    deps.inbox.notice({
      tier: CardTier.Notice,
      projectId,
      taskId: null,
      key: noticeKeyOf(projectId),
      tone: 'info',
      line: changeLine(changed),
      body: changed.map((c) => `- ${changeText(c)}`).join('\n'),
    });
  };

  const sweepProject = (projectId: ProjectId): void => {
    // A line an earlier sweep still owes (its last rows were dropped, not settled) goes out before this one.
    flush(projectId);
    if (reporterBlockedBy(state.db, projectId) !== null) return;
    const settings = reporterSettings(state.db, projectId);
    const now = clock.now();
    const busy = new Set(pendingLinearPosts(state.db, { projectId }).map((p) => p.taskId));
    const due: { taskId: TaskId; transition: LinearTransition; attempt: number }[] = [];
    for (const id of listOwnLinearTaskIds(state.db, projectId)) {
      // A task with updates still owed is left to them.
      if (busy.has(id)) continue;
      const task = getTask(state.db, id);
      // Only the task that holds the link is checked; a follow-up reports to its source's issue.
      if (task.external?.kind !== ExternalKind.Linear) continue;
      // A loop issue's state is its whole chain's: every task's updates count, and Done is told when nothing is
      // open and something is done, so a follow-up that lands after a failed attempt is read too.
      const loop = isLoopTask(state.db, id);
      const chain = loop ? followUpChainOf(state.db, id) : [id];
      // Newest first. A task 10db never wrote about has no issue it placed.
      const told = chain
        .flatMap((taskId) => listLinearPosts(state.db, taskId))
        .filter((p) => p.event !== LinearEventKind.Reconcile)
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
      const newest = told[0];
      if (newest === undefined) continue;
      const landed = told.some((p) => LANDING.has(p.event));
      const latest = latestWorkstreamOf(state.db, id);
      const run = z.enum(WorkstreamState).safeParse(latest?.state);
      const own = taskTransition({
        status: task.status,
        boardStatus: task.boardStatus,
        // A failure 10db has yet to decide about is no end.
        run:
          run.success && !(latest !== undefined && isStopDue(state.db, latest.id))
            ? run.data
            : null,
        onBranch: latest !== undefined && endedOnBranch(latest),
        landed,
      });
      const statuses = loop
        ? chain.map((taskId) => getTask(state.db, taskId).status)
        : [task.status];
      const transition =
        loop && landed && !statuses.includes(TaskStatus.Open) && statuses.includes(TaskStatus.Done)
          ? LinearTransition.Landed
          : own;
      if (transition === null) continue;
      const step = settings.convention?.[transition];
      // What moves nothing needs no check, and a default move is the note's to steer when there is one. A loop
      // issue's landing is 10db's to place whatever the convention or the note says.
      const ownsLanding = loop && transition === LinearTransition.Landed;
      if (!ownsLanding && !canMove(transition, step)) continue;
      if (!loop && step === undefined && settings.note.trim() !== '') continue;
      if (!LIVE.has(transition) && now.getTime() - Date.parse(newest.createdAt) > ENDED_CHECK_MS)
        continue;
      // The attempt the task's newest update told: the check is of that run's issue.
      due.push({ taskId: id, transition, attempt: newest.attempt });
    }
    if (due.length === 0) return;
    const day = now.toISOString().slice(0, 10);
    const made = state.write((ctx) =>
      due.flatMap(({ taskId, transition, attempt }, index) => {
        const row = enqueueLinearPost(ctx, {
          taskId,
          projectId,
          event: LinearEventKind.Reconcile,
          // One check per task per day, however often the daemon restarts.
          dedupeKey: dedupeKeyOf(taskId, day),
          attempt,
          detail: { transition },
          dueAt: new Date(now.getTime() + index * CHECK_STAGGER_MS).toISOString(),
        });
        return row === null ? [] : [taskId];
      }),
    );
    for (const taskId of made) deps.poke(taskId);
  };

  const sweep = (): void => {
    for (const project of listActiveProjects(state.db)) {
      try {
        sweepProject(project.id);
      } catch (error) {
        log.error({ err: error, projectId: project.id }, 'the daily Linear check could not run');
      }
    }
  };

  const arm = (delayMs: number): void => {
    timer = clock.setTimeout(() => {
      if (stopped) return;
      sweep();
      arm(CHECK_EVERY_MS);
    }, delayMs);
  };

  return {
    start() {
      if (stopped || timer !== null) return;
      arm(FIRST_CHECK_MS);
    },
    stop() {
      stopped = true;
      timer?.cancel();
      timer = null;
    },
    settled(check) {
      if (stopped) return;
      if (check.set !== null) {
        const issue = linearLinkOf(state.db, check.taskId)?.link.id ?? 'an issue';
        changes.set(check.projectId, [
          ...(changes.get(check.projectId) ?? []),
          { issue, set: check.set },
        ]);
      }
      // The line waits for the sweep's last check, so one line names them all.
      const open = pendingLinearPosts(state.db, { projectId: check.projectId }).some(
        (p) => p.event === LinearEventKind.Reconcile,
      );
      if (!open) flush(check.projectId);
    },
  };
}
