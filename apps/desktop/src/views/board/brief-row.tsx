import { Box, Collapse, Group, Text, UnstyledButton } from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import { useId, useState, type ReactNode } from 'react';
import classes from './task-drawer.module.css';

/**
 * One line of a task's Brief: what it is and the short of it. With a body it opens in place, and the body is
 * drawn only while it is open, so a closed row reads nothing. Without one it is a plain line, which may hold a
 * link or a button.
 */
export function BriefRow({
  label,
  value = null,
  startsOpen = false,
  testId,
  children,
}: {
  readonly label: string;
  /** The short of it, cut to one line. */
  readonly value?: ReactNode;
  /** Open from the start, for a row that holds what the builder has to act on. */
  readonly startsOpen?: boolean;
  readonly testId?: string;
  readonly children?: ReactNode;
}) {
  const [opened, setOpened] = useState(startsOpen);
  const bodyId = useId();
  const line = (
    <Group gap="sm" wrap="nowrap" align="center">
      <Text size="sm" c="dimmed" w={LABEL_WIDTH} style={{ flex: 'none' }}>
        {label}
      </Text>
      <Text component="div" size="sm" truncate style={{ flex: 1, minWidth: 0 }}>
        {value}
      </Text>
      {children === undefined ? null : (
        <IconChevronRight
          size={16}
          stroke={1.5}
          aria-hidden
          className={classes['chevron']}
          {...(opened ? { 'data-open': true } : {})}
        />
      )}
    </Group>
  );
  if (children === undefined)
    return (
      <Box className={classes['row']} data-testid={testId}>
        {line}
      </Box>
    );
  return (
    <Box data-testid={testId}>
      <UnstyledButton
        className={classes['row']}
        data-opens
        aria-expanded={opened}
        aria-controls={bodyId}
        onClick={() => {
          setOpened((was) => !was);
        }}
      >
        {line}
      </UnstyledButton>
      <Collapse expanded={opened} id={bodyId}>
        {opened ? (
          <Box pt={4} pb="md">
            {children}
          </Box>
        ) : null}
      </Collapse>
    </Box>
  );
}

/** Wide enough for the longest label, so every row's short of it starts on one line down the drawer. */
const LABEL_WIDTH = 104;
