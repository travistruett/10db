import {
  InterviewDto,
  InterviewsDto,
  type InterviewCreate,
  type InterviewId,
  type InterviewReply,
  type InterviewSave,
  type ProjectId,
} from '@10db/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { readJson } from './client';
import { useDaemon } from './provider';

/** `interview` events invalidate by the first element. */
export const interviewKeys = {
  all: ['interviews'],
  project: (projectId: ProjectId) => ['interviews', projectId] as const,
} as const;

/** What a model is doing is held in the daemon's memory and has no event, so it is asked for while there is any. */
const WORKING_MS = 2_000;

export function useInterviews(projectId: ProjectId) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: interviewKeys.project(projectId),
    queryFn: async () =>
      readJson(
        await client.projects[':projectId'].interviews.$get({ param: { projectId } }),
        InterviewsDto,
      ),
    refetchInterval: ({ state: { data } }) =>
      data !== undefined && (data.finding || data.interviews.some((i) => i.busy !== null))
        ? WORKING_MS
        : false,
  });
}

export function useFindInterviews(projectId: ProjectId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      readJson(
        await client.projects[':projectId'].interviews.find.$post({ param: { projectId } }),
        InterviewsDto,
      ),
    onSuccess: (found) => {
      queryClient.setQueryData(interviewKeys.project(projectId), found);
    },
  });
}

/** A change to one interview, whose answer takes its place in the list at once. */
function useInterviewWrite<V>(
  projectId: ProjectId,
  mutationFn: (variables: V) => Promise<InterviewDto>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (changed) => {
      queryClient.setQueryData<InterviewsDto>(interviewKeys.project(projectId), (held) =>
        held === undefined
          ? held
          : {
              ...held,
              interviews: held.interviews.some((i) => i.id === changed.id)
                ? held.interviews.map((i) => (i.id === changed.id ? changed : i))
                : [changed, ...held.interviews],
            },
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: interviewKeys.project(projectId) }),
  });
}

export function useCreateInterview(projectId: ProjectId) {
  const { client } = useDaemon();
  return useInterviewWrite(projectId, async (json: InterviewCreate) =>
    readJson(
      await client.projects[':projectId'].interviews.$post({ param: { projectId }, json }),
      InterviewDto,
    ),
  );
}

export function useStartInterview(projectId: ProjectId) {
  const { client } = useDaemon();
  return useInterviewWrite(projectId, async (id: InterviewId) =>
    readJson(await client.interviews[':id'].start.$post({ param: { id } }), InterviewDto),
  );
}

export function useAnswerInterview(projectId: ProjectId, id: InterviewId) {
  const { client } = useDaemon();
  return useInterviewWrite(projectId, async (json: InterviewReply) =>
    readJson(await client.interviews[':id'].answer.$post({ param: { id }, json }), InterviewDto),
  );
}

export function useFinishInterview(projectId: ProjectId, id: InterviewId) {
  const { client } = useDaemon();
  return useInterviewWrite(projectId, async () =>
    readJson(await client.interviews[':id'].finish.$post({ param: { id } }), InterviewDto),
  );
}

export function useSaveInterview(projectId: ProjectId, id: InterviewId) {
  const { client } = useDaemon();
  return useInterviewWrite(projectId, async (json: InterviewSave) =>
    readJson(await client.interviews[':id'].save.$post({ param: { id }, json }), InterviewDto),
  );
}

export function useDismissInterview(projectId: ProjectId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: InterviewId) =>
      readJson(await client.interviews[':id'].dismiss.$post({ param: { id } }), InterviewDto),
    onSettled: () => queryClient.invalidateQueries({ queryKey: interviewKeys.project(projectId) }),
  });
}
