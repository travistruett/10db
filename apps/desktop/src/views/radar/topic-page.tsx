import {
  TopicEvery,
  TopicState,
  type ProjectViewDto,
  type ResearchTopicDetailDto,
  type ResearchTopicDto,
} from '@10db/contracts';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Container,
  Group,
  Menu,
  Paper,
  SimpleGrid,
  Stack,
  Text,
} from '@mantine/core';
import { IconDots, IconPlayerPause, IconPlayerPlay, IconRadar2 } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { DaemonRequestError } from '../../daemon/client';
import {
  useDeleteTopic,
  useResearchTopic,
  useRunTopic,
  useSetTopicPaused,
} from '../../daemon/radar-topic-queries';
import { ConfirmModal } from '../../shell/confirm-modal';
import { ContentWidth } from '../../shell/content-width';
import { EmptyState } from '../../shell/empty-state';
import { PageIntro, PageTabs } from '../../shell/page-intro';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { fromNow, useNow } from '../../shell/relative';
import { useReportUnsaved } from '../../shell/unsaved-guard';
import { TitleRow } from '../../shell/title-row';
import { SavedBar } from './topic-form-bar';
import { TopicFormFields } from './topic-form';
import { TopicReports } from './topic-reports';
import { actedOnWords, lastReportWords, nextWords, topicName } from './topic-words';
import { useTopicForm } from './use-topic-form';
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

/** A saved topic: its status and facts, its reports, and its settings form. */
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

/** One of the three facts under the header: a dim label over its value. */
function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <Paper variant="raised" radius="md" p="sm">
      <Text fz={12} c="dimmed">
        {label}
      </Text>
      <Text size="sm" c="var(--mantine-color-bright)" mt={2}>
        {children}
      </Text>
    </Paper>
  );
}

/** Last seen for an on-release topic: the version and when it was checked, or why the feed could not be read. */
function LastSeen({ topic }: { readonly topic: ResearchTopicDto }) {
  const now = useNow();
  if (topic.releaseCheckedAt === null) return 'Not checked yet';
  if (topic.releaseError !== null)
    return (
      <Text span inherit c="red">
        {`Couldn’t read the feed: ${topic.releaseError.replace(/\.$/, '')}`}
      </Text>
    );
  return `${topic.releaseSeen ?? 'Nothing seen yet'} · checked ${fromNow(topic.releaseCheckedAt, now)}`;
}

const Tab = { Reports: 'reports', Settings: 'settings' } as const;
type Tab = (typeof Tab)[keyof typeof Tab];

/** The Settings tab: the topic's form over its saved values, with Save Changes while something is unsaved. */
function SettingsTab({
  topic,
  projects,
}: {
  readonly topic: ResearchTopicDto;
  readonly projects: readonly ProjectViewDto[];
}) {
  const form = useTopicForm(topic, false);
  useReportUnsaved(form.unsaved.length > 0, 'the topic’s settings');
  return (
    <Stack gap="lg">
      <TopicFormFields form={form} projects={projects} />
      <SavedBar form={form} saving={form.saving} />
    </Stack>
  );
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
  const now = useNow();
  const pause = useSetTopicPaused(topic.id);
  const run = useRunTopic(topic.id);
  const remove = useDeleteTopic(topic.id);
  const [tab, setTab] = useState<Tab>(Tab.Reports);
  const [deleting, setDeleting] = useState(false);
  const paused = topic.state === TopicState.Paused;
  const onRelease = topic.rhythm?.every === TopicEvery.OnRelease;
  const failure = pause.error ?? run.error;
  return (
    <Container size={ContentWidth.Reading} w="100%">
      <TitleRow
        title={topicName(topic)}
        meta={
          <Badge size="sm" variant="light" color={paused ? 'gray' : 'green'}>
            {paused ? 'Paused' : 'Active'}
          </Badge>
        }
      />
      <Stack gap="lg">
        <PageIntro
          description={topic.objective}
          actions={
            <Group gap="xs" wrap="nowrap">
              {failure === null ? null : (
                <Text size="xs" c="red" role="alert">
                  {failure.message}
                </Text>
              )}
              <Button
                size="sm"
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
              <Button
                variant="default"
                size="sm"
                loading={pause.isPending}
                leftSection={
                  paused ? (
                    <IconPlayerPlay size={14} stroke={1.5} />
                  ) : (
                    <IconPlayerPause size={14} stroke={1.5} />
                  )
                }
                onClick={() => {
                  pause.mutate(!paused);
                }}
              >
                {paused ? 'Resume' : 'Pause'}
              </Button>
              <Menu position="bottom-end" withinPortal>
                <Menu.Target>
                  <ActionIcon variant="default" size="lg" aria-label="More">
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
        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
          <Fact label={onRelease ? 'Next check' : 'Next run'}>{nextWords(topic)}</Fact>
          <Fact label={onRelease ? 'Last seen' : 'Last report'}>
            {onRelease ? <LastSeen topic={topic} /> : lastReportWords(topic, now)}
          </Fact>
          <Fact label="Acted on">
            {topic.actedOn.shown === 0 ? '—' : `${actedOnWords(topic)} findings`}
          </Fact>
        </SimpleGrid>
        <PageIntro
          tabs={
            <PageTabs
              label="Topic"
              value={tab}
              onChange={setTab}
              tabs={[
                { value: Tab.Reports, label: 'Reports' },
                { value: Tab.Settings, label: 'Settings' },
              ]}
            />
          }
        />
        {tab === Tab.Reports ? (
          <TopicReports runs={runs} />
        ) : (
          <SettingsTab topic={topic} projects={projects} />
        )}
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
