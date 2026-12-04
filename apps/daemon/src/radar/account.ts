import type { AccountId, ResearchProjects, RunTargetDto } from '@10db/contracts';
import {
  findAccountRow,
  getRadarSettings,
  getProject,
  getResearchTopic,
  listActiveProjects,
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
  return chosenAccount(
    db,
    run.accountId ?? topic?.accountId ?? null,
    run.allProjects || run.projectIds.length > 1,
  );
}

function chosenAccount(db: DbReader, own: AccountId | null, several: boolean): AccountId | null {
  const chosen = own ?? (several ? getRadarSettings(db).everywhereAccountId : null);
  return chosen !== null && findAccountRow(db, chosen) !== undefined ? chosen : null;
}

/**
 * Where a run over `projects` would go, before it starts: its conversation lives in the first project (the first
 * active one for every project) and runs on `radarAccountOf`'s account, else that project's own. `account` is a
 * topic's own choice.
 */
export function radarRunTarget(
  db: DbReader,
  projects: ResearchProjects,
  account: AccountId | null,
): RunTargetDto {
  const all = 'all' in projects;
  const ids = all ? [] : [...new Set(projects.ids)];
  const first = all
    ? listActiveProjects(db)[0]
    : ids[0] === undefined
      ? undefined
      : getProject(db, ids[0]);
  if (first === undefined) return { projectId: null, accountId: null };
  return {
    projectId: first.id,
    accountId: chosenAccount(db, account, all || ids.length > 1) ?? first.accountId,
  };
}
