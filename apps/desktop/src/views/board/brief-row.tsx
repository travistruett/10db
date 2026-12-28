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
  opening = false,
  aside = null,
  startsOpen = false,
  testId,
  children,
}: {
  readonly label: string;
  /** The short of it, cut to one line. */
  readonly value?: ReactNode;
  /** The short of it is how the body starts, so it goes while the body is open and is not read twice. */
  readonly opening?: boolean;
  /** A control for the line itself, such as copying what it names, at its right. */
  readonly aside?: ReactNode;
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
        {opening && opened ? null : value}
      </Text>
      {/* The room its control takes, which is laid over the line: a button can't hold another. */}
      {aside === null || children === undefined ? null : <Box w={ASIDE_ROOM} flex="none" />}
      {children === undefined ? (
        aside
      ) : (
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
    <Box data-testid={testId} pos="relative">
      {aside === null ? null : (
        <Box className={classes['aside']} style={{ width: ASIDE_ROOM }}>
          {aside}
        </Box>
      )}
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
/** What a line that opens leaves for its own control, before the chevron. */
const ASIDE_ROOM = 24;
