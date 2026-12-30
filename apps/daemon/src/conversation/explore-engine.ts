import {
  Answerer,
  BackgroundTaskKind,
  ConflictError,
  EventType,
  ConversationOwnerKind,
  ConversationItemAuthor,
  ConversationItemKind,
  ConversationProfile,
  ConversationState,
  ForbiddenError,
  ModelSwitch,
  TurnMarker,
  type BackgroundTaskDto,
  type ConversationDto,
  type ConversationId,
  type ConversationLiveDto,
} from '@10db/contracts';
import {
  conversationCostUsd,
  getAccountRow,
  getConversation,
  getProject,
  getSession,
  insertItem,
  listConversationsOfProfile,
  listPushedTurnStarters,
  listQueuedTurnStarters,
  hasItemOfKind,
  markItemsDelivered,
  markItemsHandedBack,
  openTurnMarker,
  patchConversation,
  type ConversationItemRow,
  type ConversationRow,
} from '@10db/db';
import { projectAgentOf } from '../environment';
import { AGENT_MESSAGE_NOT_SENT, askedByAgent, ONLY_BUILDER_WRITES } from './agent-starters';
import { pushedAgainAfter } from './delivery-rules';
import {
  closeRequest,
  HANDOFF_DEADLINE_MS,
  HANDOFF_NOTICE,
  isHandoffRequest,
  NO_HANDOFF_NOTICE,
  openRequest,
  repliedTo,
} from './explore-handoff';
import type { ExploreLaunch, ExploreOwnerHooks } from './explore-hooks';
import { settleRestart } from './explore-recovery';
import {
  BUSY,
  newRuntime,
  stateWords,
  type EngineCore,
  type ExploreEngineDeps,
  type Runtime,
  type Session,
  type Taken,
} from './explore-runtime';
import { createPauses } from './explore-pauses';
import { createStarts } from './explore-starts';
import {
  ExploreEffect,
  reduceExplore,
  type ExploreEvent,
  type ExploreFacts,
  type ExploreOutcome,
} from './explore-state';
import { createStops } from './explore-stops';
import { createTurns } from './explore-turns';
import { maxPicturesFor } from './picture-limits';
import { warmToClose } from './warm-cap';

// Sessions spec §6.3–§6.8: the engine that owns every explore conversation's live session. Each
// conversation's state moves only through the reducer, is written with the conversation, and its
// effects run one at a time on the conversation's chain. Its parts: how a session starts
// (explore-starts), how a turn takes its starters (explore-turns), how a turn stops and is redone
// (explore-stops), and how a paused account is checked again (explore-pauses).

export const IDLE_MS = 10 * 60_000;
export const STOP_GRACE_MS = 10_000;
/** How long a restart waits for a session's subagents before it goes on and stops them. */
const AGENTS_WAIT_MS = 10 * 60_000;
export const WARM_CAP = 4;
/** A live session this close to its credentials' expiry is closed before a push, so the next start has fresh ones. */
const CREDENTIALS_MARGIN_MS = 5 * 60_000;
/** What a conversation reads when its next session starts fresh past the context limit. */
export const FRESH_SESSION_NOTICE = 'Continued in a fresh session. Nothing is lost.';
/** What a chat reads once it is handed back from the builder's terminal. */
export const HAND_BACK_NOTICE =
  "Turns from your terminal are in the agent's memory; they aren't shown here.";
/** What stopped a session's background jobs, as the words a notice of it opens with. */
const SESSION_CLOSED = 'The session closed';
const TURN_STOPPED = 'The turn was stopped';
/**
 * What a chat reads when background jobs ended with what ran them: a session that closed with them still running,
 * or a turn 10db stopped.
 */
export const stoppedJobsNotice = (
  jobs: readonly BackgroundTaskDto[],
  what: string = SESSION_CLOSED,
): string => {
  const count = jobs.length === 1 ? 'a background job' : `${String(jobs.length)} background jobs`;
  const again = jobs.some((job) => job.kind === BackgroundTaskKind.Agent)
    ? ' The agent may start a subagent again.'
    : '';
  return `${what}, which stopped ${count}: ${jobs.map((job) => job.description).join('; ')}.${again}`;
};
export const pausedNotice = (until: Date, now: Date): string => {
  // The Mac's own time, with the day when it isn't today.
  const time = until.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const day = until.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const when = until.toDateString() === now.toDateString() ? time : `${day} at ${time}`;
  return `Paused for the account's usage limit until ${when}. What you send waits, and runs then.`;
};
/** What a conversation paused at a metered account's monthly cap reads; it has no time to name. */
export const CAPPED_NOTICE =
  'Paused: the account reached its monthly limit. What you send waits, and runs once the account can run again.';

const S = ConversationState;
const E = ExploreEffect;
const NOT_IN_TERMINAL_WORDS = 'Not in your terminal';

/** The events whose outcome never starts a turn, so a hold does not hide the queue from them. */
const COUNTED_UNDER_HOLD: ReadonlySet<ExploreEvent['type']> = new Set([
  'stop',
  'ended',
  'daemon_restart',
]);

