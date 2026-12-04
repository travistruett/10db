import {
  TOPIC_STARTER_NAMES,
  type ProjectViewDto,
  type ResearchRunId,
  type ResearchTopicDto,
  type ResearchTopicId,
  type TopicStarterId,
} from '@10db/contracts';
import { Badge, Button, Container, Group, Stack, Stepper, Text } from '@mantine/core';
import { IconArrowLeft } from '@tabler/icons-react';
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
import { dropIdeaBox, hasKeptIdeaBox, returnToIdeaBox } from './idea-box';
import { PinnedBarPage } from './pinned-bar-page';
import { useFoldRadarPanel } from './radar-panel-fold';
import { RunOnceDrawer } from './run-once-drawer';
import { JudgeFields, WhatFields, WhenFields, WhereFields } from './topic-form';
import { DraftBar } from './topic-form-bar';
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
import { TopicOptions } from './topic-options';
import { useTopicForm } from './use-topic-form';

const STEP_INTRO: Record<TopicStep, string> = {
  [TopicStep.Topic]: 'A topic runs on a schedule and reports only what changed since last time.',
  [TopicStep.When]: 'When it runs, in your time zone, and on what.',
  [TopicStep.Where]: 'Where a run looks, and what makes a finding worth acting on.',
};

/**
 * New Topic: a stepper over the topic's form, saved field by field as a draft. Help Me Draft opens an optional
 * side panel with the draft's conversation; Run Once Now tries the draft and Save Topic schedules it, both from the
 * last step.
 */
export function NewTopic({
  topicId,
  projects,
  starter,
  recommended,
  help,
}: {
  readonly topicId: ResearchTopicId;
  readonly projects: readonly ProjectViewDto[];
  readonly starter: TopicStarterId | undefined;
  /** The draft came from a recommendation for its project. */
  readonly recommended: boolean;
  /** Opens with Help Me Draft docked. */
  readonly help: boolean;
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
  return (
    <Loaded
      topic={loaded.topic}
      projects={projects}
      starter={starter}
      recommended={recommended}
      help={help}
    />
  );
}

function Loaded({
  topic,
  projects,
  starter,
  recommended,
  help,
}: {
  readonly topic: ResearchTopicDto;
  readonly projects: readonly ProjectViewDto[];
  readonly starter: TopicStarterId | undefined;
  readonly recommended: boolean;
  readonly help: boolean;
}) {
  const navigate = useNavigate();
  const projectNames =
    'ids' in topic.projects
      ? topic.projects.ids
          .map((id) => projects.find((p) => p.id === id)?.name ?? 'this project')
          .join(', ')
      : 'all projects';
  const form = useTopicForm(topic, true);
  const save = useSaveTopic(topic.id);
  const run = useRunTopic(topic.id);
  const remove = useDeleteTopic(topic.id);
  const [asking, setAsking] = useState(help);
  const [step, setStep] = useState<TopicStep>(TopicStep.Topic);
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
        return (
          <Stack gap="xl">
            <WhenFields form={form} />
            <TopicOptions form={form} />
          </Stack>
        );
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
    }
  };

  return (
    <PinnedBarPage
      bar={
        <DraftBar
          form={form}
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
                  dropIdeaBox();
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
        title: 'Help Me Draft',
        closeLabel: 'Close Help',
        opened: asking,
        onClose: () => {
          setAsking(false);
          // Help came from the address; once closed, a reload or Forward doesn't open it again.
          if (help)
            void navigate({
              to: '/radar/topics/$topicId',
              params: { topicId: topic.id },
              search: {
                ...(starter === undefined ? {} : { starter }),
                ...(recommended ? { recommended: 1 as const } : {}),
              },
              replace: true,
            });
        },
        content: <TopicAssistant topic={topic} projects={projects} />,
      }}
    >
      <TitleRow
        actions={
          hasKeptIdeaBox(topic.id) ? (
            <Button
              variant="subtle"
              color="gray"
              size="sm"
              leftSection={<IconArrowLeft size={14} stroke={1.5} />}
              loading={remove.isPending}
              onClick={() => {
                // Back drops the draft the idea made and returns to Home with the box as it was.
                remove.mutate(undefined, {
                  onSuccess: () => {
                    returnToIdeaBox();
                    void navigate({ to: '/radar' });
                  },
                });
              }}
            >
              Back to Check
            </Button>
          ) : null
        }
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
            step === TopicStep.Topic && recommended
              ? `Recommended for ${projectNames}. Change anything, then save.`
              : step === TopicStep.Topic && starter !== undefined
                ? `From the ${TOPIC_STARTER_NAMES[starter]} template. Change anything, then save.`
                : STEP_INTRO[step]
          }
          action={
            step === TopicStep.Topic && !asking ? (
              <Button
                variant="default"
                size="sm"
                onClick={() => {
                  setAsking(true);
                }}
              >
                Help Me Draft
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
              dropIdeaBox();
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
