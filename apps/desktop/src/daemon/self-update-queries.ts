import { SelfUpdateStatusDto } from '@10db/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { readJson } from './client';
import { useDaemon } from './provider';

const selfUpdateKey = ['self-update'] as const;

/** How often an update that waits or drains is looked at again: no event says when it starts or ends. */
const UPDATE_REFRESH_MS = 15_000;
/** How often the status is looked at with no update in sight: one can be staged at any moment. */
const NO_UPDATE_REFRESH_MS = 60_000;

/**
 * Whether 10db installs main's build by itself, the commits involved, whether a build waits to be
 * asked for, waits or drains, and whether 10db just updated. One setting for the app.
 */
export function useSelfUpdate() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: selfUpdateKey,
    queryFn: async () => readJson(await client.settings['self-update'].$get(), SelfUpdateStatusDto),
    // A build is staged, waits and drains with no event, so a view left open has to look, whatever
    // the switch says. Only a run from source never updates.
    refetchInterval: (query) => {
      const status = query.state.data;
      if (status?.runningCommit === null) return false;
      return status?.availableCommit == null ? NO_UPDATE_REFRESH_MS : UPDATE_REFRESH_MS;
    },
  });
}

/** Turns it on or off; null goes back to the default, which is off. */
export function useSetSelfUpdate() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (enabled: boolean | null) =>
      readJson(
        await client.settings['self-update'].$put({ json: { enabled } }),
        SelfUpdateStatusDto,
      ),
    onSuccess: (status) => {
      queryClient.setQueryData(selfUpdateKey, status);
    },
  });
}

/** Sets the minutes a waiting update waits before lanes pause for it; null is the default. */
export function useSetSelfUpdateWait() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (minutes: number | null) =>
      readJson(
        await client.settings['self-update'].wait.$put({ json: { minutes } }),
        SelfUpdateStatusDto,
      ),
    onSuccess: (status) => {
      queryClient.setQueryData(selfUpdateKey, status);
    },
  });
}

/** The builder has read that 10db updated, so the app stops saying it. */
export function useDismissUpdated() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async () =>
      readJson(
        await client.settings['self-update']['dismiss-updated'].$post(),
        SelfUpdateStatusDto,
      ),
    onSuccess: (status) => {
      queryClient.setQueryData(selfUpdateKey, status);
    },
  });
}

/**
 * Update and Install Now: lanes pause at once, and the app installs when the running steps are done.
 * While lanes are already paused it installs over the running steps, once any running check finishes.
 * A failed update is tried again.
 */
export function useInstallNow() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    // An action, not a saved setting: a settings page's bar does not say Saved for it.
    meta: { quiet: true },
    mutationFn: async () =>
      readJson(await client.settings['self-update']['install-now'].$post(), SelfUpdateStatusDto),
    onSuccess: (status) => {
      queryClient.setQueryData(selfUpdateKey, status);
    },
  });
}
