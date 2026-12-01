import { Badge, Button, Group, Stack, Text } from '@mantine/core';
import { PageGuide, STILL_SURFACE, type PageGuideHandle } from '../../shell/page-guide';

export const RADAR_GUIDE = 'How Radar works';

// Stills of the page, drawn with its own text and buttons. Nothing in them is live.

/** The Research It box with a link in it. */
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
          Research It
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

/** The four ways a finding ends. */
function ActionsPicture() {
  return (
    <Group gap={6} p={10} wrap="nowrap" style={STILL_SURFACE}>
      <Button size="compact-xs" variant="default" tabIndex={-1}>
        Discuss
      </Button>
      <Button size="compact-xs" variant="default" tabIndex={-1}>
        Not Doing This
      </Button>
      <Button size="compact-xs" tabIndex={-1}>
        Make a Task
      </Button>
      <Badge size="xs" variant="light" color="gray">
        Task made
      </Badge>
    </Group>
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
