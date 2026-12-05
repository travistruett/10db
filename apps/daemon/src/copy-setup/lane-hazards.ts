import { HazardScope, hazardScope, type HazardDef } from '@10db/contracts';

/**
 * The hazards a copy's setup session is guarded by: only those scoped to the whole project. Its copy is
 * restored and nothing is committed, so a copy-scoped hazard (dependencies, lockfiles) protects nothing and
 * only makes it wait; a project-scoped one (such as migrations on a shared dev database) still covers what
 * the app command may touch and other lanes share.
 */
export function projectScopedHazards(hazards: readonly HazardDef[]): HazardDef[] {
  return hazards.filter((h) => hazardScope(h) === HazardScope.Project);
}
