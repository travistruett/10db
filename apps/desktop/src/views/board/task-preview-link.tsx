import {
  TaskPreviewState,
  type AppAnswer,
  type AppBudgetAsk,
  type BatchDto,
  type TaskDto,
  type TaskId,
} from '@10db/contracts';
import { Anchor, Stack, Text } from '@mantine/core';
import { useState } from 'react';
import { notifications } from '@mantine/notifications';
import { openAppPageLater } from '../../desktop/tauri';
import { AppBudgetAskView } from '../../shell/app-budget-ask';
import { useOpenTaskPreview, useTaskPreview } from '../../daemon/task-preview-queries';

/**
 * The task whose own copy app may be shown: one whose batch is a separate copy. Every other task (Your
 * Folder, a pass's page) asks the daemon nothing and shows no preview; the daemon says when a copy that
 * has landed or is going no longer has an app.
 */
function previewTaskOf(
  task: Pick<TaskDto, 'id'>,
  batch: Pick<BatchDto, 'worktreePath' | 'passId'> | undefined,
): TaskId | null {
  return batch !== undefined && batch.worktreePath !== null && batch.passId == null
    ? task.id
    : null;
}

/** A refusal the builder is asked about on the card: not a failure to report. */
class AskedError extends Error {
  override readonly name = 'AskedError';
}

/** Whether the task's card has a preview link to leave room for: its copy stands and 10db can show its app. */
export function useHasPreview(
  task: Pick<TaskDto, 'id'>,
  batch: Pick<BatchDto, 'worktreePath' | 'passId'> | undefined,
): boolean {
  const preview = useTaskPreview(previewTaskOf(task, batch));
  return preview.data !== undefined && preview.data.state !== TaskPreviewState.None;
}

const LABELS = {
  [TaskPreviewState.Running]: 'Open Preview',
  [TaskPreviewState.Stopped]: 'Start Preview',
  [TaskPreviewState.Waiting]: 'Waiting for memory…',
} as const;

/**
 * Open Preview on a copy task's card and drawer: the task's own app in the builder's browser, signed in
 * when the project's copy has a dev login. Where the copy's app is not running and the project can start
 * it, it says Start Preview and starts it first. Nothing for a task with no copy app to show.
 */
export function TaskPreviewLink({
  task,
  batch,
  size = 'xs',
}: {
  readonly task: Pick<TaskDto, 'id'>;
  readonly batch: Pick<BatchDto, 'worktreePath' | 'passId'> | undefined;
  readonly size?: 'xs' | 'sm';
}) {
  const taskId = previewTaskOf(task, batch);
  const preview = useTaskPreview(taskId);
  const open = useOpenTaskPreview();
  const [ask, setAsk] = useState<AppBudgetAsk | null>(null);
  const state = preview.data?.state;
  if (taskId === null || state === undefined || state === TaskPreviewState.None) return null;
  const act = (answer?: AppAnswer): void => {
    setAsk(null);
    openAppPageLater(async () => {
      const opened = await open.mutateAsync({
        taskId,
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
      return opened.url;
    }).catch((failure: unknown) => {
      if (failure instanceof AskedError) return;
      notifications.show({
        color: 'red',
        title: "Couldn't open the preview",
        message: failure instanceof Error ? failure.message : String(failure),
      });
    });
  };
  const waiting = state === TaskPreviewState.Waiting;
  return (
    <Stack gap={4} align="flex-start">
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
        {open.isPending && !waiting ? 'Opening Preview…' : LABELS[state]}
      </Anchor>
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
