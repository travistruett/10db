import { TOPIC_STARTER_NAMES, type ProjectId } from '@10db/contracts';
import { Button, Group, Modal, Stack, Text, UnstyledButton } from '@mantine/core';
import { IconMessage2, type Icon } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { STARTER_CARDS, STARTERS, useStartTopic, type TopicStart } from './topic-templates';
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
  const start = (how?: TopicStart): void => {
    onClose();
    onStarted?.();
    startTopic(how);
  };
  return (
    <Modal opened={opened} onClose={onClose} title="New Topic" size="lg">
      <Stack gap="lg">
        <Text size="sm" c="dimmed">
          A topic checks on a schedule or when a release ships, and files a report when something
          changed.
        </Text>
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
          {STARTERS.map((id) => {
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
