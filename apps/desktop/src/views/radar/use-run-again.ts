import type { ResearchProjects, ResearchRunDto } from '@10db/contracts';
import { useStartResearchRun } from '../../daemon/radar-queries';

/** The projects a run read, as `POST /radar/runs` takes them, so a run can start again as it did. */
function projectsOfRun(run: Pick<ResearchRunDto, 'allProjects' | 'projectIds'>): ResearchProjects {
  const [first, ...rest] = run.projectIds;
  return run.allProjects || first === undefined ? { all: true } : { ids: [first, ...rest] };
}

/** Run Again: the same input over the same projects, going to the new run. */
export function useRunAgain(run: ResearchRunDto, onStarted: (run: ResearchRunDto) => void) {
  const start = useStartResearchRun();
  return {
    pending: start.isPending,
    error: start.isError ? start.error.message : null,
    start: (): void => {
      start.mutate({ text: run.input, projects: projectsOfRun(run) }, { onSuccess: onStarted });
    },
  };
}
