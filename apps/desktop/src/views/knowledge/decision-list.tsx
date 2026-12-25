import {
  KNOWLEDGE_PAGE_SIZE,
  KnowledgeItemKind,
  KnowledgeSort,
  type DecisionItem,
  type ProjectViewDto,
} from '@10db/contracts';
import { Stack, Text } from '@mantine/core';
import type { DataTableColumn, DataTableSortStatus } from 'mantine-datatable';
import { useState, type ReactNode } from 'react';
import {
  useKnowledgeDecisions,
  type KnowledgeFilter,
  type TracedRecord,
} from '../../daemon/knowledge-queries';
import { AppliesTo } from './applies-to';
import {
  emptyAtPlace,
  firstColumnFilter,
  firstColumnTitle,
  type ListControls,
} from './knowledge-filters';
import { dateText, shortDateText } from './knowledge-labels';
import { usePaging } from '../../shell/table-pager';
import { orderOf, type SortColumns } from './knowledge-paging';
import { KnowledgeShelf } from './knowledge-shelf';
import { ACTIONS_COLUMN, ActionsCell, KnowledgeTable, OpenRecordText } from './knowledge-table';
import { emptyText, failureOf, isLoadingList, ListStates, PastState } from './record-cells';

/** The daemon's own order: newest first. */
const NEWEST: DataTableSortStatus<DecisionItem> = {
  columnAccessor: 'createdAt',
  direction: 'desc',
};

const SORTS: SortColumns = {
  scope: KnowledgeSort.Scope,
  createdAt: KnowledgeSort.CreatedAt,
};

/**
 * Recorded decisions of the project in scope, current or past, a page at a time: newest first, or best
 * match first with a search. The daemon narrows, sorts and pages them.
 */
export function DecisionList({
  project,
  filter,
  controls,
  onTrace,
  actions,
  openId,
}: {
  readonly project: ProjectViewDto;
  readonly filter: KnowledgeFilter;
  readonly controls: ListControls;
  readonly onTrace: (record: TracedRecord) => void;
  /** The row's menu. */
  readonly actions: (decision: DecisionItem) => ReactNode;
  /** The record open in the drawer. */
  readonly openId: string | null;
}) {
  const [sort, setSort] = useState<DataTableSortStatus<DecisionItem> | null>(null);
  const past = controls.shelf === KnowledgeShelf.Past;
  const order = orderOf(sort, SORTS);
  const paging = usePaging(JSON.stringify([filter, order]), KNOWLEDGE_PAGE_SIZE);
  const decisions = useKnowledgeDecisions(filter, {
    page: paging.page,
    pageSize: paging.pageSize,
    sort: order,
    kinds: [],
  });
  const answer = decisions.data;
  const rows = (answer?.items ?? []).filter(
    (i): i is DecisionItem => i.kind === KnowledgeItemKind.Decision,
  );
  const open = (d: DecisionItem): void => {
    onTrace({ kind: d.kind, id: d.id, label: d.question });
  };
  const columns: DataTableColumn<DecisionItem>[] = [
    {
      accessor: 'question',
      title: firstColumnTitle('Decision', controls.shelf),
      resizable: true,
      ...firstColumnFilter(controls),
      render: (d) => (
        <Stack gap={4} align="flex-start">
          <OpenRecordText
            label={`${d.question} → ${d.choice}`}
            onOpen={() => {
              open(d);
            }}
          >
            <Stack component="span" gap={2}>
              <Text component="span" size="sm" lineClamp={1}>
                {d.question}
              </Text>
              <Text component="span" size="xs" c="dimmed" lineClamp={1}>
                {d.choice}
              </Text>
            </Stack>
          </OpenRecordText>
          {past ? <PastState state={d.state} /> : null}
        </Stack>
      ),
    },
    {
      accessor: 'scope',
      title: 'Applies To',
      width: 190,
      sortable: true,
      resizable: true,
      toggleable: true,
      render: (d) => <AppliesTo record={d} projectId={project.id} areas={project.areas} />,
    },
    {
      accessor: 'createdAt',
      title: 'Date',
      width: 110,
      noWrap: true,
      sortable: true,
      resizable: true,
      toggleable: true,
      render: (d) => <span title={dateText(d.createdAt)}>{shortDateText(d.createdAt)}</span>,
    },
    {
      accessor: ACTIONS_COLUMN,
      title: '',
      width: 56,
      render: (d) => <ActionsCell>{actions(d)}</ActionsCell>,
    },
  ];
  return (
    <ListStates query={decisions} also={controls.also}>
      <KnowledgeTable
        label="Decisions"
        storeKey="knowledge-decisions"
        flush
        loading={isLoadingList(decisions) ? 'Loading decisions' : null}
        failure={failureOf(decisions, 'decisions')}
        records={rows}
        columns={columns}
        idOf={(d) => d.id}
        openId={openId}
        onOpen={open}
        sort={sort ?? NEWEST}
        onSort={setSort}
        paging={{ ...paging, total: answer?.total ?? 0, page: answer?.page ?? paging.page }}
        empty={
          <>
            {emptyText(
              decisions.data,
              'decisions',
              emptyAtPlace('decisions', controls) ??
                (past
                  ? 'Nothing here yet. A decision moves here once it is replaced or withdrawn.'
                  : 'No decisions yet. Answers in the Inbox and the choices agents make on their own are recorded here.'),
              false,
            )}
            {controls.also}
          </>
        }
      />
    </ListStates>
  );
}
