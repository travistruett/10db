import {
  isSearch,
  KNOWLEDGE_PAGE_SIZE,
  KnowledgeItemKind,
  KnowledgeSort,
  PrincipleKind,
  SortDirection,
  type PrincipleItem,
  type ProjectViewDto,
} from '@10db/contracts';
import { MultiSelect, Stack, Text } from '@mantine/core';
import type { DataTableColumn, DataTableSortStatus } from 'mantine-datatable';
import { useState, type ReactNode } from 'react';
import { useKnowledgePrinciples, type KnowledgeFilter } from '../../daemon/knowledge-queries';
import type { TracedRecord } from '../../daemon/knowledge-queries';
import {
  emptyAtPlace,
  firstColumnFilter,
  firstColumnTitle,
  type ListControls,
} from './knowledge-filters';
import { PRINCIPLE_KIND_LABELS } from './knowledge-labels';
import { usePaging } from '../../shell/table-pager';
import { orderOf, type SortColumns } from './knowledge-paging';
import { KnowledgeShelf } from './knowledge-shelf';
import { KindBadge, KnowledgeTable, OpenRecordText } from './knowledge-table';
import { ReachCell } from './reach-cell';
import {
  emptyText,
  failureOf,
  isLoadingList,
  ListStates,
  PastState,
  recordColumns,
} from './record-cells';

/** Policies first, then heuristics and beliefs, as the context pack orders them. */
const BY_KIND: DataTableSortStatus<PrincipleItem> = {
  columnAccessor: 'principleKind',
  direction: 'asc',
};

const SORTS: SortColumns = {
  principleKind: KnowledgeSort.Kind,
  scope: KnowledgeSort.Scope,
  createdAt: KnowledgeSort.CreatedAt,
};

const KIND_CHOICES = Object.values(PrincipleKind).map((k) => ({
  value: k,
  label: PRINCIPLE_KIND_LABELS[k],
}));

const KINDS: readonly string[] = Object.values(PrincipleKind);
const isKind = (v: string): v is PrincipleKind => KINDS.includes(v);

/**
 * The principles of the project in scope, current or past, a page at a time. Policies lead unless a
 * search is typed, when the best match does; any column can re-sort them. The daemon narrows, sorts and
 * pages them.
 */
export function PrincipleList({
  project,
  filter,
  controls,
  onTrace,
  actions,
  openId,
  reach = false,
}: {
  readonly project: ProjectViewDto;
  readonly filter: KnowledgeFilter;
  readonly controls: ListControls;
  readonly onTrace: (record: TracedRecord) => void;
  /** The row's menu. */
  readonly actions: (principle: PrincipleItem) => ReactNode;
  /** The record open in the drawer. */
  readonly openId: string | null;
  /** Adds how often each principle reaches runs, for the principles of every project. */
  readonly reach?: boolean;
}) {
  const [sort, setSort] = useState<DataTableSortStatus<PrincipleItem> | null>(null);
  const [kinds, setKinds] = useState<readonly PrincipleKind[]>([]);
  const past = controls.shelf === KnowledgeShelf.Past;
  const order =
    sort === null && !isSearch(filter.q)
      ? { by: KnowledgeSort.Kind, dir: SortDirection.Asc }
      : orderOf(sort, SORTS);
  const paging = usePaging(JSON.stringify([filter, order, kinds]), KNOWLEDGE_PAGE_SIZE);
  const principles = useKnowledgePrinciples(filter, {
    page: paging.page,
    pageSize: paging.pageSize,
    sort: order,
    kinds,
  });
  const answer = principles.data;
  const rows = (answer?.items ?? []).filter(
    (i): i is PrincipleItem => i.kind === KnowledgeItemKind.Principle,
  );
  const open = (p: PrincipleItem): void => {
    onTrace({ kind: p.kind, id: p.id, label: p.statement });
  };
  const columns: DataTableColumn<PrincipleItem>[] = [
    {
      accessor: 'statement',
      title: firstColumnTitle('Principle', controls.shelf),
      resizable: true,
      ...firstColumnFilter(controls),
      render: (p) => (
        <Stack gap={4} align="flex-start">
          <OpenRecordText
            label={p.statement}
            onOpen={() => {
              open(p);
            }}
          >
            <Text component="span" size="sm" lineClamp={2}>
              {p.statement}
            </Text>
          </OpenRecordText>
          {past ? <PastState state={p.state} /> : null}
        </Stack>
      ),
    },
    {
      accessor: 'principleKind',
      title: 'Type',
      width: 140,
      sortable: true,
      resizable: true,
      toggleable: true,
      filtering: kinds.length > 0,
      filter: (
        <MultiSelect
          aria-label="Types shown"
          data={KIND_CHOICES}
          value={[...kinds]}
          onChange={(next) => {
            setKinds(next.filter(isKind));
          }}
          clearable
          comboboxProps={{ withinPortal: false }}
          w={220}
        />
      ),
      render: (p) => <KindBadge kind={p.principleKind} />,
    },
    ...(reach
      ? [
          {
            accessor: 'reach',
            title: 'Reaches Runs',
            width: 200,
            resizable: true,
            toggleable: true,
            render: (p: PrincipleItem) => <ReachCell principle={p} />,
          },
        ]
      : []),
    ...recordColumns(project, actions),
  ];
  return (
    <ListStates query={principles} also={controls.also}>
      <KnowledgeTable
        label="Principles"
        storeKey={reach ? 'knowledge-all-projects-principles' : 'knowledge-principles'}
        flush
        loading={isLoadingList(principles) ? 'Loading principles' : null}
        failure={failureOf(principles, 'principles')}
        records={rows}
        columns={columns}
        idOf={(p) => p.id}
        openId={openId}
        onOpen={open}
        sort={sort ?? BY_KIND}
        onSort={setSort}
        paging={{ ...paging, total: answer?.total ?? 0, page: answer?.page ?? paging.page }}
        empty={emptyText(
          principles.data,
          'principles',
          emptyAtPlace('principles', controls) ??
            (past
              ? 'Nothing here yet. A principle moves here once it is replaced, retired or withdrawn.'
              : 'No principles yet. Agents propose them and you confirm them under Pending or in the Inbox.'),
          kinds.length > 0,
        )}
        emptyAlso={controls.also}
      />
    </ListStates>
  );
}
