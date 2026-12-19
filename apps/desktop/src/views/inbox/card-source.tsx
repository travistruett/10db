import type { InboxItemDto } from '@10db/contracts';
import { Anchor, Text } from '@mantine/core';
import { useTask, useWorkstream } from '../../daemon/queries';
import classes from './card-header.module.css';
import { useViewTask } from './view-task';

/**
 * Where a card comes from: a dim "From" and the task's title in the text colour, for a card a run raised. The
 * title is a link opening the task's drawer over the Inbox (View Task's path) where the card is in the Inbox's
 * content, and text where it stands alone. It truncates so the line stays one line, and draws nothing for a
 * card no run raised or whose task can't be read.
 */
export function CardSource({
  item,
  linked,
}: {
  readonly item: Pick<InboxItemDto, 'targets'>;
  readonly linked: boolean;
}) {
  const run = useWorkstream(item.targets[0]?.workstreamId);
  const taskId = run.data?.taskId ?? null;
  const task = useTask(taskId);
  const viewTask = useViewTask();
  if (item.targets.length === 0) return null;
  if (taskId === null && !run.isPending) return null;
  const title = task.data?.title ?? 'the task';
  return (
    <span className={classes['source']}>
      <span>From</span>
      {linked && taskId !== null ? (
        <Anchor
          component="button"
          type="button"
          inherit
          c="var(--mantine-color-text)"
          underline="hover"
          data-testid="card-source"
          title={title}
          className={classes['sourceTitle']}
          onClick={() => {
            viewTask(taskId);
          }}
        >
          {title}
        </Anchor>
      ) : (
        <Text span inherit c="var(--mantine-color-text)" className={classes['sourceTitle']}>
          {title}
        </Text>
      )}
    </span>
  );
}
