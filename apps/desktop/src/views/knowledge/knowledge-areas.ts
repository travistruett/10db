import { areaLabel, type AreaDef } from '@10db/contracts';

/** An area with `**` holds the whole repository: as a scope it says no more than This Project. */
export function coversWholeRepository(area: AreaDef): boolean {
  return area.globs.includes('**');
}

/** The files an area names, whatever order its globs are in. */
const filesOf = (area: AreaDef): string => area.globs.toSorted().join('\n');

/**
 * The areas a record can be scoped to: every one but those that are the whole project, and only the first of
 * those that hold the same files, which would read as the same choice twice. `held` is an area a record
 * already has, which stays a choice so that opening the record never moves it.
 */
export function scopeAreas(areas: readonly AreaDef[], held: string | null = null): string[] {
  const seen = new Set<string>();
  return areas
    .filter((area) => {
      if (area.name === held) return true;
      if (coversWholeRepository(area) || seen.has(filesOf(area))) return false;
      seen.add(filesOf(area));
      return true;
    })
    .map((area) => area.name);
}

/** How an area scope reads in a choice: "Only in Settings", by the label the builder gave the page. */
export const areaScopeLabel = (name: string, areas: readonly AreaDef[]): string =>
  `Only in ${areaLabel(name, areas)}`;
