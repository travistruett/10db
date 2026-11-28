import { describe, expect, it } from 'vitest';
import { ManualClock } from '../clock';
import { LAG_WINDOW_MS, startLagMonitor, type LagHistogram, type LagSummary } from './index';

const NS_PER_MS = 1_000_000;
/** The sampler's own interval, which every recorded value carries. */
const BASELINE_MS = 10;

/** A histogram holding one window's values, in ms of lag over the baseline. */
function histogramOf(p50: number, p99: number, max: number): LagHistogram {
  const ns = (ms: number): number => (ms + BASELINE_MS) * NS_PER_MS;
  return {
    enable: () => true,
    disable: () => true,
    reset: () => undefined,
    percentile: (percentile) => ns(percentile === 50 ? p50 : p99),
    max: ns(max),
  };
}

function run(histogram: LagHistogram): LagSummary[] {
  const clock = new ManualClock();
  const reports: LagSummary[] = [];
  const stop = startLagMonitor({ clock, histogram, report: (s) => reports.push(s) });
  clock.advance(LAG_WINDOW_MS);
  stop();
  return reports;
}

describe('startLagMonitor', () => {
  it('reports a window whose p99 is over 50 ms or whose max is over 250 ms, and nothing for a quiet one', () => {
    expect(run(histogramOf(4, 120, 900))).toEqual([{ p50Ms: 4, p99Ms: 120, maxMs: 900 }]);
    // A freeze of seconds is one sample among thousands: the p99 stays low and the max shows it.
    expect(run(histogramOf(1, 2, 1500))).toEqual([{ p50Ms: 1, p99Ms: 2, maxMs: 1500 }]);
    expect(run(histogramOf(1, 50, 250))).toEqual([]);
  });
});
