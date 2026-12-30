import { watchedRunOf, type ActivityRow, type TaskId } from '@10db/contracts';
import { Button, Stack, Text } from '@mantine/core';
import { ActivityDecision } from './activity-decision';
import { NoticeBody } from './notice-body';
import { WatchedChange } from './watched-change';

const WHEN = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const when = (iso: string): string => WHEN.format(new Date(iso));

/**
 * What an Activity row opens to: what it says in full (for a watched change, its files and what the reviewer made of
 * them), when each repeat of it was, who decided it with Undo and Ask Me Next Time, and View Task. A notice asks
 * nothing, so there is no answer and no Dismiss.
 */
export function ActivityContent({
  row,
  title,
  headline,
  onViewTask,
}: {
  readonly row: ActivityRow;
  readonly title: string | null;
  readonly headline: string;
  readonly onViewTask: (id: TaskId) => void;
}) {
  const { taskId } = row;
  const run = watchedRunOf(row.key);
  // A removed task has nothing to open.
  const viewTask =
    taskId === null || title === null ? null : (
      <Button
        size="xs"
        variant="default"
        onClick={() => {
          onViewTask(taskId);
        }}
      >
        View Task
      </Button>
    );
  return (
    <Stack gap="sm" data-testid="activity-content">
      {run !== null ? (
        <WatchedChange run={run} title={title ?? headline} body={row.body} actions={viewTask} />
      ) : row.body === '' || row.body === title ? null : (
        <NoticeBody text={row.body} />
      )}
      {row.count > 1 ? (
        <Text size="xs" c="dimmed">
          {`${String(row.count)} times, from ${when(row.firstAt)} to ${when(row.at)}`}
        </Text>
      ) : null}
      {row.decision === undefined ? null : (
        <ActivityDecision row={{ ...row, decision: row.decision }} />
      )}
      {run === null && viewTask !== null ? <div>{viewTask}</div> : null}
    </Stack>
  );
}
