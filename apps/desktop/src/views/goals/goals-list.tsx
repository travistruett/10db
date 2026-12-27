import {
  GoalStatus,
  KNOWLEDGE_PAGE_SIZE,
  type GoalId,
  type GoalSummaryDto,
  type ProjectViewDto,
} from '@10db/contracts';
import {
  Anchor,
  Badge,
  Box,
  Button,
  Container,
  HoverCard,
  Select,
  Stack,
  Text,
} from '@mantine/core';
import { IconPlus, IconTarget } from '@tabler/icons-react';
import { Link, useNavigate } from '@tanstack/react-router';
import type { DataTableColumn, DataTableSortStatus } from 'mantine-datatable';
import { useState, type ReactNode } from 'react';
import { useShapeOf } from '../../daemon/shape-queries';
import { ContentWidth } from '../../shell/content-width';
import { EmptyState } from '../../shell/empty-state';
import { PageIntro, PageTabs } from '../../shell/page-intro';
import { ScopeBadge } from '../../shell/scope-badge';
import { usePaging } from '../../shell/table-pager';
import { TitleRow } from '../../shell/title-row';
import { GOAL_STATUS_LOOK } from '../board/goal-status';
import { goalBar } from '../factory/factory-summary';
import { goalStatusRank, goalStatusWord } from '../factory/goal-status';
import { shortAgo } from '../factory/short-ago';
import { StackedBar } from '../factory/stacked-bar';
import { StatusDot } from '../../shell/status-dot';
import { sortRows, type Comparators } from '../knowledge/knowledge-sort';
import { KnowledgeTable, ACTIONS_COLUMN, ActionsCell } from '../knowledge/knowledge-table';
import { useNewSession } from '../sessions/start-fresh-tab';
import { NextAction, nextStep } from './goal-next-step';

const ACTION_LABEL: Readonly<Record<NextAction, string>> = {
  start: 'Start Ready Tasks',
  answer: 'Answer',
  retry: 'Retry',
  merge: 'Open Board',
};

/** The list's two shelves: goals still in motion or waiting, and goals that finished. */
const GoalShelf = { Open: 'open', Done: 'done' } as const;
type GoalShelf = (typeof GoalShelf)[keyof typeof GoalShelf];

const ANY_STATUS = 'any';

/** The default order: what needs the builder first, then what moves, then what waits; newest within a status. */
const BY_STATUS: DataTableSortStatus<GoalSummaryDto> = {
  columnAccessor: 'status',
  direction: 'asc',
};

const byRecent = (a: GoalSummaryDto, b: GoalSummaryDto): number =>
  b.goal.updatedAt.localeCompare(a.goal.updatedAt);

const COMPARATORS: Comparators<GoalSummaryDto> = {
  // Equal statuses stay newest first whichever way the column is sorted.
  status: (a, b) => goalStatusRank(a.digest.status) - goalStatusRank(b.digest.status),
  updatedAt: (a, b) => a.goal.updatedAt.localeCompare(b.goal.updatedAt),
};

export interface GoalsListProps {
  readonly project: ProjectViewDto;
  readonly goals: readonly GoalSummaryDto[];
  /** Each goal's tasks that are ready to start, by goal id. */
  readonly ready: ReadonlyMap<GoalId, number>;
  readonly onStart: (goal: GoalSummaryDto) => void;
}

/**
 * The project's goals as a table on the shared data-table setup: Open and Done tabs, columns that sort,
 * filter and hide, and a pager. The goals arrive whole, so sorting, filtering and paging happen here. The
 * objective and the session a goal was planned in are in the title's hover card.
 */
