/**
 * When an account that keeps failing to start is probed, paused and resumed. A start that fails before
 * its prompt is slow (a Claude start with no account takes about four minutes), so the rule counts
 * consecutive unsent starts across runs instead of watching a window, and judges them by probing the
 * account itself.
 */
export const OUTAGE_RULE = {
  /** Consecutive unsent starts on the account that make it worth probing. */
  consecutive: 3,
  /** Failed probes in a row that pause it; one load spike can fail one. */
  badProbesToPause: 2,
  /** After a probe passed, how long before three more unsent starts probe it again. */
  cooldownMs: 30 * 60_000,
} as const;

/** The waits before a paused account's first, second and every later probe. */
export const OUTAGE_PROBE_WAITS_MS = [60_000, 2 * 60_000, 5 * 60_000] as const;

/** How long an account stays down before the builder is asked. */
export const OUTAGE_ASK_AFTER_MS = 2 * 60 * 60_000;

/**
 * What a probe said. `inconclusive`: it could not tell (the Mac is busy, or the agent's CLI is not
 * there yet). `refused`: the account answered with a definitive refusal.
 */
export type ProbeResult = 'good' | 'bad' | 'inconclusive' | 'refused';

export interface BreakerState {
  readonly paused: boolean;
  /** Failed probes in a row before the pause. */
  readonly badProbes: number;
  readonly lastGoodAt: Date | null;
}

export type BreakerMove = 'none' | 'probe_later' | 'pause' | 'resume' | 'refuse';

/** Whether the account's unsent starts are enough to probe it now. */
export function shouldProbe(consecutiveUnsent: number, state: BreakerState, now: Date): boolean {
  if (consecutiveUnsent < OUTAGE_RULE.consecutive || state.paused) return false;
  return (
    state.lastGoodAt === null ||
    now.getTime() - state.lastGoodAt.getTime() >= OUTAGE_RULE.cooldownMs
  );
}

export function afterProbe(
  result: ProbeResult,
  state: BreakerState,
  now: Date,
): { readonly move: BreakerMove; readonly state: BreakerState } {
  switch (result) {
    case 'refused':
      return {
        move: 'refuse',
        state: { paused: false, badProbes: 0, lastGoodAt: state.lastGoodAt },
      };
    case 'inconclusive':
      return { move: 'probe_later', state };
    case 'good':
      return {
        move: state.paused ? 'resume' : 'none',
        state: { paused: false, badProbes: 0, lastGoodAt: now },
      };
    case 'bad':
      if (state.paused) return { move: 'probe_later', state };
      if (state.badProbes + 1 < OUTAGE_RULE.badProbesToPause)
        return { move: 'probe_later', state: { ...state, badProbes: state.badProbes + 1 } };
      return { move: 'pause', state: { ...state, paused: true, badProbes: 0 } };
  }
}

/** The next probe of a paused account: `probesSoFar` counts from 1 at the pause, the tripping probe included. */
export function nextProbeAt(lastProbeAt: Date, probesSoFar: number): Date {
  const index = Math.min(Math.max(probesSoFar, 1), OUTAGE_PROBE_WAITS_MS.length) - 1;
  return new Date(lastProbeAt.getTime() + (OUTAGE_PROBE_WAITS_MS[index] ?? 60_000));
}
