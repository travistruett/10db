import {
  BoardStatus,
  endedOnBranch,
  RunStopState,
  TaskStatus,
  WorkstreamState,
  type TaskId,
  type WorkstreamSummaryDto,
  type WorkstreamId,
} from '@10db/contracts';

const S = WorkstreamState;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The Factory's live sections, in the order they show: what needs the builder first, what finished last. */
export const LiveGroup = {
  NeedsYou: 'needs_you',
  Running: 'running',
  InReview: 'in_review',
  Waiting: 'waiting',
  /** Stopped with nothing asked of the builder; its work is kept. */
  Stopped: 'stopped',
  Done: 'done',
} as const;
export type LiveGroup = (typeof LiveGroup)[keyof typeof LiveGroup];

const ORDER: readonly LiveGroup[] = [
  LiveGroup.NeedsYou,
  LiveGroup.Running,
  LiveGroup.InReview,
  LiveGroup.Waiting,
  LiveGroup.Stopped,
  LiveGroup.Done,
];

/** What the list needs of a run's task: whether it was closed, where the Board has it, and its latest run. */
export interface LiveTask {
  readonly status: TaskStatus;
  readonly boardStatus: BoardStatus;
  readonly workstreamId: WorkstreamId | null;
}

/**
 * When a run last did anything: a finished or failed run's last change (its finish), else its last activity,
 * else its last change.
 */
export function lastMoment(ws: WorkstreamSummaryDto): string {
  if (ws.state === S.Done || ws.state === S.Failed) return ws.updatedAt;
  return ws.lastActivityAt ?? ws.updatedAt;
}

/**
 * Whether a run's line says something from its steps: the step a working run is at, and the step a failed
 * run stopped at. The run list leaves steps out, so these runs are read one by one.
 */
export function saysStep(ws: Pick<WorkstreamSummaryDto, 'state'>): boolean {
  switch (ws.state) {
    case S.Starting:
    case S.Running:
    case S.Verifying:
    case S.Failed:
      return true;
    case S.Queued:
    case S.Held:
    case S.WaitingHuman:
    case S.PausedLimit:
    case S.Done:
    case S.Cancelled:
      return false;
  }
}

/** Which section a run sits in; null when it shows nowhere (cancelled, closed, or finished too long ago). */
function groupOf(
  ws: WorkstreamSummaryDto,
  task: LiveTask | undefined,
  tasksKnown: boolean,
  asked: ReadonlySet<WorkstreamId>,
  now: number,
): LiveGroup | null {
  // The task lists leave closed tasks out, so once they are read a run whose task is missing was closed.
  if (tasksKnown && task === undefined) return null;
  const age = now - new Date(lastMoment(ws)).getTime();
  switch (ws.state) {
    case S.WaitingHuman:
      // A question out with someone else waits on them, not on the builder.
      return ws.waitingOn === null ? LiveGroup.NeedsYou : LiveGroup.Waiting;
    case S.Failed:
      if (task !== undefined && task.status !== TaskStatus.Open) return null;
      if (asked.has(ws.id)) return LiveGroup.NeedsYou;
      // 10db is working out why it stopped, and goes on by itself.
      if (ws.stopped?.state === RunStopState.Working) return LiveGroup.Running;
      // What 10db gave up on stays until its task is dealt with; any other failure stays for a week.
      return ws.stopped?.state === RunStopState.Parked || age <= 7 * DAY_MS
        ? LiveGroup.Stopped
        : null;
    case S.Starting:
    case S.Running:
    case S.Verifying:
    case S.PausedLimit:
      return LiveGroup.Running;
    case S.Held:
      // A run held on its branch waits on the builder's answer.
      return endedOnBranch(ws) ? LiveGroup.NeedsYou : LiveGroup.Waiting;
    case S.Queued:
      return LiveGroup.Waiting;
    case S.Done:
      // A run that finished with its pull request still open is in review, never done (DESIGN.md, Goals).
      if (task !== undefined && task.boardStatus !== BoardStatus.Done) {
        return task.boardStatus === BoardStatus.InReview ? LiveGroup.InReview : null;
      }
      return age <= DAY_MS ? LiveGroup.Done : null;
    case S.Cancelled:
      return null;
  }
}

/**
 * Every project's runs as the Factory's sections: each task's latest run only (the task's own `workstreamId`
 * when the task is known, else the run made last), newest activity first within a section, and a section with
 * nothing in it left out. Runs of tasks a live UI Workbench pass holds are the pass's row, not their own.
 */
export function liveGroups(
  workstreams: readonly WorkstreamSummaryDto[],
  tasks: ReadonlyMap<TaskId, LiveTask>,
  /** Every shown project's tasks were read, so a task missing from `tasks` was closed. */
  tasksKnown: boolean,
  heldByPass: ReadonlySet<TaskId>,
  /** The runs an open Inbox card is about: a stopped one waits on that card's answer. */
  asked: ReadonlySet<WorkstreamId>,
  now: number,
): { readonly group: LiveGroup; readonly rows: readonly WorkstreamSummaryDto[] }[] {
  const latest = new Map<TaskId, WorkstreamSummaryDto>();
  for (const ws of workstreams) {
    if (heldByPass.has(ws.taskId)) continue;
    const named = tasks.get(ws.taskId)?.workstreamId;
    if (named !== undefined && named !== null) {
      if (ws.id === named) latest.set(ws.taskId, ws);
      continue;
    }
    const seen = latest.get(ws.taskId);
    if (
      seen === undefined ||
      ws.createdAt > seen.createdAt ||
      (ws.createdAt === seen.createdAt && ws.id > seen.id)
    )
      latest.set(ws.taskId, ws);
  }
  const by = new Map<LiveGroup, WorkstreamSummaryDto[]>();
  for (const ws of latest.values()) {
    const group = groupOf(ws, tasks.get(ws.taskId), tasksKnown, asked, now);
    if (group !== null) by.set(group, [...(by.get(group) ?? []), ws]);
  }
  const at = (ws: WorkstreamSummaryDto): number => new Date(lastMoment(ws)).getTime();
  return ORDER.flatMap((group) => {
    const rows = by.get(group);
    return rows === undefined ? [] : [{ group, rows: [...rows].sort((a, b) => at(b) - at(a)) }];
  });
}
