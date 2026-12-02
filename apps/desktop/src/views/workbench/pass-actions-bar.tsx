import type { PassViewDto } from '@10db/contracts';
import { Box, Group } from '@mantine/core';
import { PassMenu, type PassActions } from './pass-header';
import { PrControl } from './pr-button';

/**
 * The pass's own actions, on a bar of their own at the top of its queue rather than in the window's
 * title row: its pull request at the left (`PrControl`, the same size in every state), and at the right
 * its menu (Open in Editor, Merge to its branch where it lands at its close, Discard Pass). The bar is
 * always drawn, so nothing under it moves when a pull request appears.
 */
export function PassActionsBar({
  view,
  now,
  actions,
}: {
  readonly view: PassViewDto;
  readonly now: number;
  readonly actions: PassActions;
}) {
  return (
    <Group
      justify="space-between"
      wrap="nowrap"
      gap="xs"
      pb="sm"
      mb="xs"
      mih={38}
      style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}
    >
      <PrControl view={view} now={now} />
      {/* At the right even where no pull request control is drawn. */}
      <Box ml="auto">
        <PassMenu view={view} {...actions} />
      </Box>
    </Group>
  );
}
