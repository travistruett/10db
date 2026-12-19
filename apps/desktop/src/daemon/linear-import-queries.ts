import {
  LinearImportResult,
  LinearImportUndoResult,
  LinearIssuesDto,
  type LinearImportRequest,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { readJson } from './client';
import { useDaemon } from './provider';

/** How long a read of the list is kept: reopening the form within it shows the same rows with no new read. */
export const LINEAR_ISSUES_STALE_MS = 60_000;

const issuesKey = (projectId: ProjectId) => ['linear-issues', projectId] as const;

/** The open issues the project's key sees; read again by Refresh or after the minute is up. */
export function useLinearIssues(projectId: ProjectId, enabled: boolean) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: issuesKey(projectId),
    enabled,
    staleTime: LINEAR_ISSUES_STALE_MS,
    gcTime: LINEAR_ISSUES_STALE_MS * 5,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async () =>
      readJson(
        await client.projects[':projectId'].linear.issues.$get({ param: { projectId } }),
        LinearIssuesDto,
      ),
  });
}

/** Imports the chosen issues as tasks, all or none. */
export function useImportLinearIssues(projectId: ProjectId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (request: LinearImportRequest) =>
      readJson(
        await client.projects[':projectId'].linear.issues.import.$post({
          param: { projectId },
          json: request,
        }),
        LinearImportResult,
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['tasks', projectId] });
      await queryClient.invalidateQueries({ queryKey: issuesKey(projectId) });
    },
  });
}

/** Removes the tasks of an import that never started. */
export function useUndoLinearImport(projectId: ProjectId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (taskIds: readonly TaskId[]) =>
      readJson(
        await client.projects[':projectId'].linear.issues.import.undo.$post({
          param: { projectId },
          json: { taskIds: [...taskIds] },
        }),
        LinearImportUndoResult,
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['tasks', projectId] });
      await queryClient.invalidateQueries({ queryKey: issuesKey(projectId) });
    },
  });
}
