import { Anchor, Button, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { IconArchive, IconBell, IconCheck, IconSearch, type Icon } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useAdmission } from '../../daemon/admission-queries';
import { InboxTab } from './inbox-search';

/** The mark's size: large enough to be the place the eye lands, small enough to stay a mark. */
const MARK_SIZE = 48;
/** The words stay in a narrow column so a phone's sheet and the window's pane read alike. */
const WORDS_WIDTH = 320;

interface EmptyWords {
  readonly icon: Icon;
  readonly color: string;
  readonly title: string;
}

const TAB_WORDS: Record<InboxTab, EmptyWords> = {
  [InboxTab.Decisions]: { icon: IconCheck, color: 'green', title: "You're all caught up" },
  [InboxTab.Updates]: { icon: IconBell, color: 'gray', title: 'No updates' },
  [InboxTab.Resolved]: { icon: IconArchive, color: 'gray', title: 'Nothing resolved yet' },
};

const NARROWED_WORDS: EmptyWords = { icon: IconSearch, color: 'gray', title: 'No matches' };

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

/** Decisions' context: how many tasks run now, counted as Factory counts them, and where to look next. */
function DecisionsContext(): ReactNode {
  const navigate = useNavigate();
  const running = useAdmission().data?.lanesRunning;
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
    </>
  );
}

/**
 * What an Inbox list says when it holds no row, in the pane that holds the eye: a calm mark, a headline, one
 * dimmed line of what is happening, and at most one quiet link to the next useful place. A search or a filter
 * that matches nothing says so and offers the way back. It sits a third of the way down its box.
 */
export function InboxEmpty({
  tab,
  narrowed,
  onClear,
}: {
  /** The list that is empty. */
  readonly tab: InboxTab;
  /** Whether a search or a filter narrows the list. */
  readonly narrowed: boolean;
  readonly onClear: () => void;
}): ReactNode {
  const { icon: Mark, color, title } = narrowed ? NARROWED_WORDS : TAB_WORDS[tab];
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
        ) : tab === InboxTab.Decisions ? (
          <DecisionsContext />
        ) : (
          <Text size="sm" c="dimmed">
            {tab === InboxTab.Updates
              ? 'What your watchpoints match, Radar reports and questions 10db went ahead on show up here.'
              : 'Cards you answer or dismiss are kept here.'}
          </Text>
        )}
      </Stack>
      <div style={{ flex: 2 }} />
    </div>
  );
}
