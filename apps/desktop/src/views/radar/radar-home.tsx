import type { ProjectId, ProjectViewDto, ResearchRunDto, ResearchTopicDto } from '@10db/contracts';
import { ActionIcon, Alert, Container, Stack, Text, Tooltip } from '@mantine/core';
import { IconClockPlus } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { ContentWidth } from '../../shell/content-width';
import { GuideLink } from '../../shell/page-intro';
import { usePageGuide } from '../../shell/page-guide';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { TitleRow } from '../../shell/title-row';
import { startingChecked, type CheckedAgainst } from './check-against';
import { RADAR_GUIDE, RadarGuide } from './radar-guide';
import { HomeReports, homeReports } from './report-lists';
import { ResearchBox } from './research-box';
import { NewTopicModal } from './new-topic-modal';
import { useSeenReports } from './seen-reports';

/**
 * Radar's home: the Research It box with one line on what it does (and beside Research It, New Topic's
 * templates and help), then the reports, those to read standing out.
 */
export function RadarHome({
  runs,
  topics,
  projects,
  railProject,
}: {
  readonly runs: {
    readonly data: readonly ResearchRunDto[] | undefined;
    readonly isPending: boolean;
    readonly error: Error | null;
  };
  /** Undefined while the topics are read. */
  readonly topics: readonly ResearchTopicDto[] | undefined;
  readonly projects: readonly ProjectViewDto[];
  /** The rail's project, where the box's project starts and a new topic is made. */
  readonly railProject: ProjectId | null;
}) {
  const navigate = useNavigate();
  const guide = usePageGuide(RADAR_GUIDE);
  const seen = useSeenReports();
  const [text, setText] = useState('');
  const [creating, setCreating] = useState(false);
  // Until the builder picks, the box's project follows the rail's.
  const [picked, setChecked] = useState<CheckedAgainst | null>(null);
  const checked = picked ?? startingChecked(railProject);
  const field = useRef<HTMLTextAreaElement | null>(null);
  // The page opens with the cursor in the box.
  useEffect(() => {
    field.current?.focus();
  }, []);
  const all = runs.data ?? [];
  const loaded = runs.data !== undefined && topics !== undefined;
  return (
    <Container size={ContentWidth.Page} w="100%">
      <TitleRow title="Radar" />
      <Stack gap={32} pt="xs">
        <Stack gap={8}>
          <ResearchBox
            projects={projects}
            text={text}
            onText={setText}
            checked={checked}
            onChecked={setChecked}
            fieldRef={field}
            secondary={
              <Tooltip label="New topic: a template, or draft one with help" openDelay={300}>
                <ActionIcon
                  variant="default"
                  size={36}
                  aria-label="New Topic"
                  onClick={() => {
                    setCreating(true);
                  }}
                >
                  <IconClockPlus size={18} stroke={1.5} />
                </ActionIcon>
              </Tooltip>
            }
            onStarted={(run) => {
              void navigate({ to: '/radar/runs/$runId', params: { runId: run.id } });
            }}
          />
          <Text fz={13} c="dimmed" px={4}>
            Radar checks it against the project’s code, goals and open tasks, then files a report.{' '}
            <GuideLink onOpen={guide.opener.onOpen}>{RADAR_GUIDE}</GuideLink>
          </Text>
        </Stack>
        {runs.error !== null ? (
          <Alert color="red" title="Couldn't load Radar">
            {runs.error.message}
          </Alert>
        ) : runs.isPending || !loaded ? (
          <PageLoading shape={PageLoadingShape.List} rows={3} label="Loading Radar" />
        ) : (
          <>
            {all.length === 0 ? null : (
              <HomeReports runs={homeReports(all)} projects={projects} seen={seen} />
            )}
          </>
        )}
      </Stack>
      <NewTopicModal
        opened={creating}
        onClose={() => {
          setCreating(false);
        }}
        project={railProject}
      />
      <RadarGuide guide={guide} />
    </Container>
  );
}
