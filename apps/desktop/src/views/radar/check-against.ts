import type { ProjectId, ProjectViewDto, ResearchProjects } from '@10db/contracts';

/** The "All projects" option's value in the Check against select. */
export const ALL_PROJECTS = 'all';

/** What the Check against select holds: "all", or project ids. */
export type CheckedAgainst = readonly string[];

/**
 * The select's new value after a pick: All projects clears the other picks, and a project picked while
 * All projects is chosen replaces it.
 */
export function pickChecked(before: CheckedAgainst, after: CheckedAgainst): CheckedAgainst {
  const hadAll = before.includes(ALL_PROJECTS);
  const hasAll = after.includes(ALL_PROJECTS);
  if (hasAll && !hadAll) return [ALL_PROJECTS];
  if (hasAll && hadAll) return after.filter((value) => value !== ALL_PROJECTS);
  return after;
}

/** The request body's projects for what is checked; null while nothing is. */
export function projectsOf(
  checked: CheckedAgainst,
  projects: readonly ProjectViewDto[],
): ResearchProjects | null {
  if (checked.includes(ALL_PROJECTS)) return { all: true };
  const ids = projects.filter((p) => checked.includes(p.id)).map((p) => p.id);
  const [first, ...rest] = ids;
  return first === undefined ? null : { ids: [first, ...rest] };
}

/** "Findings go to acme-web's Board and Knowledge." or the several-project line. */
export function whereFindingsGo(
  checked: CheckedAgainst,
  projects: readonly ProjectViewDto[],
): string {
  if (checked.length === 0) return 'Pick a project to check it against.';
  const named = checked.includes(ALL_PROJECTS)
    ? []
    : projects.filter((p) => checked.includes(p.id));
  const [only] = named;
  if (named.length === 1 && only !== undefined)
    return `Findings go to ${only.name}'s Board and Knowledge.`;
  return 'Findings go to Knowledge for all projects. You pick a project for each task.';
}

/** The select's value for one project, or All projects for none. */
export function startingChecked(project: ProjectId | null): CheckedAgainst {
  return project === null ? [ALL_PROJECTS] : [project];
}

/** What the projects field holds for a topic's projects. */
export function checkedOf(projects: ResearchProjects): CheckedAgainst {
  return 'all' in projects ? [ALL_PROJECTS] : projects.ids;
}
