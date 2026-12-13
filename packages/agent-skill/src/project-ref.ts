import { z } from 'zod';
import { ProjectView } from './api-views';
import type { CommandDeps } from './commands';
import { TendbError } from './errors';

async function projectsOf(deps: CommandDeps): Promise<ProjectView[]> {
  const raw = await deps.api('GET', '/projects');
  const parsed = z.array(ProjectView).safeParse(raw);
  if (!parsed.success) {
    throw new TendbError(
      `GET /projects answered something this skill doesn't understand: ${parsed.error.message}`,
    );
  }
  return parsed.data;
}

const listed = (projects: readonly ProjectView[]): string =>
  projects.map((p) => `${p.name} (${p.id})`).join(', ');

function found(
  projects: readonly ProjectView[],
  ref: string,
  project: ProjectView | undefined,
): ProjectView {
  if (!project) throw new TendbError(`No project ${ref}. Projects: ${listed(projects)}`);
  return project;
}

/** The project a command line names, by id or by name; throws listing the projects when none matches. */
export async function projectByRef(deps: CommandDeps, ref: string): Promise<ProjectView> {
  const projects = await projectsOf(deps);
  const project = projects.find((p) => p.id === ref) ?? projects.find((p) => p.name === ref);
  return found(projects, ref, project);
}

/** As `projectByRef`, but a name two projects share is refused: an answer about the wrong one would mislead. */
export async function onlyProjectByRef(deps: CommandDeps, ref: string): Promise<ProjectView> {
  const projects = await projectsOf(deps);
  const byId = projects.find((p) => p.id === ref);
  if (byId) return byId;
  const named = projects.filter((p) => p.name === ref);
  if (named.length > 1) {
    throw new TendbError(`More than one project is named ${ref}: ${listed(named)}. Use an id.`);
  }
  return found(projects, ref, named[0]);
}
