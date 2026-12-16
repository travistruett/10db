import { LEFT_OUT_NOTICE_KEY, WorkstreamState } from '@10db/contracts';

/**
 * Whether a task's latest run failed and its batch shipped without its work. A failed run of a
 * shipped batch whose notice is not the left-out notice shipped anyway: its commits are in the pull
 * request, so that request judges the task. A run that is not failed carries no verdict from an old
 * notice, since a retry keeps the notice until the run ends again.
 */
export function leftOutOfPullRequest(run: {
  readonly state: WorkstreamState;
  readonly noticeKey: string | null;
}): boolean {
  return run.state === WorkstreamState.Failed && run.noticeKey === LEFT_OUT_NOTICE_KEY;
}
