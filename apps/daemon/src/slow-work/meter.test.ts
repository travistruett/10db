import { describe, expect, it } from 'vitest';
import { createWorkMeter, WorkKind, type SlowWork } from './meter';

/** A meter on a fake clock and query counter; `spend` is what a unit's code does. */
function meterWithClock(): {
  meter: ReturnType<typeof createWorkMeter>;
  spend: (ms: number, queries: number) => void;
  slow: SlowWork[];
} {
  let now = 0;
  let queries = 0;
  const slow: SlowWork[] = [];
  const meter = createWorkMeter({
    now: () => now,
    queries: () => queries,
    report: (work) => slow.push(work),
  });
  return {
    meter,
    slow,
    spend: (ms, q) => {
      now += ms;
      queries += q;
    },
  };
}

describe('createWorkMeter', () => {
  it('writes one line naming a unit over its time budget or its query budget, and none for a quick one', () => {
    const { meter, spend, slow } = meterWithClock();
    meter.measure(WorkKind.Timer, 'quick', () => {
      spend(100, 100);
    });
    meter.measure(WorkKind.Timer, 'slow tick', () => {
      spend(180, 3);
    });
    meter.measure(
      WorkKind.Http,
      () => 'GET /inbox',
      () => {
        spend(5, 223);
      },
    );
    expect(slow).toEqual([
      { kind: 'timer', unit: 'slow tick', ms: 180, queries: 3 },
      { kind: 'http', unit: 'GET /inbox', ms: 5, queries: 223 },
    ]);
  });

  it('reports a unit that throws, and times an async unit only until it returns its promise', async () => {
    const { meter, spend, slow } = meterWithClock();
    expect(() =>
      meter.measure(WorkKind.Mcp, 'fails', () => {
        spend(300, 0);
        throw new Error('boom');
      }),
    ).toThrow('boom');
    await meter.measure(WorkKind.Mcp, 'waits', async () => {
      spend(10, 0);
      await Promise.resolve();
      spend(25_000, 0);
    });
    expect(slow.map((work) => work.unit)).toEqual(['fails']);
  });
});
