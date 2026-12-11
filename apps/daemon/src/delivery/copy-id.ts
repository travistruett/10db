import {
  copyStartCommand,
  StepRole,
  type BatchId,
  type CopyId,
  type ProjectId,
} from '@10db/contracts';
import { ZodError } from 'zod';
import { batchCopyId, getProject, type DbReader } from '@10db/db';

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
 * The command a QA step may run to start the app in its batch's copy: the project's app start command
 * when copies run their own app, for a local copy, a pull-request copy or a pass's. Null with no copy,
 * where the command would run on names every such lane shares, and null where the app runtime was asked for
 * the step's app (`runtimeHolds`, whether it was held or not), so the step starts nothing.
 */
export function qaAppCommandFor(
  db: DbReader,
  run: {
    readonly role: StepRole;
    readonly projectId: ProjectId;
    readonly batchId: BatchId | null;
    readonly runtimeHolds: boolean;
  },
): string | null {
  const { role, batchId } = run;
  if (
    run.runtimeHolds ||
    role !== StepRole.Qa ||
    batchId === null ||
    copyIdForBatch(db, batchId) === null
  )
    return null;
  return copyStartCommand(getProject(db, run.projectId));
}
