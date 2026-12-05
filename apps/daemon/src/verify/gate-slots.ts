import type { Clock } from '../clock';
import type { Logger } from '../log';
import type { CoreBudget } from '../sandbox';
import type { GateRequest, GateResult, GateRunner } from './gate-runner';

/** The exit code of a gate stopped by its abort signal, as the gate runner reports it. */
const ABORT_EXIT = 130;

/**
 * How a waiting gate ranks for a freed slot. A gate whose result decides whether work lands (a ship
 * gate, a lane's step check) is `Decides`; one whose result is only a hint to the builder, such as the
 * check after a Workbench turn, is `Advice` and waits behind every `Decides` gate, however late that
 * one asked. Running gates are never stopped for either.
 */
export const GatePriority = { Decides: 'decides', Advice: 'advice' } as const;
export type GatePriority = (typeof GatePriority)[keyof typeof GatePriority];

export interface GateSlot {
  /** Frees the slot; a second call does nothing. */
  release(): void;
}

/** The gate slots for the whole daemon, in memory; Settings › Capacity changes their number. */
export interface GateSlots {
  /** How many gates may hold a slot at once. */
  readonly limit: number;
  /** Gates holding a slot. */
  readonly busy: number;
  /** Gates waiting for one. */
  readonly waiting: number;
  /** Stops granting slots: every waiter, and every later caller, gets null. For shutdown. */
  close(): void;
  /**
   * Changes how many gates may run at once. More slots grant waiters at once, in `acquire`'s order;
   * fewer let running gates finish and grant none until fewer run than the new limit. Throws
   * `GateSlotLimitError` for a limit `createGateSlots` refuses.
   */
  setLimit(limit: number): void;
  /**
   * Resolves with a slot, in the order callers asked, except that an `Advice` caller waits behind
   * every `Decides` caller (the default). `onWait` is called at once, with the number of gates that
   * will run before it, only when the caller has to wait. Resolves null when `signal` aborts first.
   */
  acquire(
    signal?: AbortSignal,
    onWait?: (ahead: number) => void,
    priority?: GatePriority,
  ): Promise<GateSlot | null>;
}

interface Waiter {
  readonly priority: GatePriority;
  readonly grant: (slot: GateSlot) => void;
  readonly refuse: () => void;
}

/** A limit that could never grant a slot, so every gate would wait forever. */
export class GateSlotLimitError extends Error {
  override readonly name = 'GateSlotLimitError';
  constructor(limit: number) {
    super(`gate slots must be a whole number of at least 1, got ${String(limit)}`);
  }
}

function checkLimit(limit: number): void {
  if (!Number.isInteger(limit) || limit < 1) throw new GateSlotLimitError(limit);
}

export function createGateSlots(initialLimit: number): GateSlots {
  checkLimit(initialLimit);
  let limit = initialLimit;
  let busy = 0;
  let closed = false;
  const queue: Waiter[] = [];

  function take(): GateSlot {
    busy++;
    let held = true;
    return {
      release() {
        if (!held) return;
        held = false;
        busy--;
        grantWaiters();
      },
    };
  }

  function grantWaiters(): void {
    while (busy < limit) {
      const next = queue.shift();
      if (!next) return;
      next.grant(take());
    }
  }

  return {
    get limit() {
      return limit;
    },
    get busy() {
      return busy;
    },
    get waiting() {
      return queue.length;
    },
    close() {
      closed = true;
      for (const waiter of queue.splice(0)) waiter.refuse();
    },
    setLimit(next) {
      checkLimit(next);
      limit = next;
      if (!closed) grantWaiters();
    },
    acquire(signal, onWait, priority = GatePriority.Decides) {
      if (closed || signal?.aborted) return Promise.resolve(null);
      if (busy < limit) return Promise.resolve(take());
      // A gate that decides goes ahead of the first waiting advice gate; advice goes last.
      const at =
        priority === GatePriority.Advice
          ? queue.length
          : queue.findIndex((w) => w.priority === GatePriority.Advice);
      const insertAt = at < 0 ? queue.length : at;
      onWait?.(busy + insertAt);
      return new Promise<GateSlot | null>((resolve) => {
        const waiter: Waiter = {
          priority,
          grant(slot) {
            signal?.removeEventListener('abort', onAbort);
            resolve(slot);
          },
          refuse() {
            signal?.removeEventListener('abort', onAbort);
            resolve(null);
          },
        };
        const onAbort = (): void => {
          const at = queue.indexOf(waiter);
          if (at >= 0) queue.splice(at, 1);
          resolve(null);
        };
        queue.splice(insertAt, 0, waiter);
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    },
  };
}

/** What holds new work back, for a lane to say it is held. */
export const HoldKind = { Overload: 'overload', Update: 'update' } as const;
export type HoldKind = (typeof HoldKind)[keyof typeof HoldKind];

/** Which hold is on and since when. */
export interface HoldReason {
  readonly kind: HoldKind;
  readonly since: Date;
}

/** Holds new work back: the load guard is one, while the Mac is overloaded. */
export interface Hold {
  /** Whether it holds now: `untilClear` can't say without waiting. */
  holding(): boolean;
  /**
   * Resolves true once work may start, and false when `signal` aborts first. `onHeld` is told each
   * hold the caller is made to wait for, so a caller held by two in turn can say which one now.
   */
  untilClear(signal?: AbortSignal, onHeld?: (reason: HoldReason) => void): Promise<boolean>;
  /** The hold that is on now, or null when none is or this one can't say which it is. */
  reason?(): HoldReason | null;
}

export interface LimitGatesOptions {
  readonly slots: GateSlots;
  readonly clock: Clock;
  readonly logger: Logger;
  /** A gate starts nothing, and holds no slot, until this lets it. */
  readonly hold?: Hold;
  /** How this runner's gates rank when they wait for a slot; `Decides` when not given. */
  readonly priority?: GatePriority;
  /** A gate's share of the cores, read once it holds its slot; with none, no budget is set. */
  readonly coreBudget?: () => CoreBudget;
}

/**
 * Makes every gate the runner starts wait for a slot first. Wrapping one runner for every caller is
 * what makes the limit machine-wide. The runner times a gate from the moment it is called, which is
 * after the slot is held, so the wait never counts against the gate's timeout.
 */
export function limitGates(runner: GateRunner, options: LimitGatesOptions): GateRunner {
  return {
    async run(request: GateRequest): Promise<GateResult> {
      const asked = options.clock.now().getTime();
      // Before the slot, so a gate held for load never keeps one from a gate that could run.
      const released = (await options.hold?.untilClear(request.signal)) ?? true;
      const slot = released
        ? await options.slots.acquire(
            request.signal,
            (ahead) => {
              request.onWaiting?.(ahead);
            },
            options.priority,
          )
        : null;
      if (slot === null) {
        options.logger.info({ logPath: request.logPath }, 'gate stopped while waiting for a slot');
        return {
          exitCode: ABORT_EXIT,
          durationMs: 0,
          tail: '',
          logPath: request.logPath,
          timedOut: false,
          aborted: true,
          blockedHosts: [],
        };
      }
      try {
        const waitedMs = options.clock.now().getTime() - asked;
        if (waitedMs > 0)
          options.logger.info({ logPath: request.logPath, waitedMs }, 'gate got a slot');
        return await runner.run(
          options.coreBudget === undefined
            ? request
            : { ...request, coreBudget: options.coreBudget() },
        );
      } finally {
        slot.release();
      }
    },
  };
}
