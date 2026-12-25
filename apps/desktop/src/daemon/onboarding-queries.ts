import {
  OnboardingFileDto,
  type OnboardingAllowHostsBody,
  type OnboardingCommitBody,
  OnboardingLogDto,
  OnboardingRunDto,
  OnboardingState,
  ProjectAppStatusDto,
  TaskId,
  type AppTarget,
  type ProjectId,
} from '@10db/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { readJson, refuse } from './client';
import { dataUrlOf } from './data-url';
import { useDaemon } from './provider';

// What 10db works out of a project's app: the run behind Add Project, Work It Out and the sidebar's mark. The
// daemon sends `onboarding.changed` for each write of a run, which refetches these (`events.ts`).

export const onboardingKeys = {
  all: ['onboarding'],
  run: (projectId: ProjectId) => ['onboarding', 'run', projectId] as const,
  statuses: ['onboarding', 'statuses'],
} as const;

/** Whether a run is still working: it is noticing, proving or repairing. */
export function isRunning(state: OnboardingState | null | undefined): boolean {
  return (
    state === OnboardingState.Noticing ||
    state === OnboardingState.Proving ||
    state === OnboardingState.Repairing
  );
}

/** The project's run; null when it has none. */
export function useOnboarding(projectId: ProjectId | null) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: projectId === null ? ['onboarding', 'run', 'none'] : onboardingKeys.run(projectId),
    queryFn: async (): Promise<OnboardingRunDto | null> => {
      if (projectId === null) return null;
      const res = await client.projects[':projectId'].onboarding.$get({ param: { projectId } });
      if (res.status === 404) return null;
      return readJson(res, OnboardingRunDto);
    },
    enabled: projectId !== null,
    // A running row's time is the daemon's reading of the clock, so it is asked again while one runs.
    refetchInterval: (query) => (isRunning(query.state.data?.state) ? 2_000 : false),
  });
}

/** Every project's app status: the sidebar's ring and dot. */
export function useAppStatuses() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: onboardingKeys.statuses,
    queryFn: async () => readJson(await client['app-status'].$get(), z.array(ProjectAppStatusDto)),
  });
}

/** The masked last lines of what runs now, read while a row's log is open. */
export function useOnboardingLog(projectId: ProjectId, open: boolean) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: ['onboarding', 'log', projectId] as const,
    queryFn: async () =>
      readJson(
        await client.projects[':projectId'].onboarding.log.$get({ param: { projectId } }),
        OnboardingLogDto,
      ),
    enabled: open,
    refetchInterval: 2_000,
  });
}

/** The draft as the file it would make, and what it changes. */
export function useOnboardingFile(projectId: ProjectId, open: boolean) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: ['onboarding', 'file', projectId] as const,
    queryFn: async () =>
      readJson(
        await client.projects[':projectId'].onboarding.file.$get({ param: { projectId } }),
        OnboardingFileDto,
      ),
    enabled: open,
  });
}

/** The proof's picture as a data URL; `stamp` is the proof's time, so a new proof reads it again. */
export function useOnboardingPicture(projectId: ProjectId, stamp: string | null) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: ['onboarding', 'picture', projectId, stamp] as const,
    queryFn: async (): Promise<string> => {
      const res: Response = await client.projects[':projectId'].onboarding.picture.$get({
        param: { projectId },
      });
      if (!res.ok) throw new Error(`The daemon answered HTTP ${String(res.status)}`);
      return dataUrlOf(await res.blob());
    },
    enabled: stamp !== null,
    staleTime: Infinity,
    gcTime: 5 * 60_000,
  });
}

/** What the checklist's buttons post; each refetches the run, so the checklist shows the change at once. */
export function useOnboardingActions(projectId: ProjectId) {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  const settled = () => {
    void queryClient.invalidateQueries({ queryKey: onboardingKeys.all });
  };
  const noContent = async (post: Promise<Response>): Promise<void> => {
    const res = await post;
    if (!res.ok) refuse(res.status, await res.json().catch(() => null));
  };
  const param = { param: { projectId } };
  return {
    start: useMutation({
      mutationFn: async (repair: boolean) =>
        readJson(
          await client.projects[':projectId'].onboarding.$post({ ...param, json: { repair } }),
          OnboardingRunDto,
        ),
      onSettled: settled,
    }),
    retry: useMutation({
      mutationFn: async () =>
        readJson(
          await client.projects[':projectId'].onboarding.retry.$post(param),
          OnboardingRunDto,
        ),
      onSettled: settled,
    }),
    allowHosts: useMutation({
      mutationFn: async (body: OnboardingAllowHostsBody) =>
        readJson(
          await client.projects[':projectId'].onboarding['allow-hosts'].$post({
            ...param,
            json: body,
          }),
          OnboardingRunDto,
        ),
      onSettled: settled,
    }),
    background: useMutation({
      mutationFn: () => noContent(client.projects[':projectId'].onboarding.background.$post(param)),
      onSettled: settled,
    }),
    stop: useMutation({
      mutationFn: () => noContent(client.projects[':projectId'].onboarding.stop.$post(param)),
      onSettled: settled,
    }),
    commit: useMutation({
      mutationFn: async (body: OnboardingCommitBody) =>
        readJson(
          // The route reads its body as text, so an empty click and this one share it.
          await client.projects[':projectId'].onboarding.commit.$post(param, {
            init: { body: JSON.stringify(body) },
            headers: { 'content-type': 'application/json' },
          }),
          OnboardingRunDto,
        ),
      onSettled: settled,
    }),
    keepHosts: useMutation({
      mutationFn: async () =>
        readJson(
          await client.projects[':projectId'].onboarding['keep-hosts'].$post(param),
          OnboardingRunDto,
        ),
      onSettled: settled,
    }),
    openAsTask: useMutation({
      mutationFn: async () =>
        readJson(
          await client.projects[':projectId'].onboarding.task.$post(param),
          z.object({ taskId: TaskId }),
        ),
      onSettled: settled,
    }),
    notNow: useMutation({
      mutationFn: () => noContent(client.projects[':projectId'].onboarding['not-now'].$post(param)),
      onSettled: settled,
    }),
    speedUp: useMutation({
      mutationFn: (stops: AppTarget) =>
        noContent(
          client.projects[':projectId'].onboarding['speed-up'].$post({ ...param, json: { stops } }),
        ),
      onSettled: settled,
    }),
  };
}
