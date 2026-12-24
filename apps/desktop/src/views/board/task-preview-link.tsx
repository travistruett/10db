import {
  AppOpenHow,
  TaskPreviewState,
  type AppAnswer,
  type AppBudgetAsk,
  type BatchDto,
  type TaskDto,
  type TaskId,
  type TaskPreviewOpenDto,
} from '@10db/contracts';
import { Anchor, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import { notifications } from '@mantine/notifications';
import { useRemoteHost } from '../../hosts/remote-host';
import { openPreview, previewAvailable } from '../../desktop/preview';
import { openAppPageLater } from '../../desktop/tauri';
import { useProjects } from '../../daemon/queries';
import { AppBudgetAskView } from '../../shell/app-budget-ask';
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

/** A refusal the builder is asked about on the card: not a failure to report. */
class AskedError extends Error {
  override readonly name = 'AskedError';
}

/** Try It for one task: whether it is offered, how it reads now, and the memory ask a start raised. */
export interface TryIt {
  /** Whether the task holds a page and 10db can run its app. */
  readonly offered: boolean;
  readonly label: string;
  readonly disabled: boolean;
  /** Starts it, or answers the memory ask with the builder's choice. */
  readonly run: (answer?: AppAnswer) => void;
  /** What the daemon asked when the start did not fit the memory budget; null otherwise. */
  readonly ask: AppBudgetAsk | null;
  readonly busy: boolean;
  readonly dismissAsk: () => void;
  /** What starting it costs, said before it starts ("About 1.0 GB · estimate"); null when it runs or can't say. */
  readonly cost: string | null;
  readonly waiting: boolean;
}

/**
 * Try It's state and action: the task's own app, at its work, in the Preview on the task's page (in the browser
 * where there is no Preview). It runs the task's standing copy, or cuts one at its branch. The card's menu and
 * the task drawer both use it.
 */
export function useTryIt(
  task: Pick<TaskDto, 'id' | 'projectId'>,
  batch: Pick<BatchDto, 'passId'> | undefined,
): TryIt {
  const taskId = previewTaskOf(task, batch);
  const preview = useTaskPreview(taskId);
  const open = useOpenTaskPreview();
  const projects = useProjects();
  const host = useRemoteHost();
  const [ask, setAsk] = useState<AppBudgetAsk | null>(null);
  const state = preview.data?.state;
  const page = preview.data?.page;
  const repoPath = projects.data?.find((one) => one.id === task.projectId)?.repoPath ?? null;
  const inPreview = previewAvailable() && page !== undefined && repoPath !== null;
  const act = (answer?: AppAnswer): void => {
    if (taskId === null) return;
    setAsk(null);
    const start = async (): Promise<Extract<TaskPreviewOpenDto, { ok: true }>> => {
      const opened = await open.mutateAsync({
        taskId,
        how: inPreview ? AppOpenHow.Preview : AppOpenHow.Browser,
        ...(answer === undefined ? {} : { answer }),
      });
      if (!opened.ok) {
        // A start that does not fit the memory budget is asked about, not failed.
        if (opened.ask !== null) {
          setAsk(opened.ask);
          throw new AskedError(opened.problem);
        }
        throw new Error(opened.problem);
      }
      return opened;
    };
    const failed = (failure: unknown): void => {
      if (failure instanceof AskedError) return;
      notifications.show({
        color: 'red',
        title: "Couldn't try it",
        message: failure instanceof Error ? failure.message : String(failure),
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
  const expect = preview.data?.expect ?? null;
  // The task's app runs on the host's loopback, which this window's browser can't reach.
  if (host !== null)
    return {
      offered: taskId !== null && state !== undefined && state !== TaskPreviewState.None,
      label: 'Try It',
      disabled: true,
      run: () => undefined,
      ask: null,
      busy: false,
      dismissAsk: () => undefined,
      cost: `This page runs on ${host.name}.`,
      waiting: false,
    };
  return {
    offered: taskId !== null && state !== undefined && state !== TaskPreviewState.None,
    label: open.isPending && !waiting ? 'Trying It…' : waiting ? 'Waiting for memory…' : 'Try It',
    disabled: open.isPending || waiting,
    run: act,
    ask,
    busy: open.isPending,
    dismissAsk: () => {
      setAsk(null);
    },
    cost:
      ask === null && !waiting && state === TaskPreviewState.Stopped && expect !== null
        ? `${expect.sentence}${preview.data?.committedOnly === true ? ' · committed work only' : ''}`
        : null,
    waiting,
  };
}

/** Try It in the task drawer, with what starting it costs under it and the memory ask when a start raises one. */
export function TaskPreviewLink({
  task,
  batch,
  size = 'xs',
}: {
  readonly task: Pick<TaskDto, 'id' | 'projectId'>;
  readonly batch: Pick<BatchDto, 'passId'> | undefined;
  readonly size?: 'xs' | 'sm';
}) {
  const tryIt = useTryIt(task, batch);
  if (!tryIt.offered) return null;
  const { ask, waiting } = tryIt;
  return (
    <Stack gap={2} align="flex-start">
      <Anchor
        component="button"
        type="button"
        size={size}
        underline="hover"
        disabled={tryIt.disabled}
        onClick={() => {
          tryIt.run();
        }}
      >
        {tryIt.label}
      </Anchor>
      {tryIt.cost === null ? null : (
        <Text size="xs" c="dimmed">
          {tryIt.cost}
        </Text>
      )}
      {ask === null ? null : (
        <AppBudgetAskView
          ask={ask}
          busy={tryIt.busy}
          onAnswer={tryIt.run}
          onCancel={tryIt.dismissAsk}
        />
      )}
      {ask === null && waiting ? (
        <Text size="xs" c="dimmed">
          Starts when another copy's app stops or memory frees up.
        </Text>
      ) : null}
    </Stack>
  );
}
