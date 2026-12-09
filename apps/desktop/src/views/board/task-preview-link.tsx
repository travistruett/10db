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
function previewTaskOf(
  task: Pick<TaskDto, 'id'>,
  batch: Pick<BatchDto, 'passId'> | undefined,
): TaskId | null {
  return batch !== undefined && batch.passId == null ? task.id : null;
}

/** A refusal the builder is asked about on the card: not a failure to report. */
class AskedError extends Error {
  override readonly name = 'AskedError';
}

/** Whether the task's card has a Try It to leave room for: it holds a page and 10db can run its app. */
export function useHasPreview(
  task: Pick<TaskDto, 'id'>,
  batch: Pick<BatchDto, 'passId'> | undefined,
): boolean {
  const preview = useTaskPreview(previewTaskOf(task, batch));
  return preview.data !== undefined && preview.data.state !== TaskPreviewState.None;
}

/**
 * Try It on a task's card and drawer: the task's own app, at its work, in the Preview on the task's page
 * (in the browser where there is no Preview). It runs the task's standing copy, or cuts one at its branch.
 * The line under it says what that costs before the builder starts it.
 */
export function TaskPreviewLink({
  task,
  batch,
  size = 'xs',
}: {
  readonly task: Pick<TaskDto, 'id' | 'projectId'>;
  readonly batch: Pick<BatchDto, 'passId'> | undefined;
  readonly size?: 'xs' | 'sm';
}) {
  const taskId = previewTaskOf(task, batch);
  const preview = useTaskPreview(taskId);
  const open = useOpenTaskPreview();
  const projects = useProjects();
  const [ask, setAsk] = useState<AppBudgetAsk | null>(null);
  const state = preview.data?.state;
  if (taskId === null || state === undefined || state === TaskPreviewState.None) return null;
  const page = preview.data?.page ?? null;
  const repoPath = projects.data?.find((one) => one.id === task.projectId)?.repoPath ?? null;
  const inPreview = previewAvailable() && page !== null && repoPath !== null;
  const act = (answer?: AppAnswer): void => {
    setAsk(null);
    const start = async (): Promise<Extract<TaskPreviewOpenDto, { ok: true }>> => {
      const opened = await open.mutateAsync({
        taskId,
        how: inPreview ? AppOpenHow.Preview : AppOpenHow.Browser,
        ...(answer === undefined ? {} : { answer }),
      });
      if (!opened.ok) {
        // A start that does not fit the memory budget is asked about here, not failed.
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
  return (
    <Stack gap={2} align="flex-start">
      <Anchor
        component="button"
        type="button"
        size={size}
        underline="hover"
        disabled={open.isPending || waiting}
        onClick={() => {
          act();
        }}
      >
        {open.isPending && !waiting ? 'Trying It…' : waiting ? 'Waiting for memory…' : 'Try It'}
      </Anchor>
      {ask === null && !waiting && state === TaskPreviewState.Stopped && expect !== null ? (
        <Text size="xs" c="dimmed">
          {expect.sentence}
          {preview.data?.committedOnly === true ? ' · committed work only' : ''}
        </Text>
      ) : null}
      {ask === null ? null : (
        <AppBudgetAskView
          ask={ask}
          busy={open.isPending}
          onAnswer={act}
          onCancel={() => {
            setAsk(null);
          }}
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
