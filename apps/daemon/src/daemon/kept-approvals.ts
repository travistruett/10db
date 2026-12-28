import { Answerer, type ProjectId } from '@10db/contracts';
import { listProjects, type DbReader, type WriteContext } from '@10db/db';
import { refuseYours } from '../api';
import { endedApprovals, type ApprovalSettings } from '../routing';
import { playbookInputs } from '../team';

/**
 * What decides plan approval in each scope a change reaches. A kind, and a global row, reach every project that
 * sets none of its own, an archived one included.
 */
export const approvalSettings = (db: DbReader, projectId: ProjectId | null): ApprovalSettings[] =>
  (projectId === null ? [null, ...listProjects(db).map((p) => p.id)] : [projectId]).map((scope) =>
    playbookInputs(db, scope),
  );

/** Refuses an agent a change after which a plan the builder approves would build without them. */
export function refuseEndedApprovals(
  by: Answerer,
  before: readonly ApprovalSettings[],
  after: readonly ApprovalSettings[],
): void {
  const ended = before.flatMap((settings, i) => {
    const now = after[i];
    return now === undefined ? [] : endedApprovals(settings, now);
  });
  refuseYours(
    by,
    [...new Set(ended)].map((rigor) => `the approval of ${rigor} plans`),
  );
}

/** Runs a change of the playbook or the kinds in its write, which rolls back when it is refused. */
export function keepingApprovals<T>(
  ctx: WriteContext,
  projectId: ProjectId | null,
  by: Answerer,
  change: () => T,
): T {
  if (by === Answerer.Builder) return change();
  const before = approvalSettings(ctx.tx, projectId);
  const changed = change();
  refuseEndedApprovals(by, before, approvalSettings(ctx.tx, projectId));
  return changed;
}
