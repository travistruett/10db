import { TOPIC_STARTER_NAMES, TopicStarterId, type ProjectId } from '@10db/contracts';
import { Badge, Group, Menu, SimpleGrid, Stack, Text, UnstyledButton } from '@mantine/core';
import {
  IconBook,
  IconCpu,
  IconPackage,
  IconSparkles,
  IconTag,
  type Icon,
} from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { SplitButton } from '../../shell/split-button';

/** The starters in the order the menu lists them. */
const STARTERS = [
  TopicStarterId.ClaudeCodeReleases,
  TopicStarterId.CodexReleases,
  TopicStarterId.AgenticPractices,
  TopicStarterId.DependencyWatch,
  TopicStarterId.StackPractices,
  TopicStarterId.ModelNews,
] as const;

/** Opens New Topic, empty or on a starter's brief, in the project given (the rail's). */
function useStartTopic(project: ProjectId | null): (starter?: TopicStarterId) => void {
  const navigate = useNavigate();
  return (starter) => {
    void navigate({
      to: '/radar/topics/new',
      search: {
        ...(project === null ? {} : { project }),
        ...(starter === undefined ? {} : { starter }),
      },
    });
  };
}

/** New Topic, with a menu to start from one of the starters. */
export function NewTopicButton({ project }: { readonly project: ProjectId | null }) {
  const start = useStartTopic(project);
  return (
    <SplitButton
      onClick={() => {
        start();
      }}
      menuLabel="Start from a starter topic"
      menu={
        <>
          <Menu.Label>Start from</Menu.Label>
          {STARTERS.map((id) => (
            <Menu.Item
              key={id}
              onClick={() => {
                start(id);
              }}
            >
              {TOPIC_STARTER_NAMES[id]}
            </Menu.Item>
          ))}
        </>
      }
    >
      New Topic
    </SplitButton>
  );
}

interface StarterCard {
  readonly icon: Icon;
  readonly line: string;
  readonly chip: string;
}

const CARD: Readonly<Record<TopicStarterId, StarterCard>> = {
  [TopicStarterId.ClaudeCodeReleases]: {
    icon: IconTag,
    line: 'What each release changes for how this project uses Claude Code.',
    chip: 'Mondays · when a release ships',
  },
  [TopicStarterId.CodexReleases]: {
    icon: IconTag,
    line: 'The same, for Codex and this project’s Codex setup.',
    chip: 'Mondays · when a release ships',
  },
  [TopicStarterId.AgenticPractices]: {
    icon: IconSparkles,
    line: 'New ways of building with coding agents, and what you do that’s gone out of favour.',
    chip: 'Weekly · Wednesday 9:00',
  },
  [TopicStarterId.DependencyWatch]: {
    icon: IconPackage,
    line: 'Advisories, deprecations and majors for your manifests.',
    chip: 'Weekly · Monday 9:00',
  },
  [TopicStarterId.StackPractices]: {
    icon: IconBook,
    line: 'New recommended practices for your frameworks, from their docs.',
    chip: 'Monthly · 1st, 9:00',
  },
  [TopicStarterId.ModelNews]: {
    icon: IconCpu,
    line: 'New models, retirements and price changes on your accounts.',
    chip: 'Weekly · Friday 9:00',
  },
};

/** The starters as a grid of cards: each makes a draft from the starter in the rail's project and opens its form. */
export function StarterCards({ project }: { readonly project: ProjectId | null }) {
  const start = useStartTopic(project);
  return (
    <SimpleGrid
      cols={{ base: 1, sm: 2, md: 3 }}
      spacing="sm"
      role="group"
      aria-label="Starter topics"
    >
      {STARTERS.map((id) => {
        const card = CARD[id];
        return (
          <UnstyledButton
            key={id}
            onClick={() => {
              start(id);
            }}
            p="sm"
            style={{
              display: 'flex',
              alignItems: 'stretch',
              height: '100%',
              border: '1px solid var(--mantine-color-default-border)',
              borderRadius: 'var(--mantine-radius-md)',
            }}
          >
            <Stack gap={6} align="flex-start" justify="space-between" style={{ flex: 1 }}>
              <Stack gap={6} align="flex-start">
                <Group gap={8} wrap="nowrap">
                  <card.icon size={16} stroke={1.5} color="var(--mantine-primary-color-filled)" />
                  <Text size="sm" fw={500} c="var(--mantine-color-bright)">
                    {TOPIC_STARTER_NAMES[id]}
                  </Text>
                </Group>
                <Text size="xs" c="dimmed" ta="left">
                  {card.line}
                </Text>
              </Stack>
              <Badge size="xs" variant="light" color="gray" tt="none">
                {card.chip}
              </Badge>
            </Stack>
          </UnstyledButton>
        );
      })}
    </SimpleGrid>
  );
}
