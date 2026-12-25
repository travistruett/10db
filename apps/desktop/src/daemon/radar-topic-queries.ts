import {
  TopicEvery,
  type Effort,
  RadarSearchDto,
  RadarSearchStatusDto,
  RadarSettingsDto,
  RunTargetDto,
  ResearchRunDto,
  ResearchTopicDetailDto,
  ResearchTopicDto,
  ResearchTopicListDto,
  TopicRecommendationsDto,
  type AccountId,
  type ProjectId,
  type ResearchProjects,
  type ResearchTopicId,
  type ResearchTopicPatch,
  type StartTopicDraftBody,
} from '@10db/contracts';
import {
  keepPreviousData,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { chatKeys } from './chat-queries';
import { DaemonRequestError, readJson } from './client';
import { useDaemon } from './provider';
import { LIST_FRESH_MS } from './queries';
import { radarKeys } from './radar-queries';

// Radar topics: the list, one topic with its runs, the draft New Topic fills, and Settings › Radar. Every key
// sits under `radarKeys.all`, so a run or topic event refreshes them with the reports.

export const topicKeys = {
  list: ['radar', 'topics'],
  one: (id: ResearchTopicId | null) => ['radar', 'topic', id] as const,
  settings: ['radar', 'settings'],
  searchStatus: ['radar', 'search-status'],
  search: (q: string) => ['radar', 'search', q] as const,
} as const;

/** Every topic, drafts included. */
export function useResearchTopics() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: topicKeys.list,
    queryFn: async () => readJson(await client.radar.topics.$get(), ResearchTopicListDto),
    staleTime: LIST_FRESH_MS,
  });
}

/** The recommendations of several projects at once, in the order given; they share the cache with the one-project hook. */
export function useTopicRecommendationsOf(projects: readonly ProjectId[]) {
  return useQueries({ queries: projects.map(useRecommendationOptions()) });
}

function useRecommendationOptions() {
  const { client } = useDaemon();
  return (project: ProjectId) => ({
    queryKey: ['radar', 'recommendations', project] as const,
    queryFn: async () =>
      readJson(
        await client.radar.recommendations.$get({ query: { project } }),
        TopicRecommendationsDto,
      ),
    staleTime: LIST_FRESH_MS,
  });
}

/** One topic and its runs; a topic that is gone stays gone. */
export function useResearchTopic(id: ResearchTopicId | null) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: topicKeys.one(id),
    retry: (count, error) =>
      !(error instanceof DaemonRequestError && error.status === 404) && count < 3,
    queryFn: async () =>
      id === null
        ? null
        : readJson(
            await client.radar.topics[':id'].$get({ param: { id } }),
            ResearchTopicDetailDto,
          ),
    enabled: id !== null,
  });
}

/** New Topic: a draft for the builder to fill in; it starts no conversation. */
export function useStartTopicDraft() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async (body: StartTopicDraftBody) =>
      readJson(await client.radar.topics.draft.$post({ json: body }), ResearchTopicDto),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: radarKeys.all });
      void queryClient.invalidateQueries({ queryKey: chatKeys.all });
    },
  });
}

/** Ask Claude: starts the draft's conversation, once; the topic comes back with its chat. */
export function useStartTopicConversation(id: ResearchTopicId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async () =>
      readJson(
        await client.radar.topics[':id'].conversation.$post({ param: { id } }),
        ResearchTopicDto,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: radarKeys.all });
      void queryClient.invalidateQueries({ queryKey: chatKeys.all });
    },
  });
}

/** What every topic action leaves stale: the topic's lists and its page. */
function useAfterTopicChange() {
  const queryClient = useQueryClient();
  return {
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: radarKeys.all });
    },
  };
}

/** The builder's own edit of a brief field. */
export function usePatchTopic(id: ResearchTopicId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  const after = useAfterTopicChange();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async (patch: ResearchTopicPatch) =>
      readJson(
        await client.radar.topics[':id'].$patch({ param: { id }, json: patch }),
        ResearchTopicDto,
      ),
    onSuccess: (topic) => {
      // The form compares its next pick with the cached topic, so it must hold this one at once.
      queryClient.setQueryData<ResearchTopicDetailDto | null>(topicKeys.one(id), (held) =>
        held === undefined || held === null ? held : { ...held, topic },
      );
      after.onSuccess();
    },
  });
}

/** Save Topic: a draft becomes active and scheduled; a 400 names what is missing. */
export function useSaveTopic(id: ResearchTopicId) {
  const { client } = useDaemon();
  const after = useAfterTopicChange();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async () =>
      readJson(await client.radar.topics[':id'].save.$post({ param: { id } }), ResearchTopicDto),
    ...after,
  });
}

/** Pause or Resume. */
export function useSetTopicPaused(id: ResearchTopicId) {
  const { client } = useDaemon();
  const after = useAfterTopicChange();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async (paused: boolean) => {
      const route = paused ? client.radar.topics[':id'].pause : client.radar.topics[':id'].resume;
      return readJson(await route.$post({ param: { id } }), ResearchTopicDto);
    },
    ...after,
  });
}

