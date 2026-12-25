import {
  KnowledgeItemKind,
  matchesSearch,
  PRINCIPLE_KIND_ORDER,
  type AreaDef,
  type PrincipleDto,
  type ProjectViewDto,
  type ProposalDto,
} from '@10db/contracts';
import { Alert, Box, Stack, Text } from '@mantine/core';
import type { DataTableColumn, DataTableSortStatus } from 'mantine-datatable';
import { useState, type ReactNode } from 'react';
import { useProposals, type TracedRecord } from '../../daemon/knowledge-queries';
import { AppliesTo } from './applies-to';
import {
  firstColumnFilter,
  firstColumnTitle,
  type FilterState,
  type ListControls,
} from './knowledge-filters';
import { recordIsAt } from './knowledge-places';
import { dateText, scopeText, shortDateText } from './knowledge-labels';
import { sortRows, type Comparators } from './knowledge-sort';
import {
  ACTIONS_COLUMN,
  ActionsCell,
  KindBadge,
  KnowledgeTable,
  OpenRecordText,
} from './knowledge-table';

/** A principle proposal and the principle it would confirm. */
interface PendingRow {
  readonly proposal: ProposalDto;
  readonly principle: PrincipleDto;
}

/** Principle proposals: the only ones Knowledge decides. Every other proposal is answered in the Inbox. */
export function pendingPrinciples(proposals: readonly ProposalDto[]): PendingRow[] {
  return proposals.flatMap((proposal) =>
    proposal.principle ? [{ proposal, principle: proposal.principle }] : [],
  );
}

/** The search and the place narrow pending principles the way they narrow the lists. */
function matches(
  { proposal, principle }: PendingRow,
  filter: FilterState,
  areas: readonly AreaDef[],
): boolean {
  if (!recordIsAt(filter.place, principle, areas)) return false;
  // The same rule as the daemon's search of the other shelves: every word starts some word of the text.
  return matchesSearch(
    [proposal.title, proposal.body, principle.statement, principle.topicKey].join(' '),
    filter.q,
  );
}

const NEWEST: DataTableSortStatus<PendingRow> = { columnAccessor: 'createdAt', direction: 'desc' };

const COMPARATORS: Comparators<PendingRow> = {
  principleKind: (a, b) =>
    PRINCIPLE_KIND_ORDER.indexOf(a.principle.kind) - PRINCIPLE_KIND_ORDER.indexOf(b.principle.kind),
  scope: (a, b) => scopeText(a.principle).localeCompare(scopeText(b.principle)),
  createdAt: (a, b) => a.proposal.createdAt.localeCompare(b.proposal.createdAt),
};

/**
 * Principles agents and answers proposed, waiting on the builder. Their text is shown as text only. The
 * columns are the principles list's, under its stored layout, so changing the shelf moves none of them.
 */
export function ProposalList({
  project,
  filter,
  controls,
  onTrace,
  actions,
}: {
  readonly project: ProjectViewDto;
  /** The place and the search, the search already debounced. */
  readonly filter: FilterState;
  readonly controls: ListControls;
  readonly onTrace: (record: TracedRecord) => void;
  /** Accept and Reject for a proposal. */
  readonly actions: (proposal: ProposalDto) => ReactNode;
}) {
  const proposals = useProposals(project.id);
  const [sort, setSort] = useState<DataTableSortStatus<PendingRow> | null>(null);
  if (proposals.isError)
    return (
      <Box p="md">
        <Alert color="red" title="Couldn't load the proposals">
          {proposals.error.message}
        </Alert>
      </Box>
    );
  const pending = pendingPrinciples(proposals.data ?? []);
  const rows = sortRows(
    pending.filter((row) => matches(row, filter, project.areas)),
    sort,
    COMPARATORS,
  );
  const open = ({ principle }: PendingRow): void => {
    onTrace({ kind: KnowledgeItemKind.Principle, id: principle.id, label: principle.statement });
  };
  const columns: DataTableColumn<PendingRow>[] = [
    {
      accessor: 'statement',
      title: firstColumnTitle('Principle', controls.shelf),
      resizable: true,
      ...firstColumnFilter(controls),
      render: (row) => (
        <Stack gap={4} align="flex-start">
          <OpenRecordText
            label={row.principle.statement}
            onOpen={() => {
              open(row);
            }}
          >
            <Text component="span" size="sm" lineClamp={2}>
              {row.principle.statement}
            </Text>
          </OpenRecordText>
          <Text size="xs" c="dimmed" lineClamp={1}>
            {row.proposal.body}
          </Text>
          <Box pt={4}>
            <ActionsCell>{actions(row.proposal)}</ActionsCell>
          </Box>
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
      render: (row) => <KindBadge kind={row.principle.kind} />,
    },
    {
      accessor: 'scope',
      title: 'Applies To',
      width: 190,
      sortable: true,
      resizable: true,
      toggleable: true,
      render: (row) => (
        <AppliesTo record={row.principle} projectId={project.id} areas={project.areas} />
      ),
    },
    {
      accessor: 'createdAt',
      title: 'Date',
      width: 110,
      noWrap: true,
      sortable: true,
      resizable: true,
      toggleable: true,
      render: (row) => (
        <span title={dateText(row.proposal.createdAt)}>
          {shortDateText(row.proposal.createdAt)}
        </span>
      ),
    },
    {
      accessor: ACTIONS_COLUMN,
      title: '',
      width: 56,
      render: () => null,
    },
  ];
  return (
    <KnowledgeTable
      label="Proposals"
      storeKey="knowledge-principles"
      flush
      loading={proposals.isPending ? 'Loading proposals' : null}
      records={rows}
      columns={columns}
      idOf={(row) => row.proposal.id}
      onOpen={open}
      sort={sort ?? NEWEST}
      onSort={setSort}
      empty={pending.length === 0 ? 'No proposals wait for you.' : 'No proposal matches.'}
    />
  );
}
