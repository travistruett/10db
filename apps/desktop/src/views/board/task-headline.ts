import {
  BatchState,
  BoardStatus,
  blockingFindings,
  DependencyHold,
  PullRequestState,
  RequiredChecksState,
  TaskStatus,
  WorkstreamFailure,
  WorkstreamState,
  type BatchDto,
  type StepFinding,
} from '@10db/contracts';
import type { MantineColor } from '@mantine/core';
import type { RunWithSteps } from '../../daemon/run-steps';
import { clockTime, dayWords, withinADay } from '../../shell/relative';
import { autoStartLine } from './auto-started';
import { CardLineKind, cardLine, firstHold, WAITING_FOR, type CardLineInput } from './card-line';
import { ciLine, passFailure } from './ci-line';
import { goesOnByItself } from './column-of';
import { doneBySentence, MAYBE_DONE_LINE, maybeDoneBy, maybeDoneReason } from './merged-elsewhere';
import { canRetryRun, failureLine, pullRequestState, taskNotices } from './task-state';

/** What the top of a task's drawer says: where it stands in a few words, then one plain sentence. */
export interface TaskHeadline {
  readonly kind: CardLineKind;
  readonly color: MantineColor;
  readonly head: string;
  readonly text: string | null;
}

const NOTHING_TO_DO = 'Nothing for you to do.';

/** "It merges when they pass" becomes a sentence of its own: a capital first and a full stop last. */
function sentence(text: string): string {
  const trimmed = text.trim();
  if (trimmed === '') return trimmed;
  const whole = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(whole) ? whole : `${whole}.`;
}

/** The problems the failed step's review left open, for a run a review stopped. */
export function openProblems(run: RunWithSteps | undefined): readonly StepFinding[] {
  if (run?.state !== WorkstreamState.Failed) return [];
  if (run.failureKind !== WorkstreamFailure.RejectedAtLimit) return [];
  const result = run.steps[run.stepIndex]?.result;
  return result ? blockingFindings(result) : [];
}

/** Why a stopped task is stopped and what moves it; the why is left out where the headline just said it. */
function blockedSentence(input: CardLineInput, said?: string): string | null {
  const { blocked } = input.task;
  if (!blocked) return null;
  const until = blocked.until === undefined ? '' : `, at ${clockTime(blocked.until)}`;
  const next = sentence(`${blocked.next}${until}`);
  return blocked.why === said ? next : `${sentence(blocked.why)} ${next}`;
}

/** Why Auto-start passes over the task, without the words the headline has already said; a wait says itself. */
function skippedSentence({ autoStart, task }: CardLineInput): string | null {
  if ((task.unmetDependencies ?? []).length > 0) return null;
  const line = autoStartLine(autoStart, task);
  return line === null ? null : sentence(line.replace(/^Auto-start skips it: /, ''));
}

/** What became of the task this one waits on, when waiting alone will not bring it. */
function holdSentence({ task, names }: CardLineInput): string | null {
  const first = firstHold(task.unmetDependencies ?? []);
  if (first === undefined) return null;
  const name = names.get(first.taskId) ?? first.title;
  switch (first.hold) {
    case DependencyHold.Unfinished:
    case DependencyHold.Unlanded:
      return null;
    case DependencyHold.Failed:
      return `“${name}” failed. This one starts once that is done.`;
    case DependencyHold.Cancelled:
      return `“${name}” was cancelled, so nothing will finish it.`;
    case DependencyHold.Unmerged:
      return `“${name}” finished, but its pull request was never merged.`;
  }
}

