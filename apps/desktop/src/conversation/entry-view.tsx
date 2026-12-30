import {
  ActionIcon,
  Box,
  Button,
  Code,
  CopyButton,
  Divider,
  Group,
  Stack,
  Text,
  UnstyledButton,
} from '@mantine/core';
import {
  IconBrain,
  IconCheck,
  IconChevronRight,
  IconCopy,
  IconAlertTriangle,
  IconX,
  IconInfoCircle,
} from '@tabler/icons-react';
import type { ConversationEntry } from './entry';
import classes from './entry-view.module.css';
import { useEffect, useState } from 'react';
import { useRowOpen } from './row-state';
import { Markdown } from './markdown';
import { formatDuration } from './tool-words';
import { Elapsed } from './elapsed';

type Entry<K extends ConversationEntry['kind']> = Extract<ConversationEntry, { kind: K }>;

/** A message to the agent, on the `bg_1` panel: the builder's, or one that says another agent wrote it. */
function BuilderMessage({ entry }: { readonly entry: Entry<'builder'> }) {
  return (
    <div>
      <Box
        data-panel
        bg="var(--tendb-color-panel)"
        py={10}
        px={12}
        style={{ borderRadius: 'var(--mantine-radius-md)' }}
      >
        {entry.sender !== undefined && (
          <Text size="xs" fw={600} c="dimmed">
            {entry.sender}
          </Text>
        )}
        <Text size="sm" c="bright" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {entry.text}
        </Text>
        {entry.extra}
      </Box>
      {entry.below}
    </div>
  );
}

/** The agent's reply as markdown, with a Copy of its source; a cut one ends "Stopped here." */
function Reply({ entry }: { readonly entry: Entry<'reply'> }) {
  return (
    <Box className={classes['reply']}>
      <Markdown text={entry.text} streaming={entry.streaming === true} />
      {entry.partial && (
        <Text size="sm" c="dimmed">
          Stopped here.
        </Text>
      )}
      <Box className={classes['copy']}>
        <CopyButton value={entry.text}>
          {({ copied, copy }) => (
            <ActionIcon
              variant="subtle"
              color="gray"
              size="md"
              aria-label={copied ? 'Copied' : 'Copy'}
              onClick={copy}
            >
              {copied ? <IconCheck size={16} stroke={1.5} /> : <IconCopy size={16} stroke={1.5} />}
            </ActionIcon>
          )}
        </CopyButton>
      </Box>
    </Box>
  );
}

/** The lines of live thinking the row shows, at the text's own line height. */
const THINKING_LINES = 4;

/** The most of the thinking text drawn; the box shows its last lines. */
const THINKING_CHARS = 600;

/** When each streaming thought was first drawn, by entry id. */
const firstSeen = new Map<string, number>();

function seenSince(id: string): number {
  const since = firstSeen.get(id) ?? Date.now();
  firstSeen.set(id, since);
  return since;
}

/** The last `count` characters of `text`, never starting inside a surrogate pair. */
function lastChars(text: string, count: number): string {
  const tail = text.slice(-count);
  const first = tail.charCodeAt(0);
  return first >= 0xdc00 && first <= 0xdfff ? tail.slice(1) : tail;
}

/** Thinking as it streams: "Thinking · 7s" from when it was first seen, and its last few lines, dim. */
function ThinkingNow({ entry }: { readonly entry: Entry<'reasoning'> }) {
  // Kept by id, so a windowed list that unmounts the row and draws it again keeps counting.
  const [since] = useState(() => seenSince(entry.id));
  return (
    <Stack gap={4}>
      <Group gap={8} wrap="nowrap" px={4} h={28}>
        <IconBrain size={16} stroke={1.5} color="var(--mantine-color-dimmed)" aria-hidden="true" />
        <Text size="sm" c="dimmed">
          Thinking · <Elapsed since={since} />
        </Text>
      </Group>
      <Box
        pl={28}
        style={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'flex-end',
          overflow: 'hidden',
          maxHeight: `calc(${String(THINKING_LINES)} * 1.45 * var(--mantine-font-size-sm))`,
        }}
      >
        <Text size="sm" c="dimmed" lh={1.45} style={{ whiteSpace: 'pre-wrap', flex: 'none' }}>
          {lastChars(entry.text, THINKING_CHARS)}
        </Text>
      </Box>
    </Stack>
  );
}