/** Delete Topic; the runs and what was made from them stay. */
export function useDeleteTopic(id: ResearchTopicId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async () => {
      const response = await client.radar.topics[':id'].$delete({ param: { id } });
      if (!response.ok) await readJson(response, ResearchTopicDto);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: radarKeys.all });
      void queryClient.invalidateQueries({ queryKey: chatKeys.all });
    },
  });
}

/**
 * Watch weekly: an idea saved as a topic and its first run started, through the draft, Save Topic and Run Now
 * the editor uses. A template on a monthly or daily rhythm is moved to weekly; a release watch checks weekly.
 */
export function useStartWatch() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async ({
      draft,
      objective,
      model,
      effort,
      accountId = null,
    }: {
      readonly draft: StartTopicDraftBody;
      /** The builder's own words when they changed the idea's question; null keeps the topic's objective. */
      readonly objective: string | null;
      readonly model: string | null;
      readonly effort: Effort | null;
      /** The account the builder picked a model under; null leaves the topic on the one its projects resolve to. */
      readonly accountId?: AccountId | null;
    }) => {
      const made = await readJson(
        await client.radar.topics.draft.$post({ json: draft }),
        ResearchTopicDto,
      );
      const param = { id: made.id };
      const everyDay =
        made.rhythm !== null &&
        (made.rhythm.every === TopicEvery.Daily || made.rhythm.every === TopicEvery.Monthly);
      const patch: ResearchTopicPatch = {
        ...(objective === null ? {} : { objective }),
        ...(everyDay ? { rhythm: { every: TopicEvery.Weekly, weekday: 1, time: '09:00' } } : {}),
        ...(model === null ? {} : { model }),
        ...(effort === null ? {} : { effort }),
        ...(accountId === null ? {} : { accountId }),
      };
      if (Object.keys(patch).length > 0)
        await readJson(
          await client.radar.topics[':id'].$patch({ param, json: patch }),
          ResearchTopicDto,
        );
      await readJson(await client.radar.topics[':id'].save.$post({ param }), ResearchTopicDto);
      return readJson(await client.radar.topics[':id'].run.$post({ param }), ResearchRunDto);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: radarKeys.all });
    },
  });
}

/** Run Now; on a draft, Run Once Now. */
export function useRunTopic(id: ResearchTopicId) {
  const { client } = useDaemon();
  const after = useAfterTopicChange();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async () =>
      readJson(await client.radar.topics[':id'].run.$post({ param: { id } }), ResearchRunDto),
    ...after,
  });
}

/** Settings › Radar. */
export function useRadarSettings() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: topicKeys.settings,
    queryFn: async () => readJson(await client.settings.radar.$get(), RadarSettingsDto),
  });
}

export function usePutRadarSettings() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: RadarSettingsDto) =>
      readJson(await client.settings.radar.$put({ json: body }), RadarSettingsDto),
    onSuccess: (saved) => {
      queryClient.setQueryData(topicKeys.settings, saved);
      void queryClient.invalidateQueries({ queryKey: radarKeys.all });
    },
  });
}

/**
 * The project and account a run over these projects would use, as the daemon resolves them for the launch.
 * Nothing is asked while no project is chosen.
 */
export function useRunTarget(projects: ResearchProjects | null, account: AccountId | null) {
  const { client } = useDaemon();
  const param =
    projects === null
      ? null
      : 'all' in projects
        ? 'all'
        : projects.ids.length === 0
          ? null
          : projects.ids.join(',');
  return useQuery({
    queryKey: ['radar', 'run-target', param, account] as const,
    enabled: param !== null,
    queryFn: async () =>
      readJson(
        await client.radar['run-target'].$get({
          query: { projects: param ?? 'all', ...(account === null ? {} : { account }) },
        }),
        RunTargetDto,
      ),
    placeholderData: keepPreviousData,
  });
}

/** What web each account's research runs have. */
export function useRadarSearchStatus() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: topicKeys.searchStatus,
    queryFn: async () => readJson(await client.radar['search-status'].$get(), RadarSearchStatusDto),
  });
}

/** The panel's search over run inputs, briefs and finding titles; the last answer stays while the next is read. */
export function useRadarSearch(q: string) {
  const { client } = useDaemon();
  const text = q.trim();
  return useQuery({
    queryKey: topicKeys.search(text),
    queryFn: async ({ signal }) =>
      readJson(
        await client.radar.search.$get({ query: { q: text } }, { init: { signal } }),
        RadarSearchDto,
      ),
    enabled: text !== '',
    placeholderData: keepPreviousData,
  });
}

const NO_NAMES: ReadonlyMap<string, string> = new Map();

/** Topic names by id, for a run that a topic made: its report takes the topic's name. */
export function useTopicNames(): ReadonlyMap<string, string> {
  const topics = useResearchTopics().data?.topics;
  if (topics === undefined) return NO_NAMES;
  return new Map(topics.filter((t) => t.name !== '').map((t) => [t.id, t.name]));
}
