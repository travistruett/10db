import { TaskId, type ProjectId } from '@10db/contracts';
import { getAppSetting, setAppSetting, type DbReader, type WriteContext } from '@10db/db';
import { z } from 'zod';

// What 10db has done to repair a project's picture sign-in by itself. It lives apart from the failed
// sign-in's record, which a sign-in that works deletes, so a repair is never started twice for one
// failure or more than once a day, whatever the record does.

export const SignInRepairLedger = z.object({
  /** Every fingerprint a repair was started for. */
  fingerprints: z.array(z.string()),
  lastStartAt: z.string(),
  /** The repair task inserted and not yet started: a start-up sweep starts it. */
  pending: z.object({ taskId: TaskId, fingerprint: z.string() }).nullable(),
  /** The dev login command text the builder answered Not Now for. */
  notNowFor: z.string().nullable(),
  /** The fingerprint a repair was last held back for because the builder asked to be asked. */
  sentUpFor: z.string().nullable().default(null),
});
export type SignInRepairLedger = z.infer<typeof SignInRepairLedger>;

/** A ledger that never repaired anything: its `lastStartAt` is long past. */
const EMPTY: SignInRepairLedger = {
  fingerprints: [],
  lastStartAt: new Date(0).toISOString(),
  pending: null,
  notNowFor: null,
  sentUpFor: null,
};

const ledgerKey = (projectId: ProjectId): string => `sign-in-repair:${projectId}`;

/** The project's repair ledger, or null when nothing was ever recorded. */
export function signInRepairLedgerOf(
  db: DbReader,
  projectId: ProjectId,
): SignInRepairLedger | null {
  const parsed = SignInRepairLedger.safeParse(getAppSetting(db, ledgerKey(projectId)));
  return parsed.success ? parsed.data : null;
}

export function writeSignInRepairLedger(
  ctx: WriteContext,
  projectId: ProjectId,
  ledger: SignInRepairLedger,
): void {
  setAppSetting(ctx, ledgerKey(projectId), ledger);
}

/** Records a repair inserted and not yet started, counting its fingerprint and its start time. */
export function markRepairPending(
  ctx: WriteContext,
  projectId: ProjectId,
  pending: { readonly taskId: TaskId; readonly fingerprint: string },
  at: string,
): void {
  const ledger = signInRepairLedgerOf(ctx.tx, projectId) ?? EMPTY;
  writeSignInRepairLedger(ctx, projectId, {
    ...ledger,
    fingerprints: [
      ...ledger.fingerprints.filter((f) => f !== pending.fingerprint),
      pending.fingerprint,
    ],
    lastStartAt: at,
    pending,
  });
}

/** Clears the pending start once the task started, was refused or was cancelled. */
export function clearRepairPending(ctx: WriteContext, projectId: ProjectId): void {
  const ledger = signInRepairLedgerOf(ctx.tx, projectId);
  if (ledger?.pending == null) return;
  writeSignInRepairLedger(ctx, projectId, { ...ledger, pending: null });
}

/** Notes that the builder answered Not Now for this command text. */
export function markNotNow(ctx: WriteContext, projectId: ProjectId, command: string): void {
  const ledger = signInRepairLedgerOf(ctx.tx, projectId) ?? EMPTY;
  writeSignInRepairLedger(ctx, projectId, { ...ledger, notNowFor: command });
}

/** Notes that a repair was left to the builder for this fingerprint; false when it already was. */
export function markSentUp(ctx: WriteContext, projectId: ProjectId, fingerprint: string): boolean {
  const ledger = signInRepairLedgerOf(ctx.tx, projectId) ?? EMPTY;
  if (ledger.sentUpFor === fingerprint) return false;
  writeSignInRepairLedger(ctx, projectId, { ...ledger, sentUpFor: fingerprint });
  return true;
}
