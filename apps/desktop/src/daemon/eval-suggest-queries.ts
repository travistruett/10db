import {
  EvalSuggestResult,
  EvalSuggestStatusDto,
  type EvalSuggestRequest,
  type ProjectId,
} from '@10db/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { readJson } from './client';
import { useDaemon } from './provider';

/** Whether the project has a model the New Eval wizard can ask, read once when the wizard opens. */
export function useEvalSuggestStatus(projectId: ProjectId) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: ['evals', projectId, 'suggest-status'] as const,
    queryFn: async () =>
      readJson(
        await client.projects[':projectId']['eval-suggest'].$get({ param: { projectId } }),
        EvalSuggestStatusDto,
      ),
    staleTime: 60_000,
  });
}

/** One question to the project's model: a tighter sentence, more examples, or a way to check. */
export function useEvalSuggest(projectId: ProjectId) {
  const { client } = useDaemon();
  return useMutation({
    mutationFn: async (input: EvalSuggestRequest) =>
      readJson(
        await client.projects[':projectId'].evals.suggest.$post({
          param: { projectId },
          json: input,
        }),
        EvalSuggestResult,
      ),
  });
}

/**
 * The evals the project is missing, asked of its model the first time `wanted` is true and kept for the session:
 * reading them again is a model call, so only `refetch` asks again. `static` is what holds that: every event socket
 * that opens invalidates every query, which reads an `Infinity` one again.
 */
export function useEvalProposals(projectId: ProjectId, wanted: boolean) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: ['eval-proposals', projectId] as const,
    queryFn: async () =>
      readJson(
        await client.projects[':projectId'].evals.suggest.$post({
          param: { projectId },
          json: { kind: 'evals' },
        }),
        EvalSuggestResult,
      ),
    enabled: wanted,
    staleTime: 'static',
    gcTime: Infinity,
    retry: false,
  });
}
