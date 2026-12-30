import {
  BackgroundTaskKind,
  COMPACTED_NOTICE,
  ConversationItemAuthor,
  ConversationItemKind,
  ConversationStatusKind,
  EventType,
  type BackgroundTaskDto,
  type ContextMakeup,
  type ConversationStatus,
  type ConversationId,
  type ConversationItemId,
  type ProjectId,
  type SessionId,
} from '@10db/contracts';
import { taskKind } from './background-task-kind';
import {
  insertItem,
  markSessionStarted,
  patchConversation,
  priceSessionAtListing,
  updateSessionUsage,
  type WriteContext,
} from '@10db/db';
import { cacheReadPriceOf } from '../catalogue';
import type { Clock } from '../clock';
import type { LiveFrames, StateStore } from '../events';
import { recordToolFriction } from '../friction';
import type { Logger } from '../log';
import { measureWork, WorkKind } from '../slow-work';
import type { SessionEvent, SessionHandle } from '../sessions';
import type { ExploreLaunch } from './explore-hooks';
import { createItemRecorder } from './item-recorder';
import type { LiveBuffers } from './live-buffers';

// Sessions spec §6.5, §6.6: one open explore session. Its items are the library's item recorder's
// (each stored under the id its buffer minted, capped). What the reducer needs (started, a turn's end, the session's end) goes
// to the engine.

type TurnComplete = Extract<SessionEvent, { type: 'turn_complete' }>;
type Ended = Extract<SessionEvent, { type: 'ended' }>;

/** What the engine hears from an open session. */
export interface SessionSink {
  /** In the write that puts the agent session on the conversation, so neither is ever stored without the other. */
  recordStart(ctx: WriteContext): void;
  started(providerSessionId: string): void;
  consumed(uuids: readonly string[]): void;
  /** The running turn's first output: it has taken what it began with. */
  answering(): void;
  /**
   * The session reported what it runs in the background. `ended` are the subagents an interrupt found running
   * that have left the list with this report: the interrupt ended them, and they report nothing.
   */
  backgroundTasks(ended: readonly BackgroundTaskDto[]): void;
  /** What the window held at the agent's last reading, for the view. */
  contextRead(makeup: ContextMakeup): void;
  rateLimited(resetsAt: Date | null): void;
  turnComplete(event: TurnComplete): void;
  /** A report of the background tasks, or a turn's end: what `subagentsPending` answers may have changed. */
  subagentsChanged(): void;
  ended(event: Ended): void;
}

export interface OpenSession {
  readonly sessionId: SessionId;
  readonly handle: SessionHandle;
  readonly launch: ExploreLaunch;
  readonly buffers: LiveBuffers;
  /** The background commands and subagents the session reports as running. */
  readonly backgroundTasks: () => readonly BackgroundTaskDto[];
  /** A subagent runs, or one has finished and no turn has ended since, so its report may be under way. */
  readonly subagentsPending: () => boolean;
  /** Retrying or compacting now; null when neither. */
  readonly status: () => ConversationStatus | null;
  /** Reads no more events but `ended`. */
  detach(): void;
  /**
   * The running turn is over for the engine though its own events are still to come (a receipt settled
   * its stop): they are dropped, up to and including its `turn_complete`.
   */
  skipTurn(): void;
  /**
   * An interrupt is about to be sent, which ends the running turn's subagents: the ones listed now are kept, so
   * the report that drops one is read as its end and not as its finishing. Forgotten when the next turn begins.
   */
  interrupting(): void;
  /**
   * The builder is stopping one subagent: the report that drops it is read as its end, so nothing waits for a
   * report from it.
   */
  stopping(taskId: string): void;
  /** Stores what streamed, marked partial, and empties the buffers. */
  storePartial(): ConversationItemId[];
  /** A turn begins: its plan is a new item. */
  newTurn(): void;
  /** Resolves when the session's events have ended. */
  readonly done: Promise<void>;
}

export interface OpenSessionDeps {
  readonly state: StateStore;
  readonly clock: Clock;
  readonly log: Logger;
  readonly dataDir: string;
  readonly frames: LiveFrames;
  readonly conversationId: ConversationId;
  readonly projectId: ProjectId;
  readonly sessionId: SessionId;
  readonly handle: SessionHandle;
  readonly launch: ExploreLaunch;
  readonly sink: SessionSink;
}

