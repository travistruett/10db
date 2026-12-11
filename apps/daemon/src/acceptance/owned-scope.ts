import { Delivery, LandingRoute, type OwnedScope, type ProjectId } from '@10db/contracts';
import { getProject, lastLandingCheckOfProject, type DbReader } from '@10db/db';

/**
 * What 10db can time at a landing in the project: it delivers by pull request, or locally with a gate, and a
 * landing by that way has recorded a check (so its phase names are known). Null otherwise, and every
 * measurement stays the lane's to record. A landing made another way before the project changed does not count.
 */
export function ownedScopeOf(db: DbReader, projectId: ProjectId): OwnedScope | null {
  const project = getProject(db, projectId);
  const byPullRequest = project.delivery === Delivery.PullRequest;
  if (!byPullRequest && project.gateCommand === null) return null;
  const check = lastLandingCheckOfProject(
    db,
    projectId,
    byPullRequest ? [LandingRoute.PullRequest] : [LandingRoute.Copy, LandingRoute.Lane],
  );
  if (check === null) return null;
  return {
    phases: (check.phases ?? []).map((p) => p.name.toLowerCase()),
    whole: check.durationMs !== null,
  };
}
