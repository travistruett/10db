import { ProjectId } from '@10db/contracts';
import { z } from 'zod';
import { ProjectView } from './api-views';
import { read } from './checked-call';
import type { CommandDeps } from './commands';
import { TendbError } from './errors';

const projectsOf = (deps: CommandDeps): Promise<ProjectView[]> =>
  read(deps, '/projects', z.array(ProjectView));

const listed = (projects: readonly ProjectView[]): string =>
  projects.map((p) => `${p.name} (${p.id})`).join(', ');

/**
 * The projects `ref` names: the one with that ID, else every one with that name. An ID no project has names
 * none, even when a project's name spells it.
 */
export function projectsNamed<P extends { id: string; name: string }>(
  projects: readonly P[],
  ref: string,
): readonly P[] {
  const byId = projects.find((p) => p.id === ref);
  if (byId) return [byId];
  return ProjectId.safeParse(ref).success ? [] : projects.filter((p) => p.name === ref);
}

/** The one project `ref` names, refused in fixed words that show neither the ref nor another project. */
export function requireNamedProject<P extends { id: string; name: string }>(
  projects: readonly P[],
  ref: string,
): P {
  const [only, ...others] = projectsNamed(projects, ref);
  if (!only) throw new TendbError('No project has that ID or name. Run context to list them.');
  if (others.length > 0) {
    throw new TendbError('More than one project has that name. Give the ID, as context lists it.');
  }
  return only;
}

/** The project with exactly this ID, for what spends or already holds an ID: no name is read. */
export async function projectWithId(deps: CommandDeps, id: string): Promise<ProjectView> {
  const projects = await projectsOf(deps);
  const project = projects.find((p) => p.id === id);
  if (!project) {
    throw new TendbError(
      `No project has the ID ${id}. Give an exact project ID. Projects: ${listed(projects)}`,
    );
  }
  return project;
}

/**
 * The one project a command line names, by ID or by a name no other has: an answer about the wrong one would
 * mislead.
 */
export async function onlyProjectByRef(deps: CommandDeps, ref: string): Promise<ProjectView> {
  const projects = await projectsOf(deps);
  const named = projectsNamed(projects, ref);
  const [only] = named;
  if (!only) throw new TendbError(`No project ${ref}. Projects: ${listed(projects)}`);
  if (named.length > 1) {
    throw new TendbError(`More than one project is named ${ref}: ${listed(named)}. Use an id.`);
  }
  return only;
}
