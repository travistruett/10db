import type { GoalId } from '@10db/contracts';
import { Badge, HoverCard, Stack, Text, UnstyledButton, type MantineColor } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { StatusDot } from '../../shell/status-dot';
import { ClippedText } from './clipped-text';
import classes from './factory-overview.module.css';

export interface GoalRowProps {
  readonly goalId: GoalId;
  readonly title: string;
  /** The short status in the state column: "Running", "Waiting on Mark Ellis". */
  readonly status: string;
  readonly statusColor: MantineColor;
  /** The merged count, "2/5", at the row's right edge. */
  readonly count?: string | undefined;
  /** The news as a small badge beside the title, "3 new". */
  readonly news?: string | undefined;
  /** The mechanics the row leaves out, one a line, in a card on hover: progress, questions, lanes, news. */
  readonly details: readonly string[];
  /** The row's whole verdict, for assistive tech: status, details and news. */
  readonly label: string;
  /** The status dot's color. */
  readonly color: MantineColor;
  /** A small bar of where the goal's tasks stand. */
  readonly bar: ReactNode;
}

/**
 * A goal in its project's card: a link to the goal's page, on the columns its card's task lines share. The
 * mechanics behind the status are in a card on hover, and the whole verdict is the row's accessible name.
 */
export function GoalRow({
  goalId,
  title,
  status,
  statusColor,
  count,
  news,
  details,
  label,
  color,
  bar,
}: GoalRowProps) {
  return (
    <div className={classes['row']}>
      <HoverCard
        position="bottom-start"
        openDelay={400}
        shadow="float"
        // The row keeps its own name; the card only repeats details.
        withRoles={false}
        disabled={details.length === 0}
      >
        <HoverCard.Target>
          <UnstyledButton
            className={`${classes['cols'] ?? ''} ${classes['goal'] ?? ''}`}
            aria-label={label}
            renderRoot={(root) => <Link {...root} to="/goals" search={{ goal: goalId }} />}
          >
            <span className={classes['lineMark']}>
              <StatusDot color={color} />
            </span>
            <span className={classes['lineOpen']}>
              <span className={classes['lineTitleCell']}>
                <Text component="span" size="sm" fw={500} c="bright" truncate>
                  {title}
                </Text>
                {news === undefined ? null : (
                  <Badge size="xs" variant="light" color="gray" tt="none" flex="none">
                    {news}
                  </Badge>
                )}
              </span>
              <span className={classes['lineProgress']}>{bar}</span>
              <ClippedText text={status} c={statusColor} className={classes['lineState']} />
              <span className={classes['when']}>{count}</span>
            </span>
          </UnstyledButton>
        </HoverCard.Target>
        {/* Words only, so the card never takes a click meant for the rows it lies over. */}
        <HoverCard.Dropdown style={{ pointerEvents: 'none' }}>
          <Stack gap={4}>
            {details.map((detail) => (
              <Text key={detail} size="xs">
                {detail}
              </Text>
            ))}
          </Stack>
        </HoverCard.Dropdown>
      </HoverCard>
    </div>
  );
}
