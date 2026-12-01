import type { AccountId } from '@10db/contracts';
import {
  findAccountRow,
  getRadarSettings,
  getResearchTopic,
  type DbReader,
  type ResearchRunRow,
} from '@10db/db';

/**
 * The account a run is billed to when it is not the first project's own: the topic's own choice, else Settings ›
 * Radar's for a run that reads several projects. An account that no longer exists is not chosen, so the run falls
 * back to the project's.
 */
export function radarAccountOf(db: DbReader, run: ResearchRunRow): AccountId | null {
  const topic = run.topicId === null ? null : getResearchTopic(db, run.topicId);
  const several = run.allProjects || run.projectIds.length > 1;
  const chosen = topic?.accountId ?? (several ? getRadarSettings(db).everywhereAccountId : null);
  return chosen !== null && findAccountRow(db, chosen) !== undefined ? chosen : null;
}
