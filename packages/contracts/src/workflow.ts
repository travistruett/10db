import { WorkstreamState as S, type WorkstreamState } from './states';

/** Allowed workstream transitions (spec §5.1). Anything not listed is forbidden. */
export const WORKSTREAM_TRANSITIONS: Readonly<Record<WorkstreamState, readonly WorkstreamState[]>> =
  {
    [S.Queued]: [S.Starting, S.Held, S.Cancelled],
    [S.Held]: [S.Queued, S.Verifying, S.Cancelled],
    [S.Starting]: [S.Running, S.Verifying, S.Queued, S.PausedLimit, S.Failed, S.Cancelled],
    [S.Running]: [
      S.Verifying,
      S.WaitingHuman,
      S.Held,
      S.PausedLimit,
      S.Queued,
      S.Failed,
      S.Cancelled,
    ],
    [S.Verifying]: [S.Done, S.Queued, S.WaitingHuman, S.Held, S.Failed, S.Cancelled],
    [S.WaitingHuman]: [S.Running, S.Verifying, S.Queued, S.Held, S.Cancelled],
    [S.PausedLimit]: [S.Queued, S.Cancelled],
    [S.Done]: [],
    [S.Failed]: [S.Queued],
    [S.Cancelled]: [],
  };

export function canTransition(from: WorkstreamState, to: WorkstreamState): boolean {
  return WORKSTREAM_TRANSITIONS[from].includes(to);
}

/** The states no run leaves by itself. */
export const TERMINAL_STATES: readonly WorkstreamState[] = [S.Done, S.Failed, S.Cancelled];

export function isTerminal(state: WorkstreamState): boolean {
  return TERMINAL_STATES.includes(state);
}

/**
 * States that occupy a lane. WAITING_HUMAN also occupies one while its session is still live; HELD
 * holds no lane.
 */
export const LANE_STATES: readonly WorkstreamState[] = [S.Starting, S.Running, S.Verifying];

/** Every state except the three terminal ones. */
export const ACTIVE_STATES: readonly WorkstreamState[] = Object.values(S).filter(
  (s) => !TERMINAL_STATES.includes(s),
);
