import type { ProjectDto } from '@10db/contracts';
import { listDecisions, type DbReader } from '@10db/db';
import { principlesBrief } from '../knowledge';

/** The most current decisions one project contributes. */
const DECISIONS_PER_PROJECT = 25;

/**
 * What the builder has already decided, for the projects a run reads: each one's standing rules and its
 * current decisions, so a finding can be set aside as already decided and name the decision.
 */
export function radarKnowledge(
  db: DbReader,
  projects: readonly Pick<ProjectDto, 'id' | 'name'>[],
): string {
  const seen = new Set<string>();
  const sections: string[] = [];
  for (const project of projects) {
    const rules = principlesBrief(db, project.id);
    const decisions = listDecisions(db, { projectId: project.id })
      .filter((d) => !seen.has(d.id))
      .slice(0, DECISIONS_PER_PROJECT);
    for (const d of decisions) seen.add(d.id);
    const lines = [
      ...(rules === '' ? [] : [rules]),
      ...(decisions.length === 0
        ? []
        : ['Decisions:', ...decisions.map((d) => `- ${d.id}: ${d.question} -> ${d.choice}`)]),
    ];
    if (lines.length > 0) sections.push(`### ${project.name}\n${lines.join('\n')}`);
  }
  return sections.join('\n\n');
}
