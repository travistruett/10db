import { randomUUID } from 'node:crypto';
import {
  ConversationItemAuthor,
  ConversationItemKind,
  ConversationState,
  mintId,
  ModelMarkBasis,
  SessionMode,
  type ConversationItemId,
} from '@10db/contracts';
import {
  endSession,
  findItemByPushUuid,
  getItem,
  insertItem,
  patchConversation,
  insertSession,
  markFilesInline,
  markItemPushedUnder,
  markItemsDelivered,
  getSessionOfConversationThread,
  markItemsHandedBack,
  type ConversationRow,
} from '@10db/db';
import { markModelUnusable } from '../catalogue';
import { SessionEndReason, StartStep, startTimer, type StartTimer } from '../sessions';
import { ofOneTurn, refuseAgentsWithFullAccess, askedByAgent } from './agent-starters';
import { clientUuid } from './delivery-rules';
import { closeRequest, isHandoffRequest, NO_HANDOFF_NOTICE } from './explore-handoff';
import { CopiedAs } from './explore-hooks';
import { openSession } from './explore-session';
import {
  endedHow,
  type EngineCore,
  type Made,
  type Runtime,
  type Session,
} from './explore-runtime';
import { combined, type ExploreTurns } from './explore-turns';
import { capItemBody, writeFullOutput } from './full-output';
import { pictureLimitsFor, type PictureLimits } from './picture-limits';
import { startFrom, type AgentThread } from './start-from';

// Sessions spec §6.3, §6.4 and §6.6: how a conversation's session starts. The owner says what it
// resumes, carries and launches; the session row is written before the session is prepared, and a
// start that goes no further undoes what it made. The session's events become the engine's.

const S = ConversationState;

export interface ExploreStarts {
  /** Opens a session for the starters `waiting` named when the start was asked for. */
  start(rt: Runtime, waiting: ReadonlySet<ConversationItemId>): Promise<void>;
}

