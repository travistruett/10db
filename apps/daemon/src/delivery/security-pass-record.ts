import { TaskId, type BatchId } from '@10db/contracts';
import {
  deleteAppSetting,
  readAppSetting,
  setAppSetting,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';

// What a batch's security pass has covered, kept until the batch ends so that a Retry, a restart or
// the fix coming back asks no second pass.

const key = (batchId: BatchId): string => `security_pass.${batchId}`;

const SecurityPassRecord = z.object({
  /** The batch's tip the pass read. */
  sha: z.string().min(1),
  /** The tasks whose work it covers, 10db's own fix tasks among them. */
  taskIds: z.array(TaskId),
  /** The task that fixes its blockers, while the batch must not ship by itself without it. */
  fixTaskId: TaskId.nullable(),
});
export type SecurityPassRecord = z.infer<typeof SecurityPassRecord>;

/** The batch's security pass; unset or unreadable reads as none, so the batch is asked about again. */
export function readSecurityPass(db: DbReader, batchId: BatchId): SecurityPassRecord | null {
  return readAppSetting(db, key(batchId), SecurityPassRecord, null);
}

export function recordSecurityPass(
  w: WriteContext,
  batchId: BatchId,
  record: SecurityPassRecord,
): void {
  setAppSetting(w, key(batchId), record);
}

/** Counts a fix task 10db filed as covered, so it calls for no second pass; a batch with no record keeps none. */
export function coverInSecurityPass(w: WriteContext, batchId: BatchId, taskId: TaskId): void {
  const cur = readSecurityPass(w.tx, batchId);
  if (cur !== null)
    recordSecurityPass(w, batchId, { ...cur, taskIds: [...new Set([...cur.taskIds, taskId])] });
}

/** The builder chose what ships, so the batch no longer waits for the pass's fix. */
export function releaseSecurityFix(w: WriteContext, batchId: BatchId): void {
  const cur = readSecurityPass(w.tx, batchId);
  if (cur !== null) recordSecurityPass(w, batchId, { ...cur, fixTaskId: null });
}

/** Forgets the batch's security pass: the batch ended, or its fix never came and it must be asked about again. */
export function clearSecurityPass(w: WriteContext, batchId: BatchId): void {
  deleteAppSetting(w, key(batchId));
}
