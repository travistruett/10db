import { describe, expect, it } from 'vitest';
import {
  afterProbe,
  nextProbeAt,
  OUTAGE_RULE,
  shouldProbe,
  type BreakerState,
  type ProbeResult,
} from './outage-rule';

const now = new Date('2026-12-05T12:00:00.000Z');
const minutesAgo = (n: number): Date => new Date(now.getTime() - n * 60_000);
const open: BreakerState = { paused: false, badProbes: 0, lastGoodAt: null };
const paused: BreakerState = { paused: true, badProbes: 0, lastGoodAt: null };

describe('shouldProbe', () => {
  it('probes at three consecutive unsent starts, not two, and never while paused', () => {
    expect(shouldProbe(2, open, now)).toBe(false);
    expect(shouldProbe(3, open, now)).toBe(true);
    expect(shouldProbe(9, paused, now)).toBe(false);
  });

  it('waits out the cooldown after a probe passed', () => {
    const inside = { ...open, lastGoodAt: minutesAgo(OUTAGE_RULE.cooldownMs / 60_000 - 1) };
    const past = { ...open, lastGoodAt: minutesAgo(OUTAGE_RULE.cooldownMs / 60_000) };
    expect(shouldProbe(3, inside, now)).toBe(false);
    expect(shouldProbe(3, past, now)).toBe(true);
  });
});

describe('afterProbe', () => {
  const run = (result: ProbeResult, state: BreakerState) => afterProbe(result, state, now);
  const good = { paused: false, badProbes: 0, lastGoodAt: now };

  it('answers every row of the table', () => {
    const lastGoodAt = minutesAgo(90);
    expect(run('refused', { paused: true, badProbes: 1, lastGoodAt })).toEqual({
      move: 'refuse',
      state: { paused: false, badProbes: 0, lastGoodAt },
    });
    expect(run('inconclusive', { ...open, badProbes: 1 })).toEqual({
      move: 'probe_later',
      state: { ...open, badProbes: 1 },
    });
    expect(run('good', paused)).toEqual({ move: 'resume', state: good });
    expect(run('good', { ...open, badProbes: 1 })).toEqual({ move: 'none', state: good });
    expect(run('bad', open)).toEqual({
      move: 'probe_later',
      state: { ...open, badProbes: 1 },
    });
    expect(run('bad', { ...open, badProbes: 1 })).toEqual({
      move: 'pause',
      state: { paused: true, badProbes: 0, lastGoodAt: null },
    });
    expect(run('bad', paused)).toEqual({ move: 'probe_later', state: paused });
  });
});

describe('nextProbeAt', () => {
  it('waits 1, 2 and 5 minutes, then 5 again', () => {
    const waits = [1, 2, 3, 4].map((n) => (nextProbeAt(now, n).getTime() - now.getTime()) / 60_000);
    expect(waits).toEqual([1, 2, 5, 5]);
  });
});
