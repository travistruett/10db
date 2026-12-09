import type { AreaDef, PassStartPageDto } from '@10db/contracts';
import type { TaskId } from '@10db/contracts';
import { ActionIcon, Button, Group, Menu, Stack, Text, TextInput, Title } from '@mantine/core';
import { IconDots, IconSearch } from '@tabler/icons-react';
import { useNavigate } from '@tanstack/react-router';
import { DataTable, type DataTableColumn, type DataTableSortStatus } from 'mantine-datatable';
import { useState, type ReactNode } from 'react';
import { useRemoveTask } from '../../daemon/queries';
import { withColumnHeader } from '../../shell/column-header';
import { RaisedPanel } from '../../shell/raised-panel';
import { pagerProps, TABLE_PAGE_SIZES, usePaging } from '../../shell/table-pager';
import { ConfirmModal } from '../../shell/confirm-modal';
import {
  LAST_COLUMN_PX,
  LEAD_COLUMN_PX,
  PAGE_TABLE_LOOK,
  ROUTE_COLUMN_WIDTH,
} from './page-columns';
import {
  blockedReason,
  changedLine,
  othersOf,
  pageLabelIn,
  type JoinableTask,
  type PickTicks,
} from './start-pass-rules';

export interface PageListProps {
  readonly pages: readonly PassStartPageDto[];
  readonly tasks: readonly JoinableTask[];
  readonly areas: readonly AreaDef[];
  readonly ticks: PickTicks;
  readonly onTicks: (ticks: PickTicks) => void;
  /** Now, in epoch milliseconds: when each page's files last changed is said from here. */
  readonly now: number;
  /** Reads the repository again and opens the setup to review what it found; told which button asked. */
  readonly onScan?: (opener: HTMLElement) => void;
  /** What sits between the Pages heading and its table: the pages found in the code. */
  readonly found?: ReactNode;
}

/** Past this many pages the list offers a search. */
const SEARCH_FROM = 8;

const SortColumn = { Page: 'label', Route: 'route', Changed: 'lastChangedAt' } as const;
type SortColumn = (typeof SortColumn)[keyof typeof SortColumn];

const isSortColumn = (value: unknown): value is SortColumn =>
  Object.values(SortColumn).some((c) => c === value);

/** The pages in `sort`'s order; a page with nothing to sort by (no route, no change yet) sits last either way. */
function sortedPages(
  pages: readonly PassStartPageDto[],
  sort: DataTableSortStatus<PassStartPageDto>,
): PassStartPageDto[] {
  const column = isSortColumn(sort.columnAccessor) ? sort.columnAccessor : SortColumn.Changed;
  const key = (page: PassStartPageDto): string | null =>
    column === SortColumn.Page
      ? page.label.toLowerCase()
      : column === SortColumn.Route
        ? page.route
        : page.lastChangedAt;
  const sign = sort.direction === 'asc' ? 1 : -1;
  return [...pages].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return sign * x.localeCompare(y);
  });
}

/**
 * The ticks after DataTable's selection changed to `next`: each newly ticked row joins only while nothing ticked
 * before it blocks it (`blockedReason`), so a page-wide tick never holds two pages that share a file.
 */
function ticksAfter<T>(
  next: readonly T[],
  current: readonly T[],
  same: (a: T, b: T) => boolean,
  rowOf: (record: T) => { readonly pages: readonly string[] },
  withRecords: (records: readonly T[]) => PickTicks,
  areas: readonly AreaDef[],
): PickTicks {
  let kept = next.filter((record) => current.some((c) => same(c, record)));
  for (const record of next) {
    if (kept.some((k) => same(k, record))) continue;
    if (blockedReason(rowOf(record), withRecords(kept), areas) === null) kept = [...kept, record];
  }
  return withRecords(kept);
}

/** A table's heading: its title and count, then its controls at the right. */
function SectionHead({
  title,
  count,
  children,
}: {
  readonly title: string;
  readonly count: number;
  readonly children?: ReactNode;
}) {
  return (
    <Group justify="space-between" align="center" gap="sm" wrap="nowrap">
      <Group gap="xs" align="baseline" wrap="nowrap">
        <Title order={4}>{title}</Title>
        <Text size="sm" c="dimmed">
          {count}
        </Text>
      </Group>
      {children === undefined ? null : (
        <Group gap="xs" wrap="nowrap">
          {children}
        </Group>
      )}
    </Group>
  );
}

