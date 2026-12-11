import { BatchDto, ShipTogetherDto, type TaskId } from '@10db/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { readJson } from './client';
import { useDaemon } from './provider';

/**
 * The task whose pull request the judge put this one in, or null. Asked only of a task that has a run.
 * Under `['tasks']`, so a task, run or batch event reads it again.
 */
export function useShipTogether(taskId: TaskId, started: boolean) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: ['tasks', 'ship-together', taskId],
    queryFn: async () =>
      readJson(
        await client.tasks[':taskId']['ship-together'].$get({ param: { taskId } }),
        ShipTogetherDto.nullable(),
      ),
    enabled: started,
  });
}

/** Takes the task out of the shared pull request; it starts again in one of its own. */
export function useSplitPullRequest(taskId: TaskId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      readJson(
        await client.tasks[':taskId']['split-pull-request'].$post({ param: { taskId } }),
        z.array(BatchDto),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['tasks'] }),
  });
}
