import { CodexFeaturesDto } from '@10db/contracts';
import { useQuery } from '@tanstack/react-query';
import { readJson } from './client';
import { useDaemon } from './provider';

const codexFeaturesKey = ['codex-features'] as const;

/**
 * The features the Codex 10db runs lists, each with its stage, Codex's own state and 10db's value where
 * it sets one. The list changes only with the Codex copy, so it is read once per visit.
 */
export function useCodexFeatures() {
  const { client } = useDaemon();
  return useQuery({
    queryKey: codexFeaturesKey,
    queryFn: async () => readJson(await client.settings['codex-features'].$get(), CodexFeaturesDto),
    staleTime: Infinity,
  });
}
