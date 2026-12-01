import {
  CopyStep,
  PassCopyState,
  type AppUrl,
  type CopyId,
  type PassId,
  type TaskId,
} from '@10db/contracts';
import {
  getBatch,
  getLocalCopy,
  getPass,
  getTask,
  isLocalCopy,
  latestWorkstreamOf,
  passCopyFacts,
  passHoldingTask,
  type TendbDatabase,
} from '@10db/db';

/** Whether the task's newest workstream runs in a local copy's batch. */
export function taskInLocalCopy(db: TendbDatabase, taskId: TaskId): boolean {
  const batchId = latestWorkstreamOf(db, taskId)?.batchId ?? null;
  return batchId !== null && isLocalCopy(db, batchId);
}

/** The separate copy a task's work stands in before it lands: its id and its folder. */
export interface TaskCopy {
  readonly copyId: CopyId;
  readonly folder: string;
  /** A pass copy's running app; null for a local copy, whose app the copy app command starts. */
  readonly appUrl: AppUrl | null;
}

/** A copy that has landed shows its work in the shared app; one going or gone has no app of its own. */
const GONE: readonly CopyStep[] = [CopyStep.Landed, CopyStep.Retiring, CopyStep.Retired];

/** The pass that still holds the task as a page; null for a task of no pass or of one that has ended. */
export function passOfTask(db: TendbDatabase, taskId: TaskId): PassId | null {
  return passHoldingTask(db, getTask(db, taskId))?.id ?? null;
}

/** A pass's own copy once it is ready and its app answers at an address; null before then and after. */
export function copyOfPass(db: TendbDatabase, passId: PassId): TaskCopy | null {
  const { copy } = getPass(db, passId);
  const { copyId } = passCopyFacts(db, passId);
  if (copy.state !== PassCopyState.Ready || copyId === null) return null;
  if (copy.folder === null || copy.appUrl === null) return null;
  return { copyId, folder: copy.folder, appUrl: copy.appUrl };
}

/**
 * The copy the task works in while it stands: a pass's own copy once it is ready and its app answers
 * at an address, or the local copy its newest workstream runs in; null for any other task.
 */
export function copyOfTask(db: TendbDatabase, taskId: TaskId): TaskCopy | null {
  const pass = passOfTask(db, taskId);
  if (pass !== null) return copyOfPass(db, pass);
  const batchId = latestWorkstreamOf(db, taskId)?.batchId ?? null;
  if (batchId === null) return null;
  const copy = getLocalCopy(db, batchId);
  if (copy === null || GONE.includes(copy.step)) return null;
  const folder = getBatch(db, batchId).worktreePath;
  return folder === null ? null : { copyId: copy.copyId, folder, appUrl: null };
}
