import { ProjectBranchesDto, type ProjectId } from '@10db/contracts';
import { useQuery } from '@tanstack/react-query';
import { readJson } from './client';
import { useDaemon } from './provider';

/** The project's branches for its base branch picker, origin's first; read again each time Settings shows it. */
export function useProjectBranches(projectId: ProjectId) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: ['projects', projectId, 'branches'],
    queryFn: async () =>
      readJson(
        await client.projects[':projectId'].branches.$get({ param: { projectId } }),
        ProjectBranchesDto,
      ),
    staleTime: 0,
  });
}
