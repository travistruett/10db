import {
  DecisionModelListDto,
  DecisionStatsListDto,
  JudgeCallsPageDto,
  JudgeReplayPreviewDto,
  JudgeReplaysDto,
  type AccountId,
  JudgeStatusDto,
  JudgeTestResultDto,
  type JudgeCallsPageQuery,
  type JudgeConfigPatch,
  type JudgeReplayRequest,
  type ReplayDecision,
} from '@10db/contracts';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { readJson } from './client';
import { useDaemon } from './provider';

/** The daemon emits no event when the judge's config or calls change, so callers invalidate these themselves. */
export const judgeKeys = {
  status: ['judge', 'status'],
  calls: ['judge', 'calls'],
  /** One page of calls; under `calls`, so invalidating `calls` refreshes every page. */
  callsPage: (query: JudgeCallsPageQuery) => ['judge', 'calls', query] as const,
  decisions: ['judge', 'decisions'],
  models: ['judge', 'models'],
  replays: ['judge', 'replays'],
  replayPreview: (decision: ReplayDecision | null, limit: number) =>
    ['judge', 'replay-preview', decision, limit] as const,
} as const;

/** The daemon keeps OpenRouter's list for hours; an open Settings page needn't ask it again sooner than this. */
const MODELS_STALE_MS = 60 * 60 * 1000;

/** Calls made by the runner while the section is open arrive without an event, so the list polls. */
const CALLS_REFRESH_MS = 30_000;

export function useJudgeStatus() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: judgeKeys.status,
    queryFn: async () => readJson(await client.judge.$get(), JudgeStatusDto),
  });
}

/** One page of the judge's calls, newest first, as the daemon pages and filters them. */
export function useJudgeCallsPage(query: JudgeCallsPageQuery) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: judgeKeys.callsPage(query),
    queryFn: async () =>
      readJson(
        await client.judge.calls.page.$get({
          query: {
            limit: String(query.limit),
            offset: String(query.offset),
            ...(query.decision === undefined ? {} : { decision: query.decision }),
            ...(query.outcome === undefined ? {} : { outcome: query.outcome }),
          },
        }),
        JudgeCallsPageDto,
      ),
    placeholderData: keepPreviousData,
    refetchInterval: CALLS_REFRESH_MS,
    refetchOnWindowFocus: 'always',
  });
}

/** What each decision's calls came to in the last 30 days; the calls arrive without an event, so it polls. */
export function useDecisionStats() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: judgeKeys.decisions,
    queryFn: async () => readJson(await client.judge.decisions.$get(), DecisionStatsListDto),
    refetchInterval: CALLS_REFRESH_MS,
    refetchOnWindowFocus: 'always',
  });
}

/** The Decisions account's models, through the daemon; only asked for when `enabled` (its credential is set). */
export function useDecisionModels(enabled: boolean) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: judgeKeys.models,
    queryFn: async () => readJson(await client.judge.models.$get(), DecisionModelListDto),
    enabled,
    staleTime: MODELS_STALE_MS,
  });
}

export function usePatchJudge() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (patch: JudgeConfigPatch) =>
      readJson(await client.judge.$patch({ json: patch }), JudgeStatusDto),
    onSuccess: (status) => {
      queryClient.setQueryData(judgeKeys.status, status);
      // A switch of account changes whose models the picker offers.
      void queryClient.invalidateQueries({ queryKey: judgeKeys.models });
      return queryClient.invalidateQueries({ queryKey: judgeKeys.status });
    },
  });
}

/** A run's results land model by model, without an event. */
const REPLAY_POLL_MS = 1_000;

/** Every decision's replay results, and the run in progress; polls only while one runs. */
export function useJudgeReplays() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: judgeKeys.replays,
    queryFn: async () => readJson(await client.judge.replays.$get(), JudgeReplaysDto),
    refetchInterval: (query) => (query.state.data?.running ? REPLAY_POLL_MS : false),
  });
}

/** What a replay would send; only asked for while `decision` is one a replay can score. */
export function useReplayPreview(decision: ReplayDecision | null, limit: number) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: judgeKeys.replayPreview(decision, limit),
    queryFn: async () => {
      if (decision === null) throw new Error('nothing to preview');
      return readJson(
        await client.judge.replay.$get({ query: { decision, limit: String(limit) } }),
        JudgeReplayPreviewDto,
      );
    },
    enabled: decision !== null,
    // The estimate shown is the cap the run is given, so it is read again each time the section opens.
    staleTime: 0,
    placeholderData: keepPreviousData,
  });
}

export function useStartReplay() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async (request: JudgeReplayRequest) =>
      readJson(await client.judge.replay.$post({ json: request }), JudgeReplaysDto),
    onSuccess: (replays) => {
      queryClient.setQueryData(judgeKeys.replays, replays);
    },
  });
}

/** One tiny call on the review decision's model with the account's own key; a failed test is an answer, not an error. */
export function useTestAccount(id: AccountId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    // An action, not a saved setting: a settings page's bar does not say Saved for it.
    meta: { quiet: true },
    mutationFn: async () =>
      readJson(
        await client.accounts[':accountId'].test.$post({ param: { accountId: id } }),
        JudgeTestResultDto,
      ),
    onSettled: () => queryClient.invalidateQueries({ queryKey: judgeKeys.calls }),
  });
}
