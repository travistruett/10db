import { OpenCheckDto, type TaskId } from '@10db/contracts';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { readJson } from './client';
import { useDaemon } from './provider';

/**
 * The checks the task's merged change left open; none until it is out. Asked only of a task that has a run.
 * Under `['tasks']`, so a task, run or evidence event reads it again.
 */
export function useOpenChecks(taskId: TaskId, started: boolean) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: ['tasks', 'open-checks', taskId],
    queryFn: async () =>
      readJson(
        await client.tasks[':taskId']['open-checks'].$get({ param: { taskId } }),
        z.array(OpenCheckDto),
      ),
    enabled: started,
  });
}
