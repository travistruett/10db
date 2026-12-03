import type { AccountId, ProjectId, ProjectViewDto } from '@10db/contracts';
import { useRadarSettings } from '../../daemon/radar-topic-queries';

/** The project a run's model is listed through, and the account it runs on. */
export interface RunAccount {
  readonly projectId: ProjectId | null;
  /** The account the run resolves to; null while it is not known. */
  readonly accountId: AccountId | null;
}

/**
 * The account a run is billed to, as the daemon resolves it: the topic's own, else Settings › Radar's for a run
 * that reads several projects, else the first project's. Nothing for a run over every project, which has no one
 * account to list models from.
 */
export function useRunAccount(
  projectIds: readonly ProjectId[],
  projects: readonly ProjectViewDto[],
  topicAccount: AccountId | null,
): RunAccount {
  const everywhere = useRadarSettings().data?.everywhereAccountId ?? null;
  const first = projectIds[0] ?? null;
  const project = projects.find((p) => p.id === first);
  const several = projectIds.length > 1;
  return {
    projectId: first,
    accountId:
      first === null
        ? null
        : (topicAccount ?? (several ? everywhere : null) ?? project?.accountId ?? null),
  };
}
