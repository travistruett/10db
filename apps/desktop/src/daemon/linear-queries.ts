import {
  LinearLinkResult,
  LinearReadCheckDto,
  LinearReadsDto,
  TaskDto,
  TaskLinearDto,
  type LinearReadsInput,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { readJson } from './client';
import { useDaemon } from './provider';

export const linearPostKeys = {
  all: ['linear-posts'],
  of: (taskId: TaskId) => ['linear-posts', taskId] as const,
} as const;

/** The task lists of every project: a link changes whether a card shows as unlinked. */
const TASK_LISTS = ['tasks'] as const;

export const linearReadKeys = {
  all: ['linear-reads'] as const,
  of: (projectId: ProjectId) => ['linear-reads', projectId] as const,
};

/** Saved Linear read metadata. Reading it never touches the Keychain or Linear. */
export function useLinearReads(projectId: ProjectId) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: linearReadKeys.of(projectId),
    queryFn: async () =>
      readJson(
        await client.projects[':projectId'].integrations.linear.reads.$get({
          param: { projectId },
        }),
        LinearReadsDto,
      ),
  });
}

/**
 * Credential edits bypass TanStack's mutation cache, so a key is held only by the input field and this request.
 * A check result is returned only while this project's cached revision is still the one it checked.
 */
export function useLinearReadActions(projectId: ProjectId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return {
    save: async (input: LinearReadsInput): Promise<LinearReadsDto> => {
      const saved = await readJson(
        await client.projects[':projectId'].integrations.linear.reads.$put({
          param: { projectId },
          json: input,
        }),
        LinearReadsDto,
      );
      // Another builder window may have advanced the revision while this response was in flight.
      queryClient.setQueryData<LinearReadsDto>(linearReadKeys.of(projectId), (current) =>
        current !== undefined && current.revision > saved.revision ? current : saved,
      );
      return saved;
    },
    check: async (revision: number): Promise<LinearReadCheckDto | null> => {
      const checked = await readJson(
        await client.projects[':projectId'].integrations.linear.reads.check.$post({
          param: { projectId },
        }),
        LinearReadCheckDto,
      );
      const current = queryClient.getQueryData<LinearReadsDto>(linearReadKeys.of(projectId));
      if (checked.revision === revision && current?.revision === revision) return checked;
      void queryClient.invalidateQueries({ queryKey: linearReadKeys.of(projectId) });
      return null;
    },
  };
}

/** One live check of the project's key, run each time it is shown; null when the key changed under it. */
export function useLinkedIssuesCheck(projectId: ProjectId, revision: number) {
  const { check } = useLinearReadActions(projectId);
  return useQuery({
    queryKey: ['linear-read-check', projectId, revision],
    queryFn: () => check(revision),
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });
}

/** A task's Linear issue and the updates it owes or has made there, newest first. */
export function useTaskLinearPosts(taskId: TaskId) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: linearPostKeys.of(taskId),
    queryFn: async () =>
      readJson(
        await client.tasks[':taskId']['linear-posts'].$get({ param: { taskId } }),
        TaskLinearDto,
      ),
  });
}

/**
 * Links a task to a Linear issue: the one the builder names (a key or a url), or, with null, the one 10db's
 * read of the team's open issues finds. Resolves with the link, or why there is none; it waits for that read.
 */
export function useLinkTaskToLinear(taskId: TaskId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (issue: string | null) =>
      readJson(
        await client.tasks[':taskId']['linear-link'].$post({ param: { taskId }, json: { issue } }),
        LinearLinkResult,
      ),
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: linearPostKeys.of(taskId) }),
        queryClient.invalidateQueries({ queryKey: TASK_LISTS }),
      ]);
    },
  });
}

/** Takes a task's own Linear link off; 10db does not look for its issue again. */
export function useUnlinkTaskFromLinear(taskId: TaskId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      readJson(
        await client.tasks[':taskId']['linear-link'].$delete({ param: { taskId } }),
        TaskDto,
      ),
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: linearPostKeys.of(taskId) }),
        queryClient.invalidateQueries({ queryKey: TASK_LISTS }),
      ]);
    },
  });
}
