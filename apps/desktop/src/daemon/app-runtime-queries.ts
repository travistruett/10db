import { AppResourcesDto, type AppTarget } from '@10db/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { readJson } from './client';
import { useDaemon } from './provider';
import { projectAppKeys } from './project-app-queries';
import { taskPreviewKeys } from './task-preview-queries';

const appRuntimeKey = ['app-runtime'] as const;

/** How often the running apps are read again while a list of them is shown. */
const POLL_MS = 10_000;

/** What the running copy apps use against the budget (`GET /app-runtime`). */
export function useRunningApps() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: appRuntimeKey,
    refetchInterval: POLL_MS,
    queryFn: async () => readJson(await client['app-runtime'].$get(), AppResourcesDto),
  });
}

/** Stops one running app; a refusal arrives in words. */
export function useStopApp() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (target: AppTarget) =>
      readJson(await client['app-runtime'].stop.$post({ json: { target } }), AppResourcesDto),
    onSuccess: (resources) => {
      queryClient.setQueryData(appRuntimeKey, resources);
      void queryClient.invalidateQueries({ queryKey: taskPreviewKeys.all });
      void queryClient.invalidateQueries({ queryKey: projectAppKeys.all });
    },
  });
}
