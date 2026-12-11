import {
  AppTargetKind,
  HoldFor,
  StepRole,
  VerifyThrough,
  type BatchId,
  type PassId,
  type ProjectId,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import type { TendbDatabase } from '@10db/db';
import type { AppLease, AppRuntime } from '../app-runtime';
import { CopyJournalMissingError, qaAppCommandFor } from '../delivery';
import { copyOfPass, maskedProse } from '../pictures';
import { runtimeAppFor, type RuntimeApp } from '../lane-browser';

/**
 * Whether a QA step asks the runtime for its app: its copy runs an app the step would otherwise start, or its
 * pass's app is up, which a start command or the project's preview serves.
 */
export function qaAsksRuntime(
  db: TendbDatabase,
  run: {
    readonly projectId: ProjectId;
    readonly batchId: BatchId | null;
    readonly passId: PassId | null;
  },
): boolean {
  try {
    const command = qaAppCommandFor(db, {
      role: StepRole.Qa,
      projectId: run.projectId,
      batchId: run.batchId,
      runtimeHolds: false,
    });
    return command !== null || (run.passId !== null && copyOfPass(db, run.passId) !== null);
  } catch (error) {
    // A copy journal that does not read is refused where the session's copy is read.
    if (error instanceof CopyJournalMissingError) return false;
    throw error;
  }
}

/** What a QA step's request to the app runtime came to. */
export type QaAppHold =
  | {
      readonly kind: 'held';
      readonly lease: AppLease;
      /** Where the lane's browser may reach the app, fixed for the session. */
      readonly app: RuntimeApp;
    }
  | { readonly kind: 'failed'; readonly problem: string };

const UNREACHABLE = "The app came up where the lane browser cannot tell it is this copy's own.";

/**
 * Asks the runtime for the task's app before the step starts, as unattended work: it waits for nothing the
 * builder must answer, and a start that does not fit is skipped with the runtime's sentence. A lease is
 * returned only when the browser can be given proof of who listens; the caller releases it when the session
 * ends or never starts.
 */
export async function holdQaApp(
  runtime: AppRuntime,
  taskId: TaskId,
  runId: WorkstreamId,
  signal: AbortSignal,
): Promise<QaAppHold> {
  const held = await runtime.hold(
    { kind: AppTargetKind.Task, taskId },
    { through: VerifyThrough.App, holdFor: HoldFor.Work, forRun: runId },
    signal,
  );
  if (!held.ok) return { kind: 'failed', problem: maskedProse(held.problem) };
  const app = runtimeAppFor(held.lease);
  if (app === null) {
    held.lease.release();
    return { kind: 'failed', problem: UNREACHABLE };
  }
  return { kind: 'held', lease: held.lease, app };
}
