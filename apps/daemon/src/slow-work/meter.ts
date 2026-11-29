/** The kinds of main-thread work the daemon times; each is the `kind` field of a slow-work line. */
export const WorkKind = {
  Http: 'http',
  Timer: 'timer',
  Subscriber: 'subscriber',
  SessionEvent: 'session-event',
  Mcp: 'mcp',
} as const;
export type WorkKind = (typeof WorkKind)[keyof typeof WorkKind];

/** A unit that runs longer than this on the main thread is logged: every other lane waits for it. */
export const SLOW_WORK_MS = 100;

/** A unit that runs more SQLite queries than this is logged, however quick each was. */
export const SLOW_WORK_QUERIES = 100;

/** What one slow unit of work writes to the log. */
export interface SlowWork {
  readonly kind: WorkKind;
  /** Names the work: a route pattern, the call site that set a timer or a subscriber, a tool. */
  readonly unit: string;
  /** Time on the main thread, from the unit's start until its code returned (an async unit: until its first await). */
  readonly ms: number;
  /** SQLite statements run on any connection during that time. */
  readonly queries: number;
}

export interface WorkMeterOptions {
  /** Milliseconds on a monotonic clock. */
  readonly now: () => number;
  /** A monotonic count of the statements run so far. */
  readonly queries: () => number;
  readonly report: (work: SlowWork) => void;
  readonly budget?: { readonly ms: number; readonly queries: number };
}

export interface WorkMeter {
  /**
   * Runs `run` and reports it when it went over a budget. Only the synchronous part is timed: a function
   * that returns a promise is measured until it returns that promise, so a long wait on I/O or a long
   * poll costs nothing, and only the work that held the main thread counts.
   */
  measure<T>(kind: WorkKind, unit: string | (() => string), run: () => T): T;
  /**
   * Starts timing a unit and returns the function that ends it, for work whose end is not a return: the
   * caller must end it before the work first yields the thread, or the wait is counted.
   */
  begin(kind: WorkKind, unit: string | (() => string)): () => void;
}

export function createWorkMeter(options: WorkMeterOptions): WorkMeter {
  const budget = options.budget ?? { ms: SLOW_WORK_MS, queries: SLOW_WORK_QUERIES };
  const begin: WorkMeter['begin'] = (kind, unit) => {
    const startedAt = options.now();
    const startedQueries = options.queries();
    return () => {
      const ms = options.now() - startedAt;
      const queries = options.queries() - startedQueries;
      if (ms > budget.ms || queries > budget.queries) {
        options.report({
          kind,
          unit: typeof unit === 'string' ? unit : unit(),
          ms: Math.round(ms),
          queries,
        });
      }
    };
  };
  return {
    begin,
    measure(kind, unit, run) {
      const end = begin(kind, unit);
      try {
        return run();
      } finally {
        end();
      }
    },
  };
}
