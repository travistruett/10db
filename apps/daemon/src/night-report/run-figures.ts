import { Provider, WorkstreamState } from '@10db/contracts';
import type { NightReportRunRows } from '@10db/db';
import { z } from 'zod';

const TERMINAL: ReadonlySet<string> = new Set([
  WorkstreamState.Done,
  WorkstreamState.Failed,
  WorkstreamState.Cancelled,
]);
const HOUR_MS = 3_600_000;
const BUILDER_CANCEL = 'cancelled by the builder';

export interface RunFigures {
  readonly endedAt: string | null;
  readonly endReason: string | null;
  readonly cancelledByBuilder: boolean;
  /** Hours from created to the terminal state it is still in; a retried run's earlier ends don't count. */
  readonly leadHours: number | null;
  readonly sessions: number;
  readonly handoffs: number;
  readonly checks: number;
  readonly checkMinutes: number;
  readonly checkFailures: number;
  /** A failed check followed by a pass with no commit between: it passed on a rerun. */
  readonly flakyFailures: number;
  readonly providers: readonly string[];
  readonly claudeSharePercent: number;
  readonly codexTokens: number;
}

const StoredProvider = z.enum(Provider);

/** The stored provider as a `Provider`, or null when this build doesn't know it. */
function knownProvider(stored: string): Provider | null {
  const parsed = StoredProvider.safeParse(stored);
  return parsed.success ? parsed.data : null;
}

export function figuresOf(run: NightReportRunRows): RunFigures {
  // The end is where the run entered the terminal state it is still in: a Failed run can be retried.
  let endState: string | null = null;
  let endedAt: string | null = null;
  let endReason: string | null = null;
  for (const t of run.transitions) {
    if (!TERMINAL.has(t.to)) {
      endState = endedAt = endReason = null;
    } else if (t.to !== endState) {
      endState = t.to;
      endedAt = t.at;
      endReason = t.reason;
    }
  }
  const cancelled = endState === WorkstreamState.Cancelled;
  const failures = run.gates.filter((g) => g.exitCode !== null && g.exitCode !== 0);
  let flaky = 0;
  for (const [i, gate] of run.gates.entries()) {
    if (gate.exitCode === null || gate.exitCode === 0) continue;
    const next = run.gates.slice(i + 1).find((g) => g.exitCode === 0);
    if (next === undefined) continue;
    const committed = run.commitTimes.some((c) => c > gate.at && c < next.at);
    if (!committed) flaky += 1;
  }
  const providers = [...new Set(run.sessions.map((s) => s.provider))].sort();
  let claudeShare = 0;
  let codexTokens = 0;
  for (const session of run.sessions) {
    const provider = knownProvider(session.provider);
    // A stored provider this build doesn't know counts toward neither figure.
    if (provider === null) continue;
    switch (provider) {
      case Provider.Claude:
        claudeShare += session.limitShare;
        break;
      case Provider.Codex:
        codexTokens += session.tokens;
        break;
    }
  }
  return {
    endedAt,
    endReason,
    cancelledByBuilder: cancelled && (endReason ?? '').startsWith(BUILDER_CANCEL),
    leadHours:
      endedAt === null ? null : (Date.parse(endedAt) - Date.parse(run.createdAt)) / HOUR_MS,
    sessions: run.sessions.length,
    handoffs: run.handoffCauses.length,
    checks: run.gates.length,
    checkMinutes: run.gates.reduce((sum, g) => sum + g.durationMs, 0) / 60_000,
    checkFailures: failures.length,
    flakyFailures: flaky,
    providers,
    claudeSharePercent: 100 * claudeShare,
    codexTokens,
  };
}

/** Hours each run spent HELD inside the window, by the reason the hold recorded. */
export function heldHours(
  runs: readonly NightReportRunRows[],
  sinceMs: number,
  untilMs: number,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const run of runs) {
    for (const [i, t] of run.transitions.entries()) {
      if (t.to !== WorkstreamState.Held) continue;
      const from = Math.max(Date.parse(t.at), sinceMs);
      const to = Math.min(
        run.transitions[i + 1] ? Date.parse(run.transitions[i + 1]?.at ?? t.at) : untilMs,
        untilMs,
      );
      if (to <= from) continue;
      const reason = t.reason ?? 'no reason recorded';
      out.set(reason, (out.get(reason) ?? 0) + (to - from) / HOUR_MS);
    }
  }
  return out;
}
