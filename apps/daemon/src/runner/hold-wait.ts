import type { WorkstreamId } from '@10db/contracts';
import type { Clock } from '../clock';
import type { Logger } from '../log';
import { HoldKind, noteGateHeld, type Hold, type HoldReason } from '../verify';

/** What a lane says it waits for, by hold. */
const HOLD_WORDS: Readonly<Record<HoldKind, string>> = {
  [HoldKind.Overload]: 'the Mac is overloaded',
  [HoldKind.Update]: 'an update is waiting to install',
};

export interface HoldWaitDeps {
  readonly hold?: Hold;
  readonly holdWaits?: {
    held(id: WorkstreamId, hold: HoldReason): void;
    endHeld(id: WorkstreamId): void;
  };
  readonly clock: Clock;
  readonly logger: Logger;
}

/**
 * Waits out the hold on new sessions and gates, saying on the run, in the log and, for a gate, in the
 * run's held note which hold it waits at and since when. Nothing here claims the work started: a
 * caller logs that when its process really begins. Answers false when `signal` ends the wait first.
 */
export async function waitOutHold(
  deps: HoldWaitDeps,
  input: {
    readonly id: WorkstreamId;
    readonly signal: AbortSignal;
    readonly what: 'session' | 'gate';
    /** Where a gate's held note goes; none for a session. */
    readonly notePath?: string;
  },
): Promise<boolean> {
  const { hold } = deps;
  if (hold === undefined) return true;
  const { id, what, notePath } = input;
  const began = deps.clock.now();
  const seen: { last: HoldKind | null } = { last: null };
  const note = (line: string): void => {
    if (notePath !== undefined) noteGateHeld(notePath, `${deps.clock.now().toISOString()} ${line}`);
  };
  const say = (reason: HoldReason): void => {
    deps.holdWaits?.held(id, reason);
    if (reason.kind === seen.last) return;
    seen.last = reason.kind;
    deps.logger.info(
      { workstreamId: id, hold: reason.kind, since: reason.since.toISOString() },
      `${what} held, not started: ${HOLD_WORDS[reason.kind]}`,
    );
    note(`held: ${HOLD_WORDS[reason.kind]}, since ${reason.since.toISOString()}`);
  };
  const first = hold.holding() ? (hold.reason?.() ?? null) : null;
  if (first !== null) say(first);
  try {
    return await hold.untilClear(input.signal, say);
  } finally {
    deps.holdWaits?.endHeld(id);
    if (seen.last !== null) {
      const waitedMs = deps.clock.now().getTime() - began.getTime();
      deps.logger.info({ workstreamId: id, waitedMs }, `${what} no longer held`);
      note(`no longer held after ${String(waitedMs)} ms`);
    }
  }
}

/**
 * The hold a lane waits at before its next session. What the builder watches in the UI Workbench (a pass's
 * pages and its copy's setup) waits only at the update drain, since the scheduler starts it on an overloaded
 * Mac; every other lane waits at the start hold, load included.
 */
export function startHoldFor(
  holds: { readonly hold?: Hold; readonly drainHold?: Hold },
  lane: { readonly watched: boolean },
): Hold | undefined {
  return lane.watched ? (holds.drainHold ?? holds.hold) : holds.hold;
}