export interface ExploreEngine {
  register(
    kind:
      | typeof ConversationOwnerKind.Chat
      | typeof ConversationOwnerKind.Reporter
      | typeof ConversationOwnerKind.Reviewer
      | typeof ConversationOwnerKind.Radar
      | typeof ConversationOwnerKind.SecondOpinion,
    hooks: ExploreOwnerHooks,
  ): void;
  /** A turn starter was stored; reduces `builder_message`, or parks it behind a hold. */
  queued(id: ConversationId): void;
  stop(id: ConversationId): Promise<void>;
  /**
   * A stop 10db makes for a reason of its own (a question, a move), not the builder's Stop. An interrupt ends the
   * turn's subagents, so the thread and the owner are told which ones ended, as each leaves the session's list.
   */
  stopOwn(id: ConversationId): Promise<void>;
  /**
   * Stops one of the open session's subagents, in a turn or after it, leaving the turn and the rest running. Throws
   * `ConflictError` with no session, or one whose agent can't stop a single subagent.
   */
  stopSubagent(id: ConversationId, taskId: string): Promise<void>;
  /** Stop, then the edited message as the next turn; `byAgent` when an agent wrote it. */
  redo(
    id: ConversationId,
    byAgent: boolean,
    post: () => ConversationItemRow,
  ): Promise<ConversationItemRow>;
  /**
   * Runs what waits now. In a running turn that is a message the agent has not read: the turn is stopped, its subagents
   * with it, and the message starts the next one. Refused with the state's words when nothing would run.
   */
  sendNow(id: ConversationId): void;
  /**
   * Start Fresh Now: the session writes its hand-off note, and a fresh one follows. It waits for the turn under way,
   * what is queued and the session's background work. Throws `ConflictError` where there is nothing to hand off.
   */
  startFresh(id: ConversationId, by: Answerer): void;
  /**
   * Told once the owner stored another limit (`freshAtContextPct`). An idle session already past it writes its
   * hand-off note now; a running turn finishes first, and its end asks again.
   */
  limitChanged(id: ConversationId): void;
  modelChanged(id: ConversationId, model: string | null): Promise<void>;
  holdStarts(id: ConversationId): void;
  /** Lets parked starters run; whether a turn began, which it doesn't when nothing waits or the update hold is on. */
  releaseStarts(id: ConversationId): boolean;
  view(id: ConversationId): ConversationDto;
  /** The background tasks the open session reports running; none with no session. */
  backgroundTasks(id: ConversationId): readonly BackgroundTaskDto[];
  /**
   * A subagent of the open session runs, or one has finished and the turn on its report has not ended: a stop now
   * would end it or lose its report. False with no session.
   */
  subagentsPending(id: ConversationId): boolean;
  /** What the open session was launched with; null with no session. */
  openLaunch(id: ConversationId): ExploreLaunch | null;
  /** The Full access the owner gave the conversation's starting turn; null where it gave none. */
  turnAccess(id: ConversationId): boolean | null;
  /**
   * Refuses an agent what would start or go on with a turn that has Full access: the next one, or the one that runs.
   * Called in the write that stores what it asks. A session left open between turns is closed before a turn of other
   * access starts, so it doesn't count. Throws ForbiddenError.
   */
  refuseAgent(id: ConversationId, by: Answerer): void;
  live(id: ConversationId): ConversationLiveDto;
  /**
   * Conversations `starting`, `running`, `waiting_card` or `stopping`: what an update drain waits for. A
   * Linear reporter's is left out: a run the drain cuts leaves its rows pending.
   */
  busy(): readonly ConversationId[];
  /** A queue waits on a hold. */
  parked(id: ConversationId): boolean;
  /** Resolves once the conversation runs no turn and has no effect left to apply. */
  settled(id: ConversationId): Promise<void>;
  /**
   * Waits until the open session's subagents have finished and the turn on their reports has ended, for ten
   * minutes at most and with any turn still running inside that limit, so a restart that follows stops none. A
   * session with none pending is not waited for: its turn is the caller's to stop. False when the engine closed
   * meanwhile.
   */
  awaitAgents(id: ConversationId): Promise<boolean>;
  /**
   * Its owner archives it (sessions spec §6.7): a start is cancelled, a turn stopped within the stop
   * grace (its partial text kept), a card withdrawn, and a warm session closed with its row ended, so
   * its token reaches nothing. Until `unretire`, nothing it is sent starts a turn.
   */
  retire(id: ConversationId): Promise<void>;
  unretire(id: ConversationId): void;
  /**
   * A chat's work moved to another folder: a turn still running is stopped as 10db's own stop (its stop, not its
   * end, is awaited as far as the grace allows), then the warm session is closed so the next start opens in the new
   * root, resuming the same provider session. Agents' messages leave the queue where the next turn has Full
   * access. Nothing else changes; starts held by the caller stay held.
   */
  relocate(id: ConversationId): Promise<void>;
  /**
   * Takes the chat to the builder's terminal: `taken_over`, with its session closed. `closed` settles once the
   * close has run. Throws `ConflictError` for a retired chat or the state's busy words.
   */
  openTerminal(id: ConversationId): { readonly closed: Promise<void> };
  /** Gives the chat back, with the notice, and runs what waited. Throws `ConflictError` unless `taken_over`. */
  handBack(id: ConversationId): void;
  /** The terminal never opened: gives the chat back with no notice, and runs what waited. */
  terminalFailed(id: ConversationId): void;
  recover(): Promise<void>;
  close(): Promise<void>;
}

