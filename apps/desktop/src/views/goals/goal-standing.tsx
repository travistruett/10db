import type { GoalDigestDto, TaskId, WorkstreamId } from '@10db/contracts';
import { Button, Group, Paper, Progress, Stack, Text, Tooltip } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useCloseTask, useRetryWorkstream } from '../../daemon/queries';
import type { RunWithSteps } from '../../daemon/run-steps';
import { GOAL_STATUS_LOOK } from '../board/goal-status';
import { failureLine } from '../board/task-state';
import { FailureActions } from '../factory/failure-actions';
import { goalStatusWord } from '../factory/goal-status';
import { shortAgo } from '../factory/short-ago';
import { StatusDot } from '../factory/status-dot';
import { TaskGroup, type TaskRow } from '../factory/task-rows';
import { joinNames } from '../inbox/route-line';
import { nextStep } from './goal-next-step';
import { drawerSearch } from './goal-tasks';

/** The bar's parts in its order, in the status colors; what has not started is the empty track. */
const PARTS = [
  { group: TaskGroup.Merged, color: 'green', label: 'merged' },
  { group: TaskGroup.InReview, color: 'blue', label: 'in review', striped: true },
  { group: TaskGroup.InProgress, color: 'blue', label: 'in progress' },
  { group: TaskGroup.NeedsYou, color: 'yellow', label: 'needs you' },
  { group: TaskGroup.Stopped, color: 'red', label: 'stopped' },
  { group: TaskGroup.Ready, color: 'gray', label: 'ready' },
] as const;

/** The goal's tasks as one bar, split as the list under it is grouped. */
function GoalBar({ total, rows }: { readonly total: number; readonly rows: readonly TaskRow[] }) {
  return (
    <Progress.Root size={6} aria-hidden>
      {PARTS.map((part) => {
        const count = rows.filter((row) => row.group === part.group).length;
        return count === 0 ? null : (
          <Tooltip key={part.group} label={`${String(count)} ${part.label}`}>
            <Progress.Section
              value={(count / Math.max(total, rows.length)) * 100}
              color={part.color}
              striped={'striped' in part}
            />
          </Tooltip>
        );
      })}
    </Progress.Root>
  );
}

/** One thing that holds the goal up: what it is, why, and what the builder can do about it. */
function Item({
  title,
  detail,
  refusal = null,
  children,
}: {
  readonly title: string;
  readonly detail: string;
  readonly refusal?: string | null;
  readonly children?: ReactNode;
}) {
  return (
    <Group role="listitem" justify="space-between" wrap="nowrap" align="center" gap="md">
      <Stack gap={2} miw={0}>
        <Text size="sm" fw={500} c="bright" truncate>
          {title}
        </Text>
        <Text size="xs" c={refusal === null ? 'dimmed' : 'red'} lineClamp={2}>
          {refusal ?? detail}
        </Text>
      </Stack>
      {children}
    </Group>
  );
}

function OpenTask({ taskId, label }: { readonly taskId: TaskId; readonly label: string }) {
  return (
    <Button
      size="xs"
      variant="default"
      style={{ flex: 'none' }}
      renderRoot={(props) => <Link {...props} to="." search={drawerSearch(taskId)} />}
    >
      {label}
    </Button>
  );
}

/** A stopped task: Retry and Close Task where the daemon takes them, else the drawer, which holds the rest. */
function StoppedItem({ row, run }: { readonly row: TaskRow; readonly run: RunWithSteps }) {
  const retry = useRetryWorkstream();
  const close = useCloseTask();
  const happened = failureLine(run, row.retryable);
  return (
    <Item
      title={row.name}
      detail={row.retryable || row.moves === null ? happened : `${happened} ${row.moves}.`}
      refusal={(retry.error ?? close.error)?.message ?? null}
    >
      {row.retryable ? (
        <FailureActions
          canRetry
          canClose={row.closable}
          retrying={retry.isPending}
          closing={close.isPending}
          onRetry={() => {
            close.reset();
            retry.mutate({ id: run.id });
          }}
          onClose={() => {
            retry.reset();
            close.mutate(row.taskId);
          }}
        />
      ) : (
        <OpenTask taskId={row.taskId} label="Open Task" />
      )}
    </Item>
  );
}

/**
 * Where the goal stands, said once: its status, one sentence, each thing that holds it up with what the
 * builder can do about it, and how much of it has merged. `asked` holds the runs with an open Inbox card,
 * whose question stands here in place of the stop behind it.
 */
export function GoalStanding({
  digest,
  rows,
  asked,
  children,
}: {
  readonly digest: GoalDigestDto;
  readonly rows: readonly TaskRow[];
  readonly asked: ReadonlySet<WorkstreamId>;
  /** The goal's one button, when it has one. */
  readonly children: ReactNode;
}) {
  const ready = rows.filter((row) => row.group === TaskGroup.Ready).length;
  const cards = [...digest.waitingOn.recent, ...digest.waitingOn.earlier];
  const nameOf = (taskId: TaskId, title: string): string =>
    rows.find((row) => row.taskId === taskId)?.name ?? title;
  const items = [
    ...rows.flatMap((row) =>
      row.failed !== null && !asked.has(row.failed.id)
        ? [<StoppedItem key={row.taskId} row={row} run={row.failed} />]
        : [],
    ),
    ...cards.map((card) => (
      <Item key={card.inboxItemId} title={nameOf(card.taskId, card.title)} detail={card.title}>
        <OpenTask taskId={card.taskId} label="Answer" />
      </Item>
    )),
    ...digest.waitingOnSomeone.map((card) => (
      <Item
        key={card.inboxItemId}
        title={nameOf(card.taskId, card.title)}
        detail={`Asked ${joinNames(card.names)} ${shortAgo(card.at)}: ${card.title}`}
      />
    )),
  ];
  const { merged, total } = digest.progress;
  return (
    <Paper variant="raised" radius="md" p="md" role="region" aria-label="Next step">
      <Stack gap="md">
        <Stack gap={4}>
          <Group gap={8} wrap="nowrap">
            <StatusDot color={GOAL_STATUS_LOOK[digest.status].color} />
            <Text fz={16} fw={600} lh={1.3} c="bright" flex={1} truncate>
              {goalStatusWord(digest)}
            </Text>
            <Text size="xs" c="dimmed" style={{ flex: 'none' }}>
              {total === 0 ? 'No tasks yet' : `${String(merged)} of ${String(total)} merged`}
            </Text>
          </Group>
          <Text size="sm">{nextStep(digest, ready).line}</Text>
        </Stack>
        {total === 0 ? null : <GoalBar total={total} rows={rows} />}
        {items.length === 0 ? null : (
          <Stack gap="sm" role="list" aria-label="What holds it up">
            {items}
          </Stack>
        )}
        {children}
      </Stack>
    </Paper>
  );
}
