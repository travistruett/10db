import { z } from 'zod';
import { ProjectView } from './api-views';
import type { CommandDeps } from './commands';
import { TendbError } from './errors';

/** The project a command line names, by id or by name; throws listing the projects when none matches. */
export async function projectByRef(deps: CommandDeps, ref: string): Promise<ProjectView> {
  const raw = await deps.api('GET', '/projects');
  const parsed = z.array(ProjectView).safeParse(raw);
  if (!parsed.success) {
    throw new TendbError(
      `GET /projects answered something this skill doesn't understand: ${parsed.error.message}`,
    );
  }
  const projects = parsed.data;
  const project = projects.find((p) => p.id === ref) ?? projects.find((p) => p.name === ref);
  if (!project) {
    throw new TendbError(
      `No project ${ref}. Projects: ${projects.map((p) => `${p.name} (${p.id})`).join(', ')}`,
    );
  }
  return project;
}
