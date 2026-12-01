import { ResearchRunState, type ProjectViewDto, type ResearchRunDto } from '@10db/contracts';
import { Badge, Box, Group, Stack, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { useTopicNames } from '../../daemon/radar-topic-queries';
import { RaisedPanel } from '../../shell/raised-panel';
import { fromNow, useNow } from '../../shell/relative';
import { FindingPills } from './finding-pills';
import { runLabel } from './run-label';
import { scopeWords } from './run-scope';
import { runBriefLine, stateWords } from './run-words';
import classes from './report-lists.module.css';

function Head({ title, note }: { readonly title: string; readonly note?: string }) {
  return (
    <Group mb={8} gap="xs" align="baseline">
      <Text fz={14} fw={600} c="var(--mantine-color-bright)" component="h2" m={0}>
        {title}
      </Text>
      {note === undefined ? null : (
        <Text fz={12} c="dimmed">
          {note}
        </Text>
      )}
    </Group>
  );
}

/** One card per report with an open Act or Try finding: its name, its pills, a line of its brief, its project and when. */
export function ToRead({
  runs,
  projects,
  seen,
}: {
  readonly runs: readonly ResearchRunDto[];
  readonly projects: readonly ProjectViewDto[];
  readonly seen: ReadonlySet<string>;
}) {
  const now = useNow();
  const names = useTopicNames();
  return (
    <section aria-label="To read">
      <Head title="To read" note={String(runs.length)} />
      <Stack gap="xs">
        {runs.map((run) => (
          <Link
            key={run.id}
            to="/radar/runs/$runId"
            params={{ runId: run.id }}
            className={classes['card']}
          >
            <Group justify="space-between" wrap="nowrap" gap="sm">
              <Text size="sm" c="var(--mantine-color-bright)" fw={500} truncate>
                {runLabel(run, names)}
              </Text>
              <Group gap="xs" wrap="nowrap" style={{ flex: 'none' }}>
                {seen.has(run.id) ? null : (
                  <Badge size="xs" variant="light" color="gray" tt="none">
                    New
                  </Badge>
                )}
                <FindingPills act={run.openAct} tryCount={run.openTry} />
              </Group>
            </Group>
            <Text size="xs" c="dimmed" truncate>
              {runBriefLine(run)}
            </Text>
            <Text size="xs" c="dimmed">
              {`${scopeWords(run, projects)} · ${fromNow(run.startedAt, now)}`}
            </Text>
          </Link>
        ))}
      </Stack>
    </section>
  );
}

/** The last runs in fixed columns: name, project, pills or what became of it, and when. The whole row opens. */
export function RecentReports({
  runs,
  projects,
}: {
  readonly runs: readonly ResearchRunDto[];
  readonly projects: readonly ProjectViewDto[];
}) {
  const now = useNow();
  const names = useTopicNames();
  if (runs.length === 0) return null;
  return (
    <section aria-label="Recent reports">
      <Head title="Recent reports" />
      <RaisedPanel>
        {runs.map((run) => {
          const filed =
            run.state === ResearchRunState.Filed || run.state === ResearchRunState.CutShort;
          return (
            <Link
              key={run.id}
              to="/radar/runs/$runId"
              params={{ runId: run.id }}
              className={classes['row']}
            >
              <Text size="sm" c="var(--mantine-color-bright)" truncate>
                {runLabel(run, names)}
              </Text>
              <Text size="sm" c="dimmed" truncate>
                {scopeWords(run, projects)}
              </Text>
              <Box>
                {filed ? (
                  <FindingPills act={run.tally.act} tryCount={run.tally.try} />
                ) : (
                  <Text size="xs" c="dimmed">
                    {stateWords(run, now)}
                  </Text>
                )}
              </Box>
              <Text size="xs" c="dimmed" ta="right">
                {fromNow(run.startedAt, now)}
              </Text>
            </Link>
          );
        })}
      </RaisedPanel>
    </section>
  );
}
