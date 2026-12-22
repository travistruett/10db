import {
  ASSUMED_OPTION_DETAIL,
  AnsweredFrom,
  BatchId,
  BatchState,
  CARD_ANSWERED_FROM,
  EventType,
  InboxItemId,
  InboxKind,
  LinearEventKind,
  McpSignInChangedData,
  McpSignInState,
  PullRequestState,
  StepRole,
  WorkstreamId,
  WorkstreamState,
  type DaemonEvent,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import {
  enqueueLinearPost,
  getBatch,
  getInboxItem,
  getLocalCopy,
  getTask,
  getWorkstream,
  getWorkstreamRow,
  isLocalCopy,
  listActiveProjects,
  listLinearPosts,
  listWorkstreams,
  type DbReader,
  type Json,
} from '@10db/db';
import type { Clock } from '../clock';
import type { EventBus, StateStore } from '../events';
import type { Logger } from '../log';
import { linearLinkOf } from './task-link';
import { trustSwitchesFor } from '../permissions';
import { isStopDue, readStoppedRun, StopState } from '../team';
import { reporterSettings } from './reporter-settings';

/** How long an event waits before it is posted, so a burst becomes one update. */
export const REPORT_DELAY_MS = 30_000;

/** The detail key of a landing comment of a local copy's task: its change landed in the project, with no pull request. */
export const LOCAL_LANDING = 'localCopy';

/** One update an event makes: the row's task, kind, key and what it was. */
export interface LinearRowDraft {
  readonly taskId: TaskId;
  readonly workstreamId: WorkstreamId;
  readonly event: LinearEventKind;
  readonly dedupeKey: string;
  readonly detail: Record<string, Json>;
}

/** What the listener read from the rows for one event; each part is read only for the event that needs it. */
export interface LinearEventRead {
  /** The event's workstream; `ends` is how many Ended rows it already has. */
  readonly workstream?: {
    readonly id: WorkstreamId;
    readonly taskId: TaskId;
    readonly failureKind: string | null;
    readonly ends: number;
    /** It failed, and 10db has yet to decide whether it tries again: nothing has ended. */
    readonly undecided?: boolean;
  };
  /** The Inbox item an `inbox.opened` names, with the workstreams its targets point at. */
  readonly inbox?: {
    readonly title: string;
    readonly workstreams: readonly {
      readonly id: WorkstreamId;
      readonly taskId: TaskId;
      /** How many Ended rows the workstream already has, as in `workstream`. */
      readonly ends: number;
      /** 10db could not finish the run: how it had failed, and since when it is given up. */
      readonly gaveUp?: {
        readonly failureKind: string | null;
        readonly reason: string | null;
        readonly since: string;
      };
    }[];
  };
  /** The batch a `batch.updated` names, its workstreams, its pull request and where it landed. */
  readonly batch?: {
    readonly prUrl: string | null;
    readonly prState: string | null;
    /** The batch is a local copy and has shipped: its finished runs landed in the project. */
    readonly shippedLocalCopy: boolean;
    readonly baseBranch: string;
    /** The commit a local copy promoted onto the base; null for a batch that is not one. */
    readonly landedSha: string | null;
    readonly workstreams: readonly { readonly id: WorkstreamId; readonly taskId: TaskId }[];
  };
}

const ENDED: ReadonlySet<unknown> = new Set([
  WorkstreamState.Done,
  WorkstreamState.Failed,
  WorkstreamState.Cancelled,
]);

function text(value: Json | undefined): string | null {
  return typeof value === 'string' ? value : null;
}

/** Pure: which rows one event makes, from the event and what the listener read for it. */
export function linearRowOf(event: DaemonEvent, read: LinearEventRead): LinearRowDraft[] {
  const data = event.data;
  const ws = read.workstream;
  if (event.type === EventType.WorkstreamChanged) {
    if (ws === undefined) return [];
    const to = data['to'];
    if (to === WorkstreamState.Starting) {
      return [
        {
          taskId: ws.taskId,
          workstreamId: ws.id,
          event: LinearEventKind.RunStarted,
          dedupeKey: `run_started:${ws.id}:${String(ws.ends)}`,
          detail: { workstreamId: ws.id, from: text(data['from']), reason: text(data['reason']) },
        },
      ];
    }
    if (typeof to === 'string' && ENDED.has(to)) {
      if (ws.undecided === true) return [];
      return [
        {
          taskId: ws.taskId,
          workstreamId: ws.id,
          event: LinearEventKind.Ended,
          dedupeKey: `ended:${ws.id}:${String(ws.ends)}`,
          detail: {
            workstreamId: ws.id,
            to,
            failureKind: ws.failureKind,
            reason: text(data['reason']),
          },
        },
      ];
    }
    return [];
  }
  if (event.type === EventType.InboxOpened) {
    // A Look card is the builder's to read; the run never waits on it, so Linear is not told it is waiting.
    if (read.inbox === undefined || data['kind'] === InboxKind.Watchpoint) return [];
    const { title } = read.inbox;
    return read.inbox.workstreams.map((w) =>
      // The end that was not told when the run stopped, now that 10db won't try it again.
      w.gaveUp !== undefined
        ? {
            taskId: w.taskId,
            workstreamId: w.id,
            event: LinearEventKind.Ended,
            dedupeKey: `ended:${w.id}:${w.gaveUp.since}`,
            detail: {
              workstreamId: w.id,
              to: WorkstreamState.Failed,
              failureKind: w.gaveUp.failureKind,
              reason: w.gaveUp.reason,
            },
          }
        : {
            taskId: w.taskId,
            workstreamId: w.id,
            event: LinearEventKind.Waiting,
            // One update per run phase: a burst of Inbox items is a single "waiting" comment.
            dedupeKey: `waiting:${w.id}:${String(w.ends)}`,
            detail: { workstreamId: w.id, title, kind: text(data['kind']) },
          },
    );
  }
  if (event.type === EventType.StepChanged) {
    const verdict = data['verdict'];
    if (ws === undefined || typeof verdict !== 'string') return [];
    // A plan review has no comment of its own: the run's one verdict comment tells it with the reviews and
    // checks of the work, since the brief reads every verdict the run has.
    if (data['role'] === StepRole.PlanReview) return [];
    return [
      {
        taskId: ws.taskId,
        workstreamId: ws.id,
        event: LinearEventKind.Verdict,
        // One verdict comment per run phase: a send-back and a second round are told in the end's words.
        dedupeKey: `verdict:${ws.id}:${String(ws.ends)}`,
        detail: {
          workstreamId: ws.id,
          role: text(data['role']),
          verdict,
        },
      },
    ];
  }
  if (event.type === EventType.BatchUpdated) {
    const batch = read.batch;
    if (batch === undefined) return [];
    const changed = data['changed'];
    // A separate copy that lands in the project has no pull request: its change landing is the landing, and the
    // comment its pictures ride in (they are taken once it has landed).
    if (data['to'] === BatchState.Shipped && batch.shippedLocalCopy)
      return batch.workstreams.map((w) => ({
        taskId: w.taskId,
        workstreamId: w.id,
        event: LinearEventKind.Landed,
        dedupeKey: `landed:${event.entityId}`,
        detail: {
          workstreamId: w.id,
          baseBranch: batch.baseBranch,
          commit: batch.landedSha,
          [LOCAL_LANDING]: true,
        },
      }));
    const merged =
      Array.isArray(changed) && changed.includes('pr') && batch.prState === PullRequestState.Merged;
    // The landing is the merge, the one comment of that phase. A pull request that is only opened is told in the
    // end's comment, which names it and what waits on it.
    if (!merged) return [];
    return batch.workstreams.map((w) => ({
      taskId: w.taskId,
      workstreamId: w.id,
      event: LinearEventKind.PrMerged,
      dedupeKey: `pr_merged:${event.entityId}`,
      detail: { workstreamId: w.id, prUrl: batch.prUrl },
    }));
  }
  return [];
}

/** The run's number among the task's runs (workstreams by creation), from 1. A Retry reuses its workstream. */
export function attemptOf(db: DbReader, workstreamId: WorkstreamId): number {
  const row = getWorkstreamRow(db, workstreamId);
  const runs = listWorkstreams(db, { projectId: row.projectId, taskId: row.taskId });
  return Math.max(1, runs.findIndex((w) => w.id === workstreamId) + 1);
}

/** Why the project doesn't report (switched off, Your MCP servers off), or null. */
export function reporterBlockedBy(db: DbReader, projectId: ProjectId): string | null {
  if (!reporterSettings(db, projectId).on) return 'Off: Linear is off for this project.';
  if (!trustSwitchesFor(db, projectId, () => undefined).yourMcpServers)
    return 'Off: Your MCP Servers is switched off.';
  return null;
}

/** How many Ended rows the workstream already has: a Retry's end comes after one, a re-entry has none between. */
function endsOf(db: DbReader, taskId: TaskId, workstreamId: WorkstreamId): number {
  return listLinearPosts(db, taskId).filter(
    (p) => p.event === LinearEventKind.Ended && p.detail['workstreamId'] === workstreamId,
  ).length;
}

function readFor(db: DbReader, event: DaemonEvent): LinearEventRead {
  if (event.type === EventType.WorkstreamChanged || event.type === EventType.StepChanged) {
    const id = WorkstreamId.safeParse(event.entityId);
    if (!id.success) return {};
    const ws = getWorkstream(db, id.data);
    return {
      workstream: {
        id: ws.id,
        taskId: ws.taskId,
        failureKind: ws.failureKind,
        ends: endsOf(db, ws.taskId, ws.id),
        undecided: isStopDue(db, ws.id),
      },
    };
  }
  if (event.type === EventType.InboxOpened) {
    const itemId = InboxItemId.safeParse(event.entityId);
    if (!itemId.success) return {};
    const item = getInboxItem(db, itemId.data);
    // A card answered from a record was never open: no run waits on it.
    if (AnsweredFrom.safeParse(item.detail?.[CARD_ANSWERED_FROM]).success) return {};
    // A question the lane went ahead on is not holding the run: Linear is not told it is waiting.
    if (item.detail?.[ASSUMED_OPTION_DETAIL] !== undefined) return {};
    return {
      inbox: {
        title: item.title,
        workstreams: item.targets.flatMap((t) => {
          const ws = getWorkstream(db, t.workstreamId);
          const stopped = readStoppedRun(db, ws.id);
          return [
            {
              id: ws.id,
              taskId: ws.taskId,
              ends: endsOf(db, ws.taskId, ws.id),
              ...(stopped?.state === StopState.Parked && ws.state === WorkstreamState.Failed
                ? {
                    gaveUp: {
                      failureKind: ws.failureKind,
                      reason: getWorkstreamRow(db, ws.id).failureReason,
                      since: stopped.since,
                    },
                  }
                : {}),
            },
          ];
        }),
      },
    };
  }
  if (event.type === EventType.BatchUpdated) {
    const changed = event.data['changed'];
    const shipped = event.data['to'] === BatchState.Shipped;
    if (!shipped && (!Array.isArray(changed) || !changed.includes('pr'))) return {};
    const parsed = BatchId.safeParse(event.entityId);
    if (!parsed.success) return {};
    const batchId = parsed.data;
    const batch = getBatch(db, batchId);
    const shippedLocalCopy = shipped && isLocalCopy(db, batchId);
    return {
      batch: {
        prUrl: batch.prUrl,
        prState: batch.pr?.state ?? null,
        shippedLocalCopy,
        baseBranch: batch.baseBranch,
        landedSha: getLocalCopy(db, batchId)?.candidate ?? null,
        workstreams: listWorkstreams(db, { batchId })
          // Only a run that finished landed; a failed or cancelled one did not.
          .filter((w) => !shippedLocalCopy || w.state === WorkstreamState.Done)
          .map((w) => ({ id: w.id, taskId: w.taskId })),
      },
    };
  }
  return {};
}

/**
 * Turns the events of a linked task into owed updates: one `state.write` makes the rows, then the reporter is
 * poked. A project that is not reporting, and a task that is not a Linear link, make none. An account's MCP
 * sign-in that turns signed in wakes the projects on it, so their held updates go out. The listener is
 * synchronous, like the ship trigger's.
 */
export function subscribeLinearEvents(
  bus: EventBus,
  deps: {
    state: StateStore;
    clock: Clock;
    reporter: { poke(taskId: TaskId): void; wake(projectId: ProjectId): void };
    log: Logger;
  },
): () => void {
  const { state, clock, reporter, log } = deps;
  return bus.subscribe((event) => {
    try {
      if (event.type === EventType.McpSignInChanged) {
        const changed = McpSignInChangedData.safeParse(event.data);
        if (!changed.success || changed.data.state !== McpSignInState.SignedIn) return;
        for (const project of listActiveProjects(state.db))
          if (project.accountId === changed.data.accountId) reporter.wake(project.id);
        return;
      }
      const drafts = linearRowOf(event, readFor(state.db, event));
      if (drafts.length === 0) return;
      const blocked = new Map<ProjectId, string | null>();
      const poked = state.write((ctx) => {
        const made = new Set<TaskId>();
        for (const draft of drafts) {
          const task = getTask(ctx.tx, draft.taskId);
          if (linearLinkOf(ctx.tx, draft.taskId) === null) continue;
          if (!blocked.has(task.projectId))
            blocked.set(task.projectId, reporterBlockedBy(ctx.tx, task.projectId));
          if (blocked.get(task.projectId) !== null) continue;
          const row = enqueueLinearPost(ctx, {
            taskId: draft.taskId,
            projectId: task.projectId,
            event: draft.event,
            dedupeKey: draft.dedupeKey,
            attempt: attemptOf(ctx.tx, draft.workstreamId),
            detail: draft.detail,
            // A new update is never held behind an older row's backoff on the task.
            dueAt: new Date(clock.now().getTime() + REPORT_DELAY_MS).toISOString(),
          });
          if (row !== null) made.add(draft.taskId);
        }
        return made;
      });
      for (const taskId of poked) reporter.poke(taskId);
    } catch (error) {
      log.warn({ err: error, type: event.type }, 'a Linear update was not queued');
    }
  });
}
