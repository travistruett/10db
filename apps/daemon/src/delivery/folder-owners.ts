import { ClaimKind, WorkstreamState, type ProjectId, type WorkstreamId } from '@10db/contracts';
import { activeClaimsOf, getProject, listWorkstreamPlaces, type DbReader } from '@10db/db';
import { owningClaim } from '../guard';

/**
 * Each path's owner: the unfinished run (a cancelled lane run until its park releases) in the project's own folder holding its owning claim, else null.
 * A path whose hazards are held by different runs, or that no claim owns, has no owner. Reads the database
 * only, so a path's owner is the same answer the guard enforced while the run wrote it.
 */
export function folderOwners(
  db: DbReader,
  projectId: ProjectId,
  paths: readonly string[],
): ReadonlyMap<string, WorkstreamId | null> {
  const project = getProject(db, projectId);
  const candidates = listWorkstreamPlaces(db, {
    projectId,
    // A cancelled lane run keeps its claims until its park has its files out, so it still owns them.
    states: Object.values(WorkstreamState).filter((state) => state !== WorkstreamState.Done),
  }).filter((w) => w.worktreePath === null);
  const held = activeClaimsOf(
    db,
    candidates.map((w) => w.id),
  );
  const holderOf = new Map<string, WorkstreamId>();
  for (const [id, claims] of held)
    for (const claim of claims) holderOf.set(`${claim.kind}:${claim.name}`, id);

  const owners = new Map<string, WorkstreamId | null>();
  for (const path of paths) {
    const owner = owningClaim(path, project);
    switch (owner.kind) {
      case 'area':
        owners.set(path, holderOf.get(`${ClaimKind.Area}:${owner.name}`) ?? null);
        break;
      case 'hazards': {
        const holders = new Set(owner.names.map((n) => holderOf.get(`${ClaimKind.Hazard}:${n}`)));
        const [only] = holders;
        owners.set(path, holders.size === 1 && only !== undefined ? only : null);
        break;
      }
      case 'none':
        owners.set(path, null);
        break;
    }
  }
  return owners;
}
