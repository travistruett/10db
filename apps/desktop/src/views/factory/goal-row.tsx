import {
  Badge,
  Box,
  HoverCard,
  Stack,
  Text,
  UnstyledButton,
  type MantineColor,
} from '@mantine/core';
import type { GoalId } from '@10db/contracts';
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react';
import { Link } from '@tanstack/react-router';
import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import classes from './factory-overview.module.css';
import { StatusDot } from './status-dot';

interface GoalRowLine {
  readonly title: string;
  /** The short status in the state column: "Running", "Waiting on Mark Ellis". */
  readonly status: string;
  /** The status waits on the builder, so it reads yellow. */
  readonly waitsOnYou?: boolean;
  /** The merged count, "2/5", in its own right-aligned column. */
  readonly count?: string | undefined;
  /** The news as a small badge at the row's right edge, "3 new". */
  readonly news?: string | undefined;
  /** The mechanics the row leaves out, one a line, in a card on hover: progress, questions, lanes, news. */
  readonly details?: readonly string[];
  /** The row's whole verdict, for assistive tech: status, details and news. Absent, the row's text names it. */
  readonly label?: string;
  /** The status dot's color; a row that is not a goal's status (the Done line) has none. */
  readonly color?: MantineColor;
  /** A small bar of where the goal's tasks stand, in the bar column between the title and the line. */
  readonly bar?: ReactNode;
}

/** A goal's row: a link to the goal's own page. */
interface GoalLinkRowProps extends GoalRowLine {
  readonly goalId: GoalId;
}

/** A row that folds a region of rows under it (the Done line). */
interface GoalFoldRowProps extends GoalRowLine {
  readonly goalId?: undefined;
  readonly expanded: boolean;
  /** The region's rows are goal rows themselves (the Done line), so it keeps the card's columns: no inset. */
  readonly flush?: boolean;
  readonly onToggle: () => void;
  /** The region under the row; rendered only while the row is open. */
  readonly children: ReactNode;
}

export type GoalRowProps = GoalLinkRowProps | GoalFoldRowProps;

/**
 * One row of the goal list, on the project card's shared columns (chevron, dot, title, bar, a short status,
 * the merged count, the news), so its edges match the task lines under it; the mechanics behind the status
 * are in a card on hover, and the whole verdict is the row's accessible name. A goal's row is a link to the
 * goal's page; the Done line is a button that opens and closes the region under it. No row has a border or
 * shadow of its own: rows are separated by hairlines, and the open fold's whole area takes the control
 * background. Escape inside the open region closes it and returns to the button.
 */
export function GoalRow(props: GoalRowProps) {
  const id = useId();
  const titleId = `${id}-title`;
  const regionId = `${id}-region`;
  const button = useRef<HTMLButtonElement>(null);
  const fold = props.goalId === undefined ? props : null;
  const expanded = fold?.expanded ?? false;

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || fold === null || !expanded) return;
    // A row inside another open row's region closes alone.
    event.stopPropagation();
    fold.onToggle();
    button.current?.focus();
  }

  const flush = fold?.flush ?? false;
  return (
    <Box
      onKeyDown={onKeyDown}
      style={{
        borderBottom: '1px solid var(--mantine-color-default-border)',
        background: expanded ? 'var(--mantine-color-default)' : undefined,
      }}
    >
      <HoverCard
        position="bottom-start"
        openDelay={400}
        shadow="float"
        // The row keeps its own name; the card only repeats details.
        withRoles={false}
        disabled={(props.details ?? []).length === 0}
      >
        <HoverCard.Target>
          {fold === null ? (
            <UnstyledButton
              w="100%"
              py={10}
              className={classes['cols']}
              aria-label={props.label}
              renderRoot={(root) => <Link {...root} to="/goals" search={{ goal: props.goalId }} />}
              style={{ borderRadius: 'var(--mantine-radius-md)' }}
            >
              <span aria-hidden />
              <RowLine {...props} titleId={titleId} />
            </UnstyledButton>
          ) : (
            <UnstyledButton
              ref={button}
              w="100%"
              py={10}
              className={classes['cols']}
              aria-expanded={expanded}
              aria-controls={regionId}
              aria-label={props.label}
              onClick={() => {
                fold.onToggle();
                // macOS WebKit, the app's window, gives a clicked button no focus, and Escape needs it here.
                button.current?.focus();
              }}
              style={{ borderRadius: 'var(--mantine-radius-md)' }}
            >
              {expanded ? (
                <IconChevronDown size={16} stroke={1.5} aria-hidden />
              ) : (
                <IconChevronRight size={16} stroke={1.5} aria-hidden />
              )}
              <RowLine {...props} titleId={titleId} />
            </UnstyledButton>
          )}
        </HoverCard.Target>
        {/* Words only, so the card never takes a click meant for the rows it lies over. */}
        <HoverCard.Dropdown style={{ pointerEvents: 'none' }}>
          <Stack gap={4}>
            {(props.details ?? []).map((detail) => (
              <Text key={detail} size="xs">
                {detail}
              </Text>
            ))}
          </Stack>
        </HoverCard.Dropdown>
      </HoverCard>
      {fold !== null && expanded ? (
        <Box
          id={regionId}
          role="region"
          aria-labelledby={titleId}
          px={flush ? 0 : 'md'}
          pt={flush ? 0 : 'xs'}
          pb={flush ? 0 : 'md'}
        >
          {fold.children}
        </Box>
      ) : null}
    </Box>
  );
}

/** The row's columns after the chevron: the dot, title, bar, status, count and news. */
function RowLine({
  title,
  status,
  waitsOnYou = false,
  count,
  news,
  color,
  bar,
  titleId,
}: GoalRowLine & { readonly titleId: string }) {
  return (
    <>
      <Box style={{ display: 'inline-flex', justifySelf: 'center' }}>
        {color ? <StatusDot color={color} /> : null}
      </Box>
      <Text id={titleId} fw={600} size="sm" truncate>
        {title}
      </Text>
      <Box>{bar}</Box>
      <Text
        size="sm"
        c={waitsOnYou ? 'yellow' : 'dimmed'}
        truncate
        className={classes['goalStatus']}
      >
        {status}
      </Text>
      {count === undefined ? null : (
        <Text size="xs" c="dimmed" className={classes['goalCount']}>
          {count}
        </Text>
      )}
      {news === undefined ? null : (
        <Badge
          size="xs"
          variant="light"
          color="gray"
          tt="none"
          maw="100%"
          className={classes['goalNews']}
        >
          {news}
        </Badge>
      )}
    </>
  );
}
