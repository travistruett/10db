import {
  isTerminal,
  TaskStatus,
  type BatchDto,
  type TaskDto,
  type WorkstreamSummaryDto,
} from '@10db/contracts';
import { useState, type ReactNode } from 'react';
import type { RunWithSteps } from '../../daemon/run-steps';
import {
  useCloseTask,
  useHoldTask,
  useRemoveTask,
  useReopenTask,
  useRetryWorkstream,
  useRunNext,
  useStartTask,
  useStartTaskOver,
} from '../../daemon/queries';
import { closeNote, finishNote } from './batch/close-note';
import { MarkDoneModal } from './mark-done-modal';
import { maybeDoneBy } from './merged-elsewhere';
import { runNextNote } from './queue-place';
import { ReleaseDependentsModal, useWaitingOn } from './release-dependents-modal';
import { canRunNext } from './run-next';
import { canCancelRun } from './task-cancel';
import { canStart } from './task-card-menu';
import { heldOnCard, holdOption, isHeld } from './task-hold';
import { holdsSavedWorkOnly, isSpent } from './task-spent';
import {
  canCloseRun,
  canReopen,
  canRetryRun,
  canStartOver,
  pullRequestClosed,
  shippedAnywayAndClosed,
} from './task-state';

/** One thing the builder can do about a task, drawn as a button in its Brief or a line of its menu. */
export interface TaskAction {
  readonly key: string;
  readonly label: string;
  readonly run: () => void;
  /** Said under it: what it does that its name doesn't say. */
  readonly note?: string;
  readonly pending?: boolean;
  /** Why it is off; it is drawn all the same, so the builder learns what to do first. */
  readonly refusal?: string | null;
  /** It throws work away or stops it. */
  readonly danger?: boolean;
  /** The task moves on without it, so it is never the filled button. */
  readonly quiet?: boolean;
}

export interface TaskActions {
  /** What moves the task on from where it stands, the likeliest first. */
  readonly now: readonly TaskAction[];
  readonly more: readonly TaskAction[];
  /** The retry takes a note for its next session. */
  readonly retryNote: { readonly value: string; readonly onChange: (note: string) => void } | null;
  /** Retries with these words for the next session, whatever its note holds; null where a retry isn't offered. */
  readonly retryWith: ((note: string) => void) | null;
  /** What the last action answered: a refusal, or when a task put first will run. */
  readonly answer: { readonly text: string; readonly failed: boolean } | null;
  /** The confirm one of the actions asks first. */
  readonly dialog: ReactNode;
}

/**
 * Everything the builder can do about a task from its drawer, by the same rules the daemon holds each to, split
 * into what moves it on now and the rest. Closing or removing a task that others wait on asks first.
 */
