import { Alert, Box, Group, Skeleton, Stack, Text, Tooltip, UnstyledButton } from '@mantine/core';
import {
  IconAlertCircle,
  IconChevronDown,
  IconChevronRight,
  IconCircle,
  IconCircleCheck,
  IconCircleDashed,
  IconGitPullRequest,
  IconHelpCircle,
  IconPlayerPlay,
  type Icon,
} from '@tabler/icons-react';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { RaisedPanel } from '../../shell/raised-panel';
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

/** The mark of a row whose group says it all; any other wears its line's own icon. */
const GROUP_MARK: Readonly<Record<TaskGroup, { readonly icon: Icon; readonly color: string }>> = {
  [TaskGroup.Stopped]: { icon: IconAlertCircle, color: 'red' },
  [TaskGroup.NeedsYou]: { icon: IconHelpCircle, color: 'yellow' },
  [TaskGroup.InProgress]: { icon: IconPlayerPlay, color: 'blue' },
  [TaskGroup.InReview]: { icon: IconGitPullRequest, color: 'blue' },
  [TaskGroup.Ready]: { icon: IconCircle, color: 'gray' },
  [TaskGroup.Waiting]: { icon: IconCircleDashed, color: 'gray' },
  [TaskGroup.Merged]: { icon: IconCircleCheck, color: 'green' },
};

/** The row's icon and few words: the Board card's own line, else where the task stands. */
function lookOf(row: TaskRow): {
  readonly icon: Icon;
  readonly color: string;
  readonly text: string;
} {
  const { line } = row;
  if (line === null)
    return { ...GROUP_MARK[row.group], text: row.next ? 'Up next' : GROUP_LABELS[row.group] };
  // The group names the trouble; a row in it is never quieter than that.
  const color = row.group === TaskGroup.Stopped && line.color === 'gray' ? row.color : line.color;
  return { icon: CARD_LINE_ICON[line.kind], color, text: line.text };
}

function Row({ row, now }: { readonly row: TaskRow; readonly now: number }) {
  const navigate = useNavigate();
  const { icon: Mark, color, text } = lookOf(row);
  const merged = row.group === TaskGroup.Merged;
  return (
    <Box
      role="listitem"
      className={classes['task']}
      data-merged={merged || undefined}
      onClick={(event) => {
        // The task's link and the pull request link act on their own.
        if (event.target instanceof Element && event.target.closest('a, button')) return;
        void navigate({ to: '.', search: drawerSearch(row.taskId) });
      }}
    >
      <Mark
        size={16}
        stroke={1.5}
        aria-hidden
        style={{ flex: 'none' }}
        color={
          color === 'gray' ? 'var(--mantine-color-dimmed)' : `var(--mantine-color-${color}-text)`
        }
      />
      <Tooltip label={row.label} openDelay={500} multiline maw={360} position="top-start">
        <Text size="sm" component="div" className={classes['name']}>
          <Link to="." search={drawerSearch(row.taskId)} className={classes['taskName']}>
            {row.name}
          </Link>
        </Text>
      </Tooltip>
      {/* The fold over merged rows has said it. */}
      {merged && row.line === null ? (
        <span className={classes['state']} />
      ) : (
        <Tooltip label={text} openDelay={500} multiline maw={360}>
          <Text size="xs" c={color === 'gray' ? 'dimmed' : color} className={classes['state']}>
            {text}
          </Text>
        </Tooltip>
      )}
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

function Rows({
  group,
  rows,
  now,
}: {
  readonly group: TaskGroup;
  readonly rows: readonly TaskRow[];
  readonly now: number;
}) {
  return (
    <div role="list" aria-label={GROUP_LABELS[group]} className={classes['group']}>
      {rows.map((row) => (
        <Row key={row.taskId} row={row} now={now} />
      ))}
    </div>
  );
}

/** What has merged, behind one row while other work is open: the bar above has counted it. */
function MergedRows({ rows, now }: { readonly rows: readonly TaskRow[]; readonly now: number }) {
  const [open, setOpen] = useState(false);
  const Chevron = open ? IconChevronDown : IconChevronRight;
  return (
    <>
      <UnstyledButton
        className={classes['fold']}
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
      >
        <IconCircleCheck
          size={16}
          stroke={1.5}
          aria-hidden
          color="var(--mantine-color-green-text)"
        />
        <Text size="sm" c="dimmed" flex={1}>
          {`${String(rows.length)} merged`}
        </Text>
        <Chevron size={16} stroke={1.5} aria-hidden color="var(--mantine-color-dimmed)" />
      </UnstyledButton>
      {open ? <Rows group={TaskGroup.Merged} rows={rows} now={now} /> : null}
    </>
  );
}

/**
 * The goal's tasks as one raised list, ordered by where they stand: what needs the builder first, what has merged
 * last, behind a fold while anything else is open. A row is one line: a mark, the name the task has on its Board
 * card, the card's own few words, its pull request and when it last moved. It opens the task's drawer over the
 * page, where every action is.
 */
export function GoalTasks({ rows, loading, error }: GoalTasksProps) {
  const now = useNow();
  const groups = TASK_GROUP_ORDER.map((group) => ({
    group,
    rows: rows.filter((row) => row.group === group),
  })).filter((g) => g.rows.length > 0);
  return (
    <Stack gap="sm" className={classes['tasks']}>
      <Text size="sm" fw={600} c="bright">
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
      {loading || groups.length === 0 ? null : (
        <RaisedPanel>
          {groups.map(({ group, rows: inGroup }) =>
            group === TaskGroup.Merged && groups.length > 1 ? (
              <MergedRows key={group} rows={inGroup} now={now} />
            ) : (
              <Rows key={group} group={group} rows={inGroup} now={now} />
            ),
          )}
        </RaisedPanel>
      )}
    </Stack>
  );
}
