import { describe, expect, it } from 'vitest';
import { createPlanMeter, weightedTokens } from './plan-meter';

const ACCOUNT = 'acct';
const WEEK = 'seven_day';

const shareOf = (shares: readonly { sessionId: string; share: number }[], id: string) =>
  shares.find((s) => s.sessionId === id)?.share;

describe('createPlanMeter', () => {
  it('splits a rise of the plan across the sessions that ran, by weighted tokens', () => {
    const meter = createPlanMeter();
    meter.join(ACCOUNT, 'a');
    meter.join(ACCOUNT, 'b');
    // The first reading is only a baseline: it gives every session a share of 0, not null.
    expect(meter.read(ACCOUNT, { limitType: WEEK, utilization: 0.1 })).toEqual([
      { sessionId: 'a', share: 0 },
      { sessionId: 'b', share: 0 },
    ]);
    meter.tokens('a', 300);
    meter.tokens('b', 100);
    const shares = meter.read(ACCOUNT, { limitType: WEEK, utilization: 0.14 });
    expect(shareOf(shares, 'a')).toBeCloseTo(0.03, 12);
    expect(shareOf(shares, 'b')).toBeCloseTo(0.01, 12);
    expect((shareOf(shares, 'a') ?? 0) + (shareOf(shares, 'b') ?? 0)).toBeCloseTo(0.04, 12);
    // Nothing moved since: nothing to write.
    expect(meter.read(ACCOUNT, { limitType: WEEK, utilization: 0.14 })).toEqual([]);
  });

  it('splits equally when no session used tokens in the interval', () => {
    const meter = createPlanMeter();
    meter.join(ACCOUNT, 'a');
    meter.join(ACCOUNT, 'b');
    meter.read(ACCOUNT, { limitType: WEEK, utilization: 0.1 });
    const shares = meter.read(ACCOUNT, { limitType: WEEK, utilization: 0.12 });
    expect(shareOf(shares, 'a')).toBeCloseTo(0.01, 12);
    expect(shareOf(shares, 'b')).toBeCloseTo(0.01, 12);
  });

  it('counts a fall as a reset: the rise is the new value', () => {
    const meter = createPlanMeter();
    meter.join(ACCOUNT, 'a');
    meter.read(ACCOUNT, { limitType: WEEK, utilization: 0.9 });
    const shares = meter.read(ACCOUNT, { limitType: WEEK, utilization: 0.05 });
    expect(shareOf(shares, 'a')).toBeCloseTo(0.05, 12);
  });

  it('does not charge a session that joined mid-interval for the rise before its first reading', () => {
    const meter = createPlanMeter();
    meter.join(ACCOUNT, 'a');
    meter.read(ACCOUNT, { limitType: WEEK, utilization: 0.1 });
    meter.tokens('a', 100);
    meter.join(ACCOUNT, 'b');
    meter.tokens('b', 900);
    const shares = meter.read(ACCOUNT, { limitType: WEEK, utilization: 0.2 });
    // All of the interval's rise belongs to the one session that was there at its start.
    expect(shareOf(shares, 'a')).toBeCloseTo(0.1, 12);
    expect(shareOf(shares, 'b')).toBe(0);
  });

  it('forgets the windows when the last session leaves, so an idle gap is never charged to the next', () => {
    const meter = createPlanMeter();
    meter.join(ACCOUNT, 'a');
    meter.read(ACCOUNT, { limitType: WEEK, utilization: 0.1 });
    meter.leave(ACCOUNT, 'a');
    meter.join(ACCOUNT, 'b');
    const shares = meter.read(ACCOUNT, { limitType: WEEK, utilization: 0.5 });
    expect(shares).toEqual([{ sessionId: 'b', share: 0 }]);
  });

  it('keeps accounts apart', () => {
    const meter = createPlanMeter();
    meter.join(ACCOUNT, 'a');
    meter.join('other', 'b');
    meter.read(ACCOUNT, { limitType: WEEK, utilization: 0.1 });
    meter.read('other', { limitType: WEEK, utilization: 0.1 });
    const shares = meter.read(ACCOUNT, { limitType: WEEK, utilization: 0.3 });
    expect(shares.map((s) => s.sessionId)).toEqual(['a']);
  });
});

describe('weightedTokens', () => {
  it('weighs each kind of token by its price against uncached input', () => {
    expect(
      weightedTokens({
        uncachedInputTokens: 1_000,
        cacheWriteTokens: 400,
        cachedTokens: 10_000,
        outputTokens: 200,
      }),
    ).toBe(1_000 + 400 * 1.25 + 10_000 * 0.1 + 200 * 5);
  });
});
