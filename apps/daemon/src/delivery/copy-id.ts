import { StepRole, type BatchId, type CopyId, type ProjectId } from '@10db/contracts';
import { ZodError } from 'zod';
<<<<<<< 4eed9d5d43f89aaab2512f669951d32eeba9e090
import {
  getLocalCopy,
  getProject,
  getPullRequestCopy,
  passCopyFacts,
  passOfBatch,
  type DbReader,
} from '@10db/db';
||||||| bae477d65
import {
  getLocalCopy,
  getPullRequestCopy,
  passCopyFacts,
  passOfBatch,
  type DbReader,
} from '@10db/db';
=======
import { batchCopyId, type DbReader } from '@10db/db';
>>>>>>> c76aea0e4d6e78186c4de672f408554801a5c2e6

export class CopyJournalMissingError extends Error {
  override readonly name = 'CopyJournalMissingError';
  readonly batchId: BatchId;
  constructor(batchId: BatchId, detail: string) {
    super(
      `The separate copy of batch ${batchId} can't be used (${detail}), so nothing runs in it.`,
    );
    this.batchId = batchId;
  }
}

/**
 * The copy id every command of a batch runs with (`batchCopyId`: a pass's own, else the local copy
 * journal's or the pull-request copy row's, from pinned facts only). A row whose id doesn't parse
 * throws, so its command doesn't run without the id. Null for a batch with no row (either row is
 * written in the start's own transaction; a Your-folder batch has none) and for a caller with no
 * batch. A batch's shape says nothing: a pull-request batch started before its copy rows were
 * written has a worktree and no copy.
 */
export function copyIdForBatch(db: DbReader, batchId: BatchId | null): CopyId | null {
  if (batchId === null) return null;
  try {
    return batchCopyId(db, batchId);
  } catch (error) {
    if (!(error instanceof ZodError)) throw error;
    throw new CopyJournalMissingError(
      batchId,
      'the copy id its local copy journal, pull-request copy row or pass holds does not parse',
    );
  }
}

/**
 * The command a QA step may run to start the app in its batch's copy: the project's copy app command,
 * for a local copy or a pass's. Null with no copy, where the command would run on names every such
 * lane shares, and in a pull-request copy, which starts no app.
 */
export function qaAppCommandFor(
  db: DbReader,
  run: {
    readonly role: StepRole;
    readonly projectId: ProjectId;
    readonly batchId: BatchId | null;
  },
): string | null {
  const { role, batchId } = run;
  if (role !== StepRole.Qa || batchId === null || copyIdForBatch(db, batchId) === null) return null;
  if (passOfBatch(db, batchId) === undefined && getPullRequestCopy(db, batchId) !== null)
    return null;
  return getProject(db, run.projectId).copyAppCommand ?? null;
}
