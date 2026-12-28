import { GoalStatus, type GoalDigestDto, andList, counted } from '@10db/contracts';

/** What the builder can do about a goal now: one button, or nothing while the goal moves on its own. */
export const NextAction = {
  Start: 'start',
  Answer: 'answer',
  Retry: 'retry',
  Merge: 'merge',
} as const;
export type NextAction = (typeof NextAction)[keyof typeof NextAction];

export interface NextStep {
  /** One sentence on what moves it, read beside its status, which it does not repeat. */
  readonly line: string;
  /** The same in a few words, for the list's column. */
  readonly short: string;
  readonly action: NextAction | null;
}

/** How many of a goal's tasks can start, and what the rest wait on. `ready` is at least 1. */
function readiness(ready: number, total: number): string {
  if (total === 1) return 'Its one task is ready.';
  if (ready === total) return `All ${String(total)} tasks are ready.`;
  const rest = total - ready;
  return `${String(ready)} of ${String(total)} tasks ${ready === 1 ? 'is' : 'are'} ready; the other ${String(rest)} ${rest === 1 ? 'waits' : 'wait'} on ${ready === 1 ? 'it' : 'them'}.`;
}

/**
 * The goal's next step in words, from its status and how many of its tasks are ready to start: a draft
 * says how to begin, a waiting goal names who it waits on, and a moving one says what runs.
 */
export function nextStep(digest: GoalDigestDto, ready: number): NextStep {
  const { total } = digest.progress;
  const cards = digest.waitingOn.recent.length + digest.waitingOn.earlier.length;
  switch (digest.status) {
    case GoalStatus.Failed:
      return {
        line: 'What stopped has to be retried, started over or closed before the rest can finish.',
        short: 'A task failed',
        action: 'retry',
      };
    case GoalStatus.WaitingOnYou:
      return {
        line: `${counted(cards, 'question')} for you hold${cards === 1 ? 's' : ''} this goal.`,
        short: `${counted(cards, 'question')} for you`,
        action: 'answer',
      };
    case GoalStatus.WaitingOnSomeone: {
      const names = [...new Set(digest.waitingOnSomeone.flatMap((c) => c.names))];
      return {
        line: 'It goes on once they answer.',
        short: `${andList(names)} to answer`,
        action: null,
      };
    }
    case GoalStatus.Paused:
      return {
        line: 'Nothing of it runs until you resume it.',
        short: 'Paused',
        action: null,
      };
    case GoalStatus.Running: {
      const now = digest.workingNow[0];
      // A started task may be between steps, or held by a usage limit for hours: its own row says which.
      const line =
        now === undefined
          ? 'No step is running right now. Each task says what it waits for.'
          : `Working on “${now.taskTitle}”, step ${String(now.stepNumber)} of ${String(now.stepCount)}.`;
      const short =
        now === undefined
          ? 'No step running'
          : `${counted(digest.workingNow.length, 'task')} running`;
      return ready > 0
        ? {
            line: `${line} ${counted(ready, 'more task')} could start.`,
            short: `${short}, ${String(ready)} ready`,
            action: 'start',
          }
        : { line, short, action: null };
    }
    case GoalStatus.Queued:
      return {
        line: 'Started, and waiting for a free lane.',
        short: 'Waiting for a lane',
        action: null,
      };
    case GoalStatus.Shipping:
      return {
        line: `Every task is done. ${counted(digest.openPullRequests, 'pull request')} to merge.`,
        short: `${counted(digest.openPullRequests, 'pull request')} to merge`,
        action: 'merge',
      };
    case GoalStatus.Idle:
      return ready > 0
        ? {
            line: `Nothing runs. ${counted(ready, 'task')} ready to start.`,
            short: `${String(ready)} ready to start`,
            action: 'start',
          }
        : { line: 'Nothing runs, and no task is ready.', short: 'Nothing ready', action: null };
    case GoalStatus.NotStarted:
      return ready === 0
        ? {
            line:
              total === 1
                ? 'Nothing has run yet, and its one task is not ready.'
                : `Nothing has run yet, and none of its ${counted(total, 'task')} is ready.`,
            short: 'Nothing ready',
            action: null,
          }
        : {
            line: `Nothing has run yet. ${readiness(ready, total)}`,
            short: `${String(ready)} of ${String(total)} ready to start`,
            action: 'start',
          };
    case GoalStatus.Done:
      return {
        line: 'Every task has merged.',
        short: 'Every task merged',
        action: null,
      };
  }
}
