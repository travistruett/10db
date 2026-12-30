import { randomUUID } from 'node:crypto';
import {
  Answerer,
  ConversationItemAuthor,
  ConversationItemKind,
  ConversationState,
  TurnMarker,
  type ConversationItemId,
} from '@10db/contracts';
import {
  hasItemOfKind,
  insertItem,
  markFilesInline,
  markItemPushedUnder,
  markItemsDelivered,
  markItemsHandedBack,
  openTurnMarker,
  updateItem,
  type ConversationItemRow,
} from '@10db/db';
import { ofOneTurn, refuseAgentsWithFullAccess, askedByAgent } from './agent-starters';
import { clientUuid } from './delivery-rules';
import type { Outgoing } from './explore-hooks';
import type { EngineCore, Runtime, Session } from './explore-runtime';

// Sessions spec §6.3: how a turn takes its starters. What waits is handed to the live session as
// one message under one uuid, a turn begins with what it was handed, and what a session
// leaves untaken goes back to 10db's queue.

const S = ConversationState;

export interface ExploreTurns {
  /** Hands the live session starters as one message; false when the send failed and they went back. */
  handTo(rt: Runtime, session: Session, items: readonly ConversationItemRow[]): boolean;
  /** A turn begins with what waits: pushed now, or handed earlier and not taken. */
  beginTurn(rt: Runtime): void;
  /** Every starter the session holds goes back to 10db's queue. */
  handBack(rt: Runtime): void;
  /** The running turn is over: it took what it began with, but for what a receipt says is still queued. */
  settleTurn(rt: Runtime, stillQueued?: ReadonlySet<ConversationItemId>): void;
  /** The starters a session holds that went under one of `uuids`: every one a combined push carried. */
  itemsOf(rt: Runtime, uuids: readonly string[]): Set<ConversationItemId>;
  /** The open "Send now" line is resolved: what waited under it is on its way. */
  resolveSendNow(rt: Runtime): void;
  /** What streamed is kept as it stands now. */
  storePartialNow(rt: Runtime): void;
  /** The agent has spoken in the conversation, so a fresh session lacks what it said. */
  spoke(rt: Runtime): boolean;
  /** The session's context is strictly past the owner's limit. */
  pastContextLimit(rt: Runtime): boolean;
  /**
   * Once a turn is over and nothing waits, moves the conversation to a fresh session: where its context is strictly
   * past the owner's limit, or Start Fresh Now was pressed. An owner with a hand-off note is first asked for one.
   */
  freshIfFull(rt: Runtime): void;
}

/**
 * Several starters as one message, in `seq` order: what waited goes in one turn. None is marked sent until
 * all are, so each is told how many pictures and how many picture bytes the ones ahead of it send, which
 * the same request holds.
 */
export const combined = (
  items: readonly ConversationItemRow[],
  outgoing: (item: ConversationItemRow, picturesAhead: number, bytesAhead: number) => Outgoing,
): Outgoing => {
  const outs: Outgoing[] = [];
  let pictures = 0;
  let bytes = 0;
  for (const item of items) {
    const out = outgoing(item, pictures, bytes);
    pictures += out.images.length;
    bytes += out.images.reduce((sum, image) => sum + Buffer.byteLength(image.data, 'base64'), 0);
    outs.push(out);
  }
  return {
    text: outs.map((o) => o.text).join('\n\n'),
    images: outs.flatMap((o) => o.images),
    blocks: outs.flatMap((o) => o.blocks),
    sent: (ctx) => {
      for (const o of outs) o.sent(ctx);
    },
  };
};

