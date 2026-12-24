import { Box, Button, Collapse, Group, Stack, Text, UnstyledButton } from '@mantine/core';
import {
  IconAlertTriangle,
  IconArrowBackUp,
  IconBulb,
  IconCircleCheck,
  IconHammer,
  IconPlayerPlay,
  type Icon,
} from '@tabler/icons-react';
import { useState } from 'react';
import { absoluteTime, useNow } from '../../shell/relative';
import { ActivityDecision } from '../factory/activity-decision';
import { shortAgo } from '../factory/short-ago';
import classes from './task-drawer.module.css';
import { TaskEventKind, type TaskEvent } from './task-timeline';

const MARKS: Readonly<Record<TaskEventKind, { readonly icon: Icon; readonly color: string }>> = {
  [TaskEventKind.Started]: { icon: IconPlayerPlay, color: 'var(--mantine-color-dimmed)' },
  [TaskEventKind.Built]: { icon: IconHammer, color: 'var(--mantine-color-dimmed)' },
  [TaskEventKind.Passed]: { icon: IconCircleCheck, color: 'var(--mantine-color-green-text)' },
  [TaskEventKind.SentBack]: { icon: IconArrowBackUp, color: 'var(--mantine-color-red-text)' },
  [TaskEventKind.Warning]: { icon: IconAlertTriangle, color: 'var(--mantine-color-orange-text)' },
  [TaskEventKind.Note]: { icon: IconBulb, color: 'var(--mantine-color-dimmed)' },
};

function Event({ event, now }: { readonly event: TaskEvent; readonly now: number }) {
  const [opened, setOpened] = useState(false);
  const { icon: Glyph, color } = MARKS[event.kind];
  const opens = event.body !== '' || event.row !== null;
  const line = (
    <Group gap="sm" wrap="nowrap" align="flex-start" justify="space-between">
      <div className={classes['event']}>
        <Glyph size={16} stroke={1.75} color={color} aria-hidden />
        <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
          {event.count > 1 ? `${event.line} (${String(event.count)} times)` : event.line}
        </Text>
      </div>
      {event.at === null ? null : (
        <Text
          size="xs"
          c="dimmed"
          component="time"
          dateTime={event.at}
          title={absoluteTime(event.at)}
          style={{ flex: 'none', lineHeight: '20px' }}
        >
          {shortAgo(event.at, now)}
        </Text>
      )}
    </Group>
  );
  if (!opens)
    return (
      <Box component="li" className={classes['row']}>
        {line}
      </Box>
    );
  return (
    <li>
      <UnstyledButton
        className={classes['row']}
        data-opens
        aria-expanded={opened}
        onClick={() => {
          setOpened((was) => !was);
        }}
      >
        {line}
      </UnstyledButton>
      <Collapse expanded={opened}>
        {opened ? (
          <Stack gap="xs" pl={26} pb="sm">
            {event.body === '' ? null : (
              <Text
                size="sm"
                c="dimmed"
                style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
              >
                {event.body}
              </Text>
            )}
            {event.row?.decision === undefined ? null : (
              <ActivityDecision row={{ ...event.row, decision: event.row.decision }} />
            )}
          </Stack>
        ) : null}
      </Collapse>
    </li>
  );
}

/** What happened to a task, one line each: a line that has more to say opens in place. */
export function TaskActivity({
  events,
  hasMore,
  loadingMore,
  onMore,
  error,
}: {
  readonly events: readonly TaskEvent[];
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly onMore: () => void;
  readonly error: string | null;
}) {
  const now = useNow();
  return (
    <Stack gap="sm" data-testid="task-activity">
      {error === null ? null : (
        <Text size="sm" c="red" role="alert">{`Couldn't load activity: ${error}`}</Text>
      )}
      {events.length === 0 && error === null ? (
        <Text size="sm" c="dimmed">
          Nothing has happened yet.
        </Text>
      ) : (
        <Box component="ul" p={0} m={0} style={{ listStyle: 'none' }}>
          {events.map((event) => (
            <Event key={event.key} event={event} now={now} />
          ))}
        </Box>
      )}
      {hasMore ? (
        <Button
          variant="subtle"
          size="xs"
          loading={loadingMore}
          onClick={onMore}
          style={{ alignSelf: 'flex-start' }}
        >
          Show More
        </Button>
      ) : null}
    </Stack>
  );
}
