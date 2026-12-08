import { LinearLinkResult, TaskDto, TaskLinearDto, type TaskId } from '@10db/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { readJson } from './client';
import { useDaemon } from './provider';

export const linearPostKeys = {
  all: ['linear-posts'],
  of: (taskId: TaskId) => ['linear-posts', taskId] as const,
} as const;

/** The task lists of every project: a link changes whether a card shows as unlinked. */
const TASK_LISTS = ['tasks'] as const;

/** A task's Linear issue and the updates it owes or has made there, newest first. */
export function useTaskLinearPosts(taskId: TaskId) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: linearPostKeys.of(taskId),
    queryFn: async () =>
      readJson(
        await client.tasks[':taskId']['linear-posts'].$get({ param: { taskId } }),
        TaskLinearDto,
      ),
  });
}

/**
 * Links a task to a Linear issue: the one the builder names (a key or a url), or, with null, the one 10db's
 * read of the team's open issues finds. Resolves with the link, or why there is none; it waits for that read.
 */
export function useLinkTaskToLinear(taskId: TaskId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (issue: string | null) =>
      readJson(
        await client.tasks[':taskId']['linear-link'].$post({ param: { taskId }, json: { issue } }),
        LinearLinkResult,
      ),
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: linearPostKeys.of(taskId) }),
        queryClient.invalidateQueries({ queryKey: TASK_LISTS }),
      ]);
    },
  });
}

/** Takes a task's own Linear link off; 10db does not look for its issue again. */
export function useUnlinkTaskFromLinear(taskId: TaskId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      readJson(
        await client.tasks[':taskId']['linear-link'].$delete({ param: { taskId } }),
        TaskDto,
      ),
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: linearPostKeys.of(taskId) }),
        queryClient.invalidateQueries({ queryKey: TASK_LISTS }),
      ]);
    },
  });
}
