import {
  AppTargetKind,
  HoldFor,
  VerifyThrough,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import type { AppLease, AppRuntime } from '../app-runtime';
import { maskedProse } from '../pictures';
import { runtimeAppFor, type RuntimeApp } from '../lane-browser';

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
