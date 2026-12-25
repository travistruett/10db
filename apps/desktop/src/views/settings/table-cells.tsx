import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Code,
  Group,
  HoverCard,
  ScrollArea,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';
import { IconPencil, IconTrash } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { describePathPattern } from './path-pattern';

/** A badge as wide as its word; a table never cuts it to "AC…". */
export function Pill({
  children,
  color,
}: {
  readonly children: ReactNode;
  readonly color?: string;
}) {
  return (
    <Badge
      size="md"
      tt="none"
      fw={500}
      variant="light"
      color={color ?? 'gray'}
      style={{ minWidth: 'max-content' }}
      styles={{ label: { overflow: 'visible', textOverflow: 'clip' } }}
    >
      {children}
    </Badge>
  );
}

/** A state's words in its color, as wide as the words. */
export function StateBadge({ label, color }: { readonly label: string; readonly color: string }) {
  return (
    <Badge
      variant="light"
      color={color}
      style={{ minWidth: 'max-content' }}
      styles={{ label: { overflow: 'visible', textOverflow: 'clip' } }}
    >
      {label}
    </Badge>
  );
}

/** Patterns a table row shows before the rest fold into "+N more". */
const SHOWN_PATHS = 3;

/**
 * A row's patterns in brief: the first three in monospace, then "+N more", which lists them all on hover. The
 * row's drawer holds the full, editable list. Hovering a pattern says what it means.
 */
export function PathSummary({ paths }: { readonly paths: readonly string[] }) {
  const shown = paths.slice(0, SHOWN_PATHS);
  const rest = paths.length - shown.length;
  return (
    <Group gap={6} wrap="wrap">
      {shown.map((glob, index) => (
        <Tooltip key={`${String(index)}-${glob}`} label={describePathPattern(glob).words}>
          <Code>{glob}</Code>
        </Tooltip>
      ))}
      {rest > 0 ? (
        // No popup roles: a paragraph can't carry them, and the list is a hover aid the drawer repeats in full.
        <HoverCard position="bottom-start" withinPortal withRoles={false}>
          <HoverCard.Target>
            <Text size="xs" c="dimmed" style={{ cursor: 'default' }}>
              +{rest} more
            </Text>
          </HoverCard.Target>
          <HoverCard.Dropdown>
            <ScrollArea.Autosize mah={320}>
              <Stack gap={2}>
                {paths.map((glob, index) => (
                  <Code key={`${String(index)}-${glob}`} style={{ width: 'fit-content' }}>
                    {glob}
                  </Code>
                ))}
              </Stack>
            </ScrollArea.Autosize>
          </HoverCard.Dropdown>
        </HoverCard>
      ) : null}
    </Group>
  );
}

/** One dimmed line per pattern in an editor: what it means in words. */
export function PathMeanings({ paths }: { readonly paths: readonly string[] }) {
  if (paths.length === 0) return null;
  return (
    <Stack gap={2}>
      {paths.map((glob, index) => (
        <Text key={`${String(index)}-${glob}`} size="xs" c="dimmed">
          <Code>{glob}</Code>
          {` ${describePathPattern(glob).words}`}
        </Text>
      ))}
    </Stack>
  );
}

/**
 * Edit and Remove for one row; neither press reaches the row's own click. A row with no `onRemove` keeps Remove's
 * place empty, so every row's Edit lines up.
 */
export function RowActions({
  noun,
  name,
  onEdit,
  onRemove,
  removeBlocked,
}: {
  readonly noun: 'area' | 'hazard' | 'watchpoint';
  readonly name: string;
  readonly onEdit: () => void;
  readonly onRemove?: () => void;
  /** Why Remove is off, when it is. */
  readonly removeBlocked?: string;
}) {
  return (
    <Group gap={4} wrap="nowrap" justify="flex-end">
      <Tooltip label={`Edit ${noun}`}>
        <ActionIcon
          variant="subtle"
          color="gray"
          aria-label={`Edit ${noun} ${name}`}
          onClick={(e) => {
            e.stopPropagation();
            onEdit();
          }}
        >
          <IconPencil size={16} aria-hidden />
        </ActionIcon>
      </Tooltip>
      {onRemove === undefined ? (
        // As wide as the ActionIcon it stands in for (size md, 28 px).
        <Box w={28} style={{ flexShrink: 0 }} aria-hidden />
      ) : (
        <Tooltip label={removeBlocked ?? `Remove ${noun}`}>
          {/* A disabled button gets no pointer events, so the tooltip hangs on its wrapper. */}
          <span>
            <ActionIcon
              variant="subtle"
              color="gray"
              aria-label={`Remove ${noun} ${name}`}
              disabled={removeBlocked !== undefined}
              onClick={(e) => {
                e.stopPropagation();
                onRemove();
              }}
            >
              <IconTrash size={16} aria-hidden />
            </ActionIcon>
          </span>
        </Tooltip>
      )}
    </Group>
  );
}

/** Said in a drawer when its row was changed elsewhere while it was open. */
export function ChangedAlert({
  noun,
  onShowLatest,
}: {
  readonly noun: 'area' | 'hazard' | 'watchpoint';
  readonly onShowLatest: () => void;
}) {
  return (
    <Alert color="yellow" title={`This ${noun} changed`}>
      <Group justify="space-between" wrap="nowrap" align="center">
        <Text size="sm">{`It changed while you were editing, so nothing was saved. Showing the latest replaces your edits.`}</Text>
        <Button variant="default" size="compact-sm" onClick={onShowLatest}>
          Show the Latest
        </Button>
      </Group>
    </Alert>
  );
}
