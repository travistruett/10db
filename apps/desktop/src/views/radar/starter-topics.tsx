import { TOPIC_STARTER_NAMES, TopicStarterId, type ProjectId } from '@10db/contracts';
import { Button, Group, Menu, Tooltip } from '@mantine/core';
import {
  IconBook,
  IconCpu,
  IconPackage,
  IconSparkles,
  IconTag,
  type Icon,
} from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';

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
export function useStartTopic(project: ProjectId | null): (starter?: TopicStarterId) => void {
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

/** The starters as `Menu.Item`s under a "Start from" label, for the rail's ⋯. */
export function StarterMenuItems({
  project,
  onPicked,
}: {
  readonly project: ProjectId | null;
  readonly onPicked?: () => void;
}) {
  const start = useStartTopic(project);
  return (
    <>
      <Menu.Label>New topic from a starter</Menu.Label>
      {STARTERS.map((id) => (
        <Menu.Item
          key={id}
          onClick={() => {
            onPicked?.();
            start(id);
          }}
        >
          {TOPIC_STARTER_NAMES[id]}
        </Menu.Item>
      ))}
    </>
  );
}

interface Starter {
  readonly icon: Icon;
  readonly line: string;
  readonly rhythm: string;
}

const CARD: Readonly<Record<TopicStarterId, Starter>> = {
  [TopicStarterId.ClaudeCodeReleases]: {
    icon: IconTag,
    line: 'What each release changes for how this project uses Claude Code.',
    rhythm: 'Mondays · when a release ships',
  },
  [TopicStarterId.CodexReleases]: {
    icon: IconTag,
    line: 'What each release changes for this project’s Codex setup.',
    rhythm: 'Mondays · when a release ships',
  },
  [TopicStarterId.AgenticPractices]: {
    icon: IconSparkles,
    line: 'New ways of building with coding agents, and what you do that’s gone out of favour.',
    rhythm: 'Weekly · Wednesday 9:00',
  },
  [TopicStarterId.DependencyWatch]: {
    icon: IconPackage,
    line: 'Advisories, deprecations and majors for your manifests.',
    rhythm: 'Weekly · Monday 9:00',
  },
  [TopicStarterId.StackPractices]: {
    icon: IconBook,
    line: 'New recommended practices for your frameworks, from their docs.',
    rhythm: 'Monthly · 1st, 9:00',
  },
  [TopicStarterId.ModelNews]: {
    icon: IconCpu,
    line: 'New models, retirements and price changes on your accounts.',
    rhythm: 'Weekly · Friday 9:00',
  },
};

/**
 * The starters as one wrapping row of small buttons: each makes a draft from the starter in the rail's project
 * and opens the wizard. What a starter watches, and how often, is its tooltip.
 */
export function StarterButtons({ project }: { readonly project: ProjectId | null }) {
  const start = useStartTopic(project);
  return (
    <Group gap="xs" role="group" aria-label="Starter topics">
      {STARTERS.map((id) => {
        const card = CARD[id];
        return (
          <Tooltip
            key={id}
            label={`${card.line} ${card.rhythm}.`}
            multiline
            w={260}
            openDelay={300}
          >
            <Button
              variant="default"
              size="xs"
              radius="xl"
              leftSection={<card.icon size={14} stroke={1.5} />}
              onClick={() => {
                start(id);
              }}
            >
              {TOPIC_STARTER_NAMES[id]}
            </Button>
          </Tooltip>
        );
      })}
    </Group>
  );
}
