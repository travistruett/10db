import { Box, Button, Group, Tooltip } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { useFrameSlots } from './frame-slots';

/** The bar's controls are the ⋯'s height, so the bar's two ends line up. */
const CONTROL = 30;

/**
 * A panel's own actions, on a bar at the top of its list rather than in the window's title row, which keeps
 * only the section's name: the panel's main action at the left (`PanelCreate`), and at the right a ⋯ with the
 * rest. The bar is always drawn at one height, so nothing under it moves.
 */
export function PanelActions({ create }: { readonly create?: ReactNode }) {
  const { listFirst } = useFrameSlots();
  // On the phone the section's one action is a button as wide as the list, under the thumb's reach.
  if (listFirst)
    return create === undefined ? null : (
      <Box pt={4} pb="xs">
        {create}
      </Box>
    );
  return (
    <Group
      justify="space-between"
      wrap="nowrap"
      gap="xs"
      // The space under the controls matches the panel's above them.
      pt={6}
      pb={14}
      mb="xs"
      mih={CONTROL + 20}
      style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}
    >
      {create}
    </Group>
  );
}

/** The bar's main action: a quiet button with a + that makes a new thing in the panel's list. */
export function PanelCreate({
  children,
  hint,
  onClick,
}: {
  readonly children: string;
  /** Its shortcut or a word on what it makes, said as its tooltip. */
  readonly hint?: string;
  readonly onClick: () => void;
}) {
  const { listFirst } = useFrameSlots();
  if (listFirst)
    return (
      <Button
        fullWidth
        size="md"
        leftSection={<IconPlus size={18} stroke={1.75} />}
        onClick={onClick}
      >
        {children}
      </Button>
    );
  return (
    <Tooltip label={hint ?? ''} disabled={hint === undefined} openDelay={500}>
      <Button
        variant="default"
        size="xs"
        h={CONTROL}
        leftSection={<IconPlus size={14} stroke={1.75} />}
        onClick={onClick}
      >
        {children}
      </Button>
    </Tooltip>
  );
}
