import type { JudgeKind } from '@10db/contracts';
import {
  ConversationState,
  type Answerer,
  type AccountId,
  type AgentCapabilitiesDto,
  type BackgroundTaskDto,
  type ContextMakeup,
  type ConversationId,
  type ConversationItemId,
  type InboxItemId,
  type ProjectId,
  type Provider,
  type SessionId,
  IN_TURN_STATES,
} from '@10db/contracts';
import type { ConversationItemRow, ConversationRow } from '@10db/db';
import type { Clock, Timer } from '../clock';
import type { AccountAgent } from '../environment';
import type { EventBus, LiveFrames, StateStore } from '../events';
import type { Logger } from '../log';
import { SessionEndReason, type AgentAdapter, type InterruptReceipt } from '../sessions';
import type { Hold } from '../verify';
import type { ExploreLaunch, ExploreOwnerHooks, TurnEnd } from './explore-hooks';
import type { OpenSession } from './explore-session';
import type { ExploreEvent, ExploreOutcome } from './explore-state';

// What the explore engine keeps for each conversation, and what its parts (starts, turns, stops,
// pauses) share: the conversation's runtime, and the engine's core, which moves a state only
// through the reducer.

export interface ExploreEngineDeps {
  readonly state: StateStore;
  readonly adapter: AgentAdapter;
  readonly clock: Clock;
  readonly log: Logger;
  readonly dataDir: string;
  readonly frames: LiveFrames;
  readonly hold?: Hold;
  readonly bus: EventBus;
  /** A token for a session's MCP calls, and the hash its row keeps. */
  readonly mintToken: () => { readonly token: string; readonly hash: string };
  readonly accountBlocked: (
    accountId: AccountId,
    projectId: ProjectId,
  ) => { readonly until: Date | null } | null;
  readonly defaultPauseMs: number;
  /** Withdraws an Inbox card the session waited on, when Stop or an end leaves it unanswered. */
  readonly withdrawCard?: (id: InboxItemId) => void;
  readonly idleMs?: number;
}

const S = ConversationState;

/** The states a turn is under way in: what an update drain waits for. */
export const BUSY = IN_TURN_STATES;

/** What a state is, in the words a refused Send Now gives. */
export function stateWords(state: ConversationState): string {
  switch (state) {
    case S.Starting:
      return 'the session is starting';
    case S.Running:
      return 'a turn runs';
    case S.WaitingCard:
      return 'a card waits for your answer';
    case S.Stopping:
      return 'the turn is stopping';
    case S.TakenOver:
      return 'the session is open in a terminal';
    case S.PausedAccount:
      return 'the account is paused';
    case S.Sealed:
      return 'this session handed its work to a task';
    case S.IdleCold:
    case S.IdleWarm:
    case S.EndedError:
      return 'nothing waits';
  }
}

/** How a session's own end reads to the reducer. */
export function endedHow(reason: SessionEndReason): 'error' | 'paused' | 'unasked' {
  switch (reason) {
    case SessionEndReason.RateLimited:
      return 'paused';
    case SessionEndReason.Completed:
    case SessionEndReason.Stopped:
      return 'unasked';
    case SessionEndReason.Error:
    case SessionEndReason.BillingRefused:
    case SessionEndReason.AccountRefused:
    case SessionEndReason.SandboxRefused:
    case SessionEndReason.ModelRefused:
      return 'error';
  }
}

/** What a reduction saw, for its effects to act on: the starters waiting, and the turn that ended. */
export interface Taken {
  readonly waiting: ReadonlySet<ConversationItemId>;
  readonly end: TurnEnd;
  readonly event: ExploreEvent['type'];
  /** The request whose note the turn under way, or starting, was to write; null for any other. */
  readonly note: ConversationItemId | null;
  /** The event was a stop of 10db's own, not the builder's. */
  readonly ownStop: boolean;
}

export interface Session {
  readonly open: OpenSession;
  /** The account and harness the session runs on: a message goes to the live handle only while the project still runs there. */
  readonly pair: { readonly accountId: AccountId; readonly harness: Provider };
  /** The engine asked it to end: its `ended` is no event of the conversation's. */
  asked: boolean;
  /** It reported `started`: the turn its first message began ran on it. */
  started: boolean;
  /** The last interrupt it was sent was 10db's own, so the subagents that interrupt ends are named. */
  ownStop: boolean;
  /** Why the engine ended it, kept on its row; its own end reason otherwise. */
  endReason: string | null;
  /** Resolves once what the session was prepared with has been released, after its end. */
  released: Promise<void> | null;
}

/** What a start has made so far, for a failure to undo. */
export interface Made {
  launch: ExploreLaunch | null;
  sessionId: SessionId | null;
  pushed: readonly ConversationItemId[];
}

