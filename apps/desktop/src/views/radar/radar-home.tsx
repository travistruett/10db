import type { ProjectId, ProjectViewDto, ResearchRunDto, ResearchTopicDto } from '@10db/contracts';
import { Alert, Container, Stack, Text } from '@mantine/core';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { ContentWidth } from '../../shell/content-width';
import { PageIntro, GuideLink } from '../../shell/page-intro';
import { usePageGuide } from '../../shell/page-guide';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { TitleRow } from '../../shell/title-row';
import { startingChecked, type CheckedAgainst } from './check-against';
import { RADAR_GUIDE, RadarGuide } from './radar-guide';
import { RecentReports, ToRead } from './report-lists';
import { ResearchBox } from './research-box';
import { isReadyToRead } from './run-words';
import { NewTopicButton, StarterCards } from './starter-topics';
import { nextWords, topicName } from './topic-words';
import { useSeenReports } from './seen-reports';

/** Recent reports show this many runs. */
const RECENT = 10;

/** The line under To read when nothing is waiting: when the next topic checks. */
function caughtUp(topics: readonly ResearchTopicDto[]): string {
  const next = topics
    .filter((t) => t.nextDueAt !== null)
    .sort((a, b) => (a.nextDueAt ?? '').localeCompare(b.nextDueAt ?? ''))[0];
  return next === undefined
    ? 'You’re caught up.'
    : `You’re caught up. Next: ${topicName(next)}, ${nextWords(next)}.`;
}

/**
 * Radar's home asks one thing at a time: Ask once (the Research It box), then Keep watching (the starters) while
 * there are no topics or runs, else what is waiting to read and the recent reports.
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
  /** The rail's project, where Check against starts and a new topic is made. */
  readonly railProject: ProjectId | null;
}) {
  const navigate = useNavigate();
  const guide = usePageGuide(RADAR_GUIDE);
  const seen = useSeenReports();
  const [text, setText] = useState('');
  // Until the builder picks, Check against follows the rail's project.
  const [picked, setChecked] = useState<CheckedAgainst | null>(null);
  const checked = picked ?? startingChecked(railProject);
  const field = useRef<HTMLTextAreaElement | null>(null);
  // The page opens with the cursor in the box.
  useEffect(() => {
    field.current?.focus();
  }, []);
  const all = runs.data ?? [];
  const toRead = all.filter(isReadyToRead);
  const loaded = runs.data !== undefined && topics !== undefined;
  const empty = loaded && all.length === 0 && topics.length === 0;
  return (
    <Container size={ContentWidth.Page} w="100%">
      <TitleRow title="Radar" />
      <Stack gap="lg">
        <PageIntro
          description="Standing research on what changes in the world, checked against your projects."
          guide={<GuideLink onOpen={guide.opener.onOpen}>{RADAR_GUIDE}</GuideLink>}
          actions={<NewTopicButton project={railProject} />}
        />
        <section aria-label="Ask once">
          <Text fz={14} fw={600} c="var(--mantine-color-bright)" component="h2" mb={8}>
            Ask once
          </Text>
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
        </section>
        {runs.error !== null ? (
          <Alert color="red" title="Couldn't load Radar">
            {runs.error.message}
          </Alert>
        ) : runs.isPending || !loaded ? (
          <PageLoading shape={PageLoadingShape.List} rows={3} label="Loading Radar" />
        ) : empty ? (
          <section aria-label="Keep watching">
            <Text fz={14} fw={600} c="var(--mantine-color-bright)" component="h2" mb={8}>
              Keep watching
            </Text>
            <Text size="xs" c="dimmed" mb="sm">
              Start a topic from one of these, or make your own.
            </Text>
            <StarterCards project={railProject} />
          </section>
        ) : (
          <>
            {toRead.length > 0 ? (
              <ToRead runs={toRead} projects={projects} seen={seen} />
            ) : topics.length > 0 ? (
              <Text size="sm" c="dimmed">
                {caughtUp(topics)}
              </Text>
            ) : null}
            <RecentReports runs={all.slice(0, RECENT)} projects={projects} />
          </>
        )}
      </Stack>
      <RadarGuide guide={guide} />
    </Container>
  );
}