export function openSession(deps: OpenSessionDeps): OpenSession {
  const { state, conversationId, sessionId, sink } = deps;
  const items = createItemRecorder({
    state,
    clock: deps.clock,
    log: deps.log,
    dataDir: deps.dataDir,
    frames: deps.frames,
    conversationId,
  });
  let detached = false;
  /** Turns whose remaining events are dropped, oldest first: each ends with its `turn_complete`. */
  let skipping = 0;
  /** The running turn has produced output, so `answering` was heard for it. */
  let answered = false;
  let backgroundTasks: readonly BackgroundTaskDto[] = [];
  /** A subagent left the running list by finishing, and no turn has ended since. */
  let reportDue = false;
  /** The subagents the last interrupt found running, until each leaves the list or the next turn begins. */
  let cut: readonly BackgroundTaskDto[] = [];
  /** The subagents the builder stopped, until each leaves the list. */
  const stopped = new Set<string>();
  const isAgent = (task: BackgroundTaskDto): boolean => task.kind === BackgroundTaskKind.Agent;
  let status: ConversationStatus | null = null;

  /** Not stored: the view reads it from the open session, and this tells the screen to read the view. */
  const setStatus = (next: ConversationStatus | null): void => {
    if (status === null && next === null) return;
    status = next;
    state.write((ctx) => {
      ctx.emit({
        type: EventType.ConversationState,
        entityType: 'conversation',
        entityId: conversationId,
        data: { status: true },
      });
    });
  };

  const onEvent = (event: SessionEvent): void => {
    // A subagent's run outlasts its turn, a dropped turn's too, and a session the engine has let go
    // says what became of the runs it took with it. It is no output of a turn.
    if (event.type === 'tool_call' && event.later === true) {
      items.record(event);
      return;
    }
    if (detached && event.type !== 'ended') return;
    if (event.type === 'background_tasks') {
      const next = event.tasks.map((t) => ({
        id: t.id,
        description: t.description,
        kind: taskKind(t.kind),
        agent: t.agent ?? null,
      }));
      const gone = (task: BackgroundTaskDto): boolean => !next.some((t) => t.id === task.id);
      // One an interrupt ended has no report to make, so nothing waits for it.
      const ended = cut.filter(gone);
      cut = cut.filter((task) => !gone(task));
      if (
        backgroundTasks
          .filter(isAgent)
          .some(
            (was) => gone(was) && !stopped.has(was.id) && !ended.some((task) => task.id === was.id),
          )
      )
        reportDue = true;
      for (const task of backgroundTasks) if (gone(task)) stopped.delete(task.id);
      backgroundTasks = next;
      // Not stored: the view reads it from the open session, and this tells the screen to read the view.
      state.write((ctx) => {
        ctx.emit({
          type: EventType.ConversationState,
          entityType: 'conversation',
          entityId: conversationId,
          data: { backgroundTasks: true },
        });
      });
      sink.subagentsChanged();
      sink.backgroundTasks(ended);
      return;
    }
    if (event.type === 'turn_complete') reportDue = false;
    if (skipping > 0 && event.type !== 'ended') {
      if (event.type === 'turn_complete') {
        skipping -= 1;
        sink.subagentsChanged();
      }
      return;
    }
    if (status !== null && event.type !== 'status') setStatus(null);
    switch (event.type) {
      case 'started':
        state.write((ctx) => {
          markSessionStarted(ctx, sessionId, event.providerSessionId, event.pid);
          patchConversation(ctx, conversationId, { providerSessionId: event.providerSessionId });
          sink.recordStart(ctx);
        });
        if (event.pid !== null) deps.launch.track(event.pid);
        sink.started(event.providerSessionId);
        return;
      case 'text_delta':
      case 'reasoning_delta':
      case 'message':
      case 'tool_call':
      case 'plan_update':
        items.record(event);
        if (event.type === 'tool_call')
          recordToolFriction({ state, logger: deps.log }, deps.projectId, sessionId, event.call);
        if (!answered && event.type !== 'plan_update') {
          answered = true;
          sink.answering();
        }
        return;
      case 'commands':
        // Kept on the conversation, so a cold one still offers `/`; the screen reads the view again.
        state.write((ctx) => {
          patchConversation(ctx, conversationId, {
            commands: event.commands.map((c) => ({
              name: c.name,
              description: c.description,
              argumentHint: c.argumentHint ?? null,
            })),
          });
          ctx.emit({
            type: EventType.ConversationState,
            entityType: 'conversation',
            entityId: conversationId,
            data: { commands: true },
          });
        });
        return;
      case 'context':
        // Before the write, which is what tells the screen to read the view.
        sink.contextRead({
          parts: event.parts ?? null,
          toolsUpFront: event.toolsUpFront === true,
        });
        state.write((ctx) => {
          updateSessionUsage(ctx, sessionId, { contextPct: event.percentage });
          patchConversation(ctx, conversationId, {
            contextPct: event.percentage,
            // Stored with the share it explains, so a limit never reads one window's share against another's.
            raisedWindow: deps.launch.raisedWindow === true ? event.maxTokens : null,
          });
        });
        return;
      case 'consumed':
        sink.consumed(event.uuids);
        return;
      case 'usage':
        // A chat keeps its session's totals from the turn's result alone; an owner that caps spend hears each rise.
        deps.launch.usage?.(event);
        return;
      case 'turn_complete':
        answered = false;
        // What streamed with no `message` to finish it is kept, so no turn end loses text.
        items.turnEnded({
          cut: (event.result ?? 'success') !== 'success',
          then: (ctx) => {
            updateSessionUsage(ctx, sessionId, {
              inputTokens: event.inputTokens,
              outputTokens: event.outputTokens,
              cachedTokens: event.cachedTokens,
              cacheWriteTokens: event.cacheWriteTokens,
              calls: event.calls,
              costUsd: event.costUsd,
            });
            priceSessionAtListing(ctx, sessionId, cacheReadPriceOf);
          },
        });
        sink.turnComplete(event);
        sink.subagentsChanged();
        return;
      case 'rate_limit':
        if (event.status === 'rejected') sink.rateLimited(event.resetsAt);
        return;
      case 'ended':
        sink.ended(event);
        return;
      case 'status':
        setStatus(
          event.status === null
            ? null
            : event.status.kind === ConversationStatusKind.Compacting
              ? { kind: ConversationStatusKind.Compacting }
              : {
                  kind: ConversationStatusKind.Retrying,
                  attempt: event.status.attempt,
                  retryAt:
                    event.status.retryInMs === null
                      ? null
                      : new Date(deps.clock.now().getTime() + event.status.retryInMs).toISOString(),
                  reason: event.status.reason,
                },
        );
        return;
      case 'compacted':
        state.write((ctx) => {
          insertItem(ctx, conversationId, {
            author: ConversationItemAuthor.System,
            kind: ConversationItemKind.Notice,
            body: { text: COMPACTED_NOTICE },
          });
        });
        return;
      // A turn's text is in its `message` events; a conversation keeps none of these.
      case 'activity':
      case 'plan_usage':
      case 'judge_denied':
        return;
    }
  };

  const done = (async () => {
    try {
      for await (const event of deps.handle.events) {
        try {
          measureWork(WorkKind.SessionEvent, `explore session event ${event.type}`, () => {
            onEvent(event);
          });
        } catch (error) {
          deps.log.error({ err: error, conversationId }, 'an explore session event failed');
        }
      }
    } catch (error) {
      deps.log.error({ err: error, conversationId }, 'explore session events failed');
    } finally {
      items.dispose();
    }
  })();

  return {
    sessionId,
    handle: deps.handle,
    launch: deps.launch,
    buffers: items.buffers,
    backgroundTasks: () => backgroundTasks,
    subagentsPending: () => reportDue || backgroundTasks.some(isAgent),
    status: () => status,
    detach() {
      detached = true;
    },
    skipTurn() {
      setStatus(null);
      skipping += 1;
    },
    interrupting() {
      cut = backgroundTasks.filter(isAgent);
    },
    stopping(taskId) {
      stopped.add(taskId);
    },
    storePartial: () => items.storePartial(),
    newTurn() {
      setStatus(null);
      answered = false;
      // A subagent that outlived the interrupt runs on in this turn, and may finish in it.
      cut = [];
      items.newTurn();
    },
    done,
  };
}
