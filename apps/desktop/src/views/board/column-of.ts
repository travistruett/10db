import {
  BoardStatus,
  RunStopState,
  WorkstreamState,
  type TaskDto,
  type WorkstreamSummaryDto,
} from '@10db/contracts';

type StoppedRun = Pick<WorkstreamSummaryDto, 'state' | 'nextAction' | 'waitingOn' | 'stopped'>;

/**
 * Whether a run that is not moving goes on without the builder: it is paused at a usage limit, held on a
 * red base branch, waits on someone asked in Slack, or failed with 10db already working out why.
 */
export function goesOnByItself(run: StoppedRun): boolean {
  switch (run.state) {
    case WorkstreamState.PausedLimit:
      return true;
    case WorkstreamState.WaitingHuman:
      return run.waitingOn !== null || run.nextAction.kind === 'base_red';
    case WorkstreamState.Failed:
      return run.stopped?.state === RunStopState.Working;
    case WorkstreamState.Queued:
    case WorkstreamState.Held:
    case WorkstreamState.Starting:
    case WorkstreamState.Running:
    case WorkstreamState.Verifying:
    case WorkstreamState.Done:
    case WorkstreamState.Cancelled:
      return false;
  }
}

/**
 * The derived column a task shows in. The daemon's Blocked holds every run that is not moving; the Board
 * calls that column Needs you, so one that goes on by itself stays with the work in progress and its card
 * says what it waits for.
 */
export function shownStatus(
  task: Pick<TaskDto, 'boardStatus'>,
  run: StoppedRun | undefined,
): BoardStatus {
  return task.boardStatus === BoardStatus.Blocked && run !== undefined && goesOnByItself(run)
    ? BoardStatus.InProgress
    : task.boardStatus;
}
