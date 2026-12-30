import { ResearchRunState, type ResearchRunDto } from '@10db/contracts';
import { Badge, Table, Text } from '@mantine/core';
import { Link, useNavigate } from '@tanstack/react-router';
import { RaisedPanel } from '../../shell/raised-panel';
import { StackingTable } from '../../shell/record-table';
import { fromNow, useNow } from '../../shell/relative';
import { FindingPills } from './finding-pills';
import { firstSentence, isReadyToRead, stateWords } from './run-words';

/** The report's title and its one-line brief: a filed one reads as its brief's first sentence, then the rest. */
function reportWords(run: ResearchRunDto, now: number): { title: string; brief: string } {
  if (run.state === ResearchRunState.Failed) return { title: 'Failed', brief: run.error ?? '' };
  if (run.state === ResearchRunState.Queued || run.state === ResearchRunState.Running)
    return { title: stateWords(run, now), brief: '' };
  if (run.brief === null) return { title: stateWords(run, now), brief: '' };
  const title = firstSentence(run.brief);
  return { title, brief: run.brief.trim().slice(title.length).trim() };
}

/**
 * A topic's reports, newest first, in fixed columns that truncate, or a card each where it is narrow; the whole row
 * opens its report.
 */
export function TopicReports({ runs }: { readonly runs: readonly ResearchRunDto[] }) {
  const now = useNow();
  const navigate = useNavigate();
  if (runs.length === 0)
    return (
      <Text size="sm" c="dimmed">
        No reports yet. Run Now makes the first.
      </Text>
    );
  return (
    <RaisedPanel>
      <StackingTable minWidth={560}>
        <Table layout="fixed" highlightOnHover aria-label="Reports" verticalSpacing="xs">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Report</Table.Th>
              <Table.Th w={210}>Findings</Table.Th>
              <Table.Th w={150}>When</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {runs.map((run) => {
              const { title, brief } = reportWords(run, now);
              const filed =
                run.state === ResearchRunState.Filed || run.state === ResearchRunState.CutShort;
              return (
                <Table.Tr
                  key={run.id}
                  style={{ cursor: 'pointer' }}
                  onClick={() => {
                    void navigate({ to: '/radar/runs/$runId', params: { runId: run.id } });
                  }}
                >
                  <Table.Td data-lead>
                    <Text
                      size="sm"
                      c="var(--mantine-color-bright)"
                      truncate
                      style={{ display: 'block' }}
                    >
                      <Link
                        to="/radar/runs/$runId"
                        params={{ runId: run.id }}
                        style={{ color: 'inherit', textDecoration: 'none' }}
                      >
                        {title}
                      </Link>
                    </Text>
                    {brief === '' ? null : (
                      <Text size="xs" c="dimmed" truncate>
                        {brief}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td data-label="Findings">
                    {isReadyToRead(run) ? (
                      <FindingPills act={run.openAct} tryCount={run.openTry} />
                    ) : filed ? (
                      <Badge size="sm" variant="outline" color="gray" tt="none">
                        {stateWords(run, now)}
                      </Badge>
                    ) : (
                      <Text size="xs" c="dimmed">
                        —
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td data-label="When">
                    <Text size="sm" c="dimmed" truncate>
                      {fromNow(run.startedAt, now)}
                    </Text>
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
      </StackingTable>
    </RaisedPanel>
  );
}
