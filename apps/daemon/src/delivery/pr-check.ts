/**
 * A pull request's check, made of its required checks: how long they took together, from the first
 * one's start to the last one's finish, and each name's own time as a phase.
 */
import { CheckPhase, PhaseStatus, type LandingCheck } from '@10db/contracts';
import type { RequiredRun } from '../github';

interface Timed {
  readonly startedAt: number;
  readonly completedAt: number;
}

/** The run's start and finish; null when it says no usable pair. */
function timedOf({ startedAt, completedAt }: RequiredRun): Timed | null {
  return startedAt === null || completedAt === null || completedAt < startedAt
    ? null
    : { startedAt, completedAt };
}

/** The wall clock the runs spanned; null unless every one of them is timed, and there is one. */
function spanOf(runs: readonly RequiredRun[]): number | null {
  const timed = runs.map(timedOf).filter((run) => run !== null);
  if (timed.length === 0 || timed.length < runs.length) return null;
  return (
    Math.max(...timed.map((run) => run.completedAt)) -
    Math.min(...timed.map((run) => run.startedAt))
  );
}

/**
 * One phase for a name: skipped when all its runs were, else the longest of those that ran. Null when
 * one that ran is untimed, or the name is longer than a phase's may be.
 */
function phaseOf(name: string, runs: readonly RequiredRun[]): CheckPhase | null {
  const ran = runs.filter((run) => !run.skipped);
  const times = ran.map(timedOf);
  if (times.includes(null)) return null;
  const longest = Math.max(0, ...times.map((t) => (t === null ? 0 : t.completedAt - t.startedAt)));
  const phase = CheckPhase.safeParse({
    name,
    seconds: Math.ceil(longest / 1000),
    status: ran.length === 0 ? PhaseStatus.Skipped : PhaseStatus.Passed,
  });
  return phase.data ?? null;
}

/** The check these required runs of `headSha` make, all of them having passed or been skipped. */
export function checkOfRequiredRuns(runs: readonly RequiredRun[], headSha: string): LandingCheck {
  const names = [...new Set(runs.map((run) => run.name))];
  return {
    head: headSha,
    baseTip: null,
    tree: null,
    durationMs: spanOf(runs.filter((run) => !run.skipped)),
    queuedMs: null,
    timedOut: false,
    phases: names
      .map((name) =>
        phaseOf(
          name,
          runs.filter((run) => run.name === name),
        ),
      )
      .filter((phase) => phase !== null),
    flaky: [],
    quarantined: [],
  };
}