export function createExploreEngine(deps: ExploreEngineDeps): ExploreEngine {
  const { state, adapter, clock, log } = deps;
  const idleMs = deps.idleMs ?? IDLE_MS;
  const owners = new Map<ConversationOwnerKind, ExploreOwnerHooks>();
  const runtimes = new Map<ConversationId, Runtime>();
  let closed = false;

  const conversation = (id: ConversationId): ConversationRow => getConversation(state.db, id);
  // A change to an account (saved, a cap raised, a card answered) checks the conversations paused on it.
  const unsubscribeAccounts = deps.bus.subscribe((event) => {
    if (event.entityType !== 'account') return;
    for (const rt of runtimes.values())
      if (rt.state === S.PausedAccount && accountOf(conversation(rt.id)).id === event.entityId)
        pauses.recheckPause(rt);
  });
  const hooksOf = (conv: ConversationRow): ExploreOwnerHooks => {
    const hooks = owners.get(conv.ownerKind);
    if (hooks === undefined) throw new ConflictError(`No explore owner runs a ${conv.ownerKind}`);
    return hooks;
  };
  const accountOf = (conv: ConversationRow) => {
    // An owner may run its sessions on another of the builder's accounts than the project's own.
    const project = getProject(state.db, conv.projectId);
    const id = owners.get(conv.ownerKind)?.account?.(conv) ?? project.accountId;
    return { id, ...projectAgentOf(project, getAccountRow(state.db, id)) };
  };
  const capabilitiesOf = (conv: ConversationRow) =>
    adapter.capabilities(accountOf(conv), conv.model);

  /** A session 10db runs on its own errand (the Linear reporter, a Plan's reviewer, a Radar run), not a builder's chat. */
  const isErrand = (rt: Runtime): boolean => {
    const kind = conversation(rt.id).ownerKind;
    return (
      kind === ConversationOwnerKind.Reporter ||
      kind === ConversationOwnerKind.Reviewer ||
      kind === ConversationOwnerKind.Radar ||
      kind === ConversationOwnerKind.SecondOpinion
    );
  };

  const runtimeOf = (id: ConversationId): Runtime => {
    let rt = runtimes.get(id);
    if (rt === undefined) {
      rt = newRuntime(id, conversation(id).state ?? S.IdleCold);
      rt.note = openRequest(state.db, id);
      runtimes.set(id, rt);
    }
    return rt;
  };

  const wake = (rt: Runtime): void => {
    const waiters = rt.waiters;
    rt.waiters = [];
    for (const waiter of waiters) waiter();
  };

  const holding = (rt: Runtime): boolean => rt.held || deps.hold?.holding() === true;
  const unpushed = (rt: Runtime): ConversationItemRow[] => listQueuedTurnStarters(state.db, rt.id);
  const handed = (rt: Runtime): ConversationItemRow[] =>
    rt.session === null ? [] : listPushedTurnStarters(state.db, rt.id);

  /** The starters waiting: queued, or handed to the live session and not taken. */
  const queuedNow = (rt: Runtime): number => unpushed(rt).length + handed(rt).length;

  /**
   * The reducer's facts. A hold counts nothing queued, except to the events whose outcome
   * never starts a turn: a Stop, which clears a parked start, an end and a restart, which put what
   * waits under Send now.
   */
  const factsOf = (
    rt: Runtime,
    event: ExploreEvent,
    queued: number = queuedNow(rt),
  ): ExploreFacts => {
    const conv = conversation(rt.id);
    const parked = holding(rt) && !COUNTED_UNDER_HOLD.has(event.type);
    return {
      queued: parked || rt.retired ? 0 : queued,
      providerSessionId: conv.providerSessionId !== null,
      restartedWhilePaused: rt.restartedWhilePaused,
      steer: capabilitiesOf(conv).steer,
      resuming: rt.resuming,
      // A start under way carries the oldest starter, which an open request always is.
      handoff: rt.note !== null && (rt.state === S.Starting || rt.starters.includes(rt.note)),
    };
  };

  const announceFresh = (rt: Runtime): void => {
    // Not stored: the view reads it from the runtime, and this tells the screen to read the view.
    state.write((ctx) => {
      ctx.emit({
        type: EventType.ConversationState,
        entityType: 'conversation',
        entityId: rt.id,
        data: { freshStart: true },
      });
    });
  };

  const stopDeadline = (rt: Runtime): void => {
    rt.deadline?.cancel();
    rt.deadline = null;
  };

  /**
   * A Stop or an archive ends the request: it is never sent again, and the session is gone on with. The limit asks
   * again only after another turn, or the stop would be followed by the same request.
   */
  const cancelNote = (rt: Runtime): void => {
    const note = rt.note;
    if (note === null) return;
    state.write((ctx) => {
      closeRequest(ctx, rt.id, note, false);
    });
    rt.note = null;
    rt.freshAsked = null;
    rt.noteCancelled = true;
    stopDeadline(rt);
    announceFresh(rt);
  };

  /** The note's turn ran too long: its session is stopped, and the fresh one starts from the recent messages. */
  const noteOverdue = (rt: Runtime): void => {
    rt.deadline = null;
    if (!factsOf(rt, { type: 'handoff_timeout' }).handoff) return;
    if (rt.inTurn) turns.settleTurn(rt);
    turns.handBack(rt);
    rt.ended = 'ended';
    reduce(rt, { type: 'handoff_timeout' });
  };

  /**
   * Full access is the builder's alone: where the next turn has it, what agents wrote leaves the queue. Each
   * message stays in the thread as it was written, with a notice that it wasn't sent. Whether any left.
   */
  const withdrawAgents = (rt: Runtime): boolean => {
    const conv = conversation(rt.id);
    if (hooksOf(conv).fullAccess?.(conv) !== true) return false;
    const waiting = unpushed(rt).filter(askedByAgent);
    if (waiting.length === 0) return false;
    state.write((ctx) => {
      for (const item of waiting) {
        markItemsDelivered(ctx, rt.id, [item.id]);
        if (item.id === rt.note) closeRequest(ctx, rt.id, item.id, false);
        insertItem(ctx, rt.id, {
          author: ConversationItemAuthor.System,
          kind: ConversationItemKind.Notice,
          body: { text: AGENT_MESSAGE_NOT_SENT },
        });
      }
    });
    // An agent's press whose request left the queue.
    if (waiting.some((item) => item.id === rt.note)) rt.note = null;
    if (unpushed(rt).length === 0) turns.resolveSendNow(rt);
    return true;
  };

  const beginTurn = (rt: Runtime): void => {
    rt.turnStartedAt = clock.now();
    // A turn that runs is past the Stop that cancelled a request.
    rt.noteCancelled = false;
    if (rt.note !== null && rt.starters.includes(rt.note) && rt.deadline === null)
      rt.deadline = clock.setTimeout(() => {
        noteOverdue(rt);
      }, HANDOFF_DEADLINE_MS);
    // Not stored: the view reads it from the runtime, and this tells the screen to read the view.
    state.write((ctx) => {
      ctx.emit({
        type: EventType.ConversationState,
        entityType: 'conversation',
        entityId: rt.id,
        data: { turnStartedAt: true },
      });
    });
  };

  const keptOpen = (rt: Runtime): boolean => {
    const tasks = rt.session?.open.backgroundTasks() ?? [];
    if (tasks.length === 0) return false;
    const conv = conversation(rt.id);
    const idleForMs = rt.idleSince === null ? 0 : clock.now().getTime() - rt.idleSince;
    return hooksOf(conv).keepsOpen?.(conv, { tasks, idleForMs }) ?? false;
  };

  /** Closes the session once it has been idle long enough; one kept open for its work is looked at again. */
  const armIdle = (rt: Runtime): void => {
    rt.idle = clock.setTimeout(() => {
      rt.idle = null;
      if (keptOpen(rt)) armIdle(rt);
      else reduce(rt, { type: 'idle_close' });
    }, idleMs);
  };

  const setState = (rt: Runtime, next: ConversationState): void => {
    if (rt.state === next) return;
    const was = rt.state;
    rt.state = next;
    if (!BUSY.has(next)) {
      rt.turnStartedAt = null;
      stopDeadline(rt);
    }
    state.write((ctx) => {
      patchConversation(ctx, rt.id, { state: next });
    });
    if (was === S.IdleWarm) {
      rt.idle?.cancel();
      rt.idle = null;
      rt.idleSince = null;
    }
    if (next === S.IdleWarm) {
      rt.idleSince = clock.now().getTime();
      armIdle(rt);
    }
    wake(rt);
    if (next === S.IdleWarm) enforceWarmCap();
    if (!BUSY.has(next)) waitOutHold(rt);
  };

  /**
   * At most `WARM_CAP` sessions stay open app-wide: a session going idle past it closes the one idle
   * longest, never one in a turn or kept open for its work, with no notice (it resumes on its next message).
   */
  const enforceWarmCap = (): void => {
    // An errand session (a reporter's, a reviewer's): it never counts against a builder's chats, or closes one.
    const all = [...runtimes.values()].filter((rt) => !isErrand(rt));
    const kept = new Set(all.filter((rt) => rt.state === S.IdleWarm && keptOpen(rt)));
    const busy = all.filter((rt) => BUSY.has(rt.state) && rt.session !== null).length + kept.size;
    const idle = all.flatMap((rt) =>
      rt.state === S.IdleWarm && rt.idleSince !== null && !kept.has(rt)
        ? [{ id: rt.id, idleSince: rt.idleSince }]
        : [],
    );
    const close = warmToClose(idle, Math.max(0, WARM_CAP - busy));
    if (close === null) return;
    // A session past its context limit closes as a full one does, so its next start is fresh. One whose owner
    // has a hand-off note is only closed, so no session is left behind without its note.
    const rt = runtimeOf(close);
    const full = hooksOf(conversation(close)).handoff === undefined && turns.pastContextLimit(rt);
    reduce(rt, { type: full ? 'context_full' : 'idle_close' });
  };

  const enqueue = (rt: Runtime, work: () => Promise<void> | void): void => {
    rt.chain = rt.chain
      .then(work)
      .catch((error: unknown) => {
        log.error({ err: error, conversationId: rt.id }, 'an explore effect failed');
      })
      .finally(() => {
        wake(rt);
      });
  };

  /**
   * Reduces `event` and applies what it says; answers the outcome. A builder message from outside a turn asks
   * its owner to take what the turn needs first, closing a warm session opened for the other kind of turn so
   * this one starts cold on the right profile; the owner is told the state after every reduce, so what the
   * take held goes back when no turn began. The close and the reduce that follow run in one synchronous
   * sequence with one state report at its end, so the close cannot release what was just taken.
   */
  const reduce = (rt: Runtime, event: ExploreEvent): ExploreOutcome => {
    const conv = conversation(rt.id);
    const hooks = hooksOf(conv);
    if (event.type === 'archive') rt.freshAsked = null;
    if (event.type === 'stop' || event.type === 'archive') cancelNote(rt);
    // With only agents' messages waiting, and none of them for a turn with Full access, no turn begins.
    if (
      event.type === 'builder_message' &&
      !BUSY.has(rt.state) &&
      withdrawAgents(rt) &&
      unpushed(rt).length === 0
    )
      return { next: rt.state, effects: [] };
    // A warm session of another account or harness is closed before a builder message reaches it: the
    // message waits and starts a fresh session from the digest.
    if (
      event.type === 'builder_message' &&
      rt.state === S.IdleWarm &&
      !rt.retired &&
      rt.session !== null
    ) {
      const why = unfitReason(rt, rt.session);
      if (why !== null) {
        rt.closeReason = why;
        reduceOnce(rt, { type: 'idle_close' });
      }
    }
    if (
      event.type === 'builder_message' &&
      !BUSY.has(rt.state) &&
      !rt.retired &&
      hooks.turnStarting !== undefined &&
      takesTurn(reduceExplore(rt.state, event, factsOf(rt, event)))
    ) {
      const { writes } = hooks.turnStarting(conv);
      const open = rt.session?.open;
      if (
        rt.state === S.IdleWarm &&
        open !== undefined &&
        (open.launch.writes ?? false) !== writes
      ) {
        rt.closeReason = 'the folder changed hands';
        reduceOnce(rt, { type: 'idle_close' });
      }
    }
    if (event.type === 'started' && rt.state === S.IdleWarm) hooks.turnWoke?.(conv);
    let outcome: ExploreOutcome;
    try {
      outcome = reduceOnce(rt, event);
    } finally {
      // The owner hears the state even when the reduce threw, so what the take held goes back.
      hooks.onState?.(conversation(rt.id), rt.state);
    }
    // A press that waited for the turn is served once the effects before it are applied.
    if (rt.freshAsked !== null && !BUSY.has(rt.state))
      enqueue(rt, () => {
        turns.freshIfFull(rt);
      });
    return outcome;
  };

  /** Whether the project now runs this conversation on another account or harness than `session` does. */
  const onAnotherPair = (rt: Runtime, session: Session): boolean => {
    const now = accountOf(conversation(rt.id));
    return now.id !== session.pair.accountId || now.harness !== session.pair.harness;
  };

  /** Why `session` can't take the conversation's next turn (another pair, or a choice its owner made since it opened), or null. */
  const unfitReason = (rt: Runtime, session: Session): string | null => {
    if (onAnotherPair(rt, session)) return 'the project runs on another account or harness';
    const conv = conversation(rt.id);
    return hooksOf(conv).launchStale?.(conv, session.open.launch) ?? null;
  };

  const reduceOnce = (rt: Runtime, event: ExploreEvent): ExploreOutcome => {
    const queued = queuedNow(rt);
    const facts = factsOf(rt, event, queued);
    const outcome = reduceExplore(rt.state, event, facts);
    if ('refused' in outcome) return outcome;
    // What a hold kept from running (a turn's next starters, what a stop handed back) is parked, so
    // the release runs it.
    const parks =
      facts.queued !== queued && takesTurn(reduceExplore(rt.state, event, { ...facts, queued }));
    // Flags a later effect reads, set now: a start under way sees its cancel at once.
    if (outcome.effects.includes(E.CancelStart)) rt.cancelled = true;
    if (outcome.effects.includes(E.DropPendingStart)) rt.parked = false;
    // What streamed is kept as it stands now: the next turn may begin streaming before the chain runs.
    if (outcome.effects.includes(E.StorePartial)) turns.storePartialNow(rt);
    if (outcome.effects.includes(E.WithdrawCard)) {
      for (const card of rt.cards) deps.withdrawCard?.(card);
      rt.cards.clear();
    }
    // A start sends what waited when it was asked for; what lands later is the next turn's.
    const taken: Taken = {
      waiting: new Set(unpushed(rt).map((item) => item.id)),
      end: { how: rt.ended, starters: [...rt.starters] },
      event: event.type,
      note: facts.handoff ? rt.note : null,
      ownStop: event.type === 'stop' && event.own === true,
    };
    setState(rt, outcome.next);
    for (const effect of outcome.effects) enqueue(rt, () => apply(rt, effect, taken));
    if (parks) park(rt);
    return outcome;
  };

  /** A starter waits on a hold; the owner is told, and the release runs it. */
  const park = (rt: Runtime): void => {
    rt.parked = true;
    const conv = conversation(rt.id);
    hooksOf(conv).onParked?.(conv, true);
    waitOutHold(rt);
  };

  /** Whether an outcome takes the queue into a turn: a start, a push, the next turn or the queue run. */
  const takesTurn = (outcome: ExploreOutcome): boolean =>
    'effects' in outcome &&
    outcome.effects.some(
      (e) => e === E.Start || e === E.Push || e === E.NextTurn || e === E.RunQueue,
    );

  /** Whether an outcome sends something now: a start, a push or an injection. */
  const runs = (outcome: ExploreOutcome): boolean =>
    'effects' in outcome &&
    outcome.effects.some((e) => e === E.Start || e === E.Push || e === E.Inject);

  const notice = (rt: Runtime, text: string): void => {
    state.write((ctx) => {
      insertItem(ctx, rt.id, {
        author: ConversationItemAuthor.System,
        kind: ConversationItemKind.Notice,
        body: { text },
      });
    });
  };

  /** Says which background jobs ended before they finished, and what ended them, in the thread and to the owner. */
  const jobsStopped = (
    rt: Runtime,
    tasks: readonly BackgroundTaskDto[],
    byBuilder: boolean,
    what: string,
  ): void => {
    if (tasks.length === 0) return;
    notice(rt, stoppedJobsNotice(tasks, what));
    const conv = conversation(rt.id);
    hooksOf(conv).onBackgroundStopped?.(conv, tasks, byBuilder);
  };

  const core: EngineCore = {
    deps,
    stopGraceMs: STOP_GRACE_MS,
    isClosed: () => closed,
    conversation,
    hooksOf,
    accountOf,
    capabilitiesOf,
    runtimeOf,
    holding,
    unpushed,
    handed,
    reduce,
    setState,
    beginTurn,
    keptOpen,
    enqueue,
    notice,
    tasksStopped(rt, tasks, byBuilder) {
      jobsStopped(rt, tasks, byBuilder, SESSION_CLOSED);
    },
    turnStopped(rt, tasks) {
      jobsStopped(rt, tasks, false, TURN_STOPPED);
    },
    wake,
    queued: (id) => {
      queued(id);
    },
    announceFresh,
  };
  const turns = createTurns(core);
  const stops = createStops(core, turns);
  const pauses = createPauses(core);
  const starts = createStarts(core, turns);

  // --- Effects ---------------------------------------------------------------------------------------

  /**
   * Ends the handle of a session on another pair, keeping the messages it was handed, and starts a fresh
   * session from the digest in its place.
   */
  const replaceSession = async (rt: Runtime, session: Session, why: string): Promise<void> => {
    turns.handBack(rt);
    rt.inTurn = false;
    await stops.stopSession(rt, session, why);
    // A Stop (Stopping) or an archive landed meanwhile: its interrupt found no session and armed no grace,
    // so the chat settles here. It is cold, and an archived one starts nothing.
    setState(rt, S.IdleCold);
    const conv = conversation(rt.id);
    hooksOf(conv).onState?.(conv, rt.state);
    if (rt.retired) return;
    // Under a hold the queue waits, parked, for the release.
    if (holding(rt)) park(rt);
    else reduce(rt, { type: 'builder_message' });
  };

  const apply = async (rt: Runtime, effect: ExploreEffect, taken: Taken): Promise<void> => {
    switch (effect) {
      case E.Start:
        await starts.start(rt, taken.waiting);
        return;
      case E.Push:
      case E.NextTurn: {
        // A session's first message is its prompt, so its turn began with it: `started` pushes nothing.
        if (taken.event === 'started' || rt.inTurn) return;
        // The project moved to another pair while the handle ran a turn: the queued messages wait and a
        // fresh session starts from the digest, never on the handle.
        const unfit = rt.session === null ? null : unfitReason(rt, rt.session);
        if (rt.session !== null && unfit !== null) {
          await replaceSession(rt, rt.session, unfit);
          return;
        }
        turns.beginTurn(rt);
        return;
      }
      case E.OnTurnEnded: {
        const conv = conversation(rt.id);
        await hooksOf(conv).onTurnEnded(conv, taken.end);
        return;
      }
      case E.Close: {
        const session = rt.session;
        if (session === null) return;
        turns.handBack(rt);
        const full = taken.event === 'context_full' || taken.note !== null;
        const reason = rt.closeReason ?? (full ? 'continued' : 'idle');
        rt.closeReason = null;
        await stops.stopSession(rt, session, reason);
        return;
      }
      case E.HandBackNotice:
        notice(rt, HAND_BACK_NOTICE);
        return;
      case E.RunQueue:
        if (unpushed(rt).length === 0) return;
        // Under a hold the queue waits, parked, for the release.
        if (holding(rt)) park(rt);
        else reduce(rt, { type: 'builder_message' });
        return;
      case E.Inject: {
        // One push each, under its own uuid, so a receipt can name each one. A turn takes only what the hand
        // that began it wrote: the rest waits for a turn of its own.
        const session = rt.session;
        if (session === null) return;
        for (const item of unpushed(rt))
          if (askedByAgent(item) === rt.agentsTurn && !isHandoffRequest(item))
            turns.handTo(rt, session, [item]);
        return;
      }
      case E.CancelStart: {
        // The start has run by now: it saw the cancel and opened nothing, or it opened a session.
        rt.cancelled = false;
        rt.resuming = false;
        const session = rt.session;
        if (session === null) return;
        turns.handBack(rt);
        rt.inTurn = false;
        await stops.stopSession(rt, session, 'stopped');
        return;
      }
      case E.Interrupt: {
        const session = rt.session;
        if (session === null) return;
        rt.grace?.cancel();
        rt.grace = clock.setTimeout(() => {
          stops.graceOver(rt, session);
        }, STOP_GRACE_MS);
        // Read here, as the interrupt goes out: the report of what it ended may come before or after it settles.
        session.ownStop = taken.ownStop;
        session.open.interrupting();
        const receipt = session.open.handle.interrupt().catch(() => null);
        rt.receipt = receipt;
        void receipt.then((answered) => {
          stops.receiptCame(rt, session, answered);
        });
        return;
      }
      case E.RepushStillQueued: {
        const session = rt.session;
        const asked = rt.receipt;
        rt.receipt = null;
        if (session === null) return;
        const receipt = asked === null ? null : await stops.withinGrace(asked, null);
        const still = receipt === null ? null : turns.itemsOf(rt, receipt.stillQueued);
        const again = pushedAgainAfter(handed(rt), still);
        if (!holding(rt)) {
          // On another pair nothing is sent to the handle; the turn that follows starts a fresh session.
          if (!onAnotherPair(rt, session)) turns.handTo(rt, session, again);
          else turns.handBack(rt);
          return;
        }
        // Under a hold nothing new runs: what may have been lost waits, parked, for the release.
        if (again.length > 0) {
          state.write((ctx) => {
            markItemsHandedBack(
              ctx,
              rt.id,
              again.map((item) => item.id),
            );
          });
          rt.parked = true;
        }
        return;
      }
      case E.StopHandle: {
        const session = rt.session;
        if (session !== null) await stops.stopSession(rt, session, 'stopped');
        return;
      }
      case E.FreshNext: {
        const { note } = taken;
        const written =
          note !== null && taken.end.how === 'complete' && repliedTo(state.db, rt.id, note);
        state.write((ctx) => {
          patchConversation(ctx, rt.id, { providerSessionId: null });
          if (note !== null) closeRequest(ctx, rt.id, note, written);
          insertItem(ctx, rt.id, {
            author: ConversationItemAuthor.System,
            kind: ConversationItemKind.Notice,
            body: {
              text:
                note === null ? FRESH_SESSION_NOTICE : written ? HANDOFF_NOTICE : NO_HANDOFF_NOTICE,
            },
          });
        });
        if (note !== null && rt.note === note) rt.note = null;
        announceFresh(rt);
        return;
      }
      case E.StartFreshFromDigest:
        // The resume failed before it started: once, a fresh session from the digest. With no agent session of
        // its own yet, what failed was a copy.
        rt.resuming = false;
        rt.copyFailed = conversation(rt.id).providerSessionId === null;
        state.write((ctx) => {
          patchConversation(ctx, rt.id, { providerSessionId: null });
        });
        await starts.start(rt, taken.waiting);
        return;
      case E.PausedNotice: {
        const until = rt.pausedUntil;
        notice(rt, until === null ? CAPPED_NOTICE : pausedNotice(until, clock.now()));
        pauses.armPause(rt);
        return;
      }
      case E.SendNow:
        if (openTurnMarker(state.db, rt.id) === null)
          state.write((ctx) => {
            insertItem(ctx, rt.id, {
              author: ConversationItemAuthor.System,
              kind: ConversationItemKind.TurnMarker,
              body: { marker: TurnMarker.SendNow, resolvedAt: null },
            });
          });
        return;
      // Stored or cleared when reduced.
      case E.StorePartial:
      case E.DropPendingStart:
      case E.WithdrawCard:
        return;
    }
  };

  // --- The engine -------------------------------------------------------------------------------------

  /** What Start Fresh Now shows; nothing where there is nothing to hand off. */
  const freshStartOf = (
    rt: Runtime,
    conv: ConversationRow,
  ): Pick<ConversationDto, 'freshStart'> => {
    if (rt.note !== null) {
      const writing =
        BUSY.has(rt.state) && (rt.state === S.Starting || rt.starters.includes(rt.note));
      return { freshStart: writing ? 'writing' : 'waiting' };
    }
    if (rt.freshAsked !== null) return { freshStart: 'waiting' };
    const offered =
      !rt.retired &&
      rt.state !== S.Sealed &&
      rt.state !== S.TakenOver &&
      conv.providerSessionId !== null &&
      hooksOf(conv).handoff !== undefined;
    return offered ? { freshStart: 'available' } : {};
  };

  const queued = (id: ConversationId): void => {
    // Once the engine has closed, a starter stays queued for the next start's Send now.
    if (closed) return;
    const rt = runtimeOf(id);
    if (rt.retired) return;
    if (holding(rt)) {
      park(rt);
      return;
    }
    const expiresAt = rt.session?.open.launch.expiresAt ?? null;
    if (
      rt.state === S.IdleWarm &&
      expiresAt !== null &&
      Date.parse(expiresAt) - CREDENTIALS_MARGIN_MS <= clock.now().getTime()
    )
      reduce(rt, { type: 'idle_close' });
    if (runs(reduce(rt, { type: 'builder_message' }))) turns.resolveSendNow(rt);
  };

  /** Runs what a hold parked; whether a turn began. */
  const release = (rt: Runtime): boolean => {
    if (closed || holding(rt) || !rt.parked) return false;
    rt.parked = false;
    const began = unpushed(rt).length > 0 && runs(reduce(rt, { type: 'builder_message' }));
    if (began) turns.resolveSendNow(rt);
    const conv = conversation(rt.id);
    hooksOf(conv).onParked?.(conv, false);
    return began;
  };

  /**
   * A parked starter waits on the update hold only once no turn runs: while one does, the drain waits
   * for that turn, and a waiter here would count it parked twice.
   */
  const waitOutHold = (rt: Runtime): void => {
    if (!rt.parked || rt.parkWait || deps.hold === undefined || BUSY.has(rt.state)) return;
    rt.parkWait = true;
    void deps.hold.untilClear().then(() => {
      rt.parkWait = false;
      release(rt);
    });
  };

  /** One conversation that can't be recovered is logged and left; the rest still recover. */
  const recover = async (): Promise<void> => {
    for (const conv of listConversationsOfProfile(state.db, ConversationProfile.Explore))
      try {
        await recoverOne(conv);
      } catch (error) {
        log.error(
          { err: error, conversationId: conv.id },
          'an explore conversation did not recover',
        );
      }
  };

  const recoverOne = async (conv: ConversationRow): Promise<void> => {
    const hooks = owners.get(conv.ownerKind);
    if (hooks === undefined) return;
    const found = await settleRestart({ state, adapter, log }, conv, hooks, capabilitiesOf(conv));
    for (const card of found.cards) deps.withdrawCard?.(card);
    const rt = runtimeOf(conv.id);
    // The restart row reads the state the conversation was left in.
    rt.state = conversation(conv.id).state ?? S.IdleCold;
    if (rt.state === S.PausedAccount) {
      // The reset a pause waited for is not kept: it is checked again after the default pause.
      rt.restartedWhilePaused = true;
      rt.pausedUntil =
        deps.accountBlocked(accountOf(conv).id, conv.projectId)?.until ??
        new Date(clock.now().getTime() + deps.defaultPauseMs);
      pauses.armPause(rt);
    }
    reduce(rt, { type: 'daemon_restart' });
    // Its Send now line is written before the API serves.
    await rt.chain;
  };

  const settled = async (id: ConversationId): Promise<void> => {
    const rt = runtimeOf(id);
    for (;;) {
      const chain = rt.chain;
      await chain;
      // Once closed, nothing moves the state again: a restart's recovery settles it.
      if (rt.chain === chain && (!BUSY.has(rt.state) || closed)) return;
      if (rt.chain === chain)
        await new Promise<void>((resolve) => {
          rt.waiters.push(resolve);
        });
    }
  };

  let closedDown: Promise<void> | null = null;
  const close = (): Promise<void> => (closedDown ??= closeDown());
  const closeDown = async (): Promise<void> => {
    closed = true;
    unsubscribeAccounts();
    const stopping: Promise<void>[] = [];
    for (const rt of runtimes.values()) {
      for (const timer of [rt.idle, rt.grace, rt.pauseTimer]) timer?.cancel();
      stopDeadline(rt);
      rt.idle = null;
      rt.grace = null;
      rt.pauseTimer = null;
      const session = rt.session;
      if (session === null) continue;
      // Its events stop first; what it held goes back and what streamed is kept.
      session.open.detach();
      turns.handBack(rt);
      turns.storePartialNow(rt);
      stopping.push(stops.stopSession(rt, session, 'stopped'));
    }
    for (const rt of runtimes.values()) wake(rt);
    await Promise.all(stopping);
  };

  /** Resolves once the stop's effects have been applied: the interrupt asked, or the start cancelled. */
  const stop = async (id: ConversationId, own: boolean): Promise<void> => {
    const rt = runtimeOf(id);
    const outcome = reduce(rt, own ? { type: 'stop', own } : { type: 'stop' });
    // An interrupt is asked for on the chain; a cancelled start answers at once, as its preparation
    // may still be under way.
    if ('effects' in outcome && outcome.effects.includes(E.Interrupt))
      await new Promise<void>((resolve) => {
        enqueue(rt, resolve);
      });
  };

  return {
    register(kind, hooks) {
      owners.set(kind, hooks);
    },
    queued,
    stop: (id) => stop(id, false),
    stopOwn: (id) => stop(id, true),
    async stopSubagent(id, taskId) {
      const session = runtimeOf(id).session;
      if (session === null) throw new ConflictError('That subagent is no longer running');
      const { handle } = session.open;
      if (handle.stopTask === undefined)
        throw new ConflictError("This agent can't stop one subagent. Stop the turn instead.");
      session.open.stopping(taskId);
      await handle.stopTask(taskId);
    },
    redo: (id, byAgent, post) => stops.redo(id, byAgent, post, queued),
    sendNow(id) {
      const rt = runtimeOf(id);
      if (rt.state === S.Running) {
        if (rt.note !== null && rt.starters.includes(rt.note))
          throw new ConflictError('The session is writing its hand-off note');
        if (holding(rt)) throw new ConflictError('Nothing can run while 10db holds new turns');
        // What began this turn is being answered: stopping for it would leave it read and never answered. A press that
        // lands just after its message was read has what it asked for.
        const behind = [...unpushed(rt), ...handed(rt)].some(
          (item) => !rt.starters.includes(item.id),
        );
        if (behind) reduce(rt, { type: 'stop', own: true });
        return;
      }
      if (openTurnMarker(state.db, id) === null)
        throw new ConflictError('Nothing waits under Send now');
      if (holding(rt)) throw new ConflictError('Nothing can run while 10db holds new turns');
      const facts = factsOf(rt, { type: 'builder_message' });
      const would = reduceExplore(rt.state, { type: 'builder_message' }, facts);
      if ('refused' in would) throw new ConflictError(would.refused);
      if (!runs(would)) throw new ConflictError(`Nothing can run while ${stateWords(rt.state)}`);
      reduce(rt, { type: 'builder_message' });
      turns.resolveSendNow(rt);
    },
    startFresh(id, by) {
      const rt = runtimeOf(id);
      if (rt.retired) throw new ConflictError('This session is archived');
      if (rt.state === S.Sealed) throw new ConflictError('This session handed its work to a task');
      if (rt.state === S.TakenOver) throw new ConflictError('This session is open in a terminal');
      const conv = conversation(id);
      if (hooksOf(conv).handoff === undefined)
        throw new ConflictError('This conversation has no hand-off note');
      if (conv.providerSessionId === null) throw new ConflictError('This session is already fresh');
      this.refuseAgent(id, by);
      // The note is already asked for.
      if (rt.note !== null) return;
      rt.freshAsked = by;
      rt.noteCancelled = false;
      announceFresh(rt);
      turns.freshIfFull(rt);
    },
    limitChanged(id) {
      const rt = runtimeOf(id);
      announceFresh(rt);
      turns.freshIfFull(rt);
    },
    async modelChanged(id, model) {
      const rt = runtimeOf(id);
      if (BUSY.has(rt.state)) throw new ConflictError('Stop first');
      const conv = conversation(id);
      const hooks = hooksOf(conv);
      const before = hooks.describeModel(conv, conv.model);
      const after = hooks.describeModel(conv, model);
      // The pick is the conversation's at once; a warm session takes it on the chain, and only once it
      // has is the change noted. A switch that fails puts the old pick back.
      state.write((ctx) => {
        patchConversation(ctx, id, { model });
      });
      // The warm session as the pick finds it: a message sent right after queues behind the switch.
      const session = rt.state === S.IdleWarm ? rt.session : null;
      const switching = session !== null && after.model !== before.model;
      // No agent changes a live session's effort, and some can't change its model: that session
      // closes at once, before a message sent right after can reach it, and the next start runs the pick.
      const reEffort =
        session !== null && getSession(state.db, session.open.sessionId).effort !== after.effort;
      // A live session is held to the picture count of the model it opened on, so one whose pick takes another
      // count closes too: the next start counts what it would resend against the new model's.
      const recount =
        switching && maxPicturesFor(after.launchId) !== session.open.launch.limits.maxPictures;
      const closes =
        reEffort ||
        recount ||
        (switching && capabilitiesOf(conv).modelSwitch !== ModelSwitch.NextTurn);
      if (closes) {
        rt.closeReason = 'model changed';
        reduce(rt, { type: 'idle_close' });
      }
      await new Promise<void>((resolve, reject) => {
        enqueue(rt, async () => {
          try {
            if (switching && !closes) await session.open.handle.setModel(after.launchId);
            // A pick made before the first message is the conversation's starting model, not a switch.
            if (
              after.model !== before.model &&
              hasItemOfKind(state.db, id, ConversationItemKind.Message)
            )
              state.write((ctx) => {
                insertItem(ctx, id, {
                  author: ConversationItemAuthor.System,
                  kind: ConversationItemKind.Notice,
                  body: { kind: 'model_change', label: after.label, model: after.model },
                });
              });
            resolve();
          } catch (error) {
            state.write((ctx) => {
              patchConversation(ctx, id, { model: conv.model });
            });
            reject(error instanceof Error ? error : new Error(String(error)));
          }
        });
      });
    },
    holdStarts(id) {
      runtimeOf(id).held = true;
    },
    releaseStarts(id) {
      const rt = runtimeOf(id);
      rt.held = false;
      return release(rt);
    },
    backgroundTasks: (id) => runtimeOf(id).session?.open.backgroundTasks() ?? [],
    subagentsPending: (id) => runtimeOf(id).session?.open.subagentsPending() ?? false,
    openLaunch: (id) => runtimeOf(id).session?.open.launch ?? null,
    turnAccess(id) {
      const conv = conversation(id);
      return hooksOf(conv).turnAccess?.(conv) ?? null;
    },
    refuseAgent(id, by) {
      if (by === Answerer.Builder) return;
      const rt = runtimeOf(id);
      const conv = conversation(id);
      const hooks = hooksOf(conv);
      // The open session says what the turn runs with; before one opens, what the turn was given as it started.
      const launch = rt.session?.open.launch;
      const running =
        launch === undefined ? hooks.turnAccess?.(conv) === true : launch.fullAccess === true;
      if (hooks.fullAccess?.(conv) === true || (BUSY.has(rt.state) && running))
        throw new ForbiddenError(ONLY_BUILDER_WRITES);
    },
    view(id) {
      const rt = runtimeOf(id);
      const conv = conversation(id);
      const capabilities = capabilitiesOf(conv);
      return {
        id,
        owner: { kind: conv.ownerKind, id: conv.ownerId },
        state: rt.state,
        capabilities: rt.judge === null ? capabilities : { ...capabilities, judge: rt.judge },
        model: conv.model,
        effort: conv.effort,
        contextPct: conv.contextPct,
        freshAtPct: hooksOf(conv).freshAtContextPct(conv, capabilities),
        contextMakeup: rt.makeup,
        queued: unpushed(rt).length,
        costUsd: capabilities.costUsd ? (conversationCostUsd(state.db, id) ?? 0) : null,
        sendNow: openTurnMarker(state.db, id) !== null,
        pausedUntil:
          rt.state === S.PausedAccount && rt.pausedUntil !== null
            ? rt.pausedUntil.toISOString()
            : null,
        commands: conv.commands,
        backgroundTasks: [...(rt.session?.open.backgroundTasks() ?? [])],
        turnStartedAt: rt.turnStartedAt?.toISOString() ?? null,
        status: rt.session?.open.status() ?? null,
        ...freshStartOf(rt, conv),
      };
    },
    live(id) {
      return {
        conversationId: id,
        items: runtimeOf(id).session?.open.buffers.snapshot() ?? [],
        waitingForFolder: false,
      };
    },
    busy: () =>
      [...runtimes.values()].filter((rt) => BUSY.has(rt.state) && !isErrand(rt)).map((rt) => rt.id),
    parked: (id) => runtimeOf(id).parked,
    settled,
    async awaitAgents(id) {
      const rt = runtimeOf(id);
      const session = rt.session;
      const until = clock.now().getTime() + AGENTS_WAIT_MS;
      const limit = clock.setTimeout(() => {
        wake(rt);
      }, AGENTS_WAIT_MS);
      // A turn the session still runs is inside the same limit: stopping it would end the subagents too.
      while (
        !closed &&
        clock.now().getTime() < until &&
        rt.session === session &&
        session !== null
      ) {
        if (!session.open.subagentsPending()) break;
        // The warm cap passes over it while it waits.
        rt.idleSince = null;
        await new Promise<void>((resolve) => {
          rt.waiters.push(resolve);
        });
      }
      limit.cancel();
      return !closed;
    },
    async retire(id) {
      const rt = runtimeOf(id);
      rt.retired = true;
      rt.parked = false;
      reduce(rt, { type: 'archive' });
      await settled(id);
      // A stop leaves its session warm; an archived conversation keeps none.
      if (rt.session !== null) reduce(rt, { type: 'idle_close' });
      await rt.chain;
      await rt.closing;
    },
    unretire(id) {
      runtimeOf(id).retired = false;
    },
    async relocate(id) {
      const rt = runtimeOf(id);
      if (BUSY.has(rt.state)) await stop(id, true);
      await settled(id);
      // A stop leaves its session warm, and a session in the old root must not take the next turn.
      if (rt.session !== null) reduce(rt, { type: 'idle_close' });
      await rt.chain;
      await rt.closing;
      withdrawAgents(rt);
    },
    openTerminal(id) {
      const rt = runtimeOf(id);
      if (rt.retired) throw new ConflictError('This chat is archived');
      const outcome = reduce(rt, { type: 'open_terminal' });
      if ('refused' in outcome) throw new ConflictError(outcome.refused);
      // Queued behind the close the reduce asked for, so it settles once that has run.
      const closed = new Promise<void>((resolve) => {
        enqueue(rt, resolve);
      });
      return { closed };
    },
    handBack(id) {
      const rt = runtimeOf(id);
      if (rt.state !== S.TakenOver) throw new ConflictError(NOT_IN_TERMINAL_WORDS);
      reduce(rt, { type: 'hand_back' });
    },
    terminalFailed(id) {
      reduce(runtimeOf(id), { type: 'terminal_failed' });
    },
    recover,
    close,
  };
}
