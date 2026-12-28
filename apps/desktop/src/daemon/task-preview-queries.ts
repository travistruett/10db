import {
  TaskPreviewDto,
  TaskPreviewOpenDto,
  TaskPreviewState,
  type AppAnswer,
  type AppOpenHow,
  type TaskId,
} from '@10db/contracts';
import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { readJson, refuse } from './client';
import { useDaemon } from './provider';

export const taskPreviewKeys = {
  all: ['task-preview'],
  of: (id: TaskId) => ['task-preview', id] as const,
} as const;

/** How often a copy's app is asked again whether it answers; the daemon says nothing when it stops. */
const PREVIEW_POLL_MS = 15_000;
/** How often a task with no preview, or one not running, is asked again: its copy may still be being cut. */
const NO_PREVIEW_POLL_MS = 60_000;
/** How often one on its way up is asked how far it is. */
const STARTING_POLL_MS = 1_500;

function pollOf(state: TaskPreviewState | undefined): number {
  switch (state) {
    case TaskPreviewState.None:
    case TaskPreviewState.Stopped:
      return NO_PREVIEW_POLL_MS;
    case TaskPreviewState.Starting:
      return STARTING_POLL_MS;
    case TaskPreviewState.Running:
    case TaskPreviewState.Waiting:
    case undefined:
      return PREVIEW_POLL_MS;
  }
}

/**
 * Where a task's own app stands. Pass `null` for a task that stands in no batch: nothing is
 * asked of the daemon, and no preview is offered. `opening` says this window has just asked for it.
 */
export function useTaskPreview(taskId: TaskId | null, opening = false) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: taskId === null ? [...taskPreviewKeys.all, 'none'] : taskPreviewKeys.of(taskId),
    refetchInterval: (query) => (opening ? STARTING_POLL_MS : pollOf(query.state.data?.state)),
    queryFn:
      taskId === null
        ? skipToken
        : async () =>
            readJson(
              await client.tasks[':taskId'].preview.$get({ param: { taskId } }),
              TaskPreviewDto,
            ),
  });
}

/** Starts the task's copy app when it is not running and answers the address to open. */
export function useOpenTaskPreview() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      taskId,
      answer,
      how,
    }: {
      taskId: TaskId;
      answer?: AppAnswer;
      how?: AppOpenHow;
    }) =>
      readJson(
        // The route reads an optional body itself, so the typed client has no `json` for it.
        await client.tasks[':taskId'].preview.$post(
          { param: { taskId } },
          {
            init: {
              body: JSON.stringify({
                ...(answer === undefined ? {} : { answer }),
                ...(how === undefined ? {} : { how }),
              }),
            },
          },
        ),
        TaskPreviewOpenDto,
      ),
    onSettled: () => queryClient.invalidateQueries({ queryKey: taskPreviewKeys.all }),
  });
}

/** Stops the task's app, or a start of it under way; a refusal arrives in words. */
export function useStopTaskPreview() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (taskId: TaskId) =>
      readJson(
        await client.tasks[':taskId'].preview.$delete({ param: { taskId } }),
        TaskPreviewDto,
      ),
    onSuccess: (preview, taskId) => {
      queryClient.setQueryData(taskPreviewKeys.of(taskId), preview);
    },
  });
}

/** Open in Editor: the daemon opens the copy the task's work stands in, in the builder's editor. */
export function useOpenTaskInEditor() {
  const { client } = useDaemon();
  return useMutation({
    mutationFn: async (taskId: TaskId) => {
      const res = await client.tasks[':taskId']['open-in-editor'].$post({ param: { taskId } });
      // The type knows only the 204; the daemon's refusals arrive too.
      const status: number = res.status;
      if (status !== 204) refuse(status, await res.json().catch(() => null));
    },
  });
}
