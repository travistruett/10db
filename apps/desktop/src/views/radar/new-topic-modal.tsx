import { TOPIC_STARTER_NAMES, type ProjectId, type TopicRecommendation } from '@10db/contracts';
import { Alert, Button, Group, Modal, Skeleton, Stack, Text, UnstyledButton } from '@mantine/core';
import { IconMessage2, IconTag, type Icon } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { useProjects } from '../../daemon/queries';
import {
  useStartTopicDraft,
  useTopicRecommendations,
  useTopicRecommendationsOf,
} from '../../daemon/radar-topic-queries';
import {
  STARTER_CARDS,
  STARTER_RELEASE_REPOSITORIES,
  STARTERS,
  useStartTopic,
  type TopicStart,
} from './topic-templates';
import classes from './new-topic-modal.module.css';

function Option({
  icon: OptionIcon,
  name,
  line,
  note,
  onClick,
}: {
  readonly icon: Icon;
  readonly name: string;
  readonly line: string;
  readonly note?: string;
  readonly onClick: () => void;
}) {
  return (
    <UnstyledButton className={classes['option']} onClick={onClick}>
      <span className={classes['tile']}>
        <OptionIcon size={16} stroke={1.5} />
      </span>
      <span style={{ minWidth: 0 }}>
        <Text size="sm" fw={500} c="var(--mantine-color-bright)">
          {name}
        </Text>
        <Text size="xs" c="dimmed">
          {line}
        </Text>
      </span>
      {note === undefined ? null : (
        <Text size="xs" c="dimmed" ta="right">
          {note}
        </Text>
      )}
    </UnstyledButton>
  );
}

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <Stack gap={6}>
      <Text size="xs" fw={600} c="dimmed" tt="uppercase" component="h3" m={0}>
        {title}
      </Text>
      <div className={classes['list']}>{children}</div>
    </Stack>
  );
}

/** Most projects that get a recommended section when the rail shows every project. */
const SECTION_LIMIT = 3;

const RELEASE_NOTE = 'When a release ships';

/** Release watches read from one project's own manifests; nothing is shown while it loads in a list, or when none. */
function RecommendedSection({
  project,
  name,
  alone,
  onStart,
}: {
  readonly project: ProjectId;
  readonly name: string;
  /** The rail shows one project, so a row-shaped skeleton holds the place while it loads. */
  readonly alone: boolean;
  readonly onStart: (project: ProjectId, recommendation: TopicRecommendation) => void;
}) {
  const found = useTopicRecommendations(project);
  const list = found.data?.recommendations ?? [];
  if (found.isPending && alone)
    return (
      <Section title={`For ${name}`}>
        <Skeleton height={54} radius={0} />
      </Section>
    );
  if (list.length === 0) return null;
  return (
    <Section title={`For ${name}`}>
      {list.map((recommendation) => (
        <Option
          key={`${recommendation.release.source}:${recommendation.release.name}`}
          icon={IconTag}
          name={`${recommendation.displayName} releases`}
          line={recommendation.why}
          note={RELEASE_NOTE}
          onClick={() => {
            onStart(project, recommendation);
          }}
        />
      ))}
    </Section>
  );
}

/**
 * The one place a topic starts: drafted with the assistant, from a template, or from scratch. Each opens the
 * New Topic wizard in the project given (the rail's).
 */
export function NewTopicModal({
  opened,
  onClose,
  project,
  onStarted,
}: {
  readonly opened: boolean;
  readonly onClose: () => void;
  readonly project: ProjectId | null;
  /** After a choice, before New Topic opens: the rail's sheet closes. */
  readonly onStarted?: () => void;
}) {
  const startTopic = useStartTopic(project);
  const navigate = useNavigate();
  const startDraft = useStartTopicDraft();
  const [failure, setFailure] = useState<string | null>(null);
  const projects = useProjects().data ?? [];
  const shown =
    project === null ? projects.slice(0, SECTION_LIMIT) : projects.filter((p) => p.id === project);
  // A template whose watch a section already recommends is not listed twice.
  const recommendedWatches = new Set(
    useTopicRecommendationsOf(shown.map((p) => p.id)).flatMap((found) =>
      (found.data?.recommendations ?? []).map((r) => r.release.name),
    ),
  );
  const start = (how?: TopicStart): void => {
    onClose();
    onStarted?.();
    startTopic(how);
  };
  const startRecommended = (chosen: ProjectId, recommendation: TopicRecommendation): void => {
    setFailure(null);
    startDraft
      .mutateAsync({
        projects: { ids: [chosen] },
        recommendation: {
          release: recommendation.release,
          displayName: recommendation.displayName,
        },
      })
      .then(
        (draft) => {
          onClose();
          onStarted?.();
          void navigate({
            to: '/radar/topics/$topicId',
            params: { topicId: draft.id },
            search: { recommended: 1 },
          });
        },
        (error: unknown) => {
          setFailure(error instanceof Error ? error.message : 'The topic could not be started.');
        },
      );
  };
  return (
    <Modal opened={opened} onClose={onClose} title="New Topic" size="lg">
      <Stack gap="lg">
        <Text size="sm" c="dimmed">
          A topic checks on a schedule or when a release ships, and files a report when something
          changed.
        </Text>
        {failure === null ? null : (
          <Alert color="red" title="Couldn't start the topic">
            {failure}
          </Alert>
        )}
        {shown.map((p) => (
          <RecommendedSection
            key={p.id}
            project={p.id}
            name={p.name}
            alone={shown.length === 1}
            onStart={startRecommended}
          />
        ))}
        <Section title="Brainstorm">
          <Option
            icon={IconMessage2}
            name="Help Me Draft"
            line="Say what you want to stay on top of; the assistant drafts the topic with you."
            onClick={() => {
              start({ help: true });
            }}
          />
        </Section>
        <Section title="Templates">
          {STARTERS.filter((id) => {
            const repository = STARTER_RELEASE_REPOSITORIES[id];
            return repository === undefined || !recommendedWatches.has(repository);
          }).map((id) => {
            const card = STARTER_CARDS[id];
            return (
              <Option
                key={id}
                icon={card.icon}
                name={TOPIC_STARTER_NAMES[id]}
                line={card.line}
                note={card.rhythm}
                onClick={() => {
                  start({ starter: id });
                }}
              />
            );
          })}
        </Section>
        <Group justify="flex-end">
          <Button
            variant="default"
            onClick={() => {
              start();
            }}
          >
            Start From Scratch
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
