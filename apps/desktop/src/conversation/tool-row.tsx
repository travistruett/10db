import { Box, Group, Text, UnstyledButton } from '@mantine/core';
import {
  IconBrain,
  IconChevronRight,
  IconFile,
  IconHierarchy,
  IconPencil,
  IconPlug,
  IconSearch,
  IconTerminal2,
  IconTool,
  IconWorld,
  type Icon,
} from '@tabler/icons-react';
import { Elapsed } from './elapsed';
import { ToolIcon } from './tool-words';
import classes from './tool-row.module.css';

const ICONS: Readonly<Record<ToolIcon, Icon>> = {
  [ToolIcon.Terminal]: IconTerminal2,
  [ToolIcon.Pencil]: IconPencil,
  [ToolIcon.File]: IconFile,
  [ToolIcon.Search]: IconSearch,
  [ToolIcon.Plug]: IconPlug,
  [ToolIcon.Hierarchy]: IconHierarchy,
  [ToolIcon.World]: IconWorld,
  [ToolIcon.Tool]: IconTool,
  [ToolIcon.Brain]: IconBrain,
};

export interface ToolRowProps {
  readonly icon: ToolIcon;
  readonly verb: string;
  readonly target: string | null;
  readonly meta: string | null;
  /** The whole row as a screen reader says it. */
  readonly name: string;
  readonly running: boolean;
  /** When a running call started, in epoch milliseconds: its time counts up after the meta. */
  readonly since?: number;
  readonly open: boolean;
  readonly onToggle: () => void;
  /** Whether opening shows anything: a row with nothing to show has no chevron and is not a button. */
  readonly openable?: boolean;
  /** Whether long words wrap onto more lines instead of ending in an ellipsis. */
  readonly wrap?: boolean;
}

/**
 * One 28 px row: the kind's icon (a blue dot while it runs), the verb, the target in mono, the meta
 * dimmed, and a chevron. The row is a button that opens what it holds; one with nothing to hold is plain text.
 * A sentence too long for the row ends in an ellipsis only while opening the row would show the rest of it. Where the row is narrow (the phone), a sentence wraps, and a meta that doesn't fit beside the words goes under
 * them, whole.
 */
export function ToolRow({
  icon,
  verb,
  target,
  meta,
  name,
  running,
  since,
  open,
  onToggle,
  openable = true,
  wrap = false,
}: ToolRowProps) {
  const Glyph = ICONS[icon];
  const line = (
    <Group
      gap={8}
      wrap="nowrap"
      mih={28}
      px={4}
      align={wrap ? 'flex-start' : 'center'}
      py={wrap ? 4 : 0}
    >
      <Box w={16} h={16} style={{ display: 'grid', placeItems: 'center', flex: 'none' }}>
        {running ? (
          <Box w={8} h={8} bg="blue" style={{ borderRadius: '50%' }} aria-hidden="true" />
        ) : (
          <Glyph size={16} stroke={1.5} color="var(--mantine-color-dimmed)" aria-hidden="true" />
        )}
      </Box>
      <div
        className={classes['words']}
        data-wrap={wrap || undefined}
        data-whole={open || !openable || undefined}
      >
        <Text
          size="sm"
          // Words with no target after them may be a whole sentence, so they give way to the row's end.
          {...(!wrap && target === null
            ? { truncate: 'end' as const, className: classes['sentence'] }
            : {})}
          style={
            wrap
              ? { minWidth: 0, overflowWrap: 'anywhere' }
              : target === null
                ? {}
                : { flex: 'none' }
          }
        >
          {verb}
        </Text>
        {target !== null && (
          <Text
            size="sm"
            ff="monospace"
            {...(wrap ? {} : { truncate: 'end' as const })}
            className={classes['target']}
          >
            {target}
          </Text>
        )}
        {target === null && <Box className={classes['spacer']} />}
        {(meta !== null || since !== undefined) && (
          // A refusal can run long: the meta gives up width after the target has, and ends in an ellipsis.
          <Text
            size="xs"
            c="dimmed"
            truncate="end"
            className={classes['meta']}
            {...(meta === null ? {} : { title: meta })}
          >
            {meta}
            {meta !== null && since !== undefined ? ' · ' : null}
            {since === undefined ? null : <Elapsed since={since} />}
          </Text>
        )}
      </div>
      {openable ? (
        <IconChevronRight
          size={14}
          stroke={1.5}
          aria-hidden="true"
          style={{
            flex: 'none',
            color: 'var(--mantine-color-dimmed)',
            transform: open ? 'rotate(90deg)' : undefined,
          }}
        />
      ) : (
        <Box w={14} style={{ flex: 'none' }} />
      )}
    </Group>
  );
  if (!openable)
    return (
      <Box aria-label={name} role="group" className={classes['row']}>
        {line}
      </Box>
    );
  return (
    <UnstyledButton
      aria-expanded={open}
      aria-label={name}
      onClick={onToggle}
      className={classes['row']}
    >
      {line}
    </UnstyledButton>
  );
}
