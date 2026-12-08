import { currentStep, EvidenceKind, type WorkstreamId } from '@10db/contracts';
import {
  deleteAppSetting,
  getAppSetting,
  listEvidence,
  setAppSetting,
  type DbReader,
  type WorkstreamRow,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';

// What a failed card's Try Again note said that the builder did not write: 10db's words, quoting a check's
// output or a session's own. It is briefed to the next sessions as information and is never Builder evidence,
// which every judge reads as the builder's instruction.

const RetryContext = z.object({ note: z.string().min(1), at: z.string().min(1) });

const key = (id: WorkstreamId): string => `retry_context.${id}`;

/** Keeps what this retry's session is told, or forgets what an earlier one's was. */
export function keepRetryContext(
  ctx: WriteContext,
  id: WorkstreamId,
  note: string | undefined,
): void {
  if (note === undefined || note === '') deleteAppSetting(ctx, key(id));
  else setAppSetting(ctx, key(id), { note, at: ctx.now });
}

/**
 * The note still to be briefed: its retry's step has not been entered again since, and no gate run or
 * sent-back acceptance reading has given the lane something newer to go on.
 */
export function outstandingRetryContext(db: DbReader, row: WorkstreamRow): string | null {
  // The setting is JSON read back from the database: a boundary, so parse it.
  const kept = RetryContext.safeParse(getAppSetting(db, key(row.id)));
  if (!kept.success) return null;
  const { note, at } = kept.data;
  const startedAt = currentStep(row).startedAt;
  if (startedAt !== null && at < startedAt) return null;
  const superseded = listEvidence(db, row.id).some(
    (e) =>
      e.createdAt > at &&
      (e.kind === EvidenceKind.Gate ||
        (e.kind === EvidenceKind.Acceptance && e.detail?.sentBack === true)),
  );
  return superseded ? null : note;
}
