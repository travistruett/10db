import { TopicState, type ProjectViewDto, type ResearchTopicDetailDto } from '@10db/contracts';
import { Alert, Button, Container, Group, Menu, ActionIcon, Stack, Text } from '@mantine/core';
import { IconDots, IconRadar2 } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { DaemonRequestError } from '../../daemon/client';
import {
  useDeleteTopic,
  usePatchTopic,
  useResearchTopic,
  useRunTopic,
  useSetTopicPaused,
} from '../../daemon/radar-topic-queries';
import { ConfirmModal } from '../../shell/confirm-modal';
import { ContentWidth } from '../../shell/content-width';
import { EmptyState } from '../../shell/empty-state';
import { PageIntro } from '../../shell/page-intro';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { ScopeBadge } from '../../shell/scope-badge';
import { TitleRow } from '../../shell/title-row';
import { TopicBrief } from './topic-brief';
import { TopicReports } from './topic-reports';
import {
  actedOnWords,
  nextWords,
  releaseSeenWords,
  rhythmWords,
  topicName,
  topicProject,
} from './topic-words';
import type { ResearchTopicId } from '@10db/contracts';

function Gone() {
  const navigate = useNavigate();
  return (
    <Container size={ContentWidth.Reading} w="100%">
      <TitleRow title="Radar" />
      <EmptyState
        icon={IconRadar2}
        title="This topic is gone."
        action={{
          label: 'All Reports',
          onClick: () => {
            void navigate({ to: '/radar' });
          },
        }}
      />
    </Container>
  );
}

/** What the byline says: the rhythm, when it runs next, and how much of what it found was acted on. */
function bylineOf(detail: ResearchTopicDetailDto): string {
  const { topic } = detail;
  const next = topic.state === TopicState.Active ? `next ${nextWords(topic)}` : 'paused';
  const acted = topic.actedOn.shown === 0 ? null : `${actedOnWords(topic)} findings acted on`;
  return [rhythmWords(topic.rhythm), releaseSeenWords(topic, Date.now()), next, acted]
    .filter((p): p is string => p !== null)
    .join(' · ');
}

/** A saved topic: its brief, its reports, and Pause, Edit Topic and Run Now. */
export function TopicPage({
  topicId,
  projects,
}: {
  readonly topicId: ResearchTopicId;
  readonly projects: readonly ProjectViewDto[];
}): ReactNode {
  const detail = useResearchTopic(topicId);
  if (detail.isError)
    return detail.error instanceof DaemonRequestError && detail.error.status === 404 ? (
      <Gone />
    ) : (
      <Container size={ContentWidth.Reading} w="100%">
        <TitleRow title="Radar" />
        <Alert color="red" title="Couldn't load the topic">
          {detail.error.message}
        </Alert>
      </Container>
    );
  if (detail.data === undefined || detail.data === null)
    return (
      <Container size={ContentWidth.Reading} w="100%">
        <TitleRow title="Radar" />
        <PageLoading shape={PageLoadingShape.Cards} rows={3} label="Loading the topic" />
      </Container>
    );
  return <Loaded detail={detail.data} projects={projects} />;
}

function Loaded({
  detail,
  projects,
}: {
  readonly detail: ResearchTopicDetailDto;
  readonly projects: readonly ProjectViewDto[];
}) {
  const { topic, runs } = detail;
  const navigate = useNavigate();
  const patch = usePatchTopic(topic.id);
  const pause = useSetTopicPaused(topic.id);
  const run = useRunTopic(topic.id);
  const remove = useDeleteTopic(topic.id);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const paused = topic.state === TopicState.Paused;
  const one = topicProject(topic, projects);
  const failure = pause.error ?? run.error;
  return (
    <Container size={ContentWidth.Reading} w="100%">
      <TitleRow
        title={topicName(topic)}
        meta={
          <Group gap="xs" wrap="nowrap">
            {one === null ? null : <ScopeBadge name={one.name} projectId={one.id} />}
            {paused ? (
              <Text span fz={12} c="dimmed">
                Paused
              </Text>
            ) : null}
          </Group>
        }
      />
      <Stack gap="lg">
        <PageIntro
          description={bylineOf(detail)}
          actions={
            <Group gap="xs" wrap="nowrap">
              {failure === null ? null : (
                <Text size="xs" c="red" role="alert">
                  {failure.message}
                </Text>
              )}
              <Button
                variant="default"
                loading={pause.isPending}
                onClick={() => {
                  pause.mutate(!paused);
                }}
              >
                {paused ? 'Resume' : 'Pause'}
              </Button>
              <Button
                variant="default"
                onClick={() => {
                  setEditing(!editing);
                }}
              >
                {editing ? 'Done Editing' : 'Edit Topic'}
              </Button>
              <Button
                loading={run.isPending}
                onClick={() => {
                  run.mutate(undefined, {
                    onSuccess: (started) => {
                      void navigate({ to: '/radar/runs/$runId', params: { runId: started.id } });
                    },
                  });
                }}
              >
                Run Now
              </Button>
              <Menu position="bottom-end" withinPortal>
                <Menu.Target>
                  <ActionIcon variant="default" aria-label="More">
                    <IconDots size={16} stroke={1.5} />
                  </ActionIcon>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Item
                    color="red"
                    onClick={() => {
                      setDeleting(true);
                    }}
                  >
                    Delete Topic
                  </Menu.Item>
                </Menu.Dropdown>
              </Menu>
            </Group>
          }
        />
        <TopicBrief
          topic={topic}
          projects={projects}
          readOnly={!editing}
          onPatch={(next) => patch.mutateAsync(next)}
        />
        <Stack gap={8}>
          <Text fz={14} fw={600} c="var(--mantine-color-bright)" component="h2" m={0}>
            Reports
          </Text>
          <TopicReports runs={runs} />
        </Stack>
      </Stack>
      <ConfirmModal
        opened={deleting}
        title="Delete this topic?"
        confirmLabel="Delete Topic"
        destructive
        loading={remove.isPending}
        error={remove.error?.message ?? null}
        onCancel={() => {
          setDeleting(false);
        }}
        onConfirm={() => {
          remove.mutate(undefined, {
            onSuccess: () => {
              setDeleting(false);
              void navigate({ to: '/radar' });
            },
          });
        }}
      >
        {`Delete “${topicName(topic)}”? It stops running. Tasks, decisions and principles made from its findings stay.`}
      </ConfirmModal>
    </Container>
  );
}
