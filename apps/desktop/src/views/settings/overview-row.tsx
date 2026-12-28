import { Box, Button, Group, Stack, Text, UnstyledButton } from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import { Link } from '@tanstack/react-router';
import { LoadingTextLine, SKELETON_ON_PANEL } from '../../shell/page-loading';
import { ConnectionStatus, ConnectionTone } from './connection-status';
import { useFocusTarget } from './focus-target';
import type { OverviewRow } from './overview-rows';
import classes from './overview-row.module.css';
import { RowMarkIcon } from './row-mark';

const MARK_SIZE = 16;
/**
 * As tall as a row whose state has its dimmed second line, padding included, so a row that loads, gains a
 * second line or fails never moves what is below it. A row of one line sits in the middle of it.
 */
const ROW_HEIGHT =
  'calc(2 * var(--mantine-spacing-sm) + var(--mantine-font-size-sm) * var(--mantine-line-height-sm) + 2px + var(--mantine-font-size-xs) * var(--mantine-line-height-xs))';

/** The mark and the name: the left of every row. */
function Name({ row }: { readonly row: OverviewRow }) {
  return (
    <Group gap="sm" wrap="nowrap" className={classes['name']}>
      <RowMarkIcon mark={row.mark} />
      <Text size="sm" fw={500}>
        {row.name}
      </Text>
    </Group>
  );
}

/** One connection: the mark, the name, its state and a dimmed second line; the whole row is the link that fixes it. */
export function OverviewRowView({ row }: { readonly row: OverviewRow }) {
  const { ref } = useFocusTarget<HTMLDivElement>(row.id);
  const state = row.state;
  if (state.kind === 'loading')
    return (
      <Group
        px="md"
        py="sm"
        gap="md"
        wrap="nowrap"
        align="flex-start"
        mih={ROW_HEIGHT}
        className={SKELETON_ON_PANEL}
        role="status"
        aria-label={`Loading ${row.name}`}
      >
        <Name row={row} />
        <Stack gap={2} style={{ flex: 1 }} miw={0}>
          <LoadingTextLine size="sm" width="35%" bar={12} />
          <LoadingTextLine size="xs" width="55%" bar={10} />
        </Stack>
      </Group>
    );
  if (state.kind === 'failed')
    return (
      <Group ref={ref} px="md" py="sm" gap="md" wrap="nowrap" mih={ROW_HEIGHT}>
        <Name row={row} />
        <Box style={{ flex: 1 }} miw={0}>
          <ConnectionStatus tone={ConnectionTone.NeedsYou} label="Couldn't read this" />
        </Box>
        <Button
          size="compact-xs"
          variant="default"
          aria-label={`Retry ${row.name}`}
          onClick={() => {
            row.retry?.();
          }}
        >
          Retry
        </Button>
      </Group>
    );
  const search = row.link.focus === null ? {} : { focus: row.link.focus };
  return (
    <Box ref={ref} className={classes['frame']}>
      <UnstyledButton
        // A flex box, so a row with one line sits in the middle of its height rather than at the top.
        display="flex"
        w="100%"
        px="md"
        py="sm"
        mih={ROW_HEIGHT}
        style={{ alignItems: 'center' }}
        renderRoot={(props) => (
          <Link
            {...props}
            to="/settings/$section"
            params={{ section: row.link.section }}
            search={search}
          />
        )}
      >
        <Group gap="md" wrap="nowrap" align="flex-start" flex={1} miw={0}>
          <Box className={classes['facts']}>
            <Name row={row} />
            <Stack gap={2} className={classes['state']}>
              <ConnectionStatus tone={state.tone} label={state.label} />
              {state.detail === null ? null : (
                // One line where the row is wide, so a longer answer never makes it taller than its placeholder; the whole is its title.
                <Text size="xs" c="dimmed" className={classes['detail']} title={state.detail}>
                  {state.detail}
                </Text>
              )}
            </Stack>
          </Box>
          <IconChevronRight
            size={MARK_SIZE}
            aria-hidden
            style={{ flex: 'none', alignSelf: 'center' }}
          />
        </Group>
      </UnstyledButton>
    </Box>
  );
}
