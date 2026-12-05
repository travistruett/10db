import { describe, expect, it } from 'vitest';
import {
  backoffOf,
  GithubPace,
  mayRead,
  RateResource,
  readEvery,
  type RateReading,
} from './rate-backoff';

const NOW = 1_000_000;
const at = (
  resource: RateResource,
  remaining: number,
  resetAt = NOW + 600_000,
  limit = 5000,
): RateReading => ({ resource, limit, remaining, resetAt });

describe('backoffOf', () => {
  it('reads as usual until less than a fifth of a limit is left', () => {
    expect(backoffOf([], NOW)).toEqual({ pace: GithubPace.Normal });
    expect(backoffOf([at(RateResource.Core, 1000)], NOW)).toEqual({ pace: GithubPace.Normal });
  });

  it('slows below a fifth and holds below a twentieth, until the reset', () => {
    expect(backoffOf([at(RateResource.Core, 999)], NOW)).toEqual({
      pace: GithubPace.Slow,
      until: NOW + 600_000,
    });
    expect(backoffOf([at(RateResource.Core, 250)], NOW)).toMatchObject({ pace: GithubPace.Slow });
    expect(backoffOf([at(RateResource.Core, 249)], NOW)).toEqual({
      pace: GithubPace.Hold,
      until: NOW + 600_000,
    });
  });

  it('takes the worst resource, and the latest reset among those as bad', () => {
    const graphql = at(RateResource.Graphql, 0, NOW + 300_000);
    expect(backoffOf([at(RateResource.Core, 600, NOW + 900_000), graphql], NOW)).toEqual({
      pace: GithubPace.Hold,
      until: NOW + 300_000,
    });
    expect(backoffOf([at(RateResource.Core, 0, NOW + 900_000), graphql], NOW)).toEqual({
      pace: GithubPace.Hold,
      until: NOW + 900_000,
    });
  });

  it('forgets a reading whose reset has passed, or with no limit', () => {
    expect(backoffOf([at(RateResource.Core, 0, NOW)], NOW)).toEqual({ pace: GithubPace.Normal });
    expect(backoffOf([at(RateResource.Core, 0, NOW + 600_000, 0)], NOW)).toEqual({
      pace: GithubPace.Normal,
    });
  });
});

describe('mayRead', () => {
  it('lets a look run at the usual pace, spaces it when slowed, and refuses it when held', () => {
    const until = NOW + 3_600_000;
    const slow = { pace: GithubPace.Slow, until } as const;
    expect(mayRead(60_000, { pace: GithubPace.Normal }, NOW - 1, NOW)).toBe(true);
    expect(mayRead(60_000, slow, null, NOW)).toBe(true);
    expect(mayRead(60_000, slow, NOW - 299_999, NOW)).toBe(false);
    expect(mayRead(60_000, slow, NOW - 300_000, NOW)).toBe(true);
    // Held, not even a first look runs.
    expect(mayRead(60_000, { pace: GithubPace.Hold, until }, null, NOW)).toBe(false);
  });
});

describe('readEvery', () => {
  it('keeps the interval, stretches it when slowed, and waits for the reset when held', () => {
    expect(readEvery(120_000, { pace: GithubPace.Normal }, NOW)).toBe(120_000);
    expect(readEvery(120_000, { pace: GithubPace.Slow, until: NOW + 3_600_000 }, NOW)).toBe(
      600_000,
    );
    // Slowed reads never wait past the reset, nor come sooner than usual.
    expect(readEvery(120_000, { pace: GithubPace.Slow, until: NOW + 300_000 }, NOW)).toBe(300_000);
    expect(readEvery(120_000, { pace: GithubPace.Slow, until: NOW + 1_000 }, NOW)).toBe(120_000);
    expect(readEvery(120_000, { pace: GithubPace.Hold, until: NOW + 3_000_000 }, NOW)).toBe(
      3_000_000,
    );
    expect(readEvery(120_000, { pace: GithubPace.Hold, until: NOW + 1_000 }, NOW)).toBe(120_000);
  });
});
