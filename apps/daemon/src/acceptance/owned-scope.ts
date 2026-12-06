import { Delivery, type OwnedScope, type ProjectId } from '@10db/contracts';
import { getProject, lastLandingCheckOfProject, type DbReader } from '@10db/db';

/**
 * What 10db can time at a landing in the project: it delivers locally with a gate, and a landing has recorded the
 * check (so its phase names are known). Null otherwise, and every measurement stays the lane's to record.
 */
export function ownedScopeOf(db: DbReader, projectId: ProjectId): OwnedScope | null {
  const project = getProject(db, projectId);
  if (project.delivery !== Delivery.Local || project.gateCommand === null) return null;
  const check = lastLandingCheckOfProject(db, projectId);
  if (check === null) return null;
  return { phases: (check.phases ?? []).map((p) => p.name.toLowerCase()) };
}
