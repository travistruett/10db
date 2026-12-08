import {
  copyStartCommand,
  CopyStep,
  PassCopyState,
  type AppUrl,
  type BatchId,
  type CopyId,
  type PassId,
  type TaskId,
} from '@10db/contracts';
import {
  getBatch,
  getLocalCopy,
  getPass,
  getProject,
  getPullRequestCopy,
  getTask,
  isLocalCopy,
  latestWorkstreamOf,
  passCopyFacts,
  passHoldingTask,
  type TendbDatabase,
} from '@10db/db';

const batchOfTask = (db: TendbDatabase, taskId: TaskId): BatchId | null =>
  latestWorkstreamOf(db, taskId)?.batchId ?? null;

/** Whether the task's newest workstream runs in a local copy's batch. */
export function taskInLocalCopy(db: TendbDatabase, taskId: TaskId): boolean {
  const batchId = batchOfTask(db, taskId);
  return batchId !== null && isLocalCopy(db, batchId);
}

/** Whether the task's newest workstream runs in a pull-request copy's batch, retired or not. */
export function taskInPrCopy(db: TendbDatabase, taskId: TaskId): boolean {
  const batchId = batchOfTask(db, taskId);
  return batchId !== null && getPullRequestCopy(db, batchId) !== null;
}

/**
 * Whether the task works in a separate copy that is pictured: a local copy, or a pull-request copy of
 * a project with a copy app command, which is the only app that shows its work before it merges.
 */
export function taskInPicturedCopy(db: TendbDatabase, taskId: TaskId): boolean {
  if (taskInLocalCopy(db, taskId)) return true;
  if (!taskInPrCopy(db, taskId)) return false;
  return copyStartCommand(getProject(db, getTask(db, taskId).projectId)) !== null;
}

/** The separate copy a task's work stands in before it lands: its id and its folder. */
export interface TaskCopy {
  readonly copyId: CopyId;
  readonly folder: string;
  /**
   * A pass copy's running app; null for a local or pull-request copy, whose app the copy app command
   * starts.
   */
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

/** The id of a local or pull-request copy that still stands; null for one going or gone, or none. */
function standingCopyId(db: TendbDatabase, batchId: BatchId): CopyId | null {
  const local = getLocalCopy(db, batchId);
  if (local !== null) return GONE.includes(local.step) ? null : local.copyId;
  const pr = getPullRequestCopy(db, batchId);
  return pr?.retiredAt === null ? pr.copyId : null;
}

/**
 * The copy the task works in while it stands: a pass's own copy once it is ready and its app answers
 * at an address, or the local or pull-request copy its newest workstream runs in; null for any other
 * task.
 */
export function copyOfTask(db: TendbDatabase, taskId: TaskId): TaskCopy | null {
  const pass = passOfTask(db, taskId);
  if (pass !== null) return copyOfPass(db, pass);
  const batchId = batchOfTask(db, taskId);
  if (batchId === null) return null;
  const copyId = standingCopyId(db, batchId);
  if (copyId === null) return null;
  const folder = getBatch(db, batchId).worktreePath;
  return folder === null ? null : { copyId, folder, appUrl: null };
}
