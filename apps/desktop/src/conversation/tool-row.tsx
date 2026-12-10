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
import { ToolIcon } from './tool-words';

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
  readonly open: boolean;
  readonly onToggle: () => void;
  /** Whether opening shows anything: a row with nothing to show has no chevron and is not a button. */
  readonly openable?: boolean;
}

/**
 * One 28 px row: the kind's icon (a blue dot while it runs), the verb, the target in mono, the meta
 * dimmed, and a chevron. The row is a button that opens what it holds; one with nothing to hold is plain text.
 */
export function ToolRow({
  icon,
  verb,
  target,
  meta,
  name,
  running,
  open,
  onToggle,
  openable = true,
}: ToolRowProps) {
  const Glyph = ICONS[icon];
  const line = (
    <Group gap={8} wrap="nowrap" h={28} px={4}>
      <Box w={16} h={16} style={{ display: 'grid', placeItems: 'center', flex: 'none' }}>
        {running ? (
          <Box
            data-status="running"
            w={8}
            h={8}
            bg="blue"
            style={{ borderRadius: '50%' }}
            aria-hidden="true"
          />
        ) : (
          <Glyph size={16} stroke={1.5} color="var(--mantine-color-dimmed)" aria-hidden="true" />
        )}
      </Box>
      <Text size="sm" style={{ flex: 'none' }}>
        {verb}
      </Text>
      {target !== null && (
        <Text size="sm" ff="monospace" truncate="end" style={{ minWidth: 0, flex: 1 }}>
          {target}
        </Text>
      )}
      {target === null && <Box style={{ flex: 1 }} />}
      {meta !== null && (
        // A refusal can run long: the meta gives up width after the target has, and ends in an ellipsis.
        <Text
          size="xs"
          c="dimmed"
          truncate="end"
          title={meta}
          style={{ flex: '0 1 auto', minWidth: 0 }}
        >
          {meta}
        </Text>
      )}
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
      <Box aria-label={name} role="group" h={28} w="100%" style={{ minWidth: 0 }}>
        {line}
      </Box>
    );
  return (
    <UnstyledButton
      aria-expanded={open}
      aria-label={name}
      onClick={onToggle}
      h={28}
      w="100%"
      style={{ minWidth: 0, borderRadius: 'var(--mantine-radius-sm)' }}
    >
      {line}
    </UnstyledButton>
  );
}
