import {
  KnowledgeScope,
  type ProjectId,
  type ProjectViewDto,
  type ResearchFindingDto,
  type ResearchRunDto,
} from '@10db/contracts';

/** The projects a run read: the ones it named, or every active project when it read them all. */
export function readProjects(
  run: Pick<ResearchRunDto, 'allProjects' | 'projectIds'>,
  projects: readonly ProjectViewDto[],
): readonly ProjectViewDto[] {
  return run.allProjects ? projects : projects.filter((p) => run.projectIds.includes(p.id));
}

/**
 * The project a finding's task or discussion goes to without asking: the one it names, else the only one
 * the run read. Null when several were read and the finding names none.
 */
export function suggestedProject(
  finding: Pick<ResearchFindingDto, 'projectId'>,
  read: readonly ProjectViewDto[],
): ProjectViewDto | null {
  const named = read.find((p) => p.id === finding.projectId);
  if (named !== undefined) return named;
  const [only] = read;
  return read.length === 1 && only !== undefined ? only : null;
}

/** Where the run's Knowledge goes, in words: "acme-web", or "all projects". */
export function targetName(
  run: Pick<ResearchRunDto, 'target'>,
  projects: readonly ProjectViewDto[],
): string {
  if (run.target.scope === KnowledgeScope.You) return 'all projects';
  const id: ProjectId = run.target.projectId;
  return projects.find((p) => p.id === id)?.name ?? 'this project';
}
