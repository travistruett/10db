import { FrictionLogDto, type ProjectId } from '@10db/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { readJson } from './client';
import { useDaemon } from './provider';

const frictionLogKey = (projectId: ProjectId) => ['friction', 'log', projectId] as const;

/** Whether 10db logs the project's friction. */
export function useFrictionLog(projectId: ProjectId) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: frictionLogKey(projectId),
    queryFn: async () =>
      readJson(
        await client.projects[':projectId']['friction-log'].$get({ param: { projectId } }),
        FrictionLogDto,
      ),
  });
}

export function useSetFrictionLog(projectId: ProjectId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (on: boolean) =>
      readJson(
        await client.projects[':projectId']['friction-log'].$put({
          param: { projectId },
          json: { on },
        }),
        FrictionLogDto,
      ),
    onSuccess: (setting) => {
      queryClient.setQueryData(frictionLogKey(projectId), setting);
    },
  });
}
