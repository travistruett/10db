import {
  DEFAULT_METRICS_PERIOD,
  METRICS_LIST_LIMIT,
  METRICS_PERIODS,
  type AcceptanceChecking,
  type MetricsDto,
  type MetricsFigures,
  type MetricsPeriod,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import {
  Alert,
  Container,
  Group,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useMetrics } from '../../daemon/metrics-queries';
import { ContentWidth } from '../../shell/content-width';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { useNow } from '../../shell/relative';
import { StatTile } from '../../shell/stat-tile';
import { SurfaceDrawer } from '../../shell/surface-drawer';
import { InboxTaskDrawer } from '../inbox/inbox-task-drawer';
import { CardTypeRows, TaskFact, TaskRows } from './metric-rows';
import { worthALook } from './worth-a-look';

/** The figures, each naming the list behind it. */
const Figure = {
  Finished: 'finished',
  SentBack: 'sentBack',
  Sessions: 'sessions',
  Cards: 'cards',
} as const;
type Figure = (typeof Figure)[keyof typeof Figure];

const DRAWER_LABEL: Readonly<Record<Figure, string>> = {
  [Figure.Finished]: 'Finished Tasks',
  [Figure.SentBack]: 'Sent Back',
  [Figure.Sessions]: 'Sessions per Task',
  [Figure.Cards]: 'Inbox Cards',
};

/** One decimal, none when whole. */
const short = (n: number): string => String(Number(n.toFixed(1)));

/** The share of the finished tasks a check sent back; null when none finished. */
const shareSentBack = (f: MetricsFigures): string | null =>
  f.finished === 0 ? null : `${String(Math.round((f.sentBack / f.finished) * 100))}%`;

const was = (before: string | null): string | undefined =>
  before === null ? undefined : `was ${before}`;

/** Why acceptance isn't checking: while it isn't, it sends nothing back. */
function notCheckingLine(checking: AcceptanceChecking): string | null {
  if (checking.on) return null;
  return checking.reason === 'no_account'
    ? "Acceptance isn't checking: no account can answer decisions"
    : "Acceptance isn't checking: it's off in Settings";
}

function Tiles({
  metrics: { now, before },
  onOpen,
}: {
  readonly metrics: MetricsDto;
  readonly onOpen: (figure: Figure) => void;
}) {
  const open = (figure: Figure) => () => {
    onOpen(figure);
  };
  return (
    <SimpleGrid
      component="section"
      aria-label="Figures"
      type="container"
      cols={{ base: 2, '640px': 4 }}
      spacing={12}
    >
      <StatTile
        n={now.finished}
        of={was(String(before.finished))}
        label={now.finished === 1 ? 'task finished' : 'tasks finished'}
        onOpen={open(Figure.Finished)}
      />
      <StatTile
        n={now.cardsAnswered}
        of={was(String(before.cardsAnswered))}
        label={`${now.cardsAnswered === 1 ? 'card' : 'cards'} you answered, of ${String(now.cardsRaised)} raised`}
        onOpen={open(Figure.Cards)}
      />
      <StatTile
        n={shareSentBack(now)}
        of={was(shareSentBack(before))}
        label="of finished tasks sent back by a check"
        onOpen={open(Figure.SentBack)}
      />
      <StatTile
        n={now.sessionsPerTask === null ? null : short(now.sessionsPerTask)}
        of={was(before.sessionsPerTask === null ? null : short(before.sessionsPerTask))}
        label="sessions for a typical task"
        onOpen={open(Figure.Sessions)}
      />
    </SimpleGrid>
  );
}

/** A list's heading, with what it is measured against. */
function ListTitle({ children, note }: { readonly children: string; readonly note?: string }) {
  return (
    <Group gap={8} align="baseline">
      <Title order={3} fz={13} fw={500}>
        {children}
      </Title>
      {note === undefined ? null : (
        <Text size="xs" c="dimmed">
          {note}
        </Text>
      )}
    </Group>
  );
}

function WorthALookPanel({
  metrics,
  now,
  onOpenTask,
}: {
  readonly metrics: MetricsDto;
  readonly now: number;
  readonly onOpenTask: (id: TaskId) => void;
}) {
  const { tasks, cardTypes } = worthALook(metrics);
  const usual = metrics.now.sessionsPerTask;
  return (
    <Stack component="section" aria-labelledby="metrics-worth-a-look" gap={16}>
      <Title id="metrics-worth-a-look" order={2} fz={14} fw={600} c="bright">
        Worth a look
      </Title>
      {tasks.length === 0 && cardTypes.length === 0 ? (
        <Text size="sm" c="dimmed">
          Nothing stands out in these {metrics.days} days.
        </Text>
      ) : null}
      {tasks.length === 0 ? null : (
        <Stack gap={8}>
          <ListTitle {...(usual === null ? {} : { note: `usually ${short(usual)}` })}>
            Tasks that took the most sessions
          </ListTitle>
          <TaskRows
            label="Tasks that took the most sessions"
            tasks={tasks}
            fact={TaskFact.Sessions}
            now={now}
            onOpen={onOpenTask}
          />
        </Stack>
      )}
      {cardTypes.length === 0 ? null : (
        <Stack gap={8}>
          <ListTitle>Cards that keep closing unanswered</ListTitle>
          <CardTypeRows label="Cards that keep closing unanswered" cardTypes={cardTypes} />
        </Stack>
      )}
    </Stack>
  );
}

/** What is behind the open figure. */
function FigureList({
  figure,
  metrics,
  now,
  onOpenTask,
}: {
  readonly figure: Figure;
  readonly metrics: MetricsDto;
  readonly now: number;
  readonly onOpenTask: (id: TaskId) => void;
}) {
  const label = DRAWER_LABEL[figure];
  const within = `In the last ${String(metrics.days)} days`;
  if (figure === Figure.Cards)
    return (
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          {`${within}, by type of card. The ones you didn't answer were dismissed, closed by 10db, answered by someone else, or are still open.`}
        </Text>
        {metrics.cardTypes.length === 0 ? null : (
          <CardTypeRows label={label} cardTypes={metrics.cardTypes} />
        )}
      </Stack>
    );
  const { tasks, fact, about, of } = {
    [Figure.Finished]: {
      tasks: metrics.tasks.finished,
      fact: TaskFact.Finished,
      about: 'newest first',
      of: metrics.now.finished,
    },
    [Figure.SentBack]: {
      tasks: metrics.tasks.sentBack,
      fact: TaskFact.SentBack,
      about: 'the finished tasks a check sent back, the most often first',
      of: metrics.now.sentBack,
    },
    [Figure.Sessions]: {
      tasks: metrics.tasks.sessions,
      fact: TaskFact.Sessions,
      about: 'the most sessions first',
      // The list leaves out a task that ran no session, so the finished count is not its whole.
      of: null,
    },
  }[figure];
  const shown = String(tasks.length);
  const cut =
    tasks.length < METRICS_LIST_LIMIT || of === tasks.length
      ? ''
      : of === null
        ? ` (the top ${shown})`
        : ` (the first ${shown} of ${String(of)})`;
  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">
        {`${within}, ${about}${cut}.`}
      </Text>
      {tasks.length === 0 ? null : (
        <TaskRows label={label} tasks={tasks} fact={fact} now={now} onOpen={onOpenTask} />
      )}
    </Stack>
  );
}

