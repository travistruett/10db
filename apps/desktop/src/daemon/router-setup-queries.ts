import { RouterSetupDto, RouterSetupStep } from '@10db/contracts';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useHostIsRemote } from '../hosts/remote-host';
import { readJson } from './client';
import { useDaemon } from './provider';
import { reviewLinkKeys, reviewRouterKeys } from './review-link-queries';

const routerSetupKey = ['review-router-setup'] as const;
const startKey = ['review-router-setup', 'start'] as const;

/** How often the setup is read while a step is running. */
const STEP_POLL_MS = 1_000;

/** The steps that end by themselves. */
export function isRunning(step: RouterSetupStep): boolean {
  switch (step) {
    case RouterSetupStep.Waiting:
    case RouterSetupStep.Finding:
    case RouterSetupStep.Connecting:
    case RouterSetupStep.Testing:
      return true;
    case RouterSetupStep.Idle:
    case RouterSetupStep.Ready:
    case RouterSetupStep.Missing:
    case RouterSetupStep.Stopped:
      return false;
  }
}

/** Set Up Review Links' sign-in, read each second while a step runs. It is this Mac's own: a paired device has none. */
export function useRouterSetup() {
  const remote = useHostIsRemote();
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  const setup = useQuery({
    queryKey: routerSetupKey,
    enabled: !remote,
    retry: false,
    queryFn: async () => {
      const read = await readJson(await client['review-router'].setup.$get(), RouterSetupDto);
      // The test's result is on the connection, so it is read before the window says how it went.
      if (read.step === RouterSetupStep.Ready)
        await queryClient.invalidateQueries({ queryKey: reviewRouterKeys.all });
      return read;
    },
    refetchInterval: (query) =>
      query.state.data !== undefined && isRunning(query.state.data.step) ? STEP_POLL_MS : false,
  });
  const step = setup.data?.step;
  // Connecting changes the card, the Workbench's lines and what Share for Review refuses.
  useEffect(() => {
    if (step !== RouterSetupStep.Testing && step !== RouterSetupStep.Ready) return;
    void queryClient.invalidateQueries({ queryKey: reviewRouterKeys.all });
    void queryClient.invalidateQueries({ queryKey: reviewLinkKeys.all });
  }, [step, queryClient]);
  return setup;
}

export function useStartRouterSetup() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: startKey,
    meta: { quiet: true },
    mutationFn: async () => readJson(await client['review-router'].setup.$post(), RouterSetupDto),
    onSuccess: (setup) => queryClient.setQueryData(routerSetupKey, setup),
  });
}

/** Whether a sign-in is being opened, whichever component asked for it. */
export function useIsStartingRouterSetup(): boolean {
  return useIsMutating({ mutationKey: startKey }) > 0;
}

/** Ends a sign-in that waits, or clears the last one's outcome. */
export function useEndRouterSetup() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    meta: { quiet: true },
    mutationFn: async () => readJson(await client['review-router'].setup.$delete(), RouterSetupDto),
    onSuccess: (setup) => queryClient.setQueryData(routerSetupKey, setup),
  });
}
