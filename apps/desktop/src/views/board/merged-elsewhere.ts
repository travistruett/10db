import { TaskStatus, type MaybeDoneBy, type TaskDto } from '@10db/contracts';
import type { RunWithSteps } from '../../daemon/run-steps';
import { pullRequestIdentity } from './ci-line';

/** What a card says of a task whose work a merged pull request appears to have done. */
export const MAYBE_DONE_LINE = 'May already be done';

/**
 * The merged pull request that appears to have done an open task. A run means the task was started all the
 * same, so there is nothing to say then.
 */
export function maybeDoneBy(task: TaskDto, run: RunWithSteps | undefined): MaybeDoneBy | null {
  return task.status === TaskStatus.Open && run === undefined && task.workstreamId === null
    ? (task.maybeDoneBy ?? null)
    : null;
}

/** Why 10db leaves the task alone, with no full stop, as the other reasons are said. */
export function maybeDoneReason(pr: MaybeDoneBy): string {
  return `${pullRequestIdentity(pr.url)}, “${pr.title}”, merged and seems to have done this already, so 10db won't start it by itself`;
}

export function doneBySentence(url: string): string {
  return `${pullRequestIdentity(url)} did it, and has merged.`;
}
