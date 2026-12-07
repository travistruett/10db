import type { ReportWindowKind } from '@10db/contracts';
import { ReportDto, ReportReadDto } from '@10db/contracts';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { readJson } from './client';
import { useDaemon } from './provider';

export const reportKeys = {
  /** Every window: a card, a reading, a setting or a session moves what the Report says. */
  all: ['report'],
  window: (window: ReportWindowKind) => ['report', window] as const,
} as const;

/** The rolling Report over one window. */
export function useReport(window: ReportWindowKind) {
  const { client } = useDaemon();
  return useQuery({
    queryKey: reportKeys.window(window),
    queryFn: async () => readJson(await client.report.$get({ query: { window } }), ReportDto),
  });
}

/**
 * Marks the Report read up to `until`: the since-read window starts again. It is sent as the builder leaves the
 * Report, so its outcome is told by a notification, which outlives the view.
 */
export function useMarkReportRead() {
  const { client } = useDaemon();
  const queryClient = useQueryClient();
  return useMutation({
    // The window's own end, so what landed while the Report was open stays unread.
    mutationFn: async (until: string) =>
      readJson(await client.report.read.$post({ json: { until } }), ReportReadDto),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: reportKeys.all });
    },
    onError: (failure) => {
      notifications.show({
        color: 'red',
        title: "Couldn't mark the Report read",
        message: failure.message,
      });
    },
  });
}
