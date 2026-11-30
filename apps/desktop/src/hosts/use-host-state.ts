import { useQuery } from '@tanstack/react-query';
import { hostsAvailable, readHostState } from './host-store';

/** The shell's host list: read once per load, since every switch reloads, and again after a Remove. */
export const HOST_STATE_KEY = ['shell', 'hosts'] as const;

export function useHostState() {
  return useQuery({
    queryKey: HOST_STATE_KEY,
    queryFn: () => readHostState(),
    enabled: hostsAvailable(),
    staleTime: Infinity,
  });
}
