import { claimTemplateIdeaBox } from './idea-box';
import {
  TopicState,
  type ProjectId,
  type ProjectViewDto,
  type ResearchProjects,
  type ResearchRunId,
  type ResearchTopicId,
  type TopicStarterId,
} from '@10db/contracts';
import { Alert, Button, Container } from '@mantine/core';
import { IconRadar2 } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { useResearchRun } from '../../daemon/radar-queries';
import { useResearchTopic, useStartTopicDraft } from '../../daemon/radar-topic-queries';
import { ContentWidth } from '../../shell/content-width';
import { EmptyState } from '../../shell/empty-state';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { useSelectedProject } from '../../shell/selected-project';
import { TitleRow } from '../../shell/title-row';
import { NewTopic } from './new-topic';
import { TopicPage } from './topic-page';
import { projectsOfRun } from './use-run-again';

/**
 * `/radar/topics/new`: starts the draft, then goes to the draft's own address, so a reload
 * finds the same draft and never makes a second. Track This names the one-off run the draft starts from.
 */
function StartDraft({
  projects,
  project,
  from,
  starter,
  help,
}: {
  readonly projects: readonly ProjectViewDto[];
  readonly project: ProjectId | null;
  readonly from: ResearchRunId | undefined;
  readonly starter: TopicStarterId | undefined;
  readonly help: boolean;
}) {
  const navigate = useNavigate();
  const loadingProjects = useSelectedProject().projects.isPending;
  const start = useStartTopicDraft();
  const seed = useResearchRun(from ?? null);
  // Each attempt starts one draft; Retry after a failure is the next attempt.
  const [attempt, setAttempt] = useState(0);
  const [tried] = useState(() => new Set<number>());
  const waiting = from !== undefined && seed.data === undefined && !seed.isError;
  useEffect(() => {
    if (tried.has(attempt) || waiting || projects.length === 0) return;
    tried.add(attempt);
    const [first] = projects;
    const chosen: ResearchProjects =
      seed.data !== undefined && seed.data !== null
        ? projectsOfRun(seed.data.run)
        : project !== null
          ? { ids: [project] }
          : first === undefined
            ? { all: true }
            : { ids: [first.id] };
    const text = seed.data?.run.input;
    start.mutate(
      {
        projects: chosen,
        ...(text === undefined ? {} : { seedText: text }),
        ...(starter === undefined ? {} : { starter }),
      },
      {
        onSuccess: (draft) => {
          claimTemplateIdeaBox(draft.id, starter);
          void navigate({
            to: '/radar/topics/$topicId',
            params: { topicId: draft.id },
            search: {
              ...(starter === undefined ? {} : { starter }),
              ...(help ? { help: 1 as const } : {}),
            },
            replace: true,
          });
        },
      },
    );
    // Starting is once per attempt; the effect reads the values at the time they are ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, projects.length, attempt]);
  if (projects.length === 0 && !loadingProjects)
    return (
      <Container size={ContentWidth.Reading} w="100%">
        <TitleRow title="New Topic" />
        <EmptyState icon={IconRadar2} title="Add a project first">
          A topic checks what it finds against a project&apos;s files and decisions. Add a project
          on the Board, then come back.
        </EmptyState>
      </Container>
    );
  return (
    <Container size={ContentWidth.Reading} w="100%">
      <TitleRow title="New Topic" />
      {start.isError ? (
        <Alert color="red" title="Couldn't start the topic">
          {start.error.message}
          <div>
            <Button
              mt="xs"
              size="compact-sm"
              variant="default"
              onClick={() => {
                start.reset();
                setAttempt(attempt + 1);
              }}
            >
              Retry
            </Button>
          </div>
        </Alert>
      ) : (
        <PageLoading shape={PageLoadingShape.Lines} label="Starting the draft" />
      )}
    </Container>
  );
}

/** A topic's address: a draft is New Topic's workspace, a saved topic its page. */
function Existing({
  topicId,
  projects,
  starter,
  recommended,
  help,
}: {
  readonly topicId: ResearchTopicId;
  readonly projects: readonly ProjectViewDto[];
  readonly starter: TopicStarterId | undefined;
  readonly recommended: boolean;
  readonly help: boolean;
}) {
  const topic = useResearchTopic(topicId).data?.topic;
  if (topic?.state === TopicState.Draft)
    return (
      <NewTopic
        topicId={topicId}
        projects={projects}
        starter={starter}
        recommended={recommended}
        help={help}
      />
    );
  return <TopicPage topicId={topicId} projects={projects} />;
}

export function TopicRoute({
  topicId,
  projects,
  project,
  from,
  starter,
  recommended,
  help,
}: {
  readonly topicId: ResearchTopicId | 'new';
  readonly projects: readonly ProjectViewDto[];
  readonly project: ProjectId | null;
  readonly from: ResearchRunId | undefined;
  readonly starter: TopicStarterId | undefined;
  /** The draft came from a recommendation for its project. */
  readonly recommended: boolean;
  /** Opens the draft with Help Me Draft docked. */
  readonly help: boolean;
}) {
  return topicId === 'new' ? (
    <StartDraft projects={projects} project={project} from={from} starter={starter} help={help} />
  ) : (
    <Existing
      topicId={topicId}
      projects={projects}
      starter={starter}
      recommended={recommended}
      help={help}
    />
  );
}
