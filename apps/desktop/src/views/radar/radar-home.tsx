import {
  TopicState,
  type ProjectId,
  type ProjectViewDto,
  type ResearchRunDto,
  type ResearchTopicDto,
} from '@10db/contracts';
import { Alert, Container, Stack, Text } from '@mantine/core';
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
import { StarterButtons } from './starter-topics';
import { useSeenReports } from './seen-reports';

/**
 * Radar's home: the Research It box with one line on what it does, then the reports (those to read stand out),
 * then Keep watching (the starters) until a topic is saved.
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
  // A draft isn't watching anything yet, so the starters stay until a topic is saved.
  const watching = topics?.some((t) => t.state !== TopicState.Draft) === true;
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
            {watching ? null : (
              <section aria-labelledby="radar-keep-watching">
                <Text
                  id="radar-keep-watching"
                  fz={14}
                  fw={600}
                  c="var(--mantine-color-bright)"
                  component="h2"
                  m={0}
                >
                  Keep watching
                </Text>
                <Text fz={13} c="dimmed" mt={2} mb="sm">
                  A topic checks on a schedule or when a release ships, and files a report when
                  something changed.
                </Text>
                <StarterButtons project={railProject} />
              </section>
            )}
          </>
        )}
      </Stack>
      <RadarGuide guide={guide} />
    </Container>
  );
}
