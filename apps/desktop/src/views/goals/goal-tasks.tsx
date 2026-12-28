import { Alert, Box, Group, Skeleton, Stack, Text, Tooltip } from '@mantine/core';
import { Link, useNavigate } from '@tanstack/react-router';
import { absoluteTime, useNow } from '../../shell/relative';
import { useLoadingDelayElapsed } from '../../shell/page-loading';
import { CARD_LINE_ICON } from '../board/card-line-icon';
import { PullRequestLink } from '../board/pull-request-link';
import { shortAgo } from '../factory/short-ago';
import { TASK_GROUP_ORDER, TaskGroup, type TaskRow } from '../factory/task-rows';
import classes from './goal-page.module.css';

/** A task's link: its drawer over the page the list is on, with the page's own search kept. */
export function drawerSearch(taskId: TaskRow['taskId']) {
  return <T extends object>(prev: T) => ({ ...prev, task: taskId });
}

const GROUP_LABELS: Readonly<Record<TaskGroup, string>> = {
  [TaskGroup.Stopped]: 'Stopped',
  [TaskGroup.NeedsYou]: 'Needs You',
  [TaskGroup.InProgress]: 'In Progress',
  [TaskGroup.InReview]: 'In Review',
  [TaskGroup.Ready]: 'Ready',
  [TaskGroup.Waiting]: 'Not Started',
  [TaskGroup.Merged]: 'Merged',
};

export interface GoalTasksProps {
  readonly rows: readonly TaskRow[];
  readonly loading: boolean;
  readonly error: string | null;
}

/** The task rows while they load: a name and a time on each, as the rows have. */
function TaskRowsLoading() {
  const late = useLoadingDelayElapsed();
  if (!late) return null;
  return (
    <Stack gap={0} role="status" aria-label="Loading tasks">
      {[0, 1, 2].map((i) => (
        <Group key={i} justify="space-between" wrap="nowrap" h={36}>
          <Skeleton height={14} width={`${String(55 - i * 10)}%`} />
          <Skeleton height={12} width={24} />
        </Group>
      ))}
    </Stack>
  );
}

/** What the row says besides the name: the Board card's own words, or nothing when its group says it all. */
function RowState({ row }: { readonly row: TaskRow }) {
  const { line } = row;
  if (line === null)
    return row.next ? (
      <Text size="xs" c="dimmed" className={classes['state']}>
        Up next
      </Text>
    ) : (
      <span className={classes['state']} />
    );
  const Glyph = CARD_LINE_ICON[line.kind];
  // The group's head names the trouble; a row in it is never quieter than that.
  const color = row.group === TaskGroup.Stopped && line.color === 'gray' ? row.color : line.color;
  const quiet = color === 'gray';
  return (
    <Tooltip label={line.text} openDelay={500} multiline maw={360}>
      <Group gap={6} wrap="nowrap" className={classes['state']}>
        <Glyph
          size={14}
          stroke={1.75}
          aria-hidden
          style={{ flex: 'none' }}
          color={quiet ? 'var(--mantine-color-dimmed)' : `var(--mantine-color-${color}-text)`}
        />
        <Text size="xs" c={quiet ? 'dimmed' : color} className={classes['said']}>
          {line.text}
        </Text>
      </Group>
    </Tooltip>
  );
}

function Row({ row, now }: { readonly row: TaskRow; readonly now: number }) {
  const navigate = useNavigate();
  return (
    <Box
      role="listitem"
      className={classes['task']}
      data-merged={row.group === TaskGroup.Merged || undefined}
      onClick={(event) => {
        // The task's link and the pull request link act on their own.
        if (event.target instanceof Element && event.target.closest('a, button')) return;
        void navigate({ to: '.', search: drawerSearch(row.taskId) });
      }}
    >
      <Tooltip label={row.label} openDelay={500} multiline maw={360} position="top-start">
        <Text size="sm" component="div" className={classes['name']}>
          <Link to="." search={drawerSearch(row.taskId)} className={classes['taskName']}>
            {row.name}
          </Link>
        </Text>
      </Tooltip>
      <RowState row={row} />
      {row.prUrl === null ? <span /> : <PullRequestLink url={row.prUrl} button />}
      <Text
        size="xs"
        c="dimmed"
        ta="right"
        style={{ fontVariantNumeric: 'tabular-nums' }}
        {...(row.activity === null ? {} : { title: absoluteTime(row.activity) })}
      >
        {row.activity === null ? '' : shortAgo(row.activity, now).replace(' ago', '')}
      </Text>
    </Box>
  );
}

/**
 * The goal's tasks, grouped by where they stand, what needs the builder first and what has merged last. A
 * row is one line: the name the task has on its Board card, the card's own few words when there is something
 * to act on or wait for, its pull request and when it last moved. It opens the task's drawer over the page,
 * where every action is.
 */
export function GoalTasks({ rows, loading, error }: GoalTasksProps) {
  const now = useNow();
  return (
    <Stack gap="xs" className={classes['tasks']}>
      <Text size="sm" fw={600}>
        Tasks
      </Text>
      {error ? (
        <Alert color="red" title="Couldn't load the tasks">
          {error}
        </Alert>
      ) : null}
      {loading ? <TaskRowsLoading /> : null}
      {!loading && error === null && rows.length === 0 ? (
        <Text size="sm" c="dimmed">
          This goal has no tasks yet.
        </Text>
      ) : null}
      {loading
        ? null
        : TASK_GROUP_ORDER.map((group) => {
            const inGroup = rows.filter((row) => row.group === group);
            if (inGroup.length === 0) return null;
            return (
              <Box key={group}>
                <Text size="xs" c="dimmed" pb={2}>
                  {GROUP_LABELS[group]}
                </Text>
                <div role="list" aria-label={GROUP_LABELS[group]}>
                  {inGroup.map((row) => (
                    <Row key={row.taskId} row={row} now={now} />
                  ))}
                </div>
              </Box>
            );
          })}
    </Stack>
  );
}