export function GoalsList({ project, goals, ready, onStart }: GoalsListProps) {
  const newPlan = useNewSession({ plan: true });
  const navigate = useNavigate();
  const [shelf, setShelf] = useState<GoalShelf>(GoalShelf.Open);
  const [sort, setSort] = useState<DataTableSortStatus<GoalSummaryDto>>(BY_STATUS);
  const [status, setStatus] = useState<GoalStatus | null>(null);
  const isDone = (g: GoalSummaryDto): boolean => g.digest.status === GoalStatus.Done;
  const openCount = goals.filter((g) => !isDone(g)).length;
  const onShelf = goals.filter((g) => isDone(g) === (shelf === GoalShelf.Done));
  const narrowed = onShelf.filter((g) => status === null || g.digest.status === status);
  // Equal under the sort's column, the newest goal leads.
  const sorted = sortRows(narrowed.toSorted(byRecent), sort, COMPARATORS);
  const paging = usePaging(JSON.stringify([shelf, status, sort]), KNOWLEDGE_PAGE_SIZE);
  // The list can shrink under the page the builder is on, such as a goal finishing.
  const shownPage = Math.min(paging.page, Math.max(1, Math.ceil(sorted.length / paging.pageSize)));
  const start = (shownPage - 1) * paging.pageSize;
  const page = sorted.slice(start, start + paging.pageSize);
  // The active status stays a choice after its last goal leaves the tab, so the filter never reads blank.
  const statusChoices = [
    ...new Set([...onShelf.map((g) => g.digest.status), ...(status === null ? [] : [status])]),
  ].sort((a, b) => goalStatusRank(a) - goalStatusRank(b));

  const columns: DataTableColumn<GoalSummaryDto>[] = [
    {
      accessor: 'goal',
      title: 'Goal',
      width: 340,
      resizable: true,
      render: (summary) => <GoalCell summary={summary} />,
    },
    {
      accessor: 'progress',
      title: 'Progress',
      width: 150,
      resizable: true,
      toggleable: true,
      render: ({ digest }) => (
        <Box style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Box style={{ flex: 1, minWidth: 60 }}>
            <StackedBar counts={goalBar(digest.progress)} size="sm" />
          </Box>
          <Text size="xs" c="dimmed" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {`${String(digest.progress.merged)}/${String(digest.progress.total)}`}
          </Text>
        </Box>
      ),
    },
    {
      accessor: 'status',
      title: 'Status',
      width: 130,
      sortable: true,
      resizable: true,
      toggleable: true,
      // The Done tab holds one status, so only the Open tab has anything to filter.
      ...(shelf === GoalShelf.Done
        ? {}
        : {
            filtering: status !== null,
            filter: (
              <Select
                aria-label="Status"
                size="xs"
                w={200}
                allowDeselect={false}
                checkIconPosition="right"
                // Inside the filter's popover: a dropdown in a portal would count as a click outside and close it.
                comboboxProps={{ withinPortal: false }}
                data={[
                  { value: ANY_STATUS, label: 'Any Status' },
                  ...statusChoices.map((s) => ({ value: s, label: GOAL_STATUS_LOOK[s].label })),
                ]}
                value={status ?? ANY_STATUS}
                onChange={(next) => {
                  setStatus(statusChoices.find((s) => s === next) ?? null);
                }}
              />
            ),
          }),
      render: ({ digest }) => {
        const { color } = GOAL_STATUS_LOOK[digest.status];
        return (
          <Text
            size="sm"
            fw={500}
            truncate
            {...(color === 'gray' ? { c: 'dimmed' } : { c: color })}
          >
            {goalStatusWord(digest)}
          </Text>
        );
      },
    },
    {
      accessor: 'nextStep',
      title: 'Next step',
      resizable: true,
      toggleable: true,
      render: ({ goal, digest }) => (
        <Text size="sm" c="dimmed" truncate>
          {nextStep(digest, ready.get(goal.id) ?? 0).short}
        </Text>
      ),
    },
    {
      accessor: 'updatedAt',
      title: 'Updated',
      width: 90,
      noWrap: true,
      sortable: true,
      resizable: true,
      toggleable: true,
      render: ({ goal }) => (
        <Text size="xs" c="dimmed">
          {shortAgo(goal.updatedAt).replace(' ago', '')}
        </Text>
      ),
    },
    {
      accessor: ACTIONS_COLUMN,
      title: '',
      width: 160,
      textAlign: 'right',
      render: (summary) => {
        const action = nextStep(summary.digest, ready.get(summary.goal.id) ?? 0).action;
        return (
          <ActionsCell>
            <NextButton
              goalId={summary.goal.id}
              action={action}
              onStart={() => {
                onStart(summary);
              }}
            />
          </ActionsCell>
        );
      },
    },
  ];

  return (
    <Container size={ContentWidth.Page} w="100%">
      <TitleRow title="Goals" meta={<ScopeBadge name={project.name} projectId={project.id} />} />
      <Stack gap="lg" pb="xl">
        <PageIntro
          description="Outcomes 10db works toward across many tasks. Plan one in a session; follow it here."
          {...(goals.length === 0
            ? {}
            : {
                tabs: (
                  <PageTabs
                    label="Goals"
                    value={shelf}
                    onChange={(next) => {
                      setShelf(next);
                      setStatus(null);
                    }}
                    tabs={[
                      {
                        value: GoalShelf.Open,
                        label: 'Open',
                        rightSection: <TabCount count={openCount} />,
                      },
                      {
                        value: GoalShelf.Done,
                        label: 'Done',
                        rightSection: <TabCount count={goals.length - openCount} />,
                      },
                    ]}
                  />
                ),
              })}
          actions={
            <Button size="sm" leftSection={<IconPlus size={16} />} onClick={newPlan}>
              New Goal
            </Button>
          }
        />
        {goals.length === 0 ? (
          <EmptyState
            icon={IconTarget}
            title="No goals yet"
            action={{ label: 'New Goal', icon: IconPlus, onClick: newPlan }}
          >
            A goal is an outcome 10db works toward across many tasks. Plan one in a session; Accept
            makes it a goal.
          </EmptyState>
        ) : (
          <KnowledgeTable
            label={shelf === GoalShelf.Open ? 'Open goals' : 'Done goals'}
            storeKey="goals"
            records={page}
            columns={columns}
            idOf={(summary) => summary.goal.id}
            onOpen={(summary) => {
              void navigate({ to: '/goals', search: { goal: summary.goal.id } });
            }}
            sort={sort}
            onSort={setSort}
            paging={{ ...paging, page: shownPage, total: sorted.length }}
            empty={
              onShelf.length === 0
                ? shelf === GoalShelf.Open
                  ? 'No goal is open.'
                  : 'No goal is done yet.'
                : 'No goal matches.'
            }
          />
        )}
      </Stack>
    </Container>
  );
}