/** The sentence under a run's headline: what it needs from the builder, or that it needs nothing. */
function runSentence(input: CardLineInput, run: RunWithSteps): string | null {
  const { task, batch, batches } = input;
  const shipped = batch?.state === BatchState.Shipped && Boolean(batch.prUrl);
  switch (run.state) {
    case WorkstreamState.Queued:
      if (batch?.passId != null) return 'It runs when you write to it there.';
      return (
        holdSentence(input) ??
        (run.wait !== null && run.wait.kind in WAITING_FOR
          ? sentence(`It waits ${run.wait.line}`)
          : run.wait?.endless === true
            ? null
            : 'It starts by itself when its turn comes.')
      );
    case WorkstreamState.Starting:
    case WorkstreamState.Running:
    case WorkstreamState.Verifying:
      return NOTHING_TO_DO;
    case WorkstreamState.PausedLimit:
      // The headline has the time of day; a pause longer than a day has only its date there.
      return run.pausedUntil === null || withinADay(run.pausedUntil)
        ? `It goes on by itself. ${NOTHING_TO_DO}`
        : `It goes on by itself at ${clockTime(run.pausedUntil)}. ${NOTHING_TO_DO}`;
    case WorkstreamState.Held:
    case WorkstreamState.WaitingHuman:
      return goesOnByItself(run)
        ? `It goes on by itself. ${NOTHING_TO_DO}`
        : blockedSentence(input);
    case WorkstreamState.Failed:
      return shipped
        ? sentence(pullRequestState(batch, batches)?.line ?? '')
        : failureLine(run, canRetryRun(task, run, batch));
    case WorkstreamState.Done:
      return shipped ? sentence(pullRequestState(batch, batches)?.line ?? '') : null;
    case WorkstreamState.Cancelled:
      return null;
  }
}

/**
 * When a merged pull request landed and whether its checks had passed. 10db goes on reading one for a little while
 * after its merge, so the last read names the day and never the minute.
 */
function landedSentence(batch: BatchDto, batches: readonly BatchDto[]): string | null {
  if (batch.pr === null) return null;
  const day = dayWords(batch.pr.checkedAt);
  const root = batches.find((candidate) => candidate.id === batch.ciFixOf) ?? batch;
  return root.prRequired?.state === RequiredChecksState.Passing
    ? `Its checks passed and it landed ${day}.`
    : `It landed ${day}.`;
}

/** What an unstarted or finished task says when its card has no line: its column already did. */
function restingHeadline(input: CardLineInput): TaskHeadline {
  const { task, batch, batches } = input;
  const calm = (head: string): TaskHeadline => ({
    kind: CardLineKind.Waits,
    color: 'gray',
    head,
    text: null,
  });
  if (task.status === TaskStatus.Done && task.doneByPr !== undefined)
    return {
      kind: CardLineKind.Passed,
      color: 'green',
      head: 'Finished',
      text: doneBySentence(task.doneByPr),
    };
  if (task.status === TaskStatus.Done || task.boardStatus === BoardStatus.Done)
    return batch?.pr?.state === PullRequestState.Merged
      ? {
          kind: CardLineKind.Passed,
          color: 'green',
          head: `Merged into ${batch.baseBranch}`,
          text: landedSentence(batch, batches),
        }
      : { kind: CardLineKind.Passed, color: 'green', head: 'Finished', text: null };
  if (task.boardColumnId !== null) return calm('Parked');
  if (task.boardStatus === BoardStatus.Ready) return calm('Ready to start');
  return calm('Not started');
}

/**
 * The top of a task's drawer: the words its card shows, so opening a card never changes the story, with the
 * sentence the card has no room for.
 */
export function taskHeadline(input: CardLineInput): TaskHeadline {
  const { task, run, batch, batches } = input;
  const line = cardLine(input);
  if (line === null) return restingHeadline(input);
  const maybe = maybeDoneBy(task, run);
  if (maybe !== null && line.text === MAYBE_DONE_LINE)
    return {
      kind: line.kind,
      color: line.color,
      head: line.text,
      text: `${maybeDoneReason(maybe)}. If it didn't, press Start.`,
    };
  // A warning that took the line explains itself: its own first paragraph, whole in Activity.
  const warning = taskNotices(run, batch).find((notice) => notice.line === line.text);
  const passStopped = passFailure(batch, batches)?.text === line.text;
  const said =
    warning !== undefined
      ? (warning.body.split('\n\n')[0] ?? null)
      : passStopped
        ? sentence(ciLine(batch, batches)?.line ?? '')
        : run === undefined
          ? (blockedSentence(input, line.text) ?? holdSentence(input) ?? skippedSentence(input))
          : runSentence(input, run);
  return { kind: line.kind, color: line.color, head: line.text, text: said === '' ? null : said };
}
