import {
  InboxState,
  passHoldsTasks,
  WorkstreamState,
  type ProjectId,
  type ProjectViewDto,
  type TaskId,
  type WorkstreamSummaryDto,
} from '@10db/contracts';
import { Alert, Container, Stack } from '@mantine/core';
import { ContentWidth } from '../../shell/content-width';
import { IconBuildingFactory2, IconPlus } from '@tabler/icons-react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useAdmission } from '../../daemon/admission-queries';
import { goalsQueryOptions } from '../../daemon/goal-queries';
import { livePassesOptions } from '../../daemon/pass-queries';
import { useDaemon } from '../../daemon/provider';
import {
  useBatchesOfProjects,
  useInbox,
  useTask,
  useTasksOfProjects,
  useWorkstreams,
} from '../../daemon/queries';
import { useRunSteps, type RunWithSteps } from '../../daemon/run-steps';
import { EmptyState } from '../../shell/empty-state';
import { PageLoading, PageLoadingShape } from '../../shell/page-loading';
import { useNow } from '../../shell/relative';
import { useSelectedProject } from '../../shell/selected-project';
import { CancelRunModal } from '../board/cancel-run-modal';
import { ProjectTaskDrawer } from '../board/project-task-drawer';
import { canCloseRun, canRetryRun } from '../board/task-state';
import { useNewSession } from '../sessions/start-fresh-tab';
import { InboxTab, ON_CARD, rememberSelected } from '../inbox/inbox-search';
import { OpenRowKind, type OpenRow } from '../inbox/inbox-row-item';
import { useOpenInboxCount } from '../inbox/inbox-count';
import { useDecisions } from '../inbox/open-rows';
import { flatRows, waitsOnSomeoneElse } from './factory-summary';
import { GlanceTiles } from './glance-tiles';
import { LiveGroup, liveGroups, saysStep } from './live-groups';
import { livePassesOf } from './live-passes';
import { NeedsYouPanel, WaitingOnOthersPanel } from './needs-you-panel';
import { ProjectList, type BusyPass } from './project-list';

/**
 * Factory under Live: figures at a glance, then what needs the builder across projects (the Inbox's own rows),
 * then every shown project as an accordion row with its bar, goals and work.
 */