export function createStarts(core: EngineCore, turns: ExploreTurns): ExploreStarts {
  const { state, adapter, clock, log } = core.deps;

  /** What a start made goes, and its starters wait as they were. */
  const unmake = async (rt: Runtime, made: Made): Promise<void> => {
    const { sessionId } = made;
    state.write((ctx) => {
      if (sessionId !== null) endSession(ctx, sessionId, 'start_failed');
      markItemsHandedBack(ctx, rt.id, [...made.pushed]);
    });
    if (made.launch !== null) await made.launch.release();
    rt.session = null;
    rt.resuming = false;
    rt.inTurn = false;
  };

  /**
   * A start that could not open a session: what it made goes (the row ends, so no live row keeps a
   * token MCP would accept; the launch is released; what it marked pushed waits again), the builder is
   * told why, and the conversation ends in error. No failure here is a failed resume.
   */
  const startFailed = async (rt: Runtime, made: Made, error: unknown): Promise<void> => {
    await unmake(rt, made);
    const reason = error instanceof Error ? error.message : String(error);
    core.notice(rt, reason);
    core.reduce(rt, { type: 'ended', how: 'error' });
  };

  const start = async (rt: Runtime, waiting: ReadonlySet<ConversationItemId>): Promise<void> => {
    // A new handle never opens on an agent session the last one still holds.
    await rt.closing;
    const made: Made = { launch: null, sessionId: null, pushed: [] };
    try {
      await openFor(rt, waiting, made);
    } catch (error) {
      await startFailed(rt, made, error);
    }
  };

  /** The conversation's agent session and what it ran on, or null while it has none. */
  const threadOf = (conv: ConversationRow): AgentThread | null => {
    if (conv.providerSessionId === null) return null;
    const ran = getSessionOfConversationThread(state.db, conv.id, conv.providerSessionId);
    return {
      id: conv.providerSessionId,
      ran: ran === undefined ? null : { accountId: ran.accountId, harness: ran.provider },
    };
  };

  const openFor = async (
    rt: Runtime,
    waiting: ReadonlySet<ConversationItemId>,
    made: Made,
  ): Promise<void> => {
    const cancelled = (): boolean => {
      if (!rt.cancelled) return false;
      rt.cancelled = false;
      return true;
    };
    // Once the engine has closed, nothing starts: the starters wait for the next start's Send now.
    if (cancelled() || core.isClosed()) return;
    const items = ofOneTurn(core.unpushed(rt).filter((item) => waiting.has(item.id)));
    const first = items[0];
    if (first === undefined) {
      core.setState(rt, S.IdleCold);
      // No reduce moved the state, so the owner is told here, to give back what the turn took.
      const idle = core.conversation(rt.id);
      core.hooksOf(idle).onState?.(idle, rt.state);
      return;
    }
    // Timed from the oldest message the start carries, the one waited on longest.
    const timer = startTimer(clock, new Date(first.createdAt));
    timer.mark(StartStep.Queued);
    const onStartStep = (step: StartStep): void => {
      timer.mark(step);
    };
    const conv = core.conversation(rt.id);
    const hooks = core.hooksOf(conv);
    const account = core.accountOf(conv);
    // A start the account runtime holds reads as an end for the limit: nothing is sent.
    const blocked = core.deps.accountBlocked(account.id, conv.projectId);
    if (blocked !== null) {
      rt.pausedUntil = blocked.until;
      rt.inTurn = false;
      core.reduce(rt, { type: 'ended', how: 'paused' });
      return;
    }
    // A thread belongs to the account and harness that ran it, so a project on another pair starts fresh from
    // the digest, as after a failed resume, instead of trying a resume that can't work. The owner may also
    // refuse a resume (what it would carry no longer fits the account), and names the conversation this one
    // begins from, whose agent session its first start copies.
    const own = threadOf(conv);
    const source = hooks.copySource?.(conv) ?? null;
    const from = startFrom({
      on: { accountId: account.id, harness: account.harness },
      own,
      keepsOwn: () => hooks.keepsResume?.(conv) !== false,
      spoke: turns.spoke(rt),
      source:
        source === null
          ? null
          : {
              thread: threadOf(source.conversation),
              taken: source.taken,
              fits: source.fits,
              failed: rt.copyFailed,
            },
    });
    const resume = from.kind === 'resume' || from.kind === 'copy' ? from.id : null;
    const copy = from.kind === 'copy';
    const fresh = resume === null;
    // A request for a note is never sent to a session that did not have the conversation: it has nothing to note.
    // What else waits starts that session without it.
    if (fresh && isHandoffRequest(first)) {
      state.write((ctx) => {
        patchConversation(ctx, rt.id, { providerSessionId: null });
        closeRequest(ctx, rt.id, first.id, false);
        insertItem(ctx, rt.id, {
          author: ConversationItemAuthor.System,
          kind: ConversationItemKind.Notice,
          body: { text: NO_HANDOFF_NOTICE },
        });
      });
      rt.note = null;
      core.announceFresh(rt);
      await openFor(rt, new Set(core.unpushed(rt).map((item) => item.id)), made);
      return;
    }
    // A fresh session is told what came before it, if anything did; the digest is kept with the
    // session's row, so a start that fails or is cancelled stores none.
    const said = from.kind === 'digest' ? hooks.digest(conv) : '';
    const digest = said === '' ? null : said;
    // What the first start was given of the source, as it stood now: what is said there later stays there.
    const given =
      source === null || source.taken
        ? null
        : {
            seq: source.conversation.nextSeq - 1,
            as: copy ? CopiedAs.Copy : digest === null ? CopiedAs.Nothing : CopiedAs.Digest,
          };
    const limits: PictureLimits =
      hooks.limits?.(conv) ??
      pictureLimitsFor(account.kind, {
        accountId: account.id,
        launchId: hooks.describeModel(conv, conv.model).launchId,
      });
    const out = combined(items, (item, picturesAhead, bytesAhead) =>
      hooks.outgoing(conv, item, { fresh, digest, limits, picturesAhead, bytesAhead }),
    );
    const uuid = clientUuid(first, randomUUID);
    const sessionId = mintId('Session');
    const { token, hash } = core.deps.mintToken();
    // The row is written with its token's hash before the session is prepared, as what is prepared
    // names it; a start that goes no further ends it, so no live row keeps a token MCP would accept.
    // It bills the account the start runs on: the project's as it is now, or the one its owner names, never
    // the conversation's stored one.
    const running = hooks.describeModel(conv, conv.model);
    state.write((ctx) => {
      insertSession(ctx, {
        id: sessionId,
        conversationId: rt.id,
        accountId: account.id,
        provider: account.harness,
        model: running.launchId,
        effort: running.effort,
        mode: SessionMode.Managed,
        mcpTokenHash: hash,
        selfStarted: hooks.selfStarted?.(conv) === true,
      });
    });
    made.sessionId = sessionId;
    onStartStep(StartStep.Message);
    /** Null once the start's times are logged, or the turn they belong to is over. */
    let timing: StartTimer | null = timer;
    // Set once the session is made; its events and cards come only after, on a later turn of the loop.
    let self: Session | null = null;
    const launch = await hooks.spec(conv, {
      sessionId,
      mcpToken: token,
      resume,
      copy,
      digest,
      first: out,
      onStartStep,
      observer: {
        // A card this session waits on is an item and a state (§6.6).
        onWaitStart: (item) => {
          if (self === null || rt.session !== self) return;
          rt.cards.add(item.id);
          state.write((ctx) => {
            insertItem(ctx, rt.id, {
              author: ConversationItemAuthor.Agent,
              kind: ConversationItemKind.Card,
              body: { inboxItemId: item.id },
            });
          });
          core.reduce(rt, { type: 'card_raised' });
        },
        onWaitEnd: (item) => {
          if (!rt.cards.delete(item.id) || rt.cards.size > 0) return;
          core.reduce(rt, { type: 'card_settled' });
        },
      },
    });
    made.launch = launch;
    rt.judge = launch.spec.profile.judge ?? null;
    // A start Stop cancelled, or one the engine's close overtook, ends here: the row ends, the
    // launch is released, and its starters wait as they were.
    if (cancelled() || core.isClosed()) {
      await unmake(rt, made);
      return;
    }
    const kept =
      digest === null ? null : capItemBody(ConversationItemKind.Digest, { text: digest });
    const digestItem = state.write((ctx) => {
      refuseAgentsWithFullAccess(launch, items);
      const stored =
        kept === null
          ? null
          : insertItem(ctx, rt.id, {
              author: ConversationItemAuthor.System,
              kind: ConversationItemKind.Digest,
              body: kept.body,
            });
      // Pushed under its uuid before the session is handed it; what the owner marks told
      // waits for the handle, so a start that fails tells nothing.
      for (const item of items) markItemPushedUnder(ctx, item.id, uuid);
      return stored;
    });
    // What the digest's item left out is kept on disk, once the write has committed.
    if (digestItem !== null && kept?.full != null)
      writeFullOutput(core.deps.dataDir, rt.id, digestItem.id, kept.full);
    made.pushed = items.map((item) => item.id);
    onStartStep(StartStep.Prepared);
    const handle = adapter.open({ ...launch.spec, promptUuid: uuid, onStartStep });
    launch.opened?.(handle);
    state.write((ctx) => {
      out.sent(ctx);
      markFilesInline(ctx, rt.id, out.blocks, fresh);
    });
    const open = openSession({
      state,
      clock,
      log,
      dataDir: core.deps.dataDir,
      frames: core.deps.frames,
      conversationId: rt.id,
      projectId: conv.projectId,
      sessionId,
      handle,
      launch,
      sink: {
        recordStart: (ctx) => {
          if (given !== null) hooks.copied?.(ctx, conv, given);
        },
        started: () => {
          if (self === null || rt.session !== self) return;
          self.started = true;
          rt.resuming = false;
          const woke = rt.state === S.IdleWarm;
          if (woke) {
            rt.starters = [];
            rt.agentsTurn = false;
            rt.inTurn = true;
          }
          core.reduce(rt, { type: 'started' });
          if (woke) {
            core.beginTurn(rt);
            self.open.newTurn();
          }
        },
        consumed: (uuids) => {
          const ids = uuids.flatMap((u) => {
            const found = findItemByPushUuid(state.db, rt.id, u);
            return found === null ? [] : [found];
          });
          if (ids.length > 0)
            state.write((ctx) => {
              markItemsDelivered(ctx, rt.id, ids);
            });
        },
        answering: () => {
          if (self === null || rt.session !== self || !rt.inTurn) return;
          if (timing !== null) {
            timing.mark(StartStep.FirstOutput);
            log.info(
              {
                conversationId: rt.id,
                sessionId,
                harness: account.harness,
                resumed: !fresh,
                ...timing.times(),
              },
              'session start timing, from Send to the first word',
            );
            timing = null;
          }
          // One starter is the one push the output answers. With several, the output does not say which
          // were taken, and one left untaken must stay undelivered to be handed back: they wait for
          // `consumed` or the turn's end.
          const [only, ...rest] = rt.starters;
          if (only !== undefined && rest.length === 0)
            state.write((ctx) => {
              markItemsDelivered(ctx, rt.id, [only]);
            });
        },
        backgroundTasks: (ended) => {
          if (self === null || rt.session !== self) return;
          // The builder's own Stop ends them too, and is theirs: only a stop of 10db's is said.
          if (self.ownStop) core.turnStopped(rt, ended);
          // A press waits for the background work; an idle session that reports it over is asked now.
          if (rt.freshAsked === null || rt.state !== S.IdleWarm) return;
          core.enqueue(rt, () => {
            turns.freshIfFull(rt);
          });
        },
        contextRead: (makeup) => {
          rt.makeup = makeup;
        },
        subagentsChanged: () => {
          core.wake(rt);
        },
        rateLimited: (resetsAt) => {
          rt.rateReset = resetsAt;
        },
        turnComplete: (event) => {
          if (rt.session !== self) return;
          // The agent's own turn came ahead of the one that takes what it was sent, which is still to end.
          if (event.own === true && rt.starters.length > 0 && rt.state !== S.Stopping) return;
          // A first turn that answered nothing leaves no time to report.
          timing = null;
          // What the turn dropped untaken goes back to the queue, to be pushed again under a new uuid.
          const dropped = turns.itemsOf(rt, event.dropped ?? []);
          if (dropped.size > 0) {
            state.write((ctx) => {
              markItemsHandedBack(ctx, rt.id, [...dropped]);
            });
            rt.starters = rt.starters.filter((id) => !dropped.has(id));
          }
          turns.settleTurn(rt);
          // A Redo settles its stop once it has read the receipt.
          if (rt.state === S.Stopping && rt.redo !== null) return;
          rt.ended =
            rt.state === S.Stopping ? 'stopped' : event.result === 'error' ? 'failed' : 'complete';
          core.reduce(rt, { type: 'turn_complete' });
          turns.freshIfFull(rt);
        },
        ended: (event) => {
          state.write((ctx) => {
            endSession(ctx, sessionId, self?.endReason ?? event.reason);
          });
          const released = launch.release();
          if (self !== null) self.released = released;
          if (self === null || self.asked || rt.session !== self) return;
          rt.grace?.cancel();
          rt.grace = null;
          rt.lastSession = self;
          core.tasksStopped(rt, self.open.backgroundTasks(), false);
          const how = endedHow(event.reason);
          // A limit keeps an untaken request for when the account returns; one already taken is over, and the
          // context limit asks again.
          const { note } = rt;
          if (how === 'paused' && note !== null) {
            if (getItem(state.db, note).deliveredAt === null)
              rt.starters = rt.starters.filter((id) => id !== note);
            else {
              state.write((ctx) => {
                closeRequest(ctx, rt.id, note, false);
              });
              rt.note = null;
            }
          }
          // A turn that ran took what it began with; the rest of what the session held goes back to
          // the queue before it stops counting as live.
          if (self.started && rt.inTurn) turns.settleTurn(rt);
          turns.handBack(rt);
          rt.session = null;
          rt.inTurn = false;
          rt.ended = 'ended';
          if (event.reason === SessionEndReason.ModelRefused)
            markModelUnusable(
              { state, clock },
              launch.accountId,
              launch.model,
              event.refusalBasis ?? ModelMarkBasis.Error,
            );
          // An end in error says why; a limit has its own notice, and an exit says nothing.
          if (how === 'error')
            core.notice(rt, event.message ?? `The session ended (${event.reason}).`);
          if (how === 'paused')
            rt.pausedUntil =
              rt.rateReset ?? new Date(clock.now().getTime() + core.deps.defaultPauseMs);
          rt.rateReset = null;
          core.reduce(rt, { type: 'ended', how });
        },
      },
    });
    self = {
      open,
      pair: { accountId: account.id, harness: account.harness },
      asked: false,
      started: false,
      ownStop: false,
      endReason: null,
      released: null,
    };
    rt.session = self;
    rt.resuming = !fresh;
    rt.starters = items.map((item) => item.id);
    rt.agentsTurn = items.some(askedByAgent);
    rt.inTurn = true;
    core.beginTurn(rt);
    open.newTurn();
  };
  return { start };
}
