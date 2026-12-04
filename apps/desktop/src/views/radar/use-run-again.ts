import {
  AccountId,
  ResearchRunDto as RunDto,
  type ResearchProjects,
  type ResearchRunDto,
} from '@10db/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { readJson } from '../../daemon/client';
import { useDaemon } from '../../daemon/provider';
import { radarKeys, useStartResearchRun } from '../../daemon/radar-queries';

/** The projects a run read, as `POST /radar/runs` takes them, so a run can start again as it did. */
export function projectsOfRun(
  run: Pick<ResearchRunDto, 'allProjects' | 'projectIds'>,
): ResearchProjects {
  const [first, ...rest] = run.projectIds;
  return run.allProjects || first === undefined ? { all: true } : { ids: [first, ...rest] };
}

/**
 * Run Again: a one-off starts again with the same input over the same projects; a topic's report runs the topic
 * (its Run Now, which reports only what changed) so the new run is a report of the topic, not a one-off.
 */
export function useRunAgain(run: ResearchRunDto, onStarted: (run: ResearchRunDto) => void) {
  const start = useStartResearchRun();
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  const topicId = run.topicId;
  const topicRun = useMutation({
    meta: { quiet: true },
    mutationFn: async () =>
      topicId === null
        ? null
        : readJson(await client.radar.topics[':id'].run.$post({ param: { id: topicId } }), RunDto),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: radarKeys.all });
    },
  });
  const active = topicId === null ? start : topicRun;
  return {
    pending: active.isPending,
    error: active.isError ? active.error.message : null,
    start: (): void => {
      if (topicId === null)
        start.mutate(
          {
            text: run.input,
            projects: projectsOfRun(run),
            model: run.model,
            effort: run.effort,
            accountId: run.accountId === null ? null : AccountId.parse(run.accountId),
          },
          { onSuccess: onStarted },
        );
      else
        topicRun.mutate(undefined, {
          onSuccess: (started) => {
            if (started !== null) onStarted(started);
          },
        });
    },
  };
}