/**
 * How one project's work has gone: four figures for a period beside the same figures for the period before it,
 * each opening the list behind it, then what stands out. A task opens its drawer over the page, and closing it
 * comes back to the list it was opened from.
 */
export function MetricsPage({
  projectId,
  openTaskId,
}: {
  readonly projectId: ProjectId;
  /** The task whose drawer is open over the page, from the link's `task`. */
  readonly openTaskId: TaskId | undefined;
}) {
  const clock = useNow();
  const navigate = useNavigate({ from: '/factory' });
  const [days, setDays] = useState<MetricsPeriod>(DEFAULT_METRICS_PERIOD);
  const [figure, setFigure] = useState<Figure | null>(null);
  const read = useMetrics(projectId, days);
  const metrics = read.data;
  const notChecking = metrics === undefined ? null : notCheckingLine(metrics.acceptance);
  const openTask = (task: TaskId): void => {
    void navigate({ search: (prev) => ({ ...prev, task }) });
  };
  return (
    <Container size={ContentWidth.Page} w="100%">
      <Stack gap="lg">
        <Group gap="sm">
          <SegmentedControl
            size="xs"
            aria-label="Period"
            data={METRICS_PERIODS.map((p) => ({ value: String(p), label: `${String(p)} days` }))}
            value={String(days)}
            onChange={(value) => {
              const next = METRICS_PERIODS.find((p) => String(p) === value);
              if (next !== undefined) setDays(next);
            }}
          />
          <Text size="xs" c="dimmed">
            {`vs the ${String(metrics?.days ?? days)} days before`}
          </Text>
        </Group>
        {read.isError ? (
          <Alert color="red" title="Couldn't load the figures">
            {read.error.message}
          </Alert>
        ) : null}
        {read.isLoading ? (
          <PageLoading shape={PageLoadingShape.List} rows={4} label="Loading the figures" />
        ) : null}
        {metrics === undefined ? null : (
          <>
            <Stack gap="xs">
              <Tiles metrics={metrics} onOpen={setFigure} />
              {notChecking === null ? null : (
                <Text size="xs" c="dimmed">
                  {notChecking}
                </Text>
              )}
            </Stack>
            <WorthALookPanel metrics={metrics} now={clock} onOpenTask={openTask} />
          </>
        )}
      </Stack>
      {figure !== null && metrics !== undefined && openTaskId === undefined ? (
        <SurfaceDrawer
          opened
          onClose={() => {
            setFigure(null);
          }}
          label={DRAWER_LABEL[figure]}
          title={DRAWER_LABEL[figure]}
        >
          <FigureList figure={figure} metrics={metrics} now={clock} onOpenTask={openTask} />
        </SurfaceDrawer>
      ) : null}
      {openTaskId === undefined ? null : (
        <InboxTaskDrawer
          taskId={openTaskId}
          onClose={() => {
            void navigate({
              search: (prev) => ({
                ...(prev.project === undefined ? {} : { project: prev.project }),
                ...(prev.view === undefined ? {} : { view: prev.view }),
              }),
              replace: true,
            });
          }}
        />
      )}
    </Container>
  );
}
