import type { ResearchRunDto } from '@10db/contracts';
import { Text } from '@mantine/core';
import { Link, useNavigate } from '@tanstack/react-router';
import { DataTable, type DataTableColumn } from 'mantine-datatable';
import { RaisedPanel } from '../../shell/raised-panel';
import { useNow } from '../../shell/relative';
import { firstSentence, shortDate, stateWords, tokenWords } from './run-words';

/** A topic's reports, newest first: a row opens its report. */
export function TopicReports({ runs }: { readonly runs: readonly ResearchRunDto[] }) {
  const now = useNow();
  const navigate = useNavigate();
  if (runs.length === 0)
    return (
      <Text size="sm" c="dimmed">
        No reports yet. Run Now makes the first.
      </Text>
    );
  const columns: DataTableColumn<ResearchRunDto>[] = [
    {
      accessor: 'startedAt',
      title: 'Date',
      noWrap: true,
      render: (run) => (
        <Link
          to="/radar/runs/$runId"
          params={{ runId: run.id }}
          style={{ color: 'var(--mantine-color-bright)', textDecoration: 'none' }}
        >
          {shortDate(run.startedAt)}
        </Link>
      ),
    },
    {
      accessor: 'brief',
      title: 'Brief',
      ellipsis: true,
      width: '100%',
      render: (run) => (
        <Text size="sm" c="dimmed" truncate>
          {run.brief === null ? '' : firstSentence(run.brief)}
        </Text>
      ),
    },
    {
      accessor: 'tally',
      title: 'Findings',
      noWrap: true,
      render: (run) => {
        const parts = [
          run.tally.act > 0 ? `${String(run.tally.act)} to act on` : null,
          run.tally.try > 0 ? `${String(run.tally.try)} to try` : null,
          run.tally.watch > 0 ? `${String(run.tally.watch)} to watch` : null,
        ].filter((part): part is string => part !== null);
        return parts.length === 0 ? '—' : parts.join(' · ');
      },
    },
    {
      accessor: 'state',
      title: 'State',
      noWrap: true,
      render: (run) => (
        <Text size="sm" c="dimmed">
          {stateWords(run, now)}
        </Text>
      ),
    },
    {
      accessor: 'tokens',
      title: 'Cost',
      noWrap: true,
      textAlign: 'right',
      render: (run) => (run.tokens === null ? '—' : tokenWords(run.tokens)),
    },
  ];
  return (
    <RaisedPanel>
      <DataTable<ResearchRunDto>
        aria-label="Reports"
        records={[...runs]}
        columns={columns}
        idAccessor="id"
        backgroundColor="transparent"
        verticalSpacing="xs"
        horizontalSpacing="sm"
        highlightOnHover
        style={{ cursor: 'pointer' }}
        onRowClick={({ record }) => {
          void navigate({ to: '/radar/runs/$runId', params: { runId: record.id } });
        }}
      />
    </RaisedPanel>
  );
}
