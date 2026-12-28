import { TaskStatus, type PlanTaskRow, type ProjectId, type ShapeId } from '@10db/contracts';
import { Anchor, Group, Text } from '@mantine/core';
import type { DataTableColumn } from 'mantine-datatable';
import { useState } from 'react';
import {
  useBatches,
  useNamedReach,
  useProjects,
  useTasks,
  useWorkstreams,
} from '../../../../daemon/queries';
import { useRunSteps } from '../../../../daemon/run-steps';
import { saysStep } from '../../../factory/live-groups';
import { latestRuns, taskRows } from '../../../factory/task-rows';
import { KnowledgeTable } from '../../../knowledge/knowledge-table';
import { SearchFilter } from './record-filters';
import { NOT_NARROWED, useRecordPage } from './record-paging';
import { emptyLine, RecordListStates } from './record-states';
import { RecordTab, type RecordSearch } from './record-tabs';

// Tasks: each task Convert made from the Plan, the section it was made from (which opens it), and its
// state now, said as Factory and the Board say it.

const NO_SORT = { columnAccessor: 'title', direction: 'asc' } as const;

/** "p1#task-12 · revision 1". */
export const refLabel = (ref: NonNullable<PlanTaskRow['planRef']>): string =>
  `${ref.document}#${ref.section} · revision ${String(ref.revision)}`;

/** Tasks list's column titles and widths, which its placeholder draws too. */
export const TASK_COLUMNS = {
  title: { title: 'Task' },
  planRef: { title: 'Section', width: 260 },
  state: { title: 'State', width: 240 },
} as const;

export function TasksTab({
  shapeId,
  projectId,
  onSearch,
}: {
  readonly shapeId: ShapeId;
  readonly projectId: ProjectId;
  readonly onSearch: (next: RecordSearch) => void;
}) {
  const [narrowing, setNarrowing] = useState(NOT_NARROWED);
  const { query, page, paging } = useRecordPage(shapeId, 'tasks', narrowing);
  const pageIds = (page?.rows ?? []).map((r) => r.taskId);
  // A plan's old finished tasks are in no default list: they are named, and their batches come with them.
  const reach = useNamedReach(projectId, pageIds);
  const tasks = useTasks(projectId, reach);
  const workstreams = useWorkstreams({ active: false }, reach);
  const batches = useBatches(projectId, reach);
  const project = useProjects().data?.find((p) => p.id === projectId);
  const ids = new Set(pageIds);
  const pageRuns = (workstreams.data ?? []).filter((w) => ids.has(w.taskId));
  // A working or failed task's state says its step, which the run list leaves out.
  const runSteps = useRunSteps([...latestRuns(pageRuns).values()].filter(saysStep));
  const states = new Map(
    taskRows({
      tasks: (tasks.data ?? []).filter((t) => ids.has(t.id)),
      workstreams: pageRuns,
      steps: runSteps,
      batches: batches.data ?? [],
      nextTaskId: null,
      gateCommand: project?.gateCommand ?? null,
      autoStart: project?.autoStart ?? false,
    }).map((row) => [row.taskId, row]),
  );
  const columns: DataTableColumn<PlanTaskRow>[] = [
    {
      accessor: 'title',
      ...TASK_COLUMNS.title,
      resizable: true,
      filtering: narrowing.q.trim() !== '',
      filter: (
        <SearchFilter
          value={narrowing.q}
          onChange={(q) => {
            setNarrowing({ ...narrowing, q });
          }}
        />
      ),
      render: (t) => <Text size="sm">{t.title}</Text>,
    },
    {
      accessor: 'planRef',
      ...TASK_COLUMNS.planRef,
      toggleable: true,
      render: (t) =>
        t.planRef === null ? (
          <Text size="xs" c="dimmed">
            None
          </Text>
        ) : (
          <Anchor
            component="button"
            size="xs"
            ff="monospace"
            onClick={() => {
              if (t.planRef === null) return;
              onSearch({
                tab: RecordTab.Documents,
                doc: t.planRef.documentId,
                rev: t.planRef.revision,
                section: t.planRef.section,
              });
            }}
          >
            {refLabel(t.planRef)}
          </Anchor>
        ),
    },
    {
      accessor: 'state',
      ...TASK_COLUMNS.state,
      toggleable: true,
      render: (t) => {
        const row = states.get(t.taskId);
        // Factory leaves a cancelled task out, so it is said here; one the project no longer has is
        // Removed.
        if (row === undefined) {
          const task = tasks.data?.find((d) => d.id === t.taskId);
          return (
            <Text size="sm" c="dimmed">
              {tasks.isPending
                ? ''
                : task?.status === TaskStatus.Cancelled
                  ? 'Cancelled'
                  : 'Removed'}
            </Text>
          );
        }
        return (
          <Group gap={6} wrap="nowrap">
            <Text size="sm" c={row.color === 'gray' ? 'dimmed' : row.color}>
              {row.state}
            </Text>
          </Group>
        );
      },
    },
  ];
  return (
    <RecordListStates
      columns={Object.values(TASK_COLUMNS)}
      query={query}
      what="tasks"
      none={{
        narrowed: narrowing.q.trim() !== '',
        text: 'Nothing from this Plan is on the Board yet. Accept puts its tasks there.',
      }}
    >
      <KnowledgeTable
        label="Tasks"
        storeKey="plan-record-tasks"
        records={page?.rows ?? []}
        columns={columns}
        idOf={(t) => t.taskId}
        sort={NO_SORT}
        onSort={() => undefined}
        paging={paging}
        empty={emptyLine(
          query,
          narrowing.q.trim() !== '',
          'tasks',
          'Nothing from this Plan is on the Board yet. Accept puts its tasks there.',
        )}
      />
    </RecordListStates>
  );
}
