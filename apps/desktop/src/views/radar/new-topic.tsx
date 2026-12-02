import {
  TOPIC_STARTER_NAMES,
  type ProjectViewDto,
  type ResearchRunId,
  type ResearchTopicDto,
  type ResearchTopicId,
  type TopicStarterId,
} from '@10db/contracts';
import { Badge, Button, Container, Group, Stack, Stepper, Text } from '@mantine/core';
import { IconSparkles } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import {
  useDeleteTopic,
  useResearchTopic,
  useRunTopic,
  useSaveTopic,
} from '../../daemon/radar-topic-queries';
import { ConfirmModal } from '../../shell/confirm-modal';
import { ContentWidth } from '../../shell/content-width';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { TitleRow } from '../../shell/title-row';
import { useAssistantName } from './assistant-name';
import { PinnedBarPage } from './pinned-bar-page';
import { useFoldRadarPanel } from './radar-panel-fold';
import { RunOnceDrawer } from './run-once-drawer';
import { JudgeFields, WhatFields, WhenFields, WhereFields } from './topic-form';
import { DraftBar } from './topic-form-bar';
import { TopicReview } from './topic-review';
import {
  reachableStep,
  STEP_LABELS,
  STEP_TITLES,
  stepAt,
  stepProblem,
  TopicStep,
} from './topic-steps';
import { TopicAssistant } from './topic-assistant';
import { SectionLabel } from '../../shell/section-label';
import { useTopicForm } from './use-topic-form';

const STEP_INTRO: Record<TopicStep, string> = {
  [TopicStep.Topic]: 'A topic runs on a schedule and reports only what changed since last time.',
  [TopicStep.When]: 'When it runs, in your time zone.',
  [TopicStep.Where]: 'Where a run looks, and what makes a finding worth acting on.',
  [TopicStep.Review]: 'Check it over. Nothing is scheduled until you save.',
};

/**
 * New Topic: a stepper over the topic's form, saved field by field as a draft. The assistant ("Draft with
 * Claude" or "Draft with Codex", by the account it runs on) opens an optional side panel with the draft's
 * conversation; Run Once Now tries the draft and Save Topic schedules it, both from the Review step.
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
  const [step, setStep] = useState<TopicStep>(TopicStep.Topic);
  const assistant = useAssistantName(topic.projects, projects);
  // The assistant takes the panel's width while it is open, as Sessions' list folds while a Plan is.
  useFoldRadarPanel(asking);
  const [confirming, setConfirming] = useState(false);
  const [runId, setRunId] = useState<ResearchRunId | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const { values } = form;
  const reachable = reachableStep(values);
  const goTo = (next: TopicStep): void => {
    if (next <= reachable) setStep(next);
  };
  const name = values.name.trim();
  const stepBody = (at: TopicStep): ReactNode => {
    switch (at) {
      case TopicStep.Topic:
        return <WhatFields form={form} projects={projects} />;
      case TopicStep.When:
        return <WhenFields form={form} />;
      case TopicStep.Where:
        return (
          <Stack gap="xl">
            <WhereFields form={form} />
            <Stack gap="md">
              <SectionLabel>How to judge it</SectionLabel>
              <JudgeFields form={form} />
            </Stack>
          </Stack>
        );
      case TopicStep.Review:
        return <TopicReview form={form} projects={projects} onEdit={goTo} />;
    }
  };

  return (
    <PinnedBarPage
      bar={
        <DraftBar
          form={form}
          createdAt={topic.createdAt}
          step={step}
          nextProblem={stepProblem(step, values)}
          onBack={() => {
            setStep(stepAt(step - 1));
          }}
          onNext={() => {
            goTo(stepAt(step + 1));
          }}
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
      {...(assistant === null
        ? {}
        : {
            aside: {
              title: `Draft with ${assistant}`,
              closeLabel: `Close ${assistant}`,
              opened: asking,
              onClose: () => {
                setAsking(false);
              },
              content: <TopicAssistant topic={topic} assistant={assistant} />,
            },
          })}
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
        <Stepper
          active={step}
          size="sm"
          iconSize={26}
          onStepClick={(next) => {
            goTo(stepAt(next));
          }}
        >
          {STEP_LABELS.map((label, index) => (
            <Stepper.Step key={label} label={label} allowStepSelect={index <= reachable} />
          ))}
        </Stepper>
        <StepHeader
          title={STEP_TITLES[step]}
          description={
            step === TopicStep.Topic && starter !== undefined
              ? `From the ${TOPIC_STARTER_NAMES[starter]} starter. Change anything, then save.`
              : STEP_INTRO[step]
          }
          action={
            step === TopicStep.Topic && assistant !== null ? (
              <Button
                variant="default"
                size="sm"
                leftSection={
                  <IconSparkles
                    size={14}
                    stroke={1.5}
                    color="var(--mantine-primary-color-filled)"
                  />
                }
                onClick={() => {
                  setAsking(true);
                }}
              >
                {`Draft with ${assistant}`}
              </Button>
            ) : null
          }
        />
        {stepBody(step)}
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

/** A step's name and one dim line, with the step's own action at the right. */
function StepHeader({
  title,
  description,
  action,
}: {
  readonly title: string;
  readonly description: string;
  readonly action: ReactNode;
}) {
  return (
    <Group justify="space-between" align="flex-start" wrap="nowrap" gap="md">
      <Stack gap={2} miw={0}>
        <Text fz={16} fw={600} c="var(--mantine-color-bright)">
          {title}
        </Text>
        <Text size="sm" c="dimmed">
          {description}
        </Text>
      </Stack>
      {action}
    </Group>
  );
}