export interface Runtime {
  readonly id: ConversationId;
  state: ConversationState;
  session: Session | null;
  /** The effects, applied one at a time. */
  chain: Promise<void>;
  /** Resolves once the session the engine last stopped has ended and released what it held. */
  closing: Promise<void>;
  /** The turn starters the running turn began with. */
  starters: ConversationItemId[];
  /** Whether those were agents' messages; the builder's wait for a turn of their own while it runs, and the reverse. */
  agentsTurn: boolean;
  inTurn: boolean;
  /** How the turn that ended last ended, for `on_turn_ended`. */
  ended: TurnEnd['how'];
  idle: Timer | null;
  idleSince: number | null;
  /** When the turn under way began (the state turned busy); null while none runs. Never stored. */
  turnStartedAt: Date | null;
  /** A starter waits on a hold. */
  parked: boolean;
  /** Convert's hold on this conversation. */
  held: boolean;
  /** A start under way was cancelled. */
  cancelled: boolean;
  /** Ends a stop that neither a receipt nor the turn's end settled in time. */
  grace: Timer | null;
  /** What the last interrupt answers. */
  receipt: Promise<InterruptReceipt> | null;
  /** The message a Redo replaces, while its stop settles. */
  redo: ConversationItemId | null;
  /** The session the engine last stopped or saw end, whose stream a partial is stored from. */
  lastSession: Session | null;
  /** The session starting resumes an earlier one, and has not started yet. */
  resuming: boolean;
  /** The session starting was a copy of another conversation's and ended first, so the next start makes none. */
  copyFailed: boolean;
  /** The reset the session's last refused rate limit named. */
  rateReset: Date | null;
  /** While paused: when it resumes, null when it waits on the account; and the timer that checks. */
  pausedUntil: Date | null;
  pauseTimer: Timer | null;
  /** The Inbox cards the session waits on; the turn goes on once none is left. */
  readonly cards: Set<InboxItemId>;
  /** A restart found the conversation paused: its account's return waits under Send now. */
  restartedWhilePaused: boolean;
  /** Why the next close of a warm session is asked for, when it is not the idle timer's. */
  closeReason: string | null;
  /** A parked starter waits for the update hold to clear. */
  parkWait: boolean;
  /** The open request for a hand-off note, queued or with the session; null for none. */
  note: ConversationItemId | null;
  /** Who pressed Start Fresh Now, until the request is queued. Never stored: a restart forgets the press. */
  freshAsked: Answerer | null;
  /** A Stop cancelled the last request: the limit asks again only after another turn. */
  noteCancelled: boolean;
  /** Ends a note's turn that runs too long. */
  deadline: Timer | null;
  /** Its owner archived it: nothing it is sent starts a turn until it is brought back. */
  retired: boolean;
  /**
   * The judge its last session started on, which the view shows: the rules where the account's judge is 10db's and
   * it wasn't ready. Null before a session starts, when the view shows the account's.
   */
  judge: JudgeKind | null;
  /** What the window held at the last reading, which the view shows; null before one since 10db started. */
  makeup: ContextMakeup | null;
  /** Told when the state or the chain moves, for `settled`. */
  waiters: (() => void)[];
}

/** A conversation's runtime as the engine first sees it, in the state it was stored in. */
export function newRuntime(id: ConversationId, state: ConversationState): Runtime {
  return {
    id,
    state,
    session: null,
    chain: Promise.resolve(),
    closing: Promise.resolve(),
    starters: [],
    agentsTurn: false,
    inTurn: false,
    ended: 'complete',
    idle: null,
    idleSince: null,
    turnStartedAt: null,
    parked: false,
    held: false,
    cancelled: false,
    grace: null,
    receipt: null,
    redo: null,
    lastSession: null,
    resuming: false,
    copyFailed: false,
    rateReset: null,
    pausedUntil: null,
    pauseTimer: null,
    cards: new Set(),
    restartedWhilePaused: false,
    closeReason: null,
    parkWait: false,
    note: null,
    freshAsked: null,
    noteCancelled: false,
    deadline: null,
    retired: false,
    judge: null,
    makeup: null,
    waiters: [],
  };
}

/** What the engine's parts share: its deps, its conversations, and the one way a state moves. */
export interface EngineCore {
  readonly deps: ExploreEngineDeps;
  readonly stopGraceMs: number;
  /** The engine has closed: nothing starts. */
  isClosed(): boolean;
  conversation(id: ConversationId): ConversationRow;
  hooksOf(conv: ConversationRow): ExploreOwnerHooks;
  accountOf(conv: ConversationRow): AccountAgent & { id: AccountId };
  capabilitiesOf(conv: ConversationRow): AgentCapabilitiesDto;
  runtimeOf(id: ConversationId): Runtime;
  /** Convert's hold or the update hold keeps new turns from starting. */
  holding(rt: Runtime): boolean;
  /** The starters waiting, not yet handed to a session. */
  unpushed(rt: Runtime): ConversationItemRow[];
  /** The starters the live session holds, untaken. */
  handed(rt: Runtime): ConversationItemRow[];
  /** Reduces `event` and applies what it says; answers the outcome. */
  reduce(rt: Runtime, event: ExploreEvent): ExploreOutcome;
  setState(rt: Runtime, next: ConversationState): void;
  /** A turn begins now: the clock the working line counts from, whether or not the state moved. */
  beginTurn(rt: Runtime): void;
  /** The idle session stays open for the work it left running, as its owner says. */
  keptOpen(rt: Runtime): boolean;
  /** Runs `work` on the conversation's chain, after every effect before it. */
  enqueue(rt: Runtime, work: () => Promise<void> | void): void;
  notice(rt: Runtime, text: string): void;
  /** Says which background jobs a closing session stopped, in the thread and to the owner. */
  tasksStopped(rt: Runtime, tasks: readonly BackgroundTaskDto[], byBuilder: boolean): void;
  /** Says which subagents a stop of 10db's own ended with the turn, in the thread and to the owner. */
  turnStopped(rt: Runtime, tasks: readonly BackgroundTaskDto[]): void;
  /** Resolves whoever waits for the conversation to move. */
  wake(rt: Runtime): void;
  /** A starter was stored: its turn begins, or waits on a hold. */
  queued(id: ConversationId): void;
  /** Tells the screen that what Start Fresh Now shows has changed. */
  announceFresh(rt: Runtime): void;
}
