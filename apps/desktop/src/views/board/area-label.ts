import { AreaRole, areaLabel, type AreaDef } from '@10db/contracts';

/** What the Board calls an area: a page by its label, any other area by its name as spelled. */
export function boardAreaLabel(name: string, projectAreas: readonly AreaDef[]): string {
  return areaLabel(
    name,
    projectAreas.filter((area) => area.role === AreaRole.Page),
  );
}
