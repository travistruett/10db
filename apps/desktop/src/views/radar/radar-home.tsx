import type { ProjectId, ProjectViewDto, ResearchRunDto, ResearchTopicDto } from '@10db/contracts';
import { ActionIcon, Alert, Container, Stack, Tooltip } from '@mantine/core';
import { IconSparkles } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { ContentWidth } from '../../shell/content-width';
import { GuideLink } from '../../shell/page-intro';
import { usePageGuide } from '../../shell/page-guide';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { TitleRow } from '../../shell/title-row';
import { ALL_PROJECTS, startingChecked, type CheckedAgainst } from './check-against';
import { RADAR_GUIDE, RadarGuide } from './radar-guide';
import { HomeReports, homeReports } from './report-lists';
import { ResearchBox } from './research-box';
import { NewTopicModal } from './new-topic-modal';
import { dropIdeaBox, keptIdeaBox } from './idea-box';
import { ideaQuestion, type TopicIdea } from './topic-idea';
import { isReadyToRead } from './run-words';
import { useSeenReports } from './seen-reports';

/** Home's title says what waits for the builder: the reports to read, or that nothing does. */
function homeTitle(listed: readonly ResearchRunDto[]): string {
  const toRead = listed.filter(isReadyToRead).length;
  if (listed.length === 0) return 'Nothing checked yet';
  if (toRead === 0) return 'Nothing new to act on';
  return toRead === 1 ? '1 report to read' : `${String(toRead)} reports to read`;
}

/**
 * Radar's home: the Check box with one line on what it does (and beside Check, Ideas: New Topic's
 * recommendations, templates and help), then the reports, those to read standing out.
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
  // Coming back from the editor's Back, the box is as it was left.
  const [back] = useState(keptIdeaBox);
  const [text, setText] = useState(back?.text ?? '');
  const [creating, setCreating] = useState(false);
  // An Ideas pick fills the box and waits there; clearing the box drops it.
  const [idea, setIdea] = useState<TopicIdea | null>(back?.idea ?? null);
  // Until the builder picks, the box's project follows the rail's.
  const [picked, setChecked] = useState<CheckedAgainst | null>(back?.checked ?? null);
  const checked = picked ?? startingChecked(railProject);
  const field = useRef<HTMLTextAreaElement | HTMLInputElement | null>(null);
  // The page opens with the cursor in the box.
  useEffect(() => {
    field.current?.focus();
    dropIdeaBox();
  }, []);
  // New Topic and Ideas follow this page's project picker: All projects is all of them, else the rail's project when
  // it is among the picks, else the first pick.
  const picks = checked.filter((value) => value !== ALL_PROJECTS);
  const pickedProjects = projects.filter((p) => picks.includes(p.id));
  const newTopicProject: ProjectId | null = checked.includes(ALL_PROJECTS)
    ? null
    : (pickedProjects.find((p) => p.id === railProject)?.id ??
      pickedProjects[0]?.id ??
      railProject);
  const all = runs.data ?? [];
  const loaded = runs.data !== undefined && topics !== undefined;
  return (
    <Container size={ContentWidth.Page} w="100%">
      <TitleRow title={loaded ? homeTitle(homeReports(all)) : null} />
      <Stack gap={32} pt="xs">
        <ResearchBox
          projects={projects}
          text={text}
          onText={(next) => {
            setText(next);
            if (next.trim() === '') setIdea(null);
          }}
          idea={idea}
          onIdea={setIdea}
          checked={checked}
          onChecked={setChecked}
          fieldRef={field}
          aside={<GuideLink onOpen={guide.opener.onOpen}>{RADAR_GUIDE}</GuideLink>}
          secondary={
            <Tooltip
              label="Ideas: templates and recommendations for what to watch, or help drafting a topic"
              position="left"
              openDelay={300}
            >
              <ActionIcon
                variant="default"
                size={36}
                aria-label="Ideas"
                onClick={() => {
                  setCreating(true);
                }}
              >
                <IconSparkles size={18} stroke={1.5} />
              </ActionIcon>
            </Tooltip>
          }
          onStarted={(run) => {
            void navigate({ to: '/radar/runs/$runId', params: { runId: run.id } });
          }}
        />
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
        onIdea={(picked) => {
          setIdea(picked);
          const project = picked.project ?? (checked.length === 1 ? checked[0] : undefined);
          const name = projects.find((p) => p.id === project)?.name ?? 'your project';
          setText(ideaQuestion(picked, name));
          if (picked.project !== null && !checked.includes(picked.project))
            setChecked([picked.project]);
          field.current?.focus();
        }}
        opened={creating}
        onClose={() => {
          setCreating(false);
        }}
        project={newTopicProject}
      />
      <RadarGuide guide={guide} />
    </Container>
  );
}
