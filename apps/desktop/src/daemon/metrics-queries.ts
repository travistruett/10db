import { MetricsDto, type MetricsPeriod, type ProjectId } from '@10db/contracts';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { readJson } from './client';
import { useDaemon } from './provider';

export const metricsKeys = {
  all: ['metrics'],
  period: (projectId: ProjectId, days: MetricsPeriod) => ['metrics', projectId, days] as const,
} as const;

/** The project's figures for the last `days` days beside the period before; tasks finishing and cards move them. */
export function useMetrics(projectId: ProjectId, days: MetricsPeriod) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: metricsKeys.period(projectId, days),
    queryFn: async () =>
      readJson(
        await client.projects[':projectId'].metrics.$get({
          param: { projectId },
          query: { days: String(days) },
        }),
        MetricsDto,
      ),
    // The figures stay up while another period loads.
    placeholderData: keepPreviousData,
  });
}
