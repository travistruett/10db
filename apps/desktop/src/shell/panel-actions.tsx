import { ActionIcon, Box, Button, Group, Menu, Tooltip } from '@mantine/core';
import { IconDots, IconPlus } from '@tabler/icons-react';
import type { ReactNode } from 'react';

/** The bar's controls are the ⋯'s height, so the bar's two ends line up; the bar's padding makes the space under it match the panel's above it. */
const CONTROL = 30;

/**
 * A panel's own actions, on a bar at the top of its list rather than in the window's title row, which keeps
 * only the section's name: the panel's main action at the left (`PanelCreate`), and at the right a ⋯ with the
 * rest. The bar is always drawn at one height, so nothing under it moves.
 */
export function PanelActions({
  create,
  menuLabel,
  menu,
}: {
  readonly create?: ReactNode;
  /** Names the ⋯ for assistive tech and is its tooltip. */
  readonly menuLabel?: string;
  /** `Menu.Item`s behind the ⋯; none leaves the ⋯ out. */
  readonly menu?: ReactNode;
}) {
  return (
    <Group
      justify="space-between"
      wrap="nowrap"
      gap="xs"
      pt={6}
      pb={14}
      mb="xs"
      mih={CONTROL + 20}
      style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}
    >
      {create}
      {menu === undefined ? null : (
        // At the right even where there is no main action.
        <Box ml="auto">
          <Menu position="bottom-end" withinPortal>
            <Menu.Target>
              <Tooltip label={menuLabel ?? 'More'} openDelay={500}>
                <ActionIcon variant="default" size={CONTROL} aria-label={menuLabel ?? 'More'}>
                  <IconDots size={16} stroke={1.5} />
                </ActionIcon>
              </Tooltip>
            </Menu.Target>
            <Menu.Dropdown>{menu}</Menu.Dropdown>
          </Menu>
        </Box>
      )}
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
