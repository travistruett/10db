import { TOPIC_STARTER_NAMES, type ProjectId, type TopicRecommendation } from '@10db/contracts';
import { Alert, Button, Modal, Skeleton, Stack, Text, UnstyledButton } from '@mantine/core';
import { IconMessage2, IconTag, type Icon } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { useProjects } from '../../daemon/queries';
import { useStartTopicDraft, useTopicRecommendationsOf } from '../../daemon/radar-topic-queries';
import {
  STARTER_CARDS,
  STARTER_RELEASE_REPOSITORIES,
  STARTERS,
  useStartTopic,
  type TopicStart,
} from './topic-templates';
import type { TopicIdea } from './topic-idea';
import classes from './new-topic-modal.module.css';
import { ModalActions } from '../../shell/modal-actions';

function Option({
  icon: OptionIcon,
  name,
  line,
  note,
  disabled,
  onClick,
}: {
  readonly icon: Icon;
  readonly name: string;
  readonly line: string;
  readonly note?: string;
  /** While the rows are still settling, or a draft is starting, so a click never lands on a row that moved. */
  readonly disabled: boolean;
  readonly onClick: () => void;
}) {
  return (
    <UnstyledButton className={classes['option']} disabled={disabled} onClick={onClick}>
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

/** Release watches read from one project's own manifests. */
function RecommendedSection({
  name,
  list,
  disabled,
  onStart,
}: {
  readonly name: string;
  readonly list: readonly TopicRecommendation[];
  readonly disabled: boolean;
  readonly onStart: (recommendation: TopicRecommendation) => void;
}) {
  return (
    <Section title={`For ${name}`}>
      {list.map((recommendation) => (
        <Option
          key={`${recommendation.release.source}:${recommendation.release.name}`}
          icon={IconTag}
          name={`${recommendation.displayName} releases`}
          line={recommendation.why}
          note={RELEASE_NOTE}
          disabled={disabled}
          onClick={() => {
            onStart(recommendation);
          }}
        />
      ))}
    </Section>
  );
}

/**
 * The one place a topic starts: drafted with the assistant, from a template, or from scratch. Each opens the
 * New Topic wizard in the project given (the rail's, or Radar Home's picker from Home).
 */
export function NewTopicModal({
  opened,
  onClose,
  project,
  onStarted,
  onIdea,
}: {
  readonly opened: boolean;
  readonly onClose: () => void;
  readonly project: ProjectId | null;
  /** After a choice, before New Topic opens: the rail's sheet closes. */
  readonly onStarted?: () => void;
  /**
   * Where a recommendation or template goes when picked: written into the Radar box as a ready check. Without it
   * (the panel's New Topic) a pick opens the editor.
   */
  readonly onIdea?: (idea: TopicIdea) => void;
}) {
  const startTopic = useStartTopic(project);
  const navigate = useNavigate();
  const startDraft = useStartTopicDraft();
  const [failure, setFailure] = useState<string | null>(null);
  const projectList = useProjects();
  const candidates = (projectList.data ?? []).filter((p) => project === null || p.id === project);
  const found = useTopicRecommendationsOf(candidates.map((p) => p.id));
  // Rows are held still until every project's recommendations are in: sections and the templates a section stands
  // in for come and go at that moment, and a click must not land on a row that moved.
  const loaded = !projectList.isPending && found.every((query) => !query.isPending);
  const sections = candidates
    .flatMap((p, index) => {
      const list = found[index]?.data?.recommendations ?? [];
      return list.length === 0 ? [] : [{ project: p, list }];
    })
    .slice(0, SECTION_LIMIT);
  const recommendedWatches = new Set(
    sections.flatMap((section) => section.list.map((r) => r.release.name)),
  );
  const held = !loaded || startDraft.isPending;
  const start = (how?: TopicStart): void => {
    onClose();
    onStarted?.();
    if (how?.starter !== undefined && onIdea !== undefined) {
      onIdea({ kind: 'template', starter: how.starter, project, watch: false });
      return;
    }
    startTopic(how);
  };
  const startRecommended = (chosen: ProjectId, recommendation: TopicRecommendation): void => {
    setFailure(null);
    if (onIdea !== undefined) {
      onClose();
      onIdea({ kind: 'recommendation', recommendation, project: chosen, watch: false });
      return;
    }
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
        {!loaded && project !== null && candidates[0] !== undefined ? (
          <Section title={`For ${candidates[0].name}`}>
            <Skeleton height={54} radius={0} />
          </Section>
        ) : null}
        {sections.map((section) => (
          <RecommendedSection
            key={section.project.id}
            name={section.project.name}
            list={section.list}
            disabled={held}
            onStart={(recommendation) => {
              startRecommended(section.project.id, recommendation);
            }}
          />
        ))}
        <Section title="Brainstorm">
          <Option
            icon={IconMessage2}
            disabled={held}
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
                disabled={held}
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
        <ModalActions>
          <Button
            variant="default"
            disabled={held}
            onClick={() => {
              start();
            }}
          >
            Start From Scratch
          </Button>
        </ModalActions>
      </Stack>
    </Modal>
  );
}
