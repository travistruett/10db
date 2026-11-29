import { InboxListState, SlackWorkspaceState } from '@10db/contracts';
import { Anchor, Button, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { IconArchive, IconCheck, IconClock, IconSearch, type Icon } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useAdmission } from '../../daemon/admission-queries';
import { useInboxCount } from '../../daemon/inbox-queries';
import { useSlackStatus } from '../../daemon/people';

/** The mark's size: large enough to be the place the eye lands, small enough to stay a mark. */
const MARK_SIZE = 48;
/** The words stay in a narrow column so a phone's sheet and the window's pane read alike. */
const WORDS_WIDTH = 320;

interface EmptyWords {
  readonly icon: Icon;
  readonly color: string;
  readonly title: string;
}

const STATE_WORDS: Record<InboxListState, EmptyWords> = {
  [InboxListState.Open]: { icon: IconCheck, color: 'green', title: "You're all caught up" },
  [InboxListState.Waiting]: {
    icon: IconClock,
    color: 'gray',
    title: 'Nothing is waiting on anyone',
  },
  [InboxListState.Resolved]: { icon: IconArchive, color: 'gray', title: 'Nothing resolved yet' },
};

const NARROWED_WORDS: EmptyWords = { icon: IconSearch, color: 'gray', title: 'No cards match' };

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

/** Open's context: how many tasks run now, counted as Factory counts them, and where to look next. */
function OpenContext(): ReactNode {
  const navigate = useNavigate();
  const running = useAdmission().data?.lanesRunning;
  const waiting = useInboxCount('waiting') ?? 0;
  const line =
    running === undefined
      ? null
      : running === 0
        ? 'Nothing is running right now.'
        : `10db is working on ${String(running)} ${plural(running, 'task', 'tasks')}. You'll get a card when one needs you.`;
  return (
    <>
      {line === null ? null : (
        <Text size="sm" c="dimmed">
          {line}
        </Text>
      )}
      {waiting > 0 ? (
        <Anchor
          component="button"
          type="button"
          size="sm"
          onClick={() => {
            void navigate({ to: '/inbox', search: { state: InboxListState.Waiting } });
          }}
        >
          {`${String(waiting)} ${plural(waiting, 'card is', 'cards are')} waiting on someone else`}
        </Anchor>
      ) : (
        <Anchor
          component="button"
          type="button"
          size="sm"
          onClick={() => {
            void navigate({ to: '/factory' });
          }}
        >
          See what's running
        </Anchor>
      )}
    </>
  );
}

/** Waiting's context: who a card goes to, and that their reply comes back here. */
function WaitingContext(): ReactNode {
  const connected = (useSlackStatus().data?.workspaces ?? [])
    .filter((w) => w.state === SlackWorkspaceState.Connected)
    .map((w) => w.teamName);
  const where = connected.length === 0 ? 'on Slack' : `in ${connected.join(' and ')}`;
  return (
    <Text size="sm" c="dimmed">
      {`A card you send to someone ${where} waits here, and their reply comes back here.`}
    </Text>
  );
}

/**
 * What an Inbox list says when it holds no row, in the pane that holds the eye: a calm mark, a headline, one
 * dimmed line of what is happening, and at most one quiet link to the next useful place. A search or a filter
 * that matches nothing says so and offers the way back. It sits a third of the way down its box.
 */
export function InboxEmpty({
  state,
  narrowed,
  onClear,
}: {
  /** The list that is empty. */
  readonly state: InboxListState;
  /** Whether a search or a filter narrows the list. */
  readonly narrowed: boolean;
  readonly onClear: () => void;
}): ReactNode {
  const { icon: Mark, color, title } = narrowed ? NARROWED_WORDS : STATE_WORDS[state];
  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <div style={{ flex: 1 }} />
      <Stack align="center" gap="xs" ta="center" maw={WORDS_WIDTH} mx="auto" px="md">
        <ThemeIcon variant="light" color={color} size={MARK_SIZE} radius="xl" mb="xs">
          <Mark size={MARK_SIZE / 2} stroke={1.5} aria-hidden="true" />
        </ThemeIcon>
        <Title order={4}>{title}</Title>
        {narrowed ? (
          <>
            <Text size="sm" c="dimmed">
              Nothing in this list fits the search or filters.
            </Text>
            <Button size="xs" variant="default" mt="xs" onClick={onClear}>
              Clear Filters
            </Button>
          </>
        ) : state === InboxListState.Open ? (
          <OpenContext />
        ) : state === InboxListState.Waiting ? (
          <WaitingContext />
        ) : (
          <Text size="sm" c="dimmed">
            Cards you answer or dismiss are kept here.
          </Text>
        )}
      </Stack>
      <div style={{ flex: 2 }} />
    </div>
  );
}
