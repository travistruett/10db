import { WorkstreamFailure } from '@10db/contracts';

/** Who a failed run's cause lies with, as the failed-run card says it. */
const FailureSide = {
  Environment: 'environment',
  TenDb: 'tenDb',
  Task: 'task',
} as const;
type FailureSide = (typeof FailureSide)[keyof typeof FailureSide];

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
    line: "Cause: the batch's base conflicts with its branch, not the work itself.",
  },
  [WorkstreamFailure.NoResult]: {
    side: FailureSide.Task,
    line: "Cause: the task's own work.",
  },
  [WorkstreamFailure.GateFailed]: { side: FailureSide.Task, line: "Cause: the task's own work." },
  [WorkstreamFailure.Blocked]: { side: FailureSide.Task, line: "Cause: the task's own work." },
  [WorkstreamFailure.RetryLimit]: { side: FailureSide.Task, line: "Cause: the task's own work." },
  [WorkstreamFailure.RejectedAtLimit]: {
    side: FailureSide.Task,
    line: "Cause: the task's own work.",
  },
  [WorkstreamFailure.NothingBuilt]: {
    side: FailureSide.Task,
    line: "Cause: the task's own work.",
  },
};

/** The line a failed-run card opens with, from the run's failure kind; null for a kind not kept or not known. */
export function failureCauseLine(kind: string | null): string | null {
  if (kind === null) return null;
  const known = Object.values(WorkstreamFailure).find((k) => k === kind);
  return known === undefined ? null : CAUSES[known].line;
}
