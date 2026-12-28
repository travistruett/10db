import { Box, Group } from '@mantine/core';
import type { PassId, ProjectId, TaskId } from '@10db/contracts';
import { useOpenPage } from './open-page';
import { OpenPageIcon, OpenPageRefusal } from './open-page-button';
import { PageStatus } from './page-status';
import { QueueRow } from './queue-row';
import { RowMenu } from './row-menu';
import type { QueueRow as Row } from './queue-rows';

export interface QueueListProps {
  readonly passId: PassId;
  /** The project's app address, which a row's link opens its page's route on. */
  readonly appUrl: string | null;
  /** The pages' project and its folder, which a row's link signs in with. */
  readonly projectId: ProjectId;
  readonly repoPath: string;
  readonly rows: readonly Row[];
  /** The page the thread shows. */
  readonly current: TaskId | null;
  readonly onSelect: (taskId: TaskId) => void;
  /** Discard on a row's menu; null when pages can't be discarded now. */
  readonly onDiscard: ((taskId: TaskId) => void) | null;
}

/** Marks the queue, so the page shown leaves the cursor on a row picked by the queue's keys. */
export const QUEUE_ATTRIBUTE = 'data-workbench-queue';

/**
 * A page's row with its link to the page in the browser, none while there is no address or route to open,
 * and under it why the link didn't open the page as asked.
 */
function PageRow({
  passId,
  appUrl,
  projectId,
  repoPath,
  row,
  current,
  onSelect,
  onDiscard,
}: Omit<QueueListProps, 'rows' | 'current' | 'onSelect'> & {
  readonly row: Row;
  readonly current: boolean;
  readonly onSelect: (taskId: TaskId) => void;
}) {
  const open = useOpenPage({
    passId,
    taskId: row.page.taskId,
    route: row.page.route,
    appUrl,
    preview: { projectId, repoPath, label: row.page.label },
  });
  return (
    <li>
      <QueueRow
        row={row}
        current={current}
        onSelect={() => {
          onSelect(row.page.taskId);
        }}
        menu={
          <Group gap={2} wrap="nowrap">
            {appUrl === null || row.page.route === null ? null : (
              <OpenPageIcon label={row.page.label} control={open} />
            )}
            {/* A committed page stays: its work is in the pass's pull request. */}
            {onDiscard === null || row.status === PageStatus.SignedOff ? null : (
              <RowMenu
                label={row.page.label}
                onDiscard={() => {
                  onDiscard(row.page.taskId);
                }}
              />
            )}
          </Group>
        }
      />
      {open.refusal === null ? null : (
        <Box p={4}>
          <OpenPageRefusal refusal={open.refusal} />
        </Box>
      )}
    </li>
  );
}

/** The queue: a labelled list of the pass's pages, one button each, the shown page `aria-current`. */
export function QueueList({ rows, current, onSelect, ...shared }: QueueListProps) {
  return (
    <Box
      component="ul"
      aria-label="Open pages"
      m={0}
      p={0}
      style={{ listStyle: 'none', display: 'flex', flexDirection: 'column' }}
      {...{ [QUEUE_ATTRIBUTE]: true }}
    >
      {rows.map((row) => (
        <PageRow
          key={row.page.taskId}
          {...shared}
          row={row}
          current={row.page.taskId === current}
          onSelect={onSelect}
        />
      ))}
    </Box>
  );
}
