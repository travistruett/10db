import { useQueryClient } from '@tanstack/react-query';
import type { ProjectId } from '@10db/contracts';
import { evalMarkersQuery } from './evals-queries';
import { goalsQueryOptions } from './goal-queries';
import { useDaemon } from './provider';
import {
  LIST_FRESH_MS,
  boardColumnsQuery,
  projectBatchesQuery,
  projectTasksQuery,
  workstreamListQuery,
} from './queries';

/** A failed prefetch is not an error: the Board's own read tries again and shows the failure. */
function ignore(): undefined {
  return undefined;
}

/**
 * Starts the reads the Board shows (the project's tasks, columns, runs, batches, goals and eval markers) so they are in
 * the cache before the Board mounts. It finds them there and draws its cards once, instead of a skeleton
 * and then the cards a second time as the later reads arrive.
 */
export function usePrefetchBoard(): (projectId: ProjectId) => void {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return (projectId) => {
    queryClient.query(projectTasksQuery(client, projectId)).catch(ignore);
    queryClient.query(boardColumnsQuery(client, projectId)).catch(ignore);
    queryClient.query(workstreamListQuery(client, false)).catch(ignore);
    queryClient.query(projectBatchesQuery(client, projectId)).catch(ignore);
    queryClient.query(evalMarkersQuery(client, projectId)).catch(ignore);
    queryClient
      .query({ ...goalsQueryOptions(client, projectId), staleTime: LIST_FRESH_MS })
      .catch(ignore);
  };
}
