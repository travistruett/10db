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
import { PageIntro, GuideLink } from '../../shell/page-intro';
import { usePageGuide } from '../../shell/page-guide';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { TitleRow } from '../../shell/title-row';
import { startingChecked, type CheckedAgainst } from './check-against';
import { RADAR_GUIDE, RadarGuide } from './radar-guide';
import { RecentReports, ToRead } from './report-lists';
import { ResearchBox } from './research-box';
import { isReadyToRead } from './run-words';
import { StarterCards } from './starter-topics';
import { useSeenReports } from './seen-reports';

/** Recent reports show this many runs. */
const RECENT = 10;

/**
 * Radar's home: Check something now (the Research It box), the reports waiting to be read, Keep watching (the
 * starters) until a topic is saved, and the recent reports.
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
  const toRead = all.filter(isReadyToRead);
  const loaded = runs.data !== undefined && topics !== undefined;
  // A draft isn't watching anything yet, so the starters stay until a topic is saved.
  const watching = topics?.some((t) => t.state !== TopicState.Draft) === true;
  return (
    <Container size={ContentWidth.Page} w="100%">
      <TitleRow title="Radar" />
      <Stack gap="lg">
        <PageIntro
          description="Radar keeps up with releases, posts and practices, and tells you what they mean for your projects."
          guide={<GuideLink onOpen={guide.opener.onOpen}>{RADAR_GUIDE}</GuideLink>}
        />
        <section aria-labelledby="radar-check-now">
          <Text
            id="radar-check-now"
            fz={14}
            fw={600}
            c="var(--mantine-color-bright)"
            component="h2"
            m={0}
          >
            Check something now
          </Text>
          <Text size="sm" c="dimmed" mt={4} mb="sm">
            Paste a link or a release note, or ask a question. Radar reads it against the project’s
            code, goals and open tasks and files a report. Nothing goes on your Board until you say
            so.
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
        ) : (
          <>
            {toRead.length > 0 ? <ToRead runs={toRead} projects={projects} seen={seen} /> : null}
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
                <Text size="sm" c="dimmed" mt={4} mb="sm">
                  A topic checks on a rhythm and files a report when something changed. Start from
                  one of these, or use New Topic in the panel.
                </Text>
                <StarterCards project={railProject} />
              </section>
            )}
            {all.length === 0 ? null : (
              <RecentReports runs={all.slice(0, RECENT)} projects={projects} />
            )}
          </>
        )}
      </Stack>
      <RadarGuide guide={guide} />
    </Container>
  );
}
