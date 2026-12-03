import {
  FindingTriageDto,
  ReportDiscussDto,
  ResearchRunDetailDto,
  ResearchRunDto,
  ResearchRunListDto,
  TaskRadarFindingDto,
  type FindingDecisionBody,
  type FindingNotDoingBody,
  type FindingPrincipleBody,
  type ProjectId,
  type ResearchFindingId,
  type ResearchRunId,
  type StartResearchRunBody,
  type TaskId,
} from '@10db/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { chatKeys } from './chat-queries';
import { DaemonRequestError, readJson } from './client';
import { useDaemon } from './provider';
import { LIST_FRESH_MS } from './queries';

export const radarKeys = {
  all: ['radar'],
  runs: ['radar', 'runs'],
  run: (runId: ResearchRunId | null) => ['radar', 'run', runId] as const,
  taskFinding: (taskId: TaskId | null) => ['radar', 'task-finding', taskId] as const,
} as const;

/** Every run, newest first, with its tally; the home page and the panel read it. */
export function useResearchRuns() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: radarKeys.runs,
    queryFn: async () => readJson(await client.radar.runs.$get(), ResearchRunListDto),
    staleTime: LIST_FRESH_MS,
  });
}

/** One run and its findings; a run that is gone stays gone. */
export function useResearchRun(runId: ResearchRunId | null) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: radarKeys.run(runId),
    retry: (count, error) =>
      !(error instanceof DaemonRequestError && error.status === 404) && count < 3,
    queryFn: async () =>
      runId === null
        ? null
        : readJson(
            await client.radar.runs[':id'].$get({ param: { id: runId } }),
            ResearchRunDetailDto,
          ),
    enabled: runId !== null,
  });
}

/** Check: starts a run. A refusal carries the daemon's words. */
export function useStartResearchRun() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async (body: StartResearchRunBody) =>
      readJson(await client.radar.runs.$post({ json: body }), ResearchRunDto),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: radarKeys.all });
    },
  });
}

/** The finding a task was made from and its report; null for a task that came from elsewhere. */
export function useTaskRadarFinding(taskId: TaskId | null) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: radarKeys.taskFinding(taskId),
    queryFn: async () =>
      taskId === null
        ? null
        : readJson(
            await client.tasks[':taskId']['radar-finding'].$get({ param: { taskId } }),
            TaskRadarFindingDto,
          ),
    enabled: taskId !== null,
  });
}

/** What every triage action leaves stale: the run's findings, the lists' counts, and what it made. */
function useAfterTriage() {
  const queryClient = useQueryClient();
  return {
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: radarKeys.all });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['knowledge'] });
    },
    // A second action on a finding already triaged is a 409: read it again so the page shows its state.
    onError: (error: Error) => {
      if (error instanceof DaemonRequestError && error.status === 409)
        void queryClient.invalidateQueries({ queryKey: radarKeys.all });
    },
  };
}

/** Make a Task: one click, in the project the finding goes to; the server fills the task's words. */
export function useMakeFindingTask() {
  const { client } = useDaemon();
  const after = useAfterTriage();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async (input: { readonly id: ResearchFindingId; readonly projectId: ProjectId }) =>
      readJson(
        await client.radar.findings[':id'].task.$post({
          param: { id: input.id },
          json: { projectId: input.projectId },
        }),
        FindingTriageDto,
      ),
    ...after,
  });
}

/** Not Now: a decision, with the reason the next run reads. */
export function useFindingNotDoing(id: ResearchFindingId) {
  const { client } = useDaemon();
  const after = useAfterTriage();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async (body: FindingNotDoingBody) =>
      readJson(
        await client.radar.findings[':id']['not-doing'].$post({ param: { id }, json: body }),
        FindingTriageDto,
      ),
    ...after,
  });
}

/** Record a Decision the run proposed for the finding. */
export function useFindingDecision(id: ResearchFindingId) {
  const { client } = useDaemon();
  const after = useAfterTriage();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async (body: FindingDecisionBody) =>
      readJson(
        await client.radar.findings[':id'].decision.$post({ param: { id }, json: body }),
        FindingTriageDto,
      ),
    ...after,
  });
}

/** Keep as Principle. */
export function useFindingPrinciple(id: ResearchFindingId) {
  const { client } = useDaemon();
  const after = useAfterTriage();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async (body: FindingPrincipleBody) =>
      readJson(
        await client.radar.findings[':id'].principle.$post({ param: { id }, json: body }),
        FindingTriageDto,
      ),
    ...after,
  });
}

/** Discuss: the finding's discussion chat, in the project named (else the finding's own); it starts no turn. */
export function useDiscussFinding(id: ResearchFindingId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async (projectId: ProjectId | null) =>
      readJson(
        // The route reads an optional body itself, so the typed client has no `json` for it. No
        // `headers` here: the client spreads `init` over its own, which would drop the bearer token.
        await client.radar.findings[':id'].discuss.$post(
          { param: { id } },
          {
            init: {
              body: JSON.stringify(projectId === null ? {} : { projectId }),
            },
          },
        ),
        FindingTriageDto,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: radarKeys.all });
      void queryClient.invalidateQueries({ queryKey: chatKeys.all });
    },
  });
}

/** Discuss Report: the report's discussion chat, in the project named (else the run's first); it starts no turn. */
export function useDiscussReport(id: ResearchRunId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async (projectId: ProjectId | null) =>
      readJson(
        // The route reads an optional body itself, as the finding's does; see `useDiscussFinding`.
        await client.radar.runs[':id'].discuss.$post(
          { param: { id } },
          { init: { body: JSON.stringify(projectId === null ? {} : { projectId }) } },
        ),
        ReportDiscussDto,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: radarKeys.all });
      void queryClient.invalidateQueries({ queryKey: chatKeys.all });
    },
  });
}

/** Names a report; the daemon's run event refreshes the lists. */
export function useRenameRun(id: ResearchRunId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async (name: string) =>
      readJson(
        await client.radar.runs[':id'].$patch({ param: { id }, json: { name } }),
        ResearchRunDto,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: radarKeys.all });
    },
  });
}

/** Archive or Unarchive a one-off check; the daemon's run event refreshes the lists. */
export function useArchiveRun(id: ResearchRunId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async (archived: boolean) => {
      const route = client.radar.runs[':id'][archived ? 'archive' : 'unarchive'];
      return readJson(await route.$post({ param: { id } }), ResearchRunDto);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: radarKeys.all });
    },
  });
}

/** A finding by id, for a link that knows only the finding (a Knowledge record's source). */
export function useRadarFinding(id: ResearchFindingId | null) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: ['radar', 'finding', id] as const,
    queryFn: async () =>
      id === null
        ? null
        : readJson(await client.radar.findings[':id'].$get({ param: { id } }), FindingTriageDto),
    enabled: id !== null,
  });
}

/** Reopen Finding: back to open; the task or decision it made stays where it lives. */
export function useReopenFinding(id: ResearchFindingId) {
  const { client } = useDaemon();
  const after = useAfterTriage();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async () =>
      readJson(
        await client.radar.findings[':id'].reopen.$post({ param: { id } }),
        FindingTriageDto,
      ),
    ...after,
  });
}