export function createTurns(core: EngineCore): ExploreTurns {
  const { state } = core.deps;

  /**
   * Pushed under the one uuid before the session is handed them, then what the owner marks
   * once they are sent. A send that throws hands them back, tells nothing, says why, and answers false.
   */
  const handTo = (
    rt: Runtime,
    session: Session,
    items: readonly ConversationItemRow[],
  ): boolean => {
    const first = items[0];
    if (first === undefined) return true;
    const conv = core.conversation(rt.id);
    const hooks = core.hooksOf(conv);
    const limits = session.open.launch.limits;
    const out = combined(items, (item, picturesAhead, bytesAhead) =>
      hooks.outgoing(conv, item, {
        fresh: false,
        digest: null,
        limits,
        picturesAhead,
        bytesAhead,
      }),
    );
    const uuid = clientUuid(first, randomUUID);
    const ids = items.map((item) => item.id);
    try {
      state.write((ctx) => {
        refuseAgentsWithFullAccess(session.open.launch, items);
        for (const id of ids) markItemPushedUnder(ctx, id, uuid);
      });
      session.open.handle.send(out.text, out.images, uuid);
    } catch (error) {
      state.write((ctx) => {
        markItemsHandedBack(ctx, rt.id, ids);
      });
      const reason = error instanceof Error ? error.message : String(error);
      core.notice(rt, reason);
      return false;
    }
    state.write((ctx) => {
      out.sent(ctx);
      markFilesInline(ctx, rt.id, out.blocks, false);
    });
    return true;
  };

  const pastContextLimit = (rt: Runtime): boolean => {
    const conv = core.conversation(rt.id);
    const pct = conv.contextPct;
    const limit = core.hooksOf(conv).freshAtContextPct(conv, core.capabilitiesOf(conv));
    return pct !== null && limit !== null && pct > limit;
  };

  return {
    handTo,
    beginTurn(rt) {
      const session = rt.session;
      // The state moved on while the effect waited (an end, a close): no turn begins now.
      if (session === null || rt.state !== S.Running) return;
      const earlier = core.handed(rt);
      // What waits and may share the turn goes as one message; the rest waits for a turn of its own.
      const waiting = ofOneTurn([...earlier, ...core.unpushed(rt)]).slice(earlier.length);
      // A send that failed began no turn: what it carried waits for the next.
      const pushed = handTo(rt, session, waiting) ? waiting : [];
      if (earlier.length === 0 && pushed.length === 0) {
        // Nothing was left to run: the queue emptied while the effect waited.
        core.setState(rt, S.IdleWarm);
        return;
      }
      const starters = [...earlier, ...pushed];
      rt.starters = starters.map((item) => item.id);
      rt.agentsTurn = starters.some(askedByAgent);
      rt.inTurn = true;
      core.beginTurn(rt);
      session.open.newTurn();
    },
    handBack(rt) {
      const held = core.handed(rt).map((item) => item.id);
      if (held.length > 0)
        state.write((ctx) => {
          markItemsHandedBack(ctx, rt.id, held);
        });
    },
    settleTurn(rt, stillQueued = new Set()) {
      rt.grace?.cancel();
      rt.grace = null;
      rt.inTurn = false;
      const taken = rt.starters.filter((id) => !stillQueued.has(id));
      state.write((ctx) => {
        markItemsDelivered(ctx, rt.id, taken);
      });
    },
    itemsOf(rt, uuids) {
      const named = new Set(uuids);
      return new Set(
        core
          .handed(rt)
          .filter((item) => item.pushUuids.some((uuid) => named.has(uuid)))
          .map((item) => item.id),
      );
    },
    resolveSendNow(rt) {
      const marker = openTurnMarker(state.db, rt.id);
      if (marker === null) return;
      state.write((ctx) => {
        updateItem(ctx, marker.id, {
          body: { marker: TurnMarker.SendNow, resolvedAt: ctx.now },
        });
      });
    },
    storePartialNow(rt) {
      (rt.session ?? rt.lastSession)?.open.storePartial();
    },
    spoke: (rt) => hasItemOfKind(state.db, rt.id, ConversationItemKind.AgentMessage),
    pastContextLimit,
    freshIfFull(rt) {
      const pressed = rt.freshAsked;
      // A press also reaches a session that is closed, which is resumed to write its note.
      const idle =
        rt.state === S.IdleWarm ||
        (pressed !== null && (rt.state === S.IdleCold || rt.state === S.EndedError));
      // What waits runs first, and an open request is on its way already.
      if (!idle || rt.retired || rt.note !== null) return;
      if (core.unpushed(rt).length + core.handed(rt).length > 0) return;
      const conv = core.conversation(rt.id);
      if (conv.providerSessionId === null) {
        if (pressed !== null) {
          rt.freshAsked = null;
          core.announceFresh(rt);
        }
        return;
      }
      // Closing it would stop the work it left running; the turn that hears of that work's end asks again. A
      // press waits for all of it, whatever the owner would keep the session open for.
      const wanted =
        pressed !== null
          ? (rt.session?.open.backgroundTasks().length ?? 0) === 0
          : pastContextLimit(rt) && !core.keptOpen(rt) && !rt.noteCancelled;
      if (!wanted) return;
      const hooks = core.hooksOf(conv);
      if (hooks.handoff === undefined) {
        core.reduce(rt, { type: 'context_full' });
        return;
      }
      const { text, shown } = hooks.handoff(conv);
      const request = state.write((ctx) =>
        insertItem(ctx, rt.id, {
          author: ConversationItemAuthor.Builder,
          kind: ConversationItemKind.Message,
          body: {
            text,
            shown,
            purpose: 'handoff',
            ours: true,
            ...(pressed === Answerer.Agent ? { askedBy: pressed } : {}),
          },
        }),
      );
      rt.note = request.id;
      rt.freshAsked = null;
      core.queued(rt.id);
      core.announceFresh(rt);
    },
  };
}
