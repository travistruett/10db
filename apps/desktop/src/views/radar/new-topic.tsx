import {
  TOPIC_STARTER_NAMES,
  type ProjectViewDto,
  type ResearchRunId,
  type ResearchTopicDto,
  type ResearchTopicId,
  type TopicStarterId,
} from '@10db/contracts';
import { Badge, Button, Container, Group, Stack, Text } from '@mantine/core';
import { IconSparkles } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import {
  useDeleteTopic,
  useResearchTopic,
  useRunTopic,
  useSaveTopic,
} from '../../daemon/radar-topic-queries';
import { ConfirmModal } from '../../shell/confirm-modal';
import { ContentWidth } from '../../shell/content-width';
import { PageIntro } from '../../shell/page-intro';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { TitleRow } from '../../shell/title-row';
import { AskClaude } from './ask-claude-drawer';
import { PinnedBarPage } from './pinned-bar-page';
import { useFoldRadarPanel } from './radar-panel-fold';
import { RunOnceDrawer } from './run-once-drawer';
import { TopicFormFields } from './topic-form';
import { DraftBar } from './topic-form-bar';
import { useTopicForm } from './use-topic-form';

const BLANK_INTRO = 'A topic runs on a schedule and reports only what changed since last time.';

/**
 * New Topic: a form of real inputs, saved field by field as a draft. Ask Claude opens an optional side drawer
 * with the draft's conversation; Run Once Now tries the draft and Save Topic schedules it.
 */
export function NewTopic({
  topicId,
  projects,
  starter,
}: {
  readonly topicId: ResearchTopicId;
  readonly projects: readonly ProjectViewDto[];
  readonly starter: TopicStarterId | undefined;
}) {
  const detail = useResearchTopic(topicId);
  const loaded = detail.data;
  if (loaded === undefined || loaded === null)
    return (
      <Container size={ContentWidth.Reading} w="100%">
        <TitleRow title="New Topic" />
        <PageLoading shape={PageLoadingShape.Lines} label="Loading the topic" />
      </Container>
    );
  return <Loaded topic={loaded.topic} projects={projects} starter={starter} />;
}

function Loaded({
  topic,
  projects,
  starter,
}: {
  readonly topic: ResearchTopicDto;
  readonly projects: readonly ProjectViewDto[];
  readonly starter: TopicStarterId | undefined;
}) {
  const navigate = useNavigate();
  const form = useTopicForm(topic, true);
  const save = useSaveTopic(topic.id);
  const run = useRunTopic(topic.id);
  const remove = useDeleteTopic(topic.id);
  const [asking, setAsking] = useState(false);
  // Ask Claude takes the panel's width while it is open, as Sessions' list folds while a Plan is.
  useFoldRadarPanel(asking);
  const [confirming, setConfirming] = useState(false);
  const [runId, setRunId] = useState<ResearchRunId | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const { values } = form;
  const blank = values.objective.trim() === '' && values.sources.length === 0;
  const name = values.name.trim();

  return (
    <PinnedBarPage
      bar={
        <DraftBar
          form={form}
          createdAt={topic.createdAt}
          runError={run.error?.message ?? null}
          saveError={save.error?.message ?? null}
          running={run.isPending}
          saving={save.isPending}
          canRun={values.objective.trim() !== ''}
          onDiscard={() => {
            setConfirming(true);
          }}
          onRun={() => {
            void form.flush().then((ok) => {
              if (!ok) return;
              run.mutate(undefined, {
                onSuccess: (started) => {
                  setRunId(started.id);
                  setReportOpen(true);
                },
              });
            });
          }}
          onSave={() => {
            void form.flush().then((ok) => {
              if (!ok || !form.check()) return;
              save.mutate(undefined, {
                onSuccess: (saved) => {
                  void navigate({
                    to: '/radar/topics/$topicId',
                    params: { topicId: saved.id },
                    replace: true,
                  });
                },
              });
            });
          }}
        />
      }
      aside={{
        title: 'Ask Claude',
        closeLabel: 'Close Ask Claude',
        opened: asking,
        onClose: () => {
          setAsking(false);
        },
        content: <AskClaude topic={topic} />,
      }}
    >
      <TitleRow
        title={name === '' ? 'New Topic' : name}
        meta={
          <Badge size="sm" variant="light" color="gray" tt="none">
            Draft
          </Badge>
        }
      />
      <Stack gap="lg">
        <PageIntro
          description={
            starter === undefined
              ? BLANK_INTRO
              : `From the ${TOPIC_STARTER_NAMES[starter]} starter. Change anything, then save.`
          }
          actions={
            <Button
              variant="default"
              size="sm"
              leftSection={
                <IconSparkles size={14} stroke={1.5} color="var(--mantine-primary-color-filled)" />
              }
              onClick={() => {
                setAsking(true);
              }}
            >
              Ask Claude
            </Button>
          }
        />
        {blank ? (
          <Group
            wrap="nowrap"
            gap="sm"
            p="sm"
            style={{
              border: '1px solid var(--mantine-color-default-border)',
              borderRadius: 'var(--mantine-radius-md)',
            }}
          >
            <IconSparkles size={16} stroke={1.5} color="var(--mantine-primary-color-filled)" />
            <Text size="sm" style={{ flex: 1 }}>
              Know what you want to stay on top of, but not where to look? Claude can draft the
              sources and measures with you.
            </Text>
            <Button
              variant="default"
              size="sm"
              onClick={() => {
                setAsking(true);
              }}
            >
              Draft with Claude
            </Button>
          </Group>
        ) : null}
        <TopicFormFields form={form} projects={projects} />
      </Stack>
      <RunOnceDrawer
        runId={reportOpen ? runId : null}
        projects={projects}
        onClose={() => {
          setReportOpen(false);
        }}
      />
      <ConfirmModal
        opened={confirming}
        title="Discard this draft?"
        confirmLabel="Discard Draft"
        destructive
        loading={remove.isPending}
        error={remove.error?.message ?? null}
        onCancel={() => {
          setConfirming(false);
        }}
        onConfirm={() => {
          remove.mutate(undefined, {
            onSuccess: () => {
              setConfirming(false);
              void navigate({ to: '/radar' });
            },
          });
        }}
      >
        The draft and its conversation are removed. Nothing has been scheduled.
      </ConfirmModal>
    </PinnedBarPage>
  );
}
