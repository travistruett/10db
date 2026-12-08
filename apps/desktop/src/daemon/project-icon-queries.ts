import { ProjectDto, type ProjectIcon, type ProjectId } from '@10db/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { readJson } from './client';
import { dataUrlOf } from './data-url';
import { useDaemon } from './provider';
import { queryKeys } from './queries';

/**
 * The project's icon as a data URL, or nothing while it has none. Keyed by the icon's hash, so a new
 * icon is read once and an unchanged one never again. It is read through the daemon client, so a paired
 * phone's read carries its token.
 */
export function useProjectIcon(projectId: ProjectId | undefined, icon: ProjectIcon | null) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: ['project-icon', projectId, icon?.sha256] as const,
    queryFn: async (): Promise<string> => {
      if (projectId === undefined) throw new Error('No project');
      const res: Response = await client.projects[':projectId'].icon.$get({
        param: { projectId },
      });
      if (!res.ok) throw new Error(`The daemon answered HTTP ${String(res.status)}`);
      return dataUrlOf(await res.blob());
    },
    enabled: projectId !== undefined && icon !== null,
    staleTime: Infinity,
  });
}

/** Upload Icon: the daemon's refusal (kind, size, not an image) comes back as its words. */
export function useSetProjectIcon(projectId: ProjectId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (file: File): Promise<ProjectDto> =>
      readJson(
        await client.projects[':projectId'].icon.$put(
          { param: { projectId } },
          {
            headers: { 'content-type': file.type === '' ? 'application/octet-stream' : file.type },
            init: { body: file },
          },
        ),
        ProjectDto,
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.projects }),
  });
}

/** Remove: the tile shows the initials again. */
export function useRemoveProjectIcon(projectId: ProjectId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (): Promise<ProjectDto> =>
      readJson(
        await client.projects[':projectId'].icon.$delete({ param: { projectId } }),
        ProjectDto,
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.projects }),
  });
}