/** A row's name, with the lines that say what holds it or why it can't be ticked under it. */
function NameCell({ label, notes }: { readonly label: string; readonly notes: readonly string[] }) {
  return (
    <Stack gap={0}>
      <Text size="sm" fw={500}>
        {label}
      </Text>
      {notes.map((note) => (
        <Text key={note} size="xs" c="dimmed">
          {note}
        </Text>
      ))}
    </Stack>
  );
}

/** The table's look on the start page: the shared row look, highlighted on hover. */
const TABLE_LOOK = { ...PAGE_TABLE_LOOK, highlightOnHover: true } as const;

/** An open UI task's menu: open it on the Board, or remove it (it has not run). */
function TaskMenu({
  taskId,
  title,
  ran,
}: {
  readonly taskId: TaskId;
  readonly title: string;
  readonly ran: boolean;
}) {
  const navigate = useNavigate();
  const remove = useRemoveTask();
  const [asking, setAsking] = useState(false);
  return (
    <>
      <Menu position="bottom-end">
        <Menu.Target>
          <ActionIcon variant="subtle" color="gray" size="sm" aria-label={`${title} options`}>
            <IconDots size={14} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item
            onClick={() => {
              void navigate({ to: '/board', search: { task: taskId } });
            }}
          >
            Open on Board
          </Menu.Item>
          <Menu.Item
            color="red"
            onClick={() => {
              remove.reset();
              setAsking(true);
            }}
          >
            Discard Task
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
      <ConfirmModal
        opened={asking}
        title="Discard Task"
        confirmLabel="Discard Task"
        destructive
        loading={remove.isPending}
        error={remove.isError ? remove.error.message : null}
        onCancel={() => {
          setAsking(false);
        }}
        onConfirm={() => {
          remove.mutate(taskId, {
            onSuccess: () => {
              setAsking(false);
            },
          });
        }}
      >
        {ran
          ? `Remove "${title}"? It leaves the Board; what its earlier runs did stays in its history.`
          : `Remove "${title}"? It has not run, so nothing else is lost; it leaves the Board.`}
      </ConfirmModal>
    </>
  );
}

/**
 * The project's pages as a table to tick, the pages found in the code above it, then the open UI tasks that can join
 * (Workbench spec §4.2). Ticks are the table's selection, so they hold across its pages; a row that would hold a file
 * a ticked row holds can't be ticked and says why, by the same rule the search picker uses (`blockedReason`).
 */
