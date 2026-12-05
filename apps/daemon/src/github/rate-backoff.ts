/**
 * How hard 10db's background GitHub reads lean on the account's rate limit, which every caller on the
 * token shares. Pure: the readings and the clock go in. The pull request watch's rounds and the
 * self-update's looks at main follow it, and so does what follows from them; shipping's own calls,
 * pushes and a poke of the watch don't.
 */

/** GitHub's rate limits the daemon spends: REST calls and GraphQL points. */
export const RateResource = { Core: 'core', Graphql: 'graphql' } as const;
export type RateResource = (typeof RateResource)[keyof typeof RateResource];

export interface RateReading {
  readonly resource: RateResource;
  readonly limit: number;
  readonly remaining: number;
  /** When the limit refills, in epoch milliseconds. */
  readonly resetAt: number;
}

export const GithubPace = { Normal: 'normal', Slow: 'slow', Hold: 'hold' } as const;
export type GithubPace = (typeof GithubPace)[keyof typeof GithubPace];

export type Backoff =
  | { readonly pace: typeof GithubPace.Normal }
  | {
      readonly pace: typeof GithubPace.Slow | typeof GithubPace.Hold;
      /** The reset that ends it, in epoch milliseconds. */
      readonly until: number;
    };

/** Below this share of a limit left, reads come less often. */
const SLOW_BELOW = 0.2;
/** Below this share left, background reads stop, so 10db never spends the last of it. */
const HOLD_BELOW = 0.05;
/** How many usual intervals pass between slowed reads. */
const SLOW_FACTOR = 5;

/** The pace the worst of the readings asks for; a reading whose reset has passed says nothing. */
export function backoffOf(readings: readonly RateReading[], now: number): Backoff {
  const live = readings.filter((reading) => reading.limit > 0 && reading.resetAt > now);
  for (const [pace, below] of [
    [GithubPace.Hold, HOLD_BELOW],
    [GithubPace.Slow, SLOW_BELOW],
  ] as const) {
    const short = live.filter((reading) => reading.remaining / reading.limit < below);
    if (short.length > 0)
      return { pace, until: Math.max(...short.map((reading) => reading.resetAt)) };
  }
  return { pace: GithubPace.Normal };
}

/**
 * Whether a background look at GitHub with no earlier answer to give instead may run now, the last at
 * `lastAt`: always at the usual pace, never while held, and while slowed only once `readEvery` has
 * passed.
 */
export function mayRead(
  intervalMs: number,
  backoff: Backoff,
  lastAt: number | null,
  now: number,
): boolean {
  switch (backoff.pace) {
    case GithubPace.Normal:
      return true;
    case GithubPace.Hold:
      return false;
    case GithubPace.Slow:
      return lastAt === null || now - lastAt >= readEvery(intervalMs, backoff, lastAt);
  }
}

/**
 * How long to leave between two background reads usually `intervalMs` apart: never shorter than that,
 * and never past the reset only to stay slow.
 */
export function readEvery(intervalMs: number, backoff: Backoff, now: number): number {
  switch (backoff.pace) {
    case GithubPace.Normal:
      return intervalMs;
    case GithubPace.Slow:
      return Math.max(intervalMs, Math.min(intervalMs * SLOW_FACTOR, backoff.until - now));
    case GithubPace.Hold:
      return Math.max(intervalMs, backoff.until - now);
  }
}