export function useTaskActions({
  task,
  run,
  batch,
  closeFinishes,
  parkedDependency,
  onStart,
  onCancelRun,
  onClosed,
}: {
  readonly task: TaskDto;
  readonly run: RunWithSteps | undefined;
  readonly batch: BatchDto | undefined;
  /** A pass left the task with a cancelled run: Close marks it Done. */
  readonly closeFinishes: boolean;
  /** An unfinished dependency that is parked, so a start would wait for ever. */
  readonly parkedDependency: string | null;
  readonly onStart: (() => void) | undefined;
  readonly onCancelRun: (run: WorkstreamSummaryDto) => void;
  readonly onClosed: () => void;
}): TaskActions {
  const taskId = task.id;
  const retry = useRetryWorkstream();
  const close = useCloseTask();
  const runNext = useRunNext();
  const hold = useHoldTask();
  const start = useStartTask();
  const startOver = useStartTaskOver();
  const remove = useRemoveTask();
  const reopen = useReopenTask();
  const waiting = useWaitingOn(task);
  const [note, setNote] = useState('');
  const [releasing, setReleasing] = useState<'Close' | 'Remove' | null>(null);
  const [markingDone, setMarkingDone] = useState(false);

  const all = [retry, close, runNext, hold, start, startOver, remove, reopen];
  /** Each action clears what the last one answered, so only the latest is on screen. */
  const doing = (act: () => void) => () => {
    for (const mutation of all) mutation.reset();
    act();
  };

  const inPass = batch?.passId != null;
  const savedOnly = holdsSavedWorkOnly(task, run);
  const held = isHeld(run);
  const retryable = run !== undefined && canRetryRun(task, run, batch);
  // Its pull request closed without merging: a finished task is reopened, one shipped anyway is started again.
  const closedUnmerged =
    (task.status === TaskStatus.Done && task.doneByPr === undefined && pullRequestClosed(batch)) ||
    (task.status === TaskStatus.Open && shippedAnywayAndClosed(run, batch));
  const closable =
    closeFinishes || closedUnmerged || (run !== undefined && canCloseRun(run, batch));
  // A held run has its own Start, which queues the run it has; this one starts the task afresh.
  const startable =
    !held &&
    !closeFinishes &&
    canStart(task, run?.state, shippedAnywayAndClosed(run, batch), heldOnCard(run));

  const now: TaskAction[] = [];
  const more: TaskAction[] = [];

  if (task.status === TaskStatus.Open && !inPass && task.passId == null)
    (maybeDoneBy(task, run) === null ? more : now).push({
      key: 'mark-done',
      label: 'Mark Done',
      note: 'For work that merged in another pull request.',
      run: doing(() => {
        setMarkingDone(true);
      }),
    });
  if (retryable)
    now.push({
      key: 'retry',
      label: 'Retry',
      pending: retry.isPending,
      run: doing(() => {
        const text = note.trim();
        retry.mutate(text === '' ? { id: run.id } : { id: run.id, note: text }, {
          // The note was that attempt's: a later failure starts with none.
          onSuccess: () => {
            setNote('');
          },
        });
      }),
    });
  if (held)
    now.push({
      key: 'start-held',
      label: 'Start',
      pending: start.isPending,
      run: doing(() => {
        start.mutate(taskId);
      }),
    });
  if (canReopen(task, batch))
    // One another pull request did waits on nobody; opening it again only takes back a wrong mark.
    (closedUnmerged ? now : more).push({
      key: 'reopen',
      label: 'Reopen Task',
      note: 'Puts the task back in Ready to run again.',
      pending: reopen.isPending,
      run: doing(() => {
        reopen.mutate(taskId, { onSuccess: onClosed });
      }),
    });
  if (onStart !== undefined && startable)
    now.push({
      key: 'start',
      label: closedUnmerged ? 'Start Again' : 'Start',
      refusal: parkedDependency === null ? null : `Waits on ${parkedDependency}, which is parked.`,
      run: doing(onStart),
    });
  if (run !== undefined && canRunNext(task, run.state, batch))
    now.push({
      key: 'run-next',
      label: 'Run Next',
      quiet: true,
      pending: runNext.isPending,
      run: doing(() => {
        runNext.mutate(taskId);
      }),
    });

  if (run !== undefined && canStartOver(task, run, batch))
    more.push({
      key: 'start-over',
      label: 'Start Over',
      note: "From the base branch, in a new batch. This attempt's branch is kept.",
      pending: startOver.isPending,
      run: doing(() => {
        startOver.mutate(taskId);
      }),
    });
  const holdable = inPass ? null : holdOption(task, run);
  // One that is running is stopped with Cancel Run, which stands in the same menu, so Hold is only offered
  // where it works.
  if (holdable?.kind === 'hold')
    more.push({
      key: 'hold',
      label: 'Hold',
      note: 'Takes it out of the line. It keeps its worktree.',
      pending: hold.isPending,
      run: doing(() => {
        hold.mutate(taskId);
      }),
    });
  if (closable) {
    const action: TaskAction = {
      key: 'close',
      label: 'Close Task',
      note: closeFinishes ? finishNote(task) : closeNote(batch),
      pending: close.isPending,
      run: doing(() => {
        // A Close that finishes the task holds nothing up, so no link is released.
        if (!closeFinishes && waiting.length > 0) setReleasing('Close');
        else close.mutate(taskId, { onSuccess: onClosed });
      }),
    };
    // Where nothing else moves the task on, closing it is the thing to do now.
    (now.length === 0 || closeFinishes || closedUnmerged ? now : more).push(action);
  }
  if (!inPass && run !== undefined && canCancelRun(task, run))
    more.push({
      key: 'cancel',
      label: 'Cancel Run',
      danger: true,
      run: doing(() => {
        onCancelRun(run);
      }),
    });
  if (held || isSpent(task, run) || savedOnly)
    more.push({
      key: 'remove',
      label: 'Remove',
      note: 'Deletes the task with its worktree and branch.',
      danger: true,
      pending: remove.isPending,
      run: doing(() => {
        if (waiting.length > 0 || savedOnly) setReleasing('Remove');
        else remove.mutate(taskId, { onSuccess: onClosed });
      }),
    });

  const failed = all.find((mutation) => mutation.error !== null)?.error ?? null;
  const placed = runNext.data ? runNextNote(null, runNext.data.waitingOn) : null;
  return {
    now,
    more,
    retryNote: retryable ? { value: note, onChange: setNote } : null,
    retryWith: retryable
      ? (words) => {
          doing(() => {
            retry.mutate({ id: run.id, note: words });
          })();
        }
      : null,
    answer:
      failed !== null
        ? { text: failed.message, failed: true }
        : placed === null
          ? null
          : { text: placed, failed: false },
    dialog: markingDone ? (
      <MarkDoneModal
        task={task}
        running={run !== undefined && !isTerminal(run.state)}
        onClose={() => {
          setMarkingDone(false);
        }}
      />
    ) : (
      <ReleaseDependentsModal
        verb={releasing ?? 'Close'}
        savedWork={releasing === 'Remove' && savedOnly}
        waiting={releasing ? waiting : null}
        pending={close.isPending || remove.isPending}
        onClose={() => {
          setReleasing(null);
        }}
        onConfirm={() => {
          const input = {
            taskId,
            ...(waiting.length > 0 ? { releaseDependents: true as const } : {}),
            ...(releasing === 'Remove' && savedOnly ? { discardSavedWork: true as const } : {}),
          };
          const done = {
            onSuccess: onClosed,
            onSettled: () => {
              setReleasing(null);
            },
          };
          if (releasing === 'Remove') remove.mutate(input, done);
          else close.mutate(input, done);
        }}
      />
    ),
  };
}