export function PageList({
  pages,
  tasks,
  areas,
  ticks,
  onTicks,
  now,
  onScan,
  found,
}: PageListProps) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<DataTableSortStatus<PassStartPageDto>>({
    columnAccessor: SortColumn.Changed,
    direction: 'desc',
  });
  const words = query.trim().toLowerCase();
  const listed = sortedPages(
    words === ''
      ? pages
      : pages.filter(
          (page) =>
            page.label.toLowerCase().includes(words) ||
            (page.route ?? '').toLowerCase().includes(words),
        ),
    sort,
  );
  const paging = usePaging(JSON.stringify([words, sort]), TABLE_PAGE_SIZES[0]);
  const lastPage = Math.max(1, Math.ceil(listed.length / paging.pageSize));
  const page = Math.min(paging.page, lastPage);
  const shown = listed.slice((page - 1) * paging.pageSize, page * paging.pageSize);
  const blockedPage = (row: PassStartPageDto): string | null =>
    ticks.pages.includes(row.area) ? null : blockedReason({ pages: [row.area] }, ticks, areas);
  const onSort = (next: DataTableSortStatus<PassStartPageDto>): void => {
    if (isSortColumn(next.columnAccessor)) setSort(next);
  };
  const columns: DataTableColumn<PassStartPageDto>[] = [
    withColumnHeader(
      {
        accessor: SortColumn.Page,
        title: 'Page',
        sortable: true,
        render: (row) => {
          const blocked = blockedPage(row);
          return (
            <NameCell
              label={row.label}
              notes={[
                ...(row.noRouteReason === undefined ? [] : [row.noRouteReason]),
                ...(row.heldBy === null ? [] : [`Waits for ${row.heldBy.title}`]),
                ...(blocked === null ? [] : [blocked]),
              ]}
            />
          );
        },
      },
      sort,
      onSort,
    ),
    withColumnHeader(
      {
        accessor: SortColumn.Route,
        title: 'Route',
        sortable: true,
        width: ROUTE_COLUMN_WIDTH,
        render: (row) => (
          <Text size="xs" c="dimmed" ff="monospace" truncate>
            {row.route ?? 'No route'}
          </Text>
        ),
      },
      sort,
      onSort,
    ),
    withColumnHeader(
      {
        accessor: SortColumn.Changed,
        title: 'Changed',
        sortable: true,
        textAlign: 'right',
        noWrap: true,
        width: LAST_COLUMN_PX,
        render: (row) => (
          <Text size="xs" c="dimmed">
            {changedLine(row, now)}
          </Text>
        ),
      },
      sort,
      onSort,
    ),
  ];
  const tickedPages = pages.filter((row) => ticks.pages.includes(row.area));
  return (
    <Stack gap="xl">
      {found}
      <Stack gap="xs" role="group" aria-label="Pages">
        <SectionHead title="Pages" count={pages.length}>
          {pages.length > SEARCH_FROM ? (
            <TextInput
              size="xs"
              w={220}
              placeholder="Search pages"
              aria-label="Search pages"
              leftSection={<IconSearch size={14} />}
              value={query}
              onChange={(event) => {
                setQuery(event.currentTarget.value);
              }}
            />
          ) : null}
          {onScan === undefined ? null : (
            <Button
              variant="default"
              size="xs"
              onClick={(event) => {
                onScan(event.currentTarget);
              }}
            >
              Scan for Pages
            </Button>
          )}
        </SectionHead>
        <RaisedPanel>
          <DataTable<PassStartPageDto>
            aria-label="Pages"
            records={shown}
            columns={columns}
            idAccessor="area"
            {...TABLE_LOOK}
            noRecordsText="No page matches the search."
            {...(shown.length === 0 ? { minHeight: 120 } : {})}
            selectedRecords={tickedPages}
            onSelectedRecordsChange={(next) => {
              onTicks(
                ticksAfter(
                  next,
                  tickedPages,
                  (a, b) => a.area === b.area,
                  (row) => ({ pages: [row.area] }),
                  (records) => ({ ...ticks, pages: records.map((row) => row.area) }),
                  areas,
                ),
              );
            }}
            isRecordSelectable={(row) => blockedPage(row) === null}
            selectionColumnStyle={{ width: LEAD_COLUMN_PX }}
            getRecordSelectionCheckboxProps={(row) => ({ 'aria-label': row.label })}
            allRecordsSelectionCheckboxProps={{ 'aria-label': 'Tick every page shown' }}
            {...(listed.length > TABLE_PAGE_SIZES[0]
              ? pagerProps({ ...paging, page, total: listed.length }, TABLE_PAGE_SIZES)
              : {})}
          />
        </RaisedPanel>
      </Stack>
      {tasks.length === 0 ? null : (
        <Stack gap="xs" role="group" aria-label="Open UI Tasks">
          <SectionHead title="Open UI Tasks" count={tasks.length} />
          <RaisedPanel>
            <DataTable<JoinableTask>
              aria-label="Open UI Tasks"
              records={[...tasks]}
              idAccessor="taskId"
              {...TABLE_LOOK}
              selectedRecords={ticks.tasks.filter((t) => tasks.some((u) => u.taskId === t.taskId))}
              onSelectedRecordsChange={(next) => {
                onTicks(
                  ticksAfter(
                    next,
                    ticks.tasks,
                    (a, b) => a.taskId === b.taskId,
                    (task) => task,
                    (records) => ({ ...ticks, tasks: [...records] }),
                    areas,
                  ),
                );
              }}
              isRecordSelectable={(task) =>
                ticks.tasks.some((t) => t.taskId === task.taskId) ||
                blockedReason(task, othersOf(ticks, { taskId: task.taskId }), areas) === null
              }
              getRecordSelectionCheckboxProps={(task) => ({ 'aria-label': task.title })}
              allRecordsSelectionCheckboxProps={{ 'aria-label': 'Tick every task' }}
              columns={[
                {
                  accessor: 'title',
                  title: 'Task',
                  render: (task) => {
                    const blocked = ticks.tasks.some((t) => t.taskId === task.taskId)
                      ? null
                      : blockedReason(task, othersOf(ticks, { taskId: task.taskId }), areas);
                    return (
                      <NameCell label={task.title} notes={blocked === null ? [] : [blocked]} />
                    );
                  },
                },
                {
                  accessor: 'pages',
                  title: 'Pages',
                  width: '30%',
                  render: (task) => (
                    <Text size="xs" c="dimmed" truncate>
                      {task.pages.map((name) => pageLabelIn(areas, name)).join(', ')}
                    </Text>
                  ),
                },
                {
                  accessor: 'menu',
                  title: '',
                  textAlign: 'right',
                  width: 48,
                  render: (task) => (
                    <TaskMenu taskId={task.taskId} title={task.title} ran={task.ran === true} />
                  ),
                },
              ]}
            />
          </RaisedPanel>
        </Stack>
      )}
    </Stack>
  );
}
