import {
  FindingState,
  type RadarUpdate as RadarUpdateDto,
  type ResearchFindingDto,
  type ResearchRunDto,
} from '@10db/contracts';
import { Alert, Box, Button, Group, Paper, Stack, Text } from '@mantine/core';
import { IconRadar2 } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';
import { Markdown } from '../../conversation';
import { useProjects } from '../../daemon/queries';
import { useResearchRun } from '../../daemon/radar-queries';
import { FindingActions } from '../radar/finding-actions';
import { TagBadge } from '../radar/finding-list';
import { outcomeWords } from '../radar/finding-outcome';
import { reportItems, tagOf } from '../radar/report-items';
import { isFolded } from '../radar/run-words';
import { markReportSeen } from '../radar/seen-reports';
import { CardLinkButton } from './card-actions';
import { UpdatePage, useHasWindowPages } from './update-page';
import { useViewTask } from './view-task';

function Finding({
  finding,
  run,
}: {
  readonly finding: ResearchFindingDto;
  readonly run: ResearchRunDto;
}) {
  const projects = useProjects().data ?? [];
  const viewTask = useViewTask();
  const taskId = finding.taskId;
  const settled = isFolded(finding.state);
  return (
    <Paper component="article" withBorder p="md" aria-label={finding.title}>
      <Stack gap="xs">
        <Group gap="sm" wrap="nowrap" align="flex-start">
          <Text fw={600} c="bright" style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
            {finding.title}
          </Text>
          <Box style={{ flex: 'none' }}>
            <TagBadge tag={tagOf({ kind: 'finding', id: finding.id, finding })} />
          </Box>
        </Group>
        {settled ? (
          <Group gap="sm">
            <Text size="sm" c="dimmed" role="status">
              {outcomeWords(finding.state)}
            </Text>
            {finding.state === FindingState.Tasked && taskId !== null ? (
              <Button
                size="xs"
                variant="default"
                onClick={() => {
                  viewTask(taskId);
                }}
              >
                View Task
              </Button>
            ) : null}
          </Group>
        ) : (
          <>
            <Box fz="sm">
              <Markdown text={finding.whatChanged} />
            </Box>
            <Box fz="sm" c="dimmed">
              <Markdown text={`Next: ${finding.nextStep}`} />
            </Box>
            <FindingActions finding={finding} run={run} projects={projects} />
          </>
        )}
      </Stack>
    </Paper>
  );
}

/** A Radar report in the Inbox: its summary and each finding, to act on here; the whole report is Radar's. */
export function RadarUpdate({ update }: { readonly update: RadarUpdateDto }) {
  const report = useResearchRun(update.runId);
  const navigate = useNavigate();
  const windowPages = useHasWindowPages();
  // Read here is read in Radar too, so its New mark goes.
  useEffect(() => {
    markReportSeen(update.runId);
  }, [update.runId]);
  const detail = report.data;
  return (
    <UpdatePage
      update={update}
      icon={IconRadar2}
      kind="Radar"
      projectId={update.projectId}
      start={[
        windowPages ? (
          <CardLinkButton
            label="Open in Radar"
            onClick={() => {
              void navigate({ to: '/radar/runs/$runId', params: { runId: update.runId } });
            }}
          />
        ) : null,
      ]}
    >
      {report.error ? (
        <Alert color="red" title="Couldn't load the report">
          {report.error.message}
        </Alert>
      ) : null}
      {detail === undefined || detail === null ? null : (
        <>
          {detail.run.brief === null ? null : (
            <Box fz="sm">
              <Markdown text={detail.run.brief} />
            </Box>
          )}
          {reportItems(detail.run, detail.findings).map((item) =>
            item.kind === 'finding' ? (
              <Finding key={item.id} finding={item.finding} run={detail.run} />
            ) : null,
          )}
        </>
      )}
    </UpdatePage>
  );
}
