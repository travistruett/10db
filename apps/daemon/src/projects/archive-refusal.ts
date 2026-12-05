import {
  ACTIVE_STATES,
  BatchState,
  ConflictError,
  ReviewLinkState,
  type ProjectId,
} from '@10db/contracts';
import {
  chatsWithLiveSession,
  findOpenPass,
  getProject,
  listActiveProjects,
  listUnendedReviewLinks,
  listUnfinishedBatches,
  listWatchedPullRequests,
  listWorkstreams,
  type DbReader,
} from '@10db/db';
import { projectSlack } from '../stakeholders';

/**
 * A failed batch does not hold an archive back: in an archived project it is never finished on its
 * own, not even when its branch is checked out again (`listBatchesFailedOffBranch`).
 */
const RUNNING_BATCH_STATES: readonly BatchState[] = [
  BatchState.Cutting,
  BatchState.Open,
  BatchState.Shipping,
];

const plural = (n: number, one: string, many: string): string =>
  `${String(n)} ${n === 1 ? one : many}`;

/** What is still running in the project, as phrases for the refusal; empty when it is idle. */
function runningInProject(db: DbReader, projectId: ProjectId): string[] {
  const running: string[] = [];
  const workstreams = listWorkstreams(db, { projectId, states: ACTIVE_STATES }).length;
  if (workstreams > 0) running.push(plural(workstreams, 'task in progress', 'tasks in progress'));
  if (findOpenPass(db, projectId) !== undefined) running.push('an open pass');
  const batches = listUnfinishedBatches(db, projectId).filter((b) =>
    RUNNING_BATCH_STATES.includes(b.state),
  ).length;
  if (batches > 0) running.push(plural(batches, 'batch being shipped', 'batches being shipped'));
  const prs = listWatchedPullRequests(db).filter((b) => b.projectId === projectId).length;
  if (prs > 0) running.push(plural(prs, 'pull request still open', 'pull requests still open'));
  const chats = chatsWithLiveSession(db, projectId).length;
  if (chats > 0)
    running.push(plural(chats, 'chat with a live session', 'chats with a live session'));
  const links = listUnendedReviewLinks(db).filter(
    (link) => link.projectId === projectId && link.state !== ReviewLinkState.Failed,
  ).length;
  if (links > 0)
    running.push(links === 1 ? 'a live review link' : `${String(links)} live review links`);
  const out = projectSlack(db, projectId).out;
  if (out > 0) running.push(plural(out, 'Slack question out', 'Slack questions out'));
  return running;
}

/** Archiving stops 10db's activity in the project, so it refuses while anything still runs. */
export function refuseArchiveWhileRunning(db: DbReader, projectId: ProjectId): void {
  const project = getProject(db, projectId);
  // Archiving the last active project would leave the app on first run with no way to restore it.
  if (!project.archivedAt && listActiveProjects(db).every((p) => p.id === projectId))
    throw new ConflictError(
      `${project.name} is your only project. Add another before archiving it.`,
    );
  const running = runningInProject(db, projectId);
  if (running.length === 0) return;
  throw new ConflictError(
    `${project.name} can't be archived while it has ${running.join(', ')}. Stop that work first.`,
  );
}

/** New work in an archived project is refused: the builder restores it first. */
export function refuseArchived(db: DbReader, projectId: ProjectId): void {
  const project = getProject(db, projectId);
  if (project.archivedAt)
    throw new ConflictError(`${project.name} is archived. Restore it from Settings › Overview.`);
}
