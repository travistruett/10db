import { CapacitySettingsDto, type CapacitySettingsInput, MachineFactsDto } from '@10db/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { readJson } from './client';
import { useDaemon } from './provider';

// Settings › Capacity: how many tasks and gates run at once on this Mac, how much free disk to keep,
// and this Mac's cores and memory with the limits suggested for them.

export const capacityKey = ['settings', 'capacity'] as const;

/** The cores and memory don't change while the daemon runs. */
const MACHINE_KEY = ['settings', 'capacity-machine'] as const;

/** Read again with the admission gate, which holds new lanes against these two numbers. */
const ADMISSION_KEY = ['admission'] as const;

export function useCapacitySettings() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: capacityKey,
    queryFn: async () => readJson(await client.settings.capacity.$get(), CapacitySettingsDto),
  });
}

export function useMachineFacts() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: MACHINE_KEY,
    queryFn: async () => readJson(await client.settings.capacity.machine.$get(), MachineFactsDto),
    staleTime: Infinity,
  });
}

export function useSetCapacitySettings() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (settings: CapacitySettingsInput) =>
      readJson(await client.settings.capacity.$put({ json: settings }), CapacitySettingsDto),
    onSuccess: (settings) => {
      queryClient.setQueryData(capacityKey, settings);
      void queryClient.invalidateQueries({ queryKey: ADMISSION_KEY });
    },
  });
}
