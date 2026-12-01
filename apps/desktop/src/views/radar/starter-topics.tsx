import { TOPIC_STARTER_NAMES, TopicStarterId, type ProjectId } from '@10db/contracts';
import { Button, Group, Menu, Text, UnstyledButton } from '@mantine/core';
import { useNavigate } from '@tanstack/react-router';
import { SplitButton } from '../../shell/split-button';

/** The starters in the order the menu lists them; the cards show the first few. */
const STARTERS = [
  TopicStarterId.ClaudeCodeReleases,
  TopicStarterId.CodexReleases,
  TopicStarterId.AgenticPractices,
  TopicStarterId.DependencyWatch,
  TopicStarterId.StackPractices,
  TopicStarterId.ModelNews,
] as const;

const CARDS = 4;

/** Opens New Topic, empty or on a starter's brief, keeping the page's project. */
function useStartTopic(filter: ProjectId | null): (starter?: TopicStarterId) => void {
  const navigate = useNavigate();
  return (starter) => {
    void navigate({
      to: '/radar/topics/new',
      search: {
        ...(filter === null ? {} : { project: filter }),
        ...(starter === undefined ? {} : { starter }),
      },
    });
  };
}

/** New Topic, with a menu to start from one of the starters. */
export function NewTopicButton({ filter }: { readonly filter: ProjectId | null }) {
  const start = useStartTopic(filter);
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

/** The empty Topics table's starters: the first few as cards, and a link to the whole menu. */
export function StarterCards({ filter }: { readonly filter: ProjectId | null }) {
  const start = useStartTopic(filter);
  return (
    <Group gap="xs" wrap="wrap" role="group" aria-label="Starter topics">
      {STARTERS.slice(0, CARDS).map((id) => (
        <UnstyledButton
          key={id}
          onClick={() => {
            start(id);
          }}
          px="sm"
          py={6}
          style={{
            border: '1px solid var(--mantine-color-default-border)',
            borderRadius: 'var(--mantine-radius-md)',
          }}
        >
          <Text size="sm">{TOPIC_STARTER_NAMES[id]}</Text>
        </UnstyledButton>
      ))}
      <Menu position="bottom-start" withinPortal>
        <Menu.Target>
          <Button variant="subtle" size="compact-sm">
            More starters
          </Button>
        </Menu.Target>
        <Menu.Dropdown>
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
        </Menu.Dropdown>
      </Menu>
    </Group>
  );
}
