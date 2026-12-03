import type { AccountId, ProjectId, ResearchProjects } from '@10db/contracts';
import { useRunTarget } from '../../daemon/radar-topic-queries';

/** The project a run's model is listed through, and the account it runs on. */
export interface RunAccount {
  readonly projectId: ProjectId | null;
  /** The account the run resolves to; null while it is not known. */
  readonly accountId: AccountId | null;
}

/**
 * The account a run is billed to, as the daemon resolves it for the launch (`GET /radar/run-target`): the topic's
 * own, else Settings › Radar's for a run that reads several projects or all of them, else the first project's.
 */
export function useRunAccount(
  projects: ResearchProjects | null,
  topicAccount: AccountId | null,
): RunAccount {
  const target = useRunTarget(projects, topicAccount).data;
  return { projectId: target?.projectId ?? null, accountId: target?.accountId ?? null };
}
