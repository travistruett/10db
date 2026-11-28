import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { Clock, Timer } from '../clock';

/** How often the lag is summarised. */
export const LAG_WINDOW_MS = 60_000;
/** A window is reported when its p99 lag is over this... */
const P99_LOGGED_ABOVE_MS = 50;
/**
 * ...or when its worst single delay is over this. A blocked loop records one sample per block among thousands of
 * idle ones, so a freeze of seconds barely moves the p99: the max is what shows it.
 */
const MAX_LOGGED_ABOVE_MS = 250;
/** How often the sampler's timer fires; each sample is the timer's lateness plus this. */
const SAMPLE_INTERVAL_MS = 10;
const NS_PER_MS = 1_000_000;

/** The part of Node's event-loop histogram this module reads, in nanoseconds. */
export interface LagHistogram {
  enable(): boolean;
  disable(): boolean;
  reset(): void;
  percentile(percentile: number): number;
  readonly max: number;
}

export interface LagSummary {
  readonly p50Ms: number;
  readonly p99Ms: number;
  readonly maxMs: number;
}

export interface LagMonitorOptions {
  readonly clock: Clock;
  readonly report: (summary: LagSummary) => void;
  readonly histogram?: LagHistogram;
}

/** A lag in milliseconds from a histogram value, without the sampler's own interval. */
function lagMs(nanoseconds: number): number {
  return Math.max(0, Math.round(nanoseconds / NS_PER_MS - SAMPLE_INTERVAL_MS));
}

/**
 * Samples how late the event loop runs its timers and, once a minute, reports the window's p50, p99 and max
 * when its p99 is over 50 ms or its max over 250 ms. A quiet window writes nothing. Returns a stop.
 */
export function startLagMonitor(options: LagMonitorOptions): () => void {
  const histogram = options.histogram ?? monitorEventLoopDelay({ resolution: SAMPLE_INTERVAL_MS });
  histogram.enable();
  let timer: Timer | null = null;
  const tick = (): void => {
    const summary: LagSummary = {
      p50Ms: lagMs(histogram.percentile(50)),
      p99Ms: lagMs(histogram.percentile(99)),
      maxMs: lagMs(histogram.max),
    };
    histogram.reset();
    if (summary.p99Ms > P99_LOGGED_ABOVE_MS || summary.maxMs > MAX_LOGGED_ABOVE_MS) {
      options.report(summary);
    }
    timer = options.clock.setTimeout(tick, LAG_WINDOW_MS);
  };
  timer = options.clock.setTimeout(tick, LAG_WINDOW_MS);
  return () => {
    timer?.cancel();
    timer = null;
    histogram.disable();
  };
}
