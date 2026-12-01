import { ceilingLimit } from './limit-share';

/**
 * How much one kind of token moves a Claude plan's meter, against an uncached input token. These are
 * the API's price ratios, a guess: the plan does not publish how it weighs output, cache reads and
 * cache writes. They only decide how a rise is split among lanes that ran together, never its size.
 */
export const TOKEN_WEIGHTS = {
  uncachedInput: 1,
  output: 5,
  cacheRead: 0.1,
  cacheWrite: 1.25,
} as const;

/** What a session has used so far, as its `usage` event reports it. */
export interface TokenUsage {
  readonly uncachedInputTokens: number;
  readonly cacheWriteTokens: number;
  readonly cachedTokens: number;
  readonly outputTokens: number;
}

/** The session's tokens so far, weighed by what each is thought to cost the plan. */
export function weightedTokens(usage: TokenUsage): number {
  return (
    usage.uncachedInputTokens * TOKEN_WEIGHTS.uncachedInput +
    usage.cacheWriteTokens * TOKEN_WEIGHTS.cacheWrite +
    usage.cachedTokens * TOKEN_WEIGHTS.cacheRead +
    usage.outputTokens * TOKEN_WEIGHTS.output
  );
}

/** A session's share of a plan's limit, 0 to 1, as of a reading. */
export interface PlanShare<S extends string = string> {
  readonly sessionId: S;
  readonly share: number;
}

/**
 * Splits the rise of a plan's usage meter among the sessions running on the plan. The meter is one
 * number for the whole account, so every reading by any session is seen here: each rise since the
 * window's previous reading is shared by the sessions that were running then, by the weighted tokens
 * each used since that reading. Shares of one interval add up to its rise. A rise before a window's
 * first reading, after its last, or while no session ran belongs to no session.
 */
export interface PlanMeter<S extends string = string> {
  /** A session starts running on the plan. */
  join(accountId: string, sessionId: S): void;
  /** A session stops. The last one to leave an account makes the next reading a baseline. */
  leave(accountId: string, sessionId: S): void;
  /** The session's weighted tokens so far (a running total, which never falls). */
  tokens(sessionId: S, weighted: number): void;
  /** A reading of one window, 0 to 1; returns the sessions whose share changed with it. */
  read(accountId: string, reading: PlanReading): readonly PlanShare<S>[];
}

export interface PlanReading {
  readonly limitType: string;
  readonly utilization: number;
  /** When the window resets, as the reading reports it; null when it does not say. */
  readonly resetsAt: Date | null;
}

/**
 * How far a window's reset time must move for the readings to belong to different windows. A real
 * reset moves it by a whole window (five hours at least), so a smaller move is the same window.
 */
const RESET_MOVE_MS = 60 * 60 * 1000;

/** With no reset time to compare, only a fall to under this part of the last reading is a reset. */
const RESET_FALL_WITHOUT_TIME = 0.5;

interface WindowReading {
  readonly utilization: number;
  readonly resetsAt: Date | null;
}

/**
 * How much a reading adds to the window since the last one, and whether it becomes the new last.
 * Readings come from every session's own process and land in no set order, and the meter may serve a
 * cached value, so a fall within one window is a stale reading: it adds nothing and leaves the higher
 * value as the last, so the next real rise is not counted twice. A fall is a reset only when the
 * reset time moved on (or, without reset times, when it falls to under half).
 */
function riseOf(
  before: WindowReading | undefined,
  now: WindowReading,
): { rise: number; next: WindowReading } {
  if (before === undefined) return { rise: 0, next: now };
  const moved =
    before.resetsAt === null || now.resetsAt === null
      ? null
      : now.resetsAt.getTime() - before.resetsAt.getTime();
  // Taken before the window last reset: it says nothing about this one.
  if (moved !== null && moved <= -RESET_MOVE_MS) return { rise: 0, next: before };
  const reset =
    moved === null
      ? now.utilization < before.utilization * RESET_FALL_WITHOUT_TIME
      : moved >= RESET_MOVE_MS;
  if (reset) return { rise: Math.max(0, now.utilization), next: now };
  if (now.utilization <= before.utilization)
    return {
      rise: 0,
      next: { utilization: before.utilization, resetsAt: before.resetsAt ?? now.resetsAt },
    };
  return {
    rise: now.utilization - before.utilization,
    next: { utilization: now.utilization, resetsAt: now.resetsAt ?? before.resetsAt },
  };
}

