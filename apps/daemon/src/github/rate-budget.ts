/**
 * The pace of 10db's background GitHub reads, kept from the account's own limits (`backoffOf`), and
 * the status line that says why they are slowed and until when. The pull request watch's rounds and
 * the self-update's looks at main follow it; shipping's own calls, pushes and a poke of the watch
 * don't ask it.
 */
import { StatusKind } from '@10db/contracts';
import type { StatusHold, StatusService } from '../status';
import {
  backoffOf,
  GithubPace,
  mayRead,
  readEvery,
  type Backoff,
  type RateReading,
} from './rate-backoff';

const STATUS_KEY = 'github-rate-limit';

export interface GithubBudget {
  /** Reads what is left of the limits, which costs nothing of them. Never rejects. */
  refresh(read: () => Promise<readonly RateReading[]>): Promise<void>;
  /** How long to leave between two background reads usually `intervalMs` apart, the first at `from`. */
  every(intervalMs: number, from: number): number;
  /** Whether a read with no earlier answer to give instead may run now, the last at `lastAt`. */
  mayRead(intervalMs: number, lastAt: number | null): boolean;
  /** `read`, answering what it last did for a key while reads are slowed or paused. */
  paced<T>(intervalMs: number, read: (key: string) => Promise<T>): (key: string) => Promise<T>;
}

function lineOf(
  backoff: Exclude<Backoff, { readonly pace: typeof GithubPace.Normal }>,
): StatusHold {
  const at = new Date(backoff.until).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
  const shared = 'of the GitHub calls this account may make before the limit refills are left';
  const words =
    backoff.pace === GithubPace.Hold
      ? {
          label: 'GitHub reads paused',
          line: `GitHub reads are paused until ${at}: the account is nearly at its rate limit`,
          details: `Under a twentieth ${shared}, shared by everything signed in with it. Until ${at}, 10db stops looking at pull requests and for its own updates in the background, so it never spends the last of them. Shipping and pushes are not held back, but what follows a look at a pull request, such as retrying its merge or fixing a failed check, waits too.`,
        }
      : {
          label: 'GitHub reads slowed',
          line: `GitHub reads are slowed until ${at}: the account is near its rate limit`,
          details: `Under a fifth ${shared}, shared by everything signed in with it. Until ${at}, 10db looks at pull requests and for its own updates less often, so a merge or a failed check, and what 10db does about it, can come later. Shipping and pushes are not held back.`,
        };
  return { kind: StatusKind.GithubLimit, ...words, busiest: [], culprits: [] };
}

export function createGithubBudget(deps: {
  readonly status: Pick<StatusService, 'hold' | 'release'>;
  readonly now: () => number;
  /** The limits could not be read; the last readings stand until their reset. */
  readonly onError: (error: unknown) => void;
}): GithubBudget {
  let readings: readonly RateReading[] = [];
  const every = (intervalMs: number, from: number): number =>
    readEvery(intervalMs, backoffOf(readings, from), from);
  return {
    async refresh(read) {
      try {
        readings = await read();
      } catch (error) {
        deps.onError(error);
      }
      const backoff = backoffOf(readings, deps.now());
      if (backoff.pace === GithubPace.Normal) deps.status.release(STATUS_KEY);
      else deps.status.hold(STATUS_KEY, lineOf(backoff));
    },
    every,
    mayRead(intervalMs, lastAt) {
      const now = deps.now();
      return mayRead(intervalMs, backoffOf(readings, now), lastAt, now);
    },
    paced<T>(intervalMs: number, read: (key: string) => Promise<T>) {
      let last: { readonly key: string; readonly at: number; readonly value: T } | null = null;
      return async (key: string): Promise<T> => {
        const now = deps.now();
        if (
          last?.key === key &&
          backoffOf(readings, now).pace !== GithubPace.Normal &&
          now - last.at < every(intervalMs, last.at)
        )
          return last.value;
        const value = await read(key);
        last = { key, at: now, value };
        return value;
      };
    },
  };
}
