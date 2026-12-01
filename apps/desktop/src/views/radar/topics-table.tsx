import {
  TopicState,
  type ProjectViewDto,
  type ResearchRunDto,
  type ResearchTopicDto,
} from '@10db/contracts';
import { Group, Stack, Text } from '@mantine/core';
import { useElementSize } from '@mantine/hooks';
import { Link } from '@tanstack/react-router';
import { DataTable, type DataTableColumn } from 'mantine-datatable';
import { RaisedPanel } from '../../shell/raised-panel';
import { useNow } from '../../shell/relative';
import { tokenWords } from './run-words';
import {
  actedOnWords,
  lastWords,
  nextWords,
  rhythmWords,
  topicName,
  topicScope,
} from './topic-words';

/** Under this width of the table Last and Per run go. */
const NARROW_PX = 720;

/** What a run of the topic costs on average, from its filed reports; a dash before any. */
function perRunWords(topic: ResearchTopicDto, runs: readonly ResearchRunDto[]): string {
  const costs = runs
    .filter((run) => run.topicId === topic.id && run.tokens !== null)
    .map((run) => run.tokens ?? 0);
  if (costs.length === 0) return '—';
  return tokenWords(Math.round(costs.reduce((sum, n) => sum + n, 0) / costs.length));
}

function firstLine(text: string): string {
  return text.split('\n')[0]?.trim() ?? '';
}

/** The Topics table under Ready to Read: each topic with its rhythm, last and next run, and what was acted on. */
export function TopicsTable({
  topics,
  runs,
  projects,
}: {
  readonly topics: readonly ResearchTopicDto[];
  readonly runs: readonly ResearchRunDto[];
  readonly projects: readonly ProjectViewDto[];
}) {
  const now = useNow();
  const { ref, width } = useElementSize();
  const narrow = width > 0 && width < NARROW_PX;
  const columns: DataTableColumn<ResearchTopicDto>[] = [
    {
      accessor: 'name',
      title: 'Topic',
      width: '100%',
      render: (topic) => (
        <Stack gap={0} miw={0}>
          <Link
            to="/radar/topics/$topicId"
            params={{ topicId: topic.id }}
            style={{
              color: 'var(--mantine-color-bright)',
              textDecoration: 'none',
              fontSize: 'var(--mantine-font-size-sm)',
              opacity: topic.state === TopicState.Paused ? 0.6 : 1,
            }}
          >
            {topicName(topic)}
          </Link>
          <Text fz={12} c="dimmed" truncate>
            {[topicScope(topic, projects), firstLine(topic.objective)]
              .filter((part) => part !== '')
              .join(' · ')}
          </Text>
        </Stack>
      ),
    },
    {
      accessor: 'rhythm',
      title: 'Rhythm',
      noWrap: true,
      render: (topic) => rhythmWords(topic.rhythm) || '—',
    },
    ...(narrow
      ? []
      : [
          {
            accessor: 'lastRunAt',
            title: 'Last',
            noWrap: true,
            render: (topic: ResearchTopicDto) => lastWords(topic, now),
          } satisfies DataTableColumn<ResearchTopicDto>,
        ]),
    {
      accessor: 'nextDueAt',
      title: 'Next',
      noWrap: true,
      render: (topic) => (
        <Text size="sm" {...(topic.state === TopicState.Active ? {} : { c: 'dimmed' })}>
          {nextWords(topic)}
        </Text>
      ),
    },
    {
      accessor: 'actedOn',
      title: 'Acted on',
      noWrap: true,
      textAlign: 'right',
      render: (topic) => actedOnWords(topic),
    },
    ...(narrow
      ? []
      : [
          {
            accessor: 'perRun',
            title: 'Per run',
            noWrap: true,
            textAlign: 'right',
            render: (topic: ResearchTopicDto) => perRunWords(topic, runs),
          } satisfies DataTableColumn<ResearchTopicDto>,
        ]),
  ];
  return (
    <section aria-label="Topics" ref={ref}>
      <Group mb={8}>
        <Text fz={14} fw={600} c="var(--mantine-color-bright)" component="h2" m={0}>
          Topics
        </Text>
      </Group>
      <RaisedPanel>
        <DataTable<ResearchTopicDto>
          aria-label="Topics"
          records={[...topics]}
          columns={columns}
          idAccessor="id"
          backgroundColor="transparent"
          verticalSpacing="xs"
          horizontalSpacing="sm"
          highlightOnHover
        />
      </RaisedPanel>
    </section>
  );
}
