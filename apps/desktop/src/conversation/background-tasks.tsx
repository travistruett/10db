import type { BackgroundTaskDto } from '@10db/contracts';
import { Box, Button, Collapse, Group, Stack, Text, UnstyledButton } from '@mantine/core';
import { IconChevronRight, IconEye, IconRobot, IconTerminal2 } from '@tabler/icons-react';
import { Elapsed } from './elapsed';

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

/** A running subagent's call in the thread: what Open shows, and when it started. */
export interface SubagentCallRef {
  readonly callId: string;
  readonly startedAt: string;
}

/**
 * The subagents that still run, always in sight under the working line: what each was asked, how long it
 * has run, and its Open and Stop. A task with no call in the thread can only be stopped.
 */
export function RunningSubagents({
  tasks,
  callOf,
  onOpen,
  onStop,
  stopping,
}: {
  readonly tasks: readonly BackgroundTaskDto[];
  readonly callOf: (taskId: string) => SubagentCallRef | undefined;
  readonly onOpen: (callId: string) => void;
  readonly onStop: (taskId: string) => void;
  /** The task id a stop is on its way for, or null. */
  readonly stopping: string | null;
}) {
  if (tasks.length === 0) return null;
  return (
    <Box px="md" style={{ flex: 'none' }}>
      <Stack
        gap={2}
        component="ul"
        aria-label="Running subagents"
        m={0}
        p={0}
        pb="xs"
        style={{ listStyle: 'none', maxHeight: LIST_MAX_HEIGHT, overflowY: 'auto' }}
      >
        {tasks.map((task) => {
          const call = callOf(task.id);
          return (
            <Group key={task.id} component="li" gap={8} wrap="nowrap">
              <KindIcon kind={task.kind} />
              {/* The phone keeps the room for what was asked; the icon says it is a subagent. */}
              <Text
                size="xs"
                c="dimmed"
                truncate="end"
                maw={160}
                title={kindLabel(task)}
                visibleFrom="xs"
                style={{ flex: 'none' }}
              >
                {kindLabel(task)}
              </Text>
              <Text size="sm" truncate="end" title={task.description} style={{ flex: 1 }} miw={0}>
                {task.description}
              </Text>
              {call === undefined ? null : (
                <Text size="xs" c="dimmed" style={{ flex: 'none' }}>
                  <Elapsed since={Date.parse(call.startedAt)} />
                </Text>
              )}
              {call === undefined ? null : (
                <Button
                  size="compact-xs"
                  variant="default"
                  aria-label={`Open subagent: ${task.description}`}
                  style={{ flex: 'none' }}
                  onClick={() => {
                    onOpen(call.callId);
                  }}
                >
                  Open
                </Button>
              )}
              <Button
                size="compact-xs"
                variant="default"
                aria-label={`Stop subagent: ${task.description}`}
                loading={stopping === task.id}
                style={{ flex: 'none' }}
                onClick={() => {
                  onStop(task.id);
                }}
              >
                Stop
              </Button>
            </Group>
          );
        })}
      </Stack>
    </Box>
  );
}

/** The commands and monitors a chat's session started that still run, under the working line while it is open. */
export function BackgroundTasks({
  tasks,
  open,
}: {
  readonly tasks: readonly BackgroundTaskDto[];
  readonly open: boolean;
}) {
  return (
    <Box px="md" style={{ flex: 'none' }}>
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
