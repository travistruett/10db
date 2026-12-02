import { type AreaOverlapsDto, ClaimKind, type ProjectDto } from '@10db/contracts';
import { classifyPath } from './paths';

/** The one claim a path belongs to. */
export type OwningClaim =
  | { readonly kind: 'hazards'; readonly names: readonly string[] }
  | { readonly kind: 'area'; readonly name: string }
  | { readonly kind: 'none' };

/**
 * The partition: all hazards whose globs match `rel`, else the first area in project order that matches it.
 * A file two areas match belongs to the earlier one, so exactly one claim owns it.
 */
export function owningClaim(
  rel: string,
  project: Pick<ProjectDto, 'areas' | 'hazards'>,
): OwningClaim {
  const hit = classifyPath(rel, project.areas, project.hazards);
  if (hit.hazards.length > 0) return { kind: 'hazards', names: hit.hazards };
  const first = hit.areas[0];
  return first === undefined ? { kind: 'none' } : { kind: 'area', name: first };
}

/** Whether `claims` hold what owns `rel` (every hazard of a `hazards` owner). False for `none`. */
export function holdsOwner(
  rel: string,
  project: Pick<ProjectDto, 'areas' | 'hazards'>,
  claims: readonly { readonly kind: ClaimKind; readonly name: string }[],
): boolean {
  const holds = (kind: ClaimKind, name: string): boolean =>
    claims.some((c) => c.kind === kind && c.name === name);
  const owner = owningClaim(rel, project);
  switch (owner.kind) {
    case 'hazards':
      return owner.names.every((name) => holds(ClaimKind.Hazard, name));
    case 'area':
      return holds(ClaimKind.Area, owner.name);
    case 'none':
      return false;
  }
}

/**
 * For each area, the earlier areas that own files it also matches, with how many of `files`. Pure:
 * the Settings line "N files it matches belong to an earlier area" reads it.
 */
export function areaOverlaps(
  files: readonly string[],
  project: Pick<ProjectDto, 'areas' | 'hazards'>,
): AreaOverlapsDto {
  const counts = new Map<string, Map<string, number>>();
  for (const file of files) {
    const hit = classifyPath(file, project.areas, project.hazards);
    const [first, ...later] = hit.areas;
    if (hit.hazards.length > 0 || first === undefined) continue;
    for (const name of later) {
      const owners = counts.get(name) ?? new Map<string, number>();
      owners.set(first, (owners.get(first) ?? 0) + 1);
      counts.set(name, owners);
    }
  }
  return {
    areas: project.areas
      .filter((area) => counts.has(area.name))
      .map((area) => ({
        name: area.name,
        overlaps: [...(counts.get(area.name) ?? [])].map(([earlier, n]) => ({ earlier, files: n })),
      })),
  };
}
