import {
  ChangesScope,
  ConflictError,
  type WorkstreamChangesDto,
  type WorkstreamId,
} from '@10db/contracts';
import {
  getProject,
  getTask,
  getWorkstreamRow,
  listHolds,
  listPassTurns,
  listSharedChanges,
  passHoldingTask,
  type DbReader,
} from '@10db/db';
import { diffOfRanges, MAX_CHANGES_DIFF_BYTES } from '../delivery';
import { GitError, type Git } from '../git';
import { pageMatcher } from './kept-work';
import { sharedKeptIn } from './turn-holds';
import { comparedWith } from './turns';

// A page's changes as one diff, over every turn that ended or only the latest one.

/**
 * What a page of a pass shows for `scope`: only its own turns' work, as `taskTurns` lists it. Each kept
 * commit is the branch tip of its time with the page laid over it, so another page's sign-off lies between
 * two of them: only the page's files are read from them, and each shared file from the turn's own hold
 * that kept it. `all` runs from where the pass began to the latest kept commit, leaving out a shared change
 * since dropped; `last` is the latest turn that ended, which shows nothing when it kept nothing. A turn
 * still working is not shown. Null for a task no pass holds, whose work is the same either way. Reads only.
 */
export async function passTurnChanges(
  deps: { readonly db: DbReader; readonly git: Git },
  id: WorkstreamId,
  scope: ChangesScope,
): Promise<WorkstreamChangesDto | null> {
  const { db, git } = deps;
  const task = getTask(db, getWorkstreamRow(db, id).taskId);
  const pass = passHoldingTask(db, task);
  if (pass === undefined) return null;
  const ended = listPassTurns(db, pass.id).filter((t) => t.taskId === task.id && t.ending !== null);
  const latest = ended.at(-1);
  if (latest === undefined)
    throw new ConflictError('No turn of this page has ended yet, so there is nothing to show');
  const project = getProject(db, task.projectId);
  const all = scope === ChangesScope.All;
  const from = all ? pass.startSha : comparedWith(ended, latest);
  const to = all ? (ended.findLast((t) => t.keptSha !== null)?.keptSha ?? null) : latest.keptSha;
  const page = from === null || to === null || from === to ? null : { base: from, head: to };
  const holds = listHolds(db, pass.id);
  const changes = listSharedChanges(db, pass.id);
  const shared = (all ? ended : [latest])
    .flatMap((turn) => sharedKeptIn(turn, holds, changes))
    .filter(({ change }) => !all || change.droppedBy === null)
    .map(({ hold, change }) => ({
      base: `${hold.recordSha}^`,
      head: change.sha,
      only: change.paths,
    }));
  const head = page?.head ?? latest.keptSha ?? latest.keptBaseSha ?? pass.startSha;
  try {
    const ranges =
      page === null
        ? shared
        : [
            {
              ...page,
              only: (await git.filesChangedBetween(project.repoPath, page.base, page.head)).filter(
                pageMatcher(db, project, task, pass.id),
              ),
            },
            ...shared,
          ];
    const read = await diffOfRanges(git, project.repoPath, ranges, MAX_CHANGES_DIFF_BYTES);
    return {
      baseHead: page?.base ?? head,
      head,
      commits: [],
      diff: read.diff,
      truncated: read.truncated,
      files: [...read.files],
    };
  } catch (error) {
    if (error instanceof GitError)
      throw new ConflictError(`Workstream ${id}'s changes cannot be read: ${error.message}`);
    throw error;
  }
}
