import { ProjectAppDto, TaskPreviewOpenDto, type AppAnswer, type ProjectId } from '@10db/contracts';
import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { readJson } from './client';
import { useDaemon } from './provider';

export const projectAppKeys = {
  all: ['project-app'],
  of: (id: ProjectId) => ['project-app', id] as const,
} as const;

/** How often the scratch app is asked again whether it runs. */
const POLL_MS = 15_000;

/** Where the project's scratch app (Preview the App) stands, and what starting it costs. */
export function useProjectApp(projectId: ProjectId | null) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: projectId === null ? [...projectAppKeys.all, 'none'] : projectAppKeys.of(projectId),
    refetchInterval: POLL_MS,
    queryFn:
      projectId === null
        ? skipToken
        : async () =>
            readJson(
              await client.projects[':projectId'].app.$get({ param: { projectId } }),
              ProjectAppDto,
            ),
  });
}

/** Runs the project's scratch app and signs the Preview in; the answer says where it is. */
export function useOpenProjectApp() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ projectId, answer }: { projectId: ProjectId; answer?: AppAnswer }) =>
      readJson(
        // The route reads an optional body itself, so the typed client has no `json` for it.
        await client.projects[':projectId'].app.$post(
          { param: { projectId } },
          { init: { body: JSON.stringify(answer === undefined ? {} : { answer }) } },
        ),
        TaskPreviewOpenDto,
      ),
    onSettled: () => queryClient.invalidateQueries({ queryKey: projectAppKeys.all }),
  });
}
