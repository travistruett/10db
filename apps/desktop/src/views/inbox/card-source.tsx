import type { InboxItemDto } from '@10db/contracts';
import { Anchor, Text } from '@mantine/core';
import { useTask, useWorkstream } from '../../daemon/queries';
import classes from './card-header.module.css';
import { useViewTask } from './view-task';

/**
 * Where a card comes from: "From <task title>" for a card a run raised. It is a link opening the task's drawer
 * over the Inbox (View Task's path) where the card is in the Inbox's content, text where it stands alone, and
 * nothing for a card no run raised or whose task can't be read.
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
  const title = task.data?.title;
  const words = title === undefined ? 'From the task' : `From ${title}`;
  const dot = <span className={classes['dot']} aria-hidden />;
  if (!linked || taskId === null)
    return (
      <>
        {dot}
        <Text span inherit style={{ minWidth: 0 }} lineClamp={1}>
          {words}
        </Text>
      </>
    );
  return (
    <>
      {dot}
      <Anchor
        component="button"
        type="button"
        inherit
        c="dimmed"
        underline="hover"
        data-testid="card-source"
        title={words}
        style={{
          minWidth: 0,
          maxWidth: '24em',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          textAlign: 'left',
        }}
        onClick={() => {
          viewTask(taskId);
        }}
      >
        {words}
      </Anchor>
    </>
  );
}
