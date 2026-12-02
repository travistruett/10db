import { AreaOverlapsDto, type ProjectDto } from '@10db/contracts';
import { useQuery } from '@tanstack/react-query';
import { readJson } from './client';
import { useDaemon } from './provider';

/**
 * Which earlier area owns the files each of the project's areas also matches. The daemon reads the
 * repository's tracked files when asked and stores nothing; the key holds the areas, so an edit reads again.
 */
export function useAreaOverlaps(project: Pick<ProjectDto, 'id' | 'areas'>) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: ['area-overlaps', project.id, project.areas.map((a) => [a.name, a.globs])],
    queryFn: async ({ signal }) =>
      readJson(
        await client.projects[':projectId']['area-overlaps'].$get(
          { param: { projectId: project.id } },
          { init: { signal } },
        ),
        AreaOverlapsDto,
      ),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
}
