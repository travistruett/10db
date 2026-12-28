import type { BackgroundTaskDto } from '@10db/contracts';
import { Box, Collapse, Group, Stack, Text, UnstyledButton } from '@mantine/core';
import { IconChevronRight, IconEye, IconRobot, IconTerminal2 } from '@tabler/icons-react';

/** The tallest the open list grows before it scrolls inside itself. */
const LIST_MAX_HEIGHT = 'min(120px, 16vh)';

/** What Claude Code names a session that was backgrounded itself. */
const MAIN_SESSION = 'main-session';

const KIND_WORDS: Readonly<Record<BackgroundTaskDto['kind'], string>> = {
  shell: 'Command',
  monitor: 'Monitor',
  agent: 'Subagent',
  other: 'Task',
};

function KindIcon({ kind }: { readonly kind: BackgroundTaskDto['kind'] }) {
  switch (kind) {
    case 'agent':
      return <IconRobot size={14} aria-hidden />;
    case 'monitor':
      return <IconEye size={14} aria-hidden />;
    case 'shell':
    case 'other':
      return <IconTerminal2 size={14} aria-hidden />;
  }
}

/** What a row says it is: its kind, and a subagent's type. */
function kindLabel(task: BackgroundTaskDto): string {
  if (task.agent === MAIN_SESSION) return 'Main session';
  return task.agent === null ? KIND_WORDS[task.kind] : `${KIND_WORDS[task.kind]} · ${task.agent}`;
}

/** "1 in the background", which opens the list of what still runs. */
export function BackgroundToggle({
  count,
  open,
  onToggle,
}: {
  readonly count: number;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <UnstyledButton aria-expanded={open} onClick={onToggle} style={{ flex: 'none' }}>
      <Group gap={4} wrap="nowrap">
        <Text size="xs" c="dimmed">
          {`${String(count)} in the background`}
        </Text>
        <IconChevronRight
          size={12}
          stroke={1.5}
          color="var(--mantine-color-dimmed)"
          aria-hidden
          style={{ transform: open ? 'rotate(90deg)' : undefined }}
        />
      </Group>
    </UnstyledButton>
  );
}

/** The commands and subagents a chat's session started that still run, under the working line while it is open. */
export function BackgroundTasks({
  tasks,
  open,
}: {
  readonly tasks: readonly BackgroundTaskDto[];
  readonly open: boolean;
}) {
  return (
    <Box px="md" data-background-tasks style={{ flex: 'none' }}>
      <Collapse expanded={open && tasks.length > 0}>
        <Stack
          gap={2}
          component="ul"
          m={0}
          p={0}
          pb="xs"
          style={{ listStyle: 'none', maxHeight: LIST_MAX_HEIGHT, overflowY: 'auto' }}
        >
          {tasks.map((task) => (
            <Group key={task.id} component="li" gap={8} wrap="nowrap">
              <KindIcon kind={task.kind} />
              <Text
                size="xs"
                c="dimmed"
                truncate="end"
                maw={160}
                title={kindLabel(task)}
                style={{ flex: 'none' }}
              >
                {kindLabel(task)}
              </Text>
              <Text size="sm" truncate="end" title={task.description}>
                {task.description}
              </Text>
            </Group>
          ))}
        </Stack>
      </Collapse>
    </Box>
  );
}
