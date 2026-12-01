import type { ProjectViewDto, ResearchRunDto } from '@10db/contracts';

/** The projects a run read, for a dim line: "acme-web", "2 projects", or "All projects" for every project. */
export function scopeWords(
  run: Pick<ResearchRunDto, 'allProjects' | 'projectIds'>,
  projects: readonly ProjectViewDto[],
): string {
  if (run.allProjects) return 'All projects';
  const [first] = run.projectIds;
  if (run.projectIds.length === 1 && first !== undefined)
    return projects.find((p) => p.id === first)?.name ?? 'A removed project';
  return `${String(run.projectIds.length)} projects`;
}

/** The project a one-project run read, or null for several or every project. */
export function onlyProject(
  run: Pick<ResearchRunDto, 'allProjects' | 'projectIds'>,
  projects: readonly ProjectViewDto[],
): ProjectViewDto | null {
  const [first] = run.projectIds;
  if (run.allProjects || run.projectIds.length !== 1 || first === undefined) return null;
  return projects.find((p) => p.id === first) ?? null;
}
