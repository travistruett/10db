import { ShapeProposalState, type PlanDecisionRow, type ShapeId } from '@10db/contracts';
import { List, Stack, Text } from '@mantine/core';
import { SurfaceDrawer } from '../../../../shell/surface-drawer';
import type { DataTableColumn } from 'mantine-datatable';
import { useState } from 'react';
import { KnowledgeTable } from '../../../knowledge/knowledge-table';
import { ANY, ChoiceFilter, SearchFilter } from './record-filters';
import { NOT_NARROWED, useRecordPage } from './record-paging';
import { emptyLine, RecordListStates } from './record-states';
import { CodeSpans } from './code-spans';

// Decisions: what the effort decided and what it turned down. A row opens its rationale, the options
// turned down and the builder's own words.

export const PROPOSAL_STATE_LABELS: Readonly<Record<ShapeProposalState, string>> = {
  [ShapeProposalState.Pending]: 'Pending',
  [ShapeProposalState.Accepted]: 'Accepted',
  [ShapeProposalState.Rejected]: 'Rejected',
  [ShapeProposalState.Superseded]: 'Superseded',
};

const STATE_OPTIONS = Object.values(ShapeProposalState).map((value) => ({
  value,
  label: PROPOSAL_STATE_LABELS[value],
}));

/** Lasting decisions outlive the effort and reach Knowledge at Convert; the rest hold for this effort. */
export const lastingText = (lasting: boolean): string => (lasting ? 'Lasting' : 'This effort');

const NO_SORT = { columnAccessor: 'question', direction: 'asc' } as const;

function DecisionDrawer({
  decision,
  onClose,
}: {
  readonly decision: PlanDecisionRow | null;
  readonly onClose: () => void;
}) {
  return (
    <SurfaceDrawer
      opened={decision !== null}
      onClose={onClose}
      label={decision?.question ?? 'Decision'}
      title={decision?.question}
    >
      {decision === null ? null : (
        <Stack gap="md">
          <Text size="sm" fw={500}>
            <CodeSpans text={decision.choice} />
          </Text>
          <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
            <CodeSpans text={decision.rationale} />
          </Text>
          {decision.alternatives.length === 0 ? null : (
            <List size="sm" spacing={4}>
              {decision.alternatives.map((a) => (
                <List.Item key={a.option}>{`Turned down: ${a.option} — ${a.whyNot}`}</List.Item>
              ))}
            </List>
          )}
          {decision.quote === null ? null : (
            <Text size="sm" c="dimmed" fs="italic" style={{ whiteSpace: 'pre-wrap' }}>
              {`“${decision.quote}”`}
            </Text>
          )}
          <Text size="xs" c="dimmed">
            {[
              lastingText(decision.lasting),
              decision.decidedAt === null ? 'Not decided yet' : `Decided ${decision.decidedAt}`,
              PROPOSAL_STATE_LABELS[decision.state],
            ].join(' · ')}
          </Text>
        </Stack>
      )}
    </SurfaceDrawer>
  );
}

/** Decisions list's column titles and widths, which its placeholder draws too. */
export const DECISION_COLUMNS = {
  question: { title: 'Question' },
  choice: { title: 'Choice' },
  lasting: { title: 'Lasting', width: 120 },
  decidedAt: { title: 'Decided', width: 120 },
  state: { title: 'State', width: 130 },
} as const;

export function DecisionsTab({ shapeId }: { readonly shapeId: ShapeId }) {
  const [narrowing, setNarrowing] = useState(NOT_NARROWED);
  const [open, setOpen] = useState<PlanDecisionRow | null>(null);
  const { query, page, paging } = useRecordPage(shapeId, 'decisions', narrowing);
  const narrowed = narrowing.q.trim() !== '' || narrowing.state !== ANY;
  const columns: DataTableColumn<PlanDecisionRow>[] = [
    {
      accessor: 'question',
      ...DECISION_COLUMNS.question,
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
      render: (d) => (
        <Text size="sm">
          <CodeSpans text={d.question} />
        </Text>
      ),
    },
    {
      accessor: 'choice',
      ...DECISION_COLUMNS.choice,
      resizable: true,
      toggleable: true,
      render: (d) => (
        <Text size="sm" lineClamp={2}>
          <CodeSpans text={d.choice} />
        </Text>
      ),
    },
    {
      accessor: 'lasting',
      ...DECISION_COLUMNS.lasting,
      toggleable: true,
      render: (d) => lastingText(d.lasting),
    },
    {
      accessor: 'decidedAt',
      ...DECISION_COLUMNS.decidedAt,
      noWrap: true,
      toggleable: true,
      render: (d) => d.decidedAt ?? 'Not yet',
    },
    {
      accessor: 'state',
      ...DECISION_COLUMNS.state,
      toggleable: true,
      filtering: narrowing.state !== ANY,
      filter: (
        <ChoiceFilter
          label="State"
          value={narrowing.state}
          options={STATE_OPTIONS}
          onChange={(state) => {
            setNarrowing({ ...narrowing, state });
          }}
        />
      ),
      render: (d) => (
        <Text size="sm" c="dimmed">
          {PROPOSAL_STATE_LABELS[d.state]}
        </Text>
      ),
    },
  ];
  return (
    <RecordListStates
      columns={Object.values(DECISION_COLUMNS)}
      query={query}
      what="decisions"
      none={{
        narrowed,
        text: 'No decisions yet. Choices you and the agent settle while planning show here.',
      }}
    >
      <KnowledgeTable
        label="Decisions"
        storeKey="plan-record-decisions"
        records={page?.rows ?? []}
        columns={columns}
        idOf={(d) => d.id}
        onOpen={setOpen}
        sort={NO_SORT}
        onSort={() => undefined}
        paging={paging}
        empty={emptyLine(query, narrowed, 'decisions', 'This Plan records no decisions.')}
      />
      <DecisionDrawer
        decision={open}
        onClose={() => {
          setOpen(null);
        }}
      />
    </RecordListStates>
  );
}