interface WindowShare {
  rise: number;
  /** The session's weighted tokens at the window's last reading. */
  mark: number;
}

interface MeteredSession {
  weight: number;
  readonly windows: Map<string, WindowShare>;
  /** The share last returned, so only a change is reported. */
  written: number | null;
}

interface MeteredAccount<S> {
  readonly sessions: Set<S>;
  /** Each window's last reading, the highest seen since it last reset. */
  readonly last: Map<string, WindowReading>;
}

export function createPlanMeter<S extends string = string>(): PlanMeter<S> {
  const accounts = new Map<string, MeteredAccount<S>>();
  const sessions = new Map<S, MeteredSession>();

  const shareOf = (session: MeteredSession): number | null => {
    const heard = ceilingLimit([...session.windows.keys()]);
    return heard === null ? null : (session.windows.get(heard)?.rise ?? null);
  };

  return {
    join(accountId, sessionId) {
      let account = accounts.get(accountId);
      if (account === undefined) {
        account = { sessions: new Set(), last: new Map() };
        accounts.set(accountId, account);
      }
      account.sessions.add(sessionId);
      sessions.set(sessionId, { weight: 0, windows: new Map(), written: null });
    },
    leave(accountId, sessionId) {
      sessions.delete(sessionId);
      const account = accounts.get(accountId);
      if (account === undefined) return;
      account.sessions.delete(sessionId);
      if (account.sessions.size === 0) accounts.delete(accountId);
    },
    tokens(sessionId, weighted) {
      const session = sessions.get(sessionId);
      if (session !== undefined) session.weight = Math.max(session.weight, weighted);
    },
    read(accountId, { limitType, utilization, resetsAt }) {
      const account = accounts.get(accountId);
      if (account === undefined) return [];
      const { rise, next } = riseOf(account.last.get(limitType), { utilization, resetsAt });
      account.last.set(limitType, next);
      const running = [...account.sessions].flatMap((id) => {
        const session = sessions.get(id);
        return session === undefined ? [] : [session];
      });
      const present = running.filter((s) => s.windows.has(limitType));
      const used = present.map((s) =>
        Math.max(0, s.weight - (s.windows.get(limitType)?.mark ?? 0)),
      );
      const totalUsed = used.reduce((sum, w) => sum + w, 0);
      let left = rise;
      // A reading that moved nothing (a stale one, or a coarse meter that has not ticked) leaves the
      // marks where they were, so the tokens used meanwhile still count when the meter next moves.
      if (rise > 0)
        present.forEach((session, i) => {
          const window = session.windows.get(limitType);
          if (window === undefined) return;
          // The last one takes the remainder, so the shares add up to the rise exactly.
          const part =
            i === present.length - 1
              ? left
              : rise * (totalUsed === 0 ? 1 / present.length : (used[i] ?? 0) / totalUsed);
          left -= part;
          window.rise += part;
          window.mark = session.weight;
        });
      // A session with no entry yet starts from this reading, not charged for what came before it.
      for (const session of running)
        if (!session.windows.has(limitType))
          session.windows.set(limitType, { rise: 0, mark: session.weight });
      const changed: PlanShare<S>[] = [];
      for (const [id, session] of sessions) {
        if (!account.sessions.has(id)) continue;
        const share = shareOf(session);
        if (share === null || share === session.written) continue;
        session.written = share;
        changed.push({ sessionId: id, share });
      }
      return changed;
    },
  };
}
