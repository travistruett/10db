import {
  ExportResultDto,
  MissingRepoDto,
  ProjectDto,
  RestoreResultDto,
  type ProjectId,
  type RestoreInput,
} from '@10db/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { readJson } from './client';
import { useDaemon } from './provider';
import { queryKeys } from './queries';

/** Under the projects' key, so a project's events and writes read it again. */
const missingReposKey = [...queryKeys.projects, 'missing-repos'] as const;

export function useExportData() {
  const { client } = useDaemon();
  return useMutation({
    mutationFn: async (dir: string) =>
      readJson(await client.settings.export.$post({ json: { dir } }), ExportResultDto),
  });
}

export function useRestoreData() {
  const { client } = useDaemon();
  return useMutation({
    mutationFn: async (input: RestoreInput) =>
      readJson(await client.settings.restore.$post({ json: input }), RestoreResultDto),
  });
}

/** The projects whose repository is not where 10db has it. */
export function useMissingRepos() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: missingReposKey,
    queryFn: async () =>
      readJson(await client.settings['missing-repos'].$get(), z.array(MissingRepoDto)),
  });
}

export function useSetRepoPath(projectId: ProjectId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (repoPath: string) =>
      readJson(
        await client.projects[':projectId']['repo-path'].$put({
          param: { projectId },
          json: { repoPath },
        }),
        ProjectDto,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.projects });
    },
  });
}
