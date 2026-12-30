import type { ActivityRow, TaskId } from '@10db/contracts';
import { Text, UnstyledButton } from '@mantine/core';
import { useId, useState } from 'react';
import { ProjectLabel } from '../../shell/project-label';
import { ActivityContent } from './activity-content';
import classes from './activity-drawer.module.css';
import { ActivityMark } from './activity-mark';
import { headlineOf, underOf } from './activity-words';

/**
 * A group is keyed by what joins it and its oldest notice's time, which a repeat never changes: the newest notice's seq
 * would re-key an open row and close it.
 */
export const activityRowKey = (row: ActivityRow): string =>
  `${row.key}|${row.projectId ?? ''}|${row.taskId ?? ''}|${row.firstAt}`;

const TIME = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });

/**
 * A row of Activity: its kind's icon, what happened and when, and under it the task it happened to (or who decided it,
 * or what it is about). A press opens the whole notice under the row, and the list stays where it was.
 */
export function ActivityItem({
  row,
  title,
  showProject,
  onViewTask,
}: {
  readonly row: ActivityRow;
  /** The row's task's title; null when it has no task, or the task was removed. */
  readonly title: string | null;
  /** The list holds every project's, so each row says its own. */
  readonly showProject: boolean;
  readonly onViewTask: (id: TaskId) => void;
}) {
  const [open, setOpen] = useState(false);
  const details = useId();
  const headline = headlineOf(row.line, title);
  const under = underOf(row, title);
  return (
    <li className={classes['item']} data-open={open ? '' : undefined}>
      <UnstyledButton
        className={classes['row']}
        aria-expanded={open}
        {...(open ? { 'aria-controls': details } : {})}
        onClick={() => {
          setOpen((was) => !was);
        }}
      >
        <span className={classes['mark']}>
          <ActivityMark row={row} />
        </span>
        <span className={classes['words']}>
          <Text
            span
            fz={14}
            fw={500}
            lh={1.4}
            c="var(--mantine-color-bright)"
            {...(open ? {} : { lineClamp: 2 })}
          >
            {headline}
          </Text>
          <span className={classes['under']}>
            {!showProject ? null : row.projectId === null ? (
              <Text span fz={12} c="dimmed" style={{ flexShrink: 0 }}>
                10db
              </Text>
            ) : (
              <ProjectLabel projectId={row.projectId} />
            )}
            <Text span fz={13} c="dimmed" {...(open ? {} : { truncate: true })}>
              {under}
            </Text>
          </span>
        </span>
        <Text span fz={12} c="dimmed" lh="20px" className={classes['time']}>
          {row.count > 1 ? `×${String(row.count)} · ` : ''}
          {TIME.format(new Date(row.at))}
        </Text>
      </UnstyledButton>
      {open ? (
        <div id={details} className={classes['details']}>
          <ActivityContent row={row} title={title} headline={headline} onViewTask={onViewTask} />
        </div>
      ) : null}
    </li>
  );
}