export function FactoryOverview({
  projects,
  filter,
  openTaskId,
}: {
  readonly projects: readonly ProjectViewDto[];
  readonly filter: ProjectId | null;
  /** The task whose drawer is open over the page, from the link's `task`. */
  readonly openTaskId: TaskId | undefined;
}) {
  const now = useNow();
  const { client } = useDaemon();
  const { select } = useSelectedProject();
  const navigate = useNavigate();
  const here = useNavigate({ from: '/factory' });
  // The run the builder is being asked to confirm cancelling, from the open task's drawer.
  const [cancelling, setCancelling] = useState<WorkstreamSummaryDto | null>(null);
  const newSession = useNewSession({ plan: false });
  const shown = filter === null ? projects : projects.filter((p) => p.id === filter);
  const runs = useWorkstreams({ active: false });
  const passesRead = useQuery(livePassesOptions(client));
  const ids = projects.map((p) => p.id);
  const taskLists = useTasksOfProjects(ids);
  const batchLists = useBatchesOfProjects(ids);
  const goalLists = useQueries({ queries: shown.map((p) => goalsQueryOptions(client, p.id)) });
  const inbox = useInbox().data ?? [];
  const decisions = useDecisions(filter);
  const badge = useOpenInboxCount();
  const admission = useAdmission().data;
  const tasks = new Map(taskLists.flatMap((q) => q.data ?? []).map((t) => [t.id, t]));
  const batches = new Map(batchLists.flatMap((q) => q.data ?? []).map((b) => [b.id, b]));
  const passes = passesRead.data ?? [];
  // A page's run is the pass's (the Workbench's everywhere else), never a line of its own.
  const heldByPass = new Set(
    passes
      .filter((view) => passHoldsTasks(view.pass.state))
      .flatMap((view) => view.pages.map((p) => p.taskId)),
  );
  const inView = (id: ProjectId): boolean => filter === null || id === filter;
  const groups = liveGroups(
    (runs.data ?? []).filter((ws) => inView(ws.projectId)),
    tasks,
    taskLists.every((q) => q.isSuccess),
    heldByPass,
    decisions.runs,
    now,
  );
  // The run list leaves steps out; the lines of a working or failed run say its step, read from the run.
  const runSteps = useRunSteps(groups.flatMap((g) => g.rows).filter(saysStep));
  const rows = flatRows(groups, runSteps);
  const livePasses = livePassesOf(passes, inbox, now, inView);
  const waitingPasses = livePasses.filter((p) => p.waiting > 0);
  const busyPasses: BusyPass[] = livePasses.filter((p) => p.waiting === 0);

  const nameOf = (id: ProjectId): string => projects.find((p) => p.id === id)?.name ?? '';
  // Retry shows only where the daemon takes it, as everywhere Retry is offered.
  const canRetry = (ws: WorkstreamSummaryDto): boolean => {
    const task = tasks.get(ws.taskId);
    const batch = ws.batchId === null ? undefined : batches.get(ws.batchId);
    return task !== undefined && canRetryRun(task, ws, batch);
  };
  // Close, as the task drawer offers it: the daemon closes a failed run's task and refuses any other.
  const canClose = (ws: WorkstreamSummaryDto): boolean =>
    canCloseRun(ws, ws.batchId === null ? undefined : batches.get(ws.batchId));
  // A task opens in its drawer over Factory; the link keeps it, so Back and a shared URL work.
  const open = (ws: WorkstreamSummaryDto): void => {
    void here({ search: (prev) => ({ ...prev, task: ws.taskId }) });
  };
  const closeTask = (): void => {
    void here({
      search: (prev) => ({
        ...(prev.project === undefined ? {} : { project: prev.project }),
        ...(prev.view === undefined ? {} : { view: prev.view }),
      }),
      replace: true,
    });
  };
  // A task finished long ago is in no project's list: the drawer's task is then read by its ID.
  const listedTask = openTaskId === undefined ? undefined : tasks.get(openTaskId);
  const wholeTask = useTask(
    openTaskId !== undefined && listedTask === undefined && taskLists.every((q) => q.isSuccess)
      ? openTaskId
      : null,
  );
  const openTask = listedTask ?? wholeTask.data;
  const openProject =
    openTask === undefined ? undefined : projects.find((p) => p.id === openTask.projectId);
  const openPass = (projectId: ProjectId): void => {
    select(projectId);
    void navigate({ to: '/workbench' });
  };
  const inboxSearch = filter === null ? {} : { project: filter };
  const openInbox = (): void => {
    void navigate({ to: '/inbox', search: inboxSearch });
  };
  const openDecision = (row: OpenRow): void => {
    // A pass's pages are signed off in the Workbench; any other row is a card, which the Inbox opens on.
    if (row.kind === OpenRowKind.Inbox && row.row.passId !== null) {
      openPass(row.row.items[0].projectId);
      return;
    }
    rememberSelected(InboxTab.Decisions, row.key);
    void navigate({ to: '/inbox', search: inboxSearch, state: ON_CARD });
  };

  if (runs.isError) {
    return (
      <Alert color="red" title="Couldn't load the runs">
        {runs.error.message}
      </Alert>
    );
  }
  if (
    runs.isPending ||
    passesRead.isPending ||
    taskLists.some((q) => q.isPending) ||
    batchLists.some((q) => q.isPending) ||
    goalLists.some((q) => q.isPending)
  ) {
    return <PageLoading shape={PageLoadingShape.List} rows={4} label="Loading the runs" />;
  }
  // Activity opens a task over this page, so its drawer shows with nothing running too.
  const taskOverlays = (
    <>
      {openTask && openProject ? (
        <ProjectTaskDrawer
          key={openTask.id}
          project={openProject}
          taskId={openTask.id}
          onCancelRun={setCancelling}
          onOpenWorkbench={() => {
            openPass(openProject.id);
          }}
          onOpenBoard={() => {
            select(openProject.id);
            void navigate({ to: '/board', search: { task: openTask.id } });
          }}
          onClose={closeTask}
        />
      ) : null}
      <CancelRunModal
        run={cancelling}
        onClose={() => {
          setCancelling(null);
        }}
      />
    </>
  );
  const goalsFailed = goalLists.find((q) => q.isError)?.error;
  const anyGoals = goalLists.some((q) => (q.data?.goals.length ?? 0) > 0);
  if (
    rows.length === 0 &&
    livePasses.length === 0 &&
    decisions.rows.length === 0 &&
    !anyGoals &&
    goalsFailed == null
  ) {
    return (
      <>
        <EmptyState
          icon={IconBuildingFactory2}
          title="Nothing is running"
          action={{ label: 'New Session', icon: IconPlus, onClick: newSession }}
        >
          Start a ready task from the Board, or plan new work in a session.
        </EmptyState>
        {taskOverlays}
      </>
    );
  }

  const of = (group: LiveGroup): RunWithSteps[] =>
    rows.filter((r) => r.group === group).map((r) => r.run);
  const waiting = of(LiveGroup.Waiting);
  const openCards = inbox.filter((card) => card.state === InboxState.Open);
  const asksIn = (id: ProjectId): number =>
    decisions.rows.filter(
      (row) => row.kind === OpenRowKind.Inbox && row.row.items[0].projectId === id,
    ).length;
  // The card the run waits on names it: its next action's, else the first open card that targets it.
  const cardFor = (ws: WorkstreamSummaryDto) => {
    const action = ws.nextAction;
    const named =
      action.kind === 'answer' || action.kind === 'base_red'
        ? openCards.find((card) => card.id === action.inboxId)
        : undefined;
    return named ?? openCards.find((card) => card.targets.some((t) => t.workstreamId === ws.id));
  };

  return (
    <Container size={ContentWidth.Page} w="100%">
      <Stack gap={32}>
        <GlanceTiles
          figures={{
            // Across every project it is the Inbox's badge itself.
            needsYou: filter === null ? badge : decisions.rows.length,
            stopped: of(LiveGroup.Stopped).length,
            // Across every project the figure is the Mac's lanes in use, out of its cap; for one project, its runs.
            running:
              filter === null && admission !== undefined
                ? admission.lanesRunning
                : of(LiveGroup.Running).length + busyPasses.length,
            laneCap: filter === null ? (admission?.machineLaneCap ?? null) : null,
            queued: waiting.filter((ws) => ws.state === WorkstreamState.Queued).length,
            inReview: of(LiveGroup.InReview).length,
            merged: of(LiveGroup.Done).length,
          }}
        />
        <NeedsYouPanel
          rows={decisions.rows}
          now={now}
          onOpen={openDecision}
          onOpenInbox={openInbox}
        />
        <WaitingOnOthersPanel
          waiting={waiting.filter(waitsOnSomeoneElse).map((run) => ({ run, card: cardFor(run) }))}
          now={now}
          nameOf={nameOf}
          onOpen={open}
        />
        {goalsFailed == null ? null : (
          <Alert color="red" title="Couldn't load the goals">
            {goalsFailed.message}
          </Alert>
        )}
        <ProjectList
          // Which projects start open is decided again when the filter changes.
          key={filter ?? 'all'}
          entries={shown.map((project, i) => ({
            project,
            rows: rows.filter((r) => r.run.projectId === project.id),
            passes: busyPasses.filter((p) => p.projectId === project.id),
            passesWaiting: waitingPasses.filter((p) => p.projectId === project.id).length,
            asks: asksIn(project.id),
            goals: goalLists[i]?.data,
          }))}
          goalOf={new Map([...tasks.values()].map((t) => [t.id, t.goalId ?? null]))}
          now={now}
          canRetry={canRetry}
          canClose={canClose}
          onOpen={open}
          onOpenPass={openPass}
        />
      </Stack>
      {taskOverlays}
    </Container>
  );
}
