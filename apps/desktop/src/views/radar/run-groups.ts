import type { ProjectId, ResearchRunDto } from '@10db/contracts';
import { isReadyToRead, runName } from './run-words';

/** The runs a project filter keeps: the ones that read that project, or every project. */
export function runsFor(runs: readonly ResearchRunDto[], project: ProjectId | null) {
  return project === null
    ? runs
    : runs.filter((run) => run.allProjects || run.projectIds.includes(project));
}

/** The runs a panel's search keeps, by name. */
export function runsNamed(runs: readonly ResearchRunDto[], query: string) {
  const q = query.trim().toLowerCase();
  return q === '' ? runs : runs.filter((run) => runName(run.input).toLowerCase().includes(q));
}

export interface RunGroups {
  /** Reports with an open Act or Try finding. */
  readonly ready: readonly ResearchRunDto[];
  /** Every other run. */
  readonly rest: readonly ResearchRunDto[];
}

/** Runs are newest first already; the groups keep that order. */
export function groupRuns(runs: readonly ResearchRunDto[]): RunGroups {
  return {
    ready: runs.filter(isReadyToRead),
    rest: runs.filter((run) => !isReadyToRead(run)),
  };
}