/** The agent's thinking, closed until the builder opens it; live thinking shows as it streams. */
function Reasoning({ entry }: { readonly entry: Entry<'reasoning'> }) {
  return entry.streaming === true ? <ThinkingNow entry={entry} /> : <ThoughtRow entry={entry} />;
}

function ThoughtRow({ entry }: { readonly entry: Entry<'reasoning'> }) {
  // The thought has settled: its first-seen time is no longer needed.
  useEffect(() => {
    firstSeen.delete(entry.id);
  }, [entry.id]);
  const [opened, setOpened] = useRowOpen(entry.id, 'closed');
  const open = opened !== 'closed';
  const took = formatDuration(entry.durationMs);
  const label = took === null ? 'Thought' : `Thought for ${took}`;
  return (
    <Stack gap={4}>
      <UnstyledButton
        aria-expanded={open}
        onClick={() => {
          setOpened(open ? 'closed' : 'open');
        }}
        h={28}
      >
        <Group gap={8} wrap="nowrap" px={4}>
          <IconBrain
            size={16}
            stroke={1.5}
            color="var(--mantine-color-dimmed)"
            aria-hidden="true"
          />
          <Text size="sm" c="dimmed">
            {label}
          </Text>
          <IconChevronRight
            size={14}
            stroke={1.5}
            aria-hidden="true"
            style={{
              color: 'var(--mantine-color-dimmed)',
              transform: open ? 'rotate(90deg)' : undefined,
            }}
          />
        </Group>
      </UnstyledButton>
      {open && (
        <Text size="sm" className={classes['reasoning']} style={{ whiteSpace: 'pre-wrap' }}>
          {entry.text}
        </Text>
      )}
    </Stack>
  );
}

/** One entry that is not a tool call (those are rows of their own). */
export function ConversationEntryView({ entry }: { readonly entry: ConversationEntry }) {
  switch (entry.kind) {
    case 'builder':
      return <BuilderMessage entry={entry} />;
    case 'reply':
      return <Reply entry={entry} />;
    case 'reasoning':
      return <Reasoning entry={entry} />;
    case 'notice': {
      // A failure the builder must act on is red with a warning triangle; an answered ask is a quiet line
      // with a green check or a red cross; anything else is dim with an info icon.
      const Icon =
        entry.tone === 'error'
          ? IconAlertTriangle
          : entry.tone === 'allowed'
            ? IconCheck
            : entry.tone === 'refused'
              ? IconX
              : IconInfoCircle;
      const iconColor =
        entry.tone === 'allowed' ? 'green' : entry.tone === 'refused' ? 'red' : undefined;
      const line = (
        <Text
          fz={entry.tone === 'allowed' || entry.tone === 'refused' ? 13 : 'xs'}
          c={entry.tone === 'error' ? 'red' : 'dimmed'}
          style={{ overflowWrap: 'anywhere' }}
        >
          <Icon
            size={14}
            stroke={1.5}
            aria-hidden="true"
            color={iconColor === undefined ? undefined : `var(--mantine-color-${iconColor}-6)`}
            style={{ verticalAlign: '-2px' }}
          />{' '}
          {entry.text}
          {entry.call === undefined ? null : (
            <>
              {' '}
              <Code>{entry.call}</Code>
            </>
          )}
          {entry.tail}
          {entry.action === undefined ? null : (
            <>
              {' '}
              <Button size="compact-xs" variant="subtle" onClick={entry.action.onClick}>
                {entry.action.label}
              </Button>
            </>
          )}
        </Text>
      );
      return entry.extra === undefined ? (
        line
      ) : (
        <div>
          {line}
          {entry.extra}
        </div>
      );
    }
    case 'turn_length':
      return (
        <Text size="xs" c="dimmed">
          {entry.text}
        </Text>
      );
    case 'divider':
      return (
        <Divider
          label={
            <Group gap={6}>
              <Text size="xs" c="dimmed">
                {entry.text}
              </Text>
              {entry.action !== null && (
                <Button size="compact-xs" variant="subtle" onClick={entry.action.onClick}>
                  {entry.action.label}
                </Button>
              )}
            </Group>
          }
          labelPosition="center"
        />
      );
    case 'custom':
      return <>{entry.render()}</>;
    case 'tool':
      return null;
  }
}
