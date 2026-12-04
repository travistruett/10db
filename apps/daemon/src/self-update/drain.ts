import { HoldKind, type Hold, type HoldReason } from '../verify';

/**
 * The drain of a waiting update: from the moment it begins, nothing new starts (a lane's next
 * session, a gate, a queued lane, a ship) until it ends, and nothing that runs is stopped. Work that
 * waits here is parked: it has not started, so it no longer counts as mid-session.
 */
export interface Drain extends Hold {
  readonly draining: boolean;
  /** When the drain began; null while it is not draining. */
  readonly since: Date | null;
  /** How many callers wait in `untilClear` now. */
  parked(): number;
  /** Starts holding new work. A drain that already holds keeps its first start. */
  begin(since: Date): void;
  /** Lets every parked waiter go on and stops holding. */
  end(): void;
  /** Shutdown: lets every waiter go, so nothing is left waiting for a daemon that is ending. */
  stop(): void;
}

interface Waiter {
  readonly release: (value: boolean) => void;
}

export function createDrain(): Drain {
  let since: Date | null = null;
  const waiting = new Set<Waiter>();

  function releaseAll(): void {
    for (const waiter of [...waiting]) {
      waiting.delete(waiter);
      waiter.release(true);
    }
  }

  return {
    get draining() {
      return since !== null;
    },
    get since() {
      return since;
    },
    holding: () => since !== null,
    reason: () => (since === null ? null : { kind: HoldKind.Update, since }),
    parked: () => waiting.size,
    begin(at) {
      since ??= at;
    },
    end() {
      since = null;
      releaseAll();
    },
    stop() {
      since = null;
      releaseAll();
    },
    untilClear(signal) {
      if (since === null) return Promise.resolve(true);
      if (signal?.aborted) return Promise.resolve(false);
      return new Promise<boolean>((resolve) => {
        const onAbort = (): void => {
          waiting.delete(waiter);
          resolve(false);
        };
        const waiter: Waiter = {
          release: (value) => {
            signal?.removeEventListener('abort', onAbort);
            resolve(value);
          },
        };
        waiting.add(waiter);
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    },
  };
}

/** Holds waited for together: each call counts as parked at the hold it waits in now. */
export interface HeldTogether extends Hold {
  /** The first of the holds that holds now, or null when none does. */
  reason(): HoldReason | null;
  /** How many callers wait in `untilClear` now, at whichever hold. */
  parked(): number;
  /** How many of them wait at `hold`: a hold counts its own waiters too, so a sum must not repeat them. */
  parkedAt(hold: Hold): number;
}

/**
 * Waits for each hold in turn, and again from the first when one began holding while another was
 * waited for, so work starts only at a moment when none of them holds. `onHeld` hears each hold
 * the call waits at, so a lane can say which one it waits for now.
 */
export function holdBoth(holds: readonly Hold[]): HeldTogether {
  const holding = (): boolean => holds.some((hold) => hold.holding());
  const at = new Map<Hold, number>();
  const count = (hold: Hold, by: number): void => {
    at.set(hold, (at.get(hold) ?? 0) + by);
  };
  return {
    holding,
    reason: () => {
      for (const hold of holds) {
        const reason = hold.holding() ? (hold.reason?.() ?? null) : null;
        if (reason !== null) return reason;
      }
      return null;
    },
    parked: () => [...at.values()].reduce((sum, n) => sum + n, 0),
    parkedAt: (hold) => at.get(hold) ?? 0,
    async untilClear(signal, onHeld) {
      for (;;) {
        for (const hold of holds) {
          const reason = hold.holding() ? (hold.reason?.() ?? null) : null;
          if (reason !== null) onHeld?.(reason);
          count(hold, 1);
          try {
            if (!(await hold.untilClear(signal))) return false;
          } finally {
            count(hold, -1);
          }
        }
        if (!holding()) return true;
      }
    },
  };
}
