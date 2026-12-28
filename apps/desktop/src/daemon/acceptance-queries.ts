import { AcceptanceFigures, type ProjectId, type RigorFiguresPeriod } from '@10db/contracts';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { readJson } from './client';
import { useDaemon } from './provider';

export const acceptanceFiguresKeys = {
  all: ['acceptance-figures'],
  period: (projectId: ProjectId, days: RigorFiguresPeriod) =>
    ['acceptance-figures', projectId, days] as const,
} as const;

/** What acceptance did for the project in the last `days` days, and whether it is checking. */
export function useAcceptanceFigures(projectId: ProjectId, days: RigorFiguresPeriod) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: acceptanceFiguresKeys.period(projectId, days),
    queryFn: async () =>
      readJson(
        await client.projects[':projectId']['acceptance-figures'].$get({
          param: { projectId },
          query: { days: String(days) },
        }),
        AcceptanceFigures,
      ),
    placeholderData: keepPreviousData,
  });
}
