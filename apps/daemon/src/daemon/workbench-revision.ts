import { createHash } from 'node:crypto';
import {
  ConflictError,
  TaskStatus,
  workbenchProjectInputs,
  type ProjectDto,
  type ProjectId,
} from '@10db/contracts';
import { getProject, schema, type DbReader, type WriteContext } from '@10db/db';
import { and, eq } from 'drizzle-orm';
import type { Git } from '../git';

const STALE_SETUP =
  'This setup is out of date because the project or repository changed. Review the refreshed suggestions and Apply again.';

interface OpenAreaConstraint {
  readonly id: string;
  readonly areas: readonly string[];
}

interface RevisionRefs {
  readonly head: string | null;
  readonly originBase: string | null;
}

/** The one coherent source used by a Workbench proposal and checked again by Apply. */
export interface WorkbenchSetupSource extends RevisionRefs {
  readonly project: ProjectDto;
  readonly open: readonly OpenAreaConstraint[];
  readonly revision: string;
}

function openConstraints(db: DbReader, projectId: ProjectId): OpenAreaConstraint[] {
  return db
    .select({ id: schema.tasks.id, areas: schema.tasks.areas })
    .from(schema.tasks)
    .where(and(eq(schema.tasks.projectId, projectId), eq(schema.tasks.status, TaskStatus.Open)))
    .all()
    .sort((a, b) => a.id.localeCompare(b.id));
}

function inputOf(
  project: ProjectDto,
  open: readonly OpenAreaConstraint[],
  refs: RevisionRefs,
): object {
  return {
    project: workbenchProjectInputs(project),
    open,
    refs,
  };
}

function revisionOf(
  project: ProjectDto,
  open: readonly OpenAreaConstraint[],
  refs: RevisionRefs,
): string {
  return createHash('sha256')
    .update(JSON.stringify(inputOf(project, open, refs)))
    .digest('hex');
}

async function commitAt(git: Git, repoPath: string, revision: string): Promise<string | null> {
  return git.commitAt(repoPath, revision).catch(() => null);
}

/** Reads DB inputs twice around the Git refs, so a proposal never certifies a mixed source. */
export async function readWorkbenchSetupSource(
  db: DbReader,
  git: Git,
  projectId: ProjectId,
): Promise<WorkbenchSetupSource> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const before = getProject(db, projectId);
    const beforeOpen = openConstraints(db, projectId);
    const [head, originBase] = await Promise.all([
      commitAt(git, before.repoPath, 'HEAD'),
      git.remoteTrackingCommit(before.repoPath, before.baseBranch),
    ]);
    const project = getProject(db, projectId);
    const open = openConstraints(db, projectId);
    const [headAfter, originBaseAfter] = await Promise.all([
      commitAt(git, project.repoPath, 'HEAD'),
      git.remoteTrackingCommit(project.repoPath, project.baseBranch),
    ]);
    const refs = { head, originBase };
    const beforeRevision = revisionOf(before, beforeOpen, refs);
    const revision = revisionOf(project, open, refs);
    if (beforeRevision === revision && headAfter === head && originBaseAfter === originBase)
      return { project, open, ...refs, revision };
  }
  throw new ConflictError(STALE_SETUP);
}

/** Checks the proposal and the DB row in the same transaction that writes Apply. */
export function requireWorkbenchRevision(
  ctx: WriteContext,
  projectId: ProjectId,
  source: WorkbenchSetupSource,
  expected: string,
): void {
  const revision = revisionOf(getProject(ctx.tx, projectId), openConstraints(ctx.tx, projectId), {
    head: source.head,
    originBase: source.originBase,
  });
  if (expected !== source.revision || revision !== source.revision)
    throw new ConflictError(STALE_SETUP);
}
