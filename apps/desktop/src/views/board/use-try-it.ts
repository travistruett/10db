import {
  AppOpenHow,
  TaskPreviewState,
  type AppAnswer,
  type AppBudgetAsk,
  type BatchDto,
  type TaskDto,
  type TaskId,
  type TaskPreviewDto,
  type TaskPreviewOpenDto,
} from '@10db/contracts';
import { useEffect, useRef, useState } from 'react';
import { notifications } from '@mantine/notifications';
import { useRemoteHost } from '../../hosts/remote-host';
import { openPreview, previewAvailable } from '../../desktop/preview';
import { openAppPageLater } from '../../desktop/tauri';
import { useProjects } from '../../daemon/queries';
import { useOpenTaskPreview, useTaskPreview } from '../../daemon/task-preview-queries';
import { tryItTasks } from './try-it-tasks';

/**
 * The task whose app Try It may show: one in a batch and in no pass. A pass's page has its pass's app; the
 * daemon says when the task holds no page or has no work to run.
 */
export function previewTaskOf(
  task: Pick<TaskDto, 'id'>,
  batch: Pick<BatchDto, 'passId'> | undefined,
): TaskId | null {
  return batch !== undefined && batch.passId == null ? task.id : null;
}

/** An answer that is no failure to report: the builder was asked something, or stopped the start themselves. */
class QuietError extends Error {
  override readonly name = 'QuietError';
}

const wordsOf = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/** Try It for one task: whether it is offered, how it reads now, and the memory ask a start raised. */
export interface TryIt {
  /** Whether the task holds a page and 10db can run its app. */
  readonly offered: boolean;
  /** Where the task's app stands, as the daemon last said; null before it has, or for a task with none. */
  readonly preview: TaskPreviewDto | null;
  readonly label: string;
  readonly disabled: boolean;
  /** Starts it, or answers the memory ask with the builder's choice. */
  readonly run: (answer?: AppAnswer) => void;
  /** What the daemon asked when the start did not fit the memory budget; null otherwise. */
  readonly ask: AppBudgetAsk | null;
  /** This window asked for the app, which is not up yet. */
  readonly busy: boolean;
  readonly dismissAsk: () => void;
  /** What starting it costs, said before it starts ("About 1.0 GB · estimate"); null when it runs or can't say. */
  readonly cost: string | null;
  /** Why this window's last press came to nothing; null where a notification said it. */
  readonly problem: string | null;
  /** The Mac the app would run on when that is not the one this window is on. */
  readonly elsewhere: string | null;
  /** Whether it opens in 10db's own window, where the builder can mark up what they see. */
  readonly inWindow: boolean;
}

/**
 * Try It's state and action: the task's own app, at its work, in the Preview on the task's page (in the browser
 * where there is no Preview). It runs the task's standing copy, or cuts one at its branch. The card's menu and
 * the task drawer both use it. `shows` says the caller draws `problem` itself; once it has gone, a notification
 * says it, since a start can outlast the drawer it was pressed in.
 */
export function useTryIt(
  task: Pick<TaskDto, 'id' | 'projectId'>,
  batch: Pick<BatchDto, 'passId'> | undefined,
  { shows = false }: { readonly shows?: boolean } = {},
): TryIt {
  const taskId = previewTaskOf(task, batch);
  const open = useOpenTaskPreview();
  const preview = useTaskPreview(taskId, open.isPending);
  const projects = useProjects();
  const host = useRemoteHost();
  const [ask, setAsk] = useState<AppBudgetAsk | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const state = preview.data?.state;
  const page = preview.data?.page;
  const repoPath = projects.data?.find((one) => one.id === task.projectId)?.repoPath ?? null;
  const inPreview = previewAvailable() && page !== undefined && repoPath !== null;
  const act = (answer?: AppAnswer): void => {
    if (taskId === null) return;
    setAsk(null);
    setProblem(null);
    const start = async (): Promise<Extract<TaskPreviewOpenDto, { ok: true }>> => {
      const opened = await open.mutateAsync({
        taskId,
        how: inPreview ? AppOpenHow.Preview : AppOpenHow.Browser,
        ...(answer === undefined ? {} : { answer }),
      });
      if (!opened.ok) {
        // A start that does not fit the memory budget is asked about, not failed.
        if (opened.ask !== null) setAsk(opened.ask);
        if (opened.ask !== null || opened.cancelled === true) throw new QuietError(opened.problem);
        throw new Error(opened.problem);
      }
      return opened;
    };
    const failed = (failure: unknown): void => {
      if (failure instanceof QuietError) return;
      if (shows && mounted.current) setProblem(wordsOf(failure));
      else
        notifications.show({
          color: 'red',
          title: "Couldn't try it",
          message: wordsOf(failure),
        });
    };
    if (!inPreview) {
      openAppPageLater(async () => (await start()).url).catch(failed);
      return;
    }
    void (async () => {
      const { url, copyId, signedOutBecause } = await start();
      tryItTasks.add(taskId);
      await openPreview({
        projectId: task.projectId,
        appUrl: new URL(url).origin,
        route: page.route,
        taskId,
        pageLabel: page.label,
        repoPath,
        copyId,
      });
      if (signedOutBecause !== null)
        notifications.show({
          color: 'yellow',
          title: 'Opened signed out',
          message: signedOutBecause,
        });
    })().catch(failed);
  };
  const waiting = state === TaskPreviewState.Waiting;
  const starting = open.isPending || state === TaskPreviewState.Starting;
  const expect = preview.data?.expect ?? null;
  const base = {
    offered: taskId !== null && state !== undefined && state !== TaskPreviewState.None,
    preview: preview.data ?? null,
  };
  // The task's app runs on the host's loopback, which this window's browser can't reach.
  if (host !== null)
    return {
      ...base,
      label: 'Try It',
      disabled: true,
      run: () => undefined,
      ask: null,
      busy: false,
      dismissAsk: () => undefined,
      cost: `This page runs on ${host.name}.`,
      problem: null,
      elsewhere: host.name,
      inWindow: false,
    };
  return {
    ...base,
    label: waiting ? 'Waiting for memory…' : starting ? 'Starting…' : 'Try It',
    disabled: starting || waiting,
    run: act,
    ask,
    busy: open.isPending,
    dismissAsk: () => {
      setAsk(null);
    },
    cost:
      ask === null && state === TaskPreviewState.Stopped && !starting && expect !== null
        ? `${expect.sentence}${preview.data?.committedOnly === true ? ' · committed work only' : ''}`
        : null,
    problem,
    elsewhere: null,
    inWindow: inPreview,
  };
}
