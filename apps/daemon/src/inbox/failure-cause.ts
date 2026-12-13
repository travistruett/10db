import { SkipKind, WorkstreamFailure } from '@10db/contracts';

/** Who a failed run's cause lies with, as the failed-run card says it. */
const FailureSide = {
  Environment: 'environment',
  TenDb: 'tenDb',
  Task: 'task',
  Unknown: 'unknown',
} as const;
type FailureSide = (typeof FailureSide)[keyof typeof FailureSide];

/** A failed gate's cause line, naming the checks its output named. */
function unknownGateCause(checks: readonly string[]): string {
  const [last = ''] = checks.slice(-1);
  const failed =
    checks.length === 0
      ? 'The gate'
      : checks.length === 1
        ? `The ${last} check`
        : `The ${checks.slice(0, -1).join(', ')} and ${last} checks`;
  return `Cause: not known. ${failed} failed, which does not show this task caused it.`;
}

const CAUSES: Record<WorkstreamFailure, { readonly side: FailureSide; readonly line: string }> = {
  [WorkstreamFailure.SessionFailed]: {
    side: FailureSide.Environment,
    line: 'Cause: the provider or this Mac, not the work itself.',
  },
  [WorkstreamFailure.InstallBroken]: {
    side: FailureSide.Environment,
    line: 'Cause: the provider or this Mac, not the work itself.',
  },
  [WorkstreamFailure.NoPnpm]: {
    side: FailureSide.Environment,
    line: 'Cause: the provider or this Mac, not the work itself.',
  },
  [WorkstreamFailure.LandingRefused]: {
    side: FailureSide.TenDb,
    line: "Cause: 10db couldn't land the finished work.",
  },
  [WorkstreamFailure.BaseNotMerged]: {
    side: FailureSide.Environment,
    line: "Cause: 10db couldn't bring the base into the branch, not the work itself.",
  },
  [WorkstreamFailure.NoResult]: {
    side: FailureSide.Task,
    line: "Cause: the task's own work.",
  },
  // An exit code, a failing test or a time limit says what failed, never whose work made it fail.
  [WorkstreamFailure.GateFailed]: { side: FailureSide.Unknown, line: unknownGateCause([]) },
  [WorkstreamFailure.Blocked]: { side: FailureSide.Task, line: "Cause: the task's own work." },
  [WorkstreamFailure.HandoffLoop]: { side: FailureSide.Task, line: "Cause: the task's own work." },
  [WorkstreamFailure.RetryLimit]: { side: FailureSide.Task, line: "Cause: the task's own work." },
  [WorkstreamFailure.RejectedAtLimit]: {
    side: FailureSide.Task,
    line: 'Cause: not known. A review finding is a reported concern, not a proven defect.',
  },
  [WorkstreamFailure.NothingBuilt]: {
    side: FailureSide.Task,
    line: "Cause: the task's own work.",
  },
};

const SETUP_LINE = "Cause: 10db's setup, not the work itself.";

/**
 * Whether a run that reported itself blocked was stopped by 10db's setup rather than by its work: its
 * last claim request was refused (a base conflict or a deadlock the builder broke), or a command it
 * needed can't run in the lane's sandbox.
 */
export function blockedBySetup(evidence: {
  readonly skips: readonly SkipKind[];
  readonly lastClaimRefused: boolean;
}): boolean {
  return evidence.lastClaimRefused || evidence.skips.includes(SkipKind.CantRunInLane);
}

/**
 * The line a failed-run card opens with, from the run's failure kind; null for a kind not kept or not known.
 * A blocked run says the cause is 10db's setup when `setup` is true; a failed gate names `checks`.
 */
export function failureCauseLine(
  kind: string | null,
  setup = false,
  checks: readonly string[] = [],
): string | null {
  if (kind === null) return null;
  const known = Object.values(WorkstreamFailure).find((k) => k === kind);
  if (known === undefined) return null;
  if (known === WorkstreamFailure.GateFailed) return unknownGateCause(checks);
  return known === WorkstreamFailure.Blocked && setup ? SETUP_LINE : CAUSES[known].line;
}