function TabCount({ count }: { readonly count: number }) {
  return (
    <Text component="span" size="xs" c="dimmed">
      {count}
    </Text>
  );
}

/** The goal's dot and title (the link), with its objective and the session it was planned in on hover. */
function GoalCell({ summary }: { readonly summary: GoalSummaryDto }) {
  const plannedIn = useShapeOf({ goalId: summary.goal.id }).data?.title ?? null;
  const { goal, digest } = summary;
  return (
    <HoverCard position="bottom-start" openDelay={400} shadow="float" width={420}>
      <HoverCard.Target>
        <Box style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <StatusDot color={GOAL_STATUS_LOOK[digest.status].color} />
          <Anchor
            renderRoot={(props) => <Link {...props} to="/goals" search={{ goal: goal.id }} />}
            size="sm"
            fw={600}
            c="bright"
            underline="never"
            truncate
            onClick={(e) => {
              e.stopPropagation();
            }}
          >
            {goal.title}
          </Anchor>
          {summary.newItems > 0 ? (
            <Badge size="xs" variant="light" color="gray" style={{ flex: 'none' }}>
              {`${String(summary.newItems)} new`}
            </Badge>
          ) : null}
        </Box>
      </HoverCard.Target>
      <HoverCard.Dropdown>
        <Stack gap={6}>
          <Text size="sm">{goal.objective}</Text>
          {plannedIn === null ? null : (
            <Text size="xs" c="dimmed">{`Planned in ${plannedIn}`}</Text>
          )}
        </Stack>
      </HoverCard.Dropdown>
    </HoverCard>
  );
}

/**
 * The goal's one action on its line: Start Ready Tasks opens the start sheet, Answer the Inbox, Open Board its
 * tasks there; a failed goal opens its page, where each failed run has its Retry.
 */
function NextButton({
  goalId,
  action,
  onStart,
}: {
  readonly goalId: GoalId;
  readonly action: NextAction | null;
  readonly onStart: () => void;
}): ReactNode {
  const navigate = useNavigate();
  if (action === null) return null;
  const label = ACTION_LABEL[action];
  const go = (): void => {
    switch (action) {
      case NextAction.Start:
        onStart();
        return;
      case NextAction.Answer:
        void navigate({ to: '/inbox' });
        return;
      case NextAction.Merge:
        void navigate({ to: '/board', search: { goal: goalId } });
        return;
      case NextAction.Retry:
        void navigate({ to: '/goals', search: { goal: goalId } });
        return;
    }
  };
  return (
    <Button
      size="compact-xs"
      variant={action === NextAction.Answer ? 'light' : 'default'}
      {...(action === NextAction.Answer ? { color: 'yellow' } : {})}
      onClick={go}
    >
      {label}
    </Button>
  );
}
