import {
  TaskPreviewDto,
  TaskPreviewOpenDto,
  TaskPreviewState,
  type AppAnswer,
  type AppOpenHow,
  type TaskId,
} from '@10db/contracts';
import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { readJson } from './client';
import { useDaemon } from './provider';

export const taskPreviewKeys = {
  all: ['task-preview'],
  of: (id: TaskId) => ['task-preview', id] as const,
} as const;

/** How often a copy's app is asked again whether it answers; the daemon says nothing when it stops. */
const PREVIEW_POLL_MS = 15_000;
/** How often a task with no preview, or one not running, is asked again: its copy may still be being cut. */
const NO_PREVIEW_POLL_MS = 60_000;

/**
 * Where a task's own app stands. Pass `null` for a task that stands in no batch: nothing is
 * asked of the daemon, and no preview is offered.
 */
export function useTaskPreview(taskId: TaskId | null) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: taskId === null ? [...taskPreviewKeys.all, 'none'] : taskPreviewKeys.of(taskId),
    refetchInterval: (query) =>
      query.state.data?.state === TaskPreviewState.None ||
      query.state.data?.state === TaskPreviewState.Stopped
        ? NO_PREVIEW_POLL_MS
        : PREVIEW_POLL_MS,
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
