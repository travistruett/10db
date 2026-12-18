import { AreaRole, type AreaDef } from '@10db/contracts';

/**
 * The project's areas with each page that has no label given the label the setup guessed for the
 * same page. A page with a route takes the label guessed for that route, whatever either is named,
 * and never one guessed for another route, even of the same name; a page with no route is matched
 * by name. A label already there stays, and nothing else of an area changes. Answers null when no
 * page gains a label. Pure.
 */
export function withGuessedLabels(
  areas: readonly AreaDef[],
  proposed: readonly AreaDef[],
): AreaDef[] | null {
  const byRoute = new Map<string, string>();
  const byName = new Map<string, string>();
  for (const area of proposed) {
    if (area.role !== AreaRole.Page || area.label === undefined) continue;
    if (area.route === undefined) byName.set(area.name, area.label);
    else byRoute.set(area.route, area.label);
  }
  const guessFor = (area: AreaDef): string | undefined =>
    area.route === undefined
      ? byName.get(area.name)
      : (byRoute.get(area.route) ?? byName.get(area.name));
  const next: AreaDef[] = [];
  let gained = 0;
  for (const area of areas) {
    const label =
      area.role === AreaRole.Page && area.label === undefined ? guessFor(area) : undefined;
    if (label === undefined) next.push(area);
    else {
      next.push({ ...area, label });
      gained += 1;
    }
  }
  return gained > 0 ? next : null;
}
