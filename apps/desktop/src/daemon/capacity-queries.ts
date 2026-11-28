import { CapacitySettingsDto } from '@10db/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { readJson } from './client';
import { useDaemon } from './provider';

// Settings › Capacity: how many tasks run at once on this Mac, and how much free disk to keep.

export const capacityKey = ['settings', 'capacity'] as const;

/** Read again with the admission gate, which holds new lanes against these two numbers. */
const ADMISSION_KEY = ['admission'] as const;

export function useCapacitySettings() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: capacityKey,
    queryFn: async () => readJson(await client.settings.capacity.$get(), CapacitySettingsDto),
  });
}

export function useSetCapacitySettings() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (settings: CapacitySettingsDto) =>
      readJson(await client.settings.capacity.$put({ json: settings }), CapacitySettingsDto),
    onSuccess: (settings) => {
      queryClient.setQueryData(capacityKey, settings);
      void queryClient.invalidateQueries({ queryKey: ADMISSION_KEY });
    },
  });
}
