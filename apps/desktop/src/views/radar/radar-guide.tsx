import { Badge, Button, Group, Stack, Text } from '@mantine/core';
import { PageGuide, STILL_SURFACE, type PageGuideHandle } from '../../shell/page-guide';

export const RADAR_GUIDE = 'How Radar works';

// Stills of the page, drawn with its own text and buttons. Nothing in them is live.

/** The Check box with a link in it. */
function AskPicture() {
  return (
    <Stack gap={8} p={10} style={STILL_SURFACE}>
      <Text size="xs" ff="monospace" truncate>
        anthropic.com/engineering/claude-code-sandboxing
      </Text>
      <Group justify="space-between" wrap="nowrap">
        <Text fz={11} c="dimmed" truncate>
          Check against: All projects
        </Text>
        <Button size="compact-xs" tabIndex={-1}>
          Check
        </Button>
      </Group>
    </Stack>
  );
}

/** A finding as the report's row shows it. */
function FindingPicture() {
  return (
    <Stack gap={6} p={10} style={STILL_SURFACE}>
      <Group gap={8} wrap="nowrap">
        <Text fz={11} c="dimmed" w={32} style={{ flex: 'none' }}>
          Act
        </Text>
        <Text size="xs" fw={500} truncate style={{ flex: 1, minWidth: 0 }}>
          Sandbox profiles can list fewer paths
        </Text>
        <Text fz={11} c="dimmed" style={{ flex: 'none' }}>
          Small
        </Text>
      </Group>
      <Text fz={11} c="dimmed" lineClamp={2}>
        Where it touches acme-web: the lane profile in apps/daemon lists every path by hand.
      </Text>
    </Stack>
  );
}

/** A finding's foot: the box that asks about it, over the ways it ends. */
function ActionsPicture() {
  return (
    <Stack gap={6} p={10} style={STILL_SURFACE}>
      <Text
        fz={11}
        c="dimmed"
        px={8}
        py={4}
        bd="1px solid var(--mantine-color-default-border)"
        bdrs="sm"
      >
        Ask about this finding…
      </Text>
      <Group gap={6} wrap="nowrap">
        <Button size="compact-xs" variant="default" tabIndex={-1}>
          Not Now
        </Button>
        <Button size="compact-xs" tabIndex={-1}>
          Make a Task
        </Button>
        <Badge size="xs" variant="light" color="gray">
          Task made
        </Badge>
      </Group>
    </Stack>
  );
}

/** How Radar works: paste something, read the report, turn a finding into work. */
export function RadarGuide({
  guide,
  onTry,
}: {
  readonly guide: PageGuideHandle;
  /** The first step's action, offered while the page is empty. */
  readonly onTry?: () => void;
}) {
  return (
    <PageGuide
      guide={guide}
      lead="Radar reads the web and checks what it finds against your projects."
      steps={[
        {
          title: 'Paste a link, a report or a question.',
          caption: 'Pick the projects to check it against.',
          picture: <AskPicture />,
        },
        {
          title: 'Read the report.',
          caption: 'Each finding says what changed and where it touches you.',
          picture: <FindingPicture />,
        },
        {
          title: 'Turn a finding into a task, a decision or a principle.',
          caption: 'Or discuss it first. The finding keeps a link to what it became.',
          picture: <ActionsPicture />,
        },
      ]}
      scope="Findings for one project go to its Board and Knowledge; for several, to Knowledge for all projects."
      {...(onTry === undefined ? {} : { action: { label: 'Try an Example', onClick: onTry } })}
    />
  );
}

/** A run's reach: the project's code and instructions, its goals and open tasks, and the web. */
function ReadsPicture() {
  const reads = ['Code and instructions', 'Goals and open tasks', 'The web'];
  return (
    <Stack gap={4} p={10} style={STILL_SURFACE}>
      {reads.map((read) => (
        <Group key={read} gap={8} wrap="nowrap">
          <Badge size="xs" variant="light" color="gray">
            Reads
          </Badge>
          <Text fz={11} truncate>
            {read}
          </Text>
        </Group>
      ))}
    </Stack>
  );
}

/** How Radar works, opened from Settings › Radar: where a run starts, what it reads and what comes of it. */
export function RadarWorksGuide({ guide }: { readonly guide: PageGuideHandle }) {
  return (
    <PageGuide
      guide={guide}
      lead="Radar checks what changes in the world against your projects, goals and open work."
      steps={[
        {
          title: 'A topic or a question starts a run.',
          caption:
            'A topic runs on its rhythm; a Check question runs once. An idea from Ideas fills the box as a question: Check it once, or turn on Watch weekly to keep it as a topic.',
          picture: <AskPicture />,
        },
        {
          title: 'The run reads your projects and the web.',
          caption: 'Your code, instructions, goals and open tasks, then the pages that matter.',
          picture: <ReadsPicture />,
        },
        {
          title: 'The report’s findings become work.',
          caption: 'A task, a decision or a principle, or a discussion first.',
          picture: <ActionsPicture />,
        },
      ]}
      scope="Each run is capped in tokens and counts toward the project's daily ceiling."
    />
  );
}
