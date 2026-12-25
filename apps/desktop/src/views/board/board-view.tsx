import {
  LIST_SETTLED_WINDOW,
  BatchState,
  BoardStatus,
  Delivery,
  TaskStatus,
  WorkstreamState,
  type BatchDto,
  type BatchId,
  type GoalId,
  type ListReach,
  type ProjectId,
  type ProjectViewDto,
  type TaskDto,
  type TaskId,
  type WorkstreamSummaryDto,
  type WorkstreamId,
} from '@10db/contracts';
import { Alert, Button, Group, Menu, Select, Stack, Text } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { IconColumns, IconPlayerPlay, IconPlus } from '@tabler/icons-react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useDeferredValue, useEffect, useState } from 'react';
import { useEvalMarkers } from '../../daemon/evals-queries';
import { useGoals } from '../../daemon/goal-queries';
import {
  useAbandonBatch,
  useBatches,
  useBoardColumns,
  useCloseTask,
  useNamedReach,
  useReopenTask,
  useRetryWorkstream,
  useTasks,
  useWorkstreams,
} from '../../daemon/queries';
import { useRunSteps, withSteps } from '../../daemon/run-steps';
import { CreateButton } from '../../shell/create-button';
import { PageIntro } from '../../shell/page-intro';
import { ScopeBadge } from '../../shell/scope-badge';
import { TitleRow } from '../../shell/title-row';
import { FormModal } from '../../shell/form-modal';
import { useSelectedProject } from '../../shell/selected-project';
import { MissingRepoNotice } from '../data-transfer/missing-repo-notice';
import { SplitButton } from '../../shell/split-button';
import { SettingsSectionKey } from '../settings/sections';
import { abandonNote } from './batch/abandon-note';
import { BatchSheet } from './batch/batch-sheet';
import { closeNote, finishNote } from './batch/close-note';
import { batchTaskCount } from './batch/batch-task-count';
import { BoardColumn } from './board-column';
import { BoardScroll, COLUMNS_MIN_HEIGHT } from './board-scroll';
import { BoardSkeleton } from './board-skeleton';
import { columnHint } from './column-hints';
import { isCollapsible, isRail, useColumnFolds } from './column-rail';
import { shownStatus } from './column-of';
import { goalRuns } from './goal-runs';
import { BoardSearchField } from './board-search-field';
import { taskMatchesSearch } from './board-search';
import { GoalLine, readyCountOf } from './goal-line';
import { notifications } from '@mantine/notifications';
import { AttachTarget } from '../../attach';
import { BoardDnd } from './board-dnd';
import { useAttachWithNotice } from './task-attach';
import { BOARD_PAGE, boardLayout, columnKeyId, type LayoutColumn } from './board-layout';
import { LoadMoreRow } from './load-more-row';
import { menuMoves, resolveDrop, startedDependents, type DropTarget } from './drop-rules';
import { landingLine } from './landing-draft';
import { NewTaskForm } from './new-task-form';
import { ImportFromLinearItem } from './linear-import/import-linear-entry';
import { ImportLinearModal } from './linear-import/import-linear-modal';
import { InboxLink } from './inbox-link';
import { withFixTaskTitles } from './ci-line';
import { parkedDependencyOf } from './parked-dependency';
import { placementLabel, placementOpen } from './placement';
import { queuePlaces } from './queue-place';
import { canRunNext } from './run-next';
import { cardName, cardSummary, TaskCard } from './task-card';
import {
  canCloseRun,
  canRetryRun,
  pullRequestClosed,
  pullRequestState,
  shippedAnywayAndClosed,
} from './task-state';
import { canStart, TaskCardMenu } from './task-card-menu';
import { canCancelRun } from './task-cancel';
import { heldOnCard, holdOption, isHeld } from './task-hold';
import { isSpent } from './task-spent';
import { CancelRunModal } from './cancel-run-modal';
import { ReleaseDependentsModal, waitingOn, type WaitingTask } from './release-dependents-modal';
import { useUnsavedGuard } from '../../shell/unsaved-guard';
import { ProjectTaskDrawer } from './project-task-drawer';
import { useBoardActions } from './use-board-actions';
import { useLinkedTask } from './use-linked-task';
import { boardRun } from './pass-page';

const NEW_TASK_FORM_ID = 'new-task-form';

/** The goal filter's option for no filter; a goal's ID never has this form. */
const ALL_GOALS = 'all';
/** No goal is named above its cards while the Goal filter selects one: every run would repeat it. */
const NO_GOAL_TITLES: ReadonlyMap<GoalId, string> = new Map();

/** A finished workstream isn't repeated on its card; the task's column already says so. */
const SHOWN_STATES: readonly WorkstreamState[] = Object.values(WorkstreamState).filter(
  (s) => s !== WorkstreamState.Done && s !== WorkstreamState.Cancelled,
);

/** Finished work still shows its card line while its batch is being shipped or was not shipped. */
const UNSHIPPED_BATCH_STATES: readonly BatchState[] = [BatchState.Shipping, BatchState.Failed];

/** The workstream a card says something about: a live or failed one, or finished work that is not shipped. */
function cardWorkstream(
  task: TaskDto,
  ws: WorkstreamSummaryDto | undefined,
  batch: BatchDto | undefined,
  batches: readonly BatchDto[],
): WorkstreamSummaryDto | undefined {
  if (!ws) return undefined;
  if (SHOWN_STATES.includes(ws.state)) return ws;
  // A reopened task is open again; its finished run and that run's pull request are history.
  if (ws.state !== WorkstreamState.Done || task.status !== TaskStatus.Done || !batch)
    return undefined;
  // Finished work shows its pull request's checks until the pull request merges.
  return UNSHIPPED_BATCH_STATES.includes(batch.state) || pullRequestState(batch, batches) !== null
    ? ws
    : undefined;
}

/**
 * Whether the task's pull request closed without merging and the task waits on the builder: it is
 * finished, or its failed run was shipped anyway. A reopened task is open with a finished run.
 */
function closedPullRequestAwaits(
  task: TaskDto,
  ws: WorkstreamSummaryDto | undefined,
  batch: BatchDto | undefined,
): boolean {
  if (!pullRequestClosed(batch)) return false;
  return task.status === TaskStatus.Done || ws?.state === WorkstreamState.Failed;
}

const isDone = (column: LayoutColumn) =>
  column.key.kind === 'system' && column.key.status === BoardStatus.Done;

const isHuman = (column: LayoutColumn) => column.key.kind === 'human';

const isReady = (column: LayoutColumn) =>
  column.key.kind === 'system' && column.key.status === BoardStatus.Ready;

interface BoardColumnsProps {
  readonly projectId: ProjectId;
  readonly layout: readonly LayoutColumn[];
  readonly workstreamById: ReadonlyMap<WorkstreamId, WorkstreamSummaryDto>;
  readonly batchById: ReadonlyMap<BatchId, BatchDto>;
  /** Every workstream, for the drawer's batch actions. */
  readonly workstreams: readonly WorkstreamSummaryDto[];
  readonly project: ProjectViewDto;
  readonly peers: ReadonlyMap<
    TaskId,
    Pick<TaskDto, 'id' | 'title' | 'status' | 'boardStatus' | 'boardColumnId' | 'dependsOn'>
  >;
  /** For each task, a dependent that has started and waits on it; such a task can't be parked. */
  readonly started: ReadonlyMap<TaskId, string>;
  /** Opens the New Task form from the foot of Ready. */
  readonly onAddTask: () => void;
  /** The task a `?task=` link names: its drawer is open until the builder opens or closes another. */
  readonly linkedId: TaskId | null;
  /** Every task of the project the drawer can open, whatever the search or Goal filter hides from the columns. */
  readonly openable: readonly TaskDto[];
  /** Each goal's title, for the label above its neighbouring cards. */
  readonly goalTitles: ReadonlyMap<GoalId, string>;
  /** A search narrows the cards, so a folded column that holds a match opens. */
  readonly searching: boolean;
  /** Whether the project has finished tasks older than the ones the lists hold. */
  readonly olderDone: boolean;
  /** Asks for the project's whole history, which the Done column then shows. */
  readonly onShowAllDone: () => void;
}

/** The columns and their cards, with drag and drop; split out so the actions hook gets a project. */
function BoardColumns({
  projectId,
  layout,
  workstreamById,
  batchById,
  workstreams,
  project,
  peers,
  started,
  onAddTask,
  linkedId,
  openable,
  goalTitles,
  searching,
  olderDone,
  onShowAllDone,
}: BoardColumnsProps) {
  const actions = useBoardActions(projectId);
  const evalMarkers = useEvalMarkers(projectId);
  const retry = useRetryWorkstream();
  const abandon = useAbandonBatch();
  const closeTask = useCloseTask();
  const reopenTask = useReopenTask();
  const navigate = useNavigate();
  const guard = useUnsavedGuard();
  const attachWithNotice = useAttachWithNotice();
  // The run the builder is being asked to confirm cancelling, from a card's menu or the drawer.
  const [cancelling, setCancelling] = useState<WorkstreamSummaryDto | null>(null);
  // The task being closed while open tasks wait on it, and those tasks, until the builder decides.
  const [releasing, setReleasing] = useState<{
    readonly taskId: TaskId;
    readonly waiting: readonly WaitingTask[];
  } | null>(null);
  // What checks a step, as the daemon picks it: the changed-packages check where the project has one.
  const stepCheck =
    project.gateCommand === null ? null : (project.changedCheckCommand ?? project.gateCommand);
  const { turned, toggle: toggleFold } = useColumnFolds(projectId);
  const names = new Map(openable.map((t) => [t.id, cardName(t)] as const));
  // The task whose details are open, by ID, so the drawer follows the task as the board refetches.
  // The link opens its task's drawer without a state change, so it works once the board has moved to
  // the task's project; `choice` takes over as soon as the builder opens or closes a drawer.
  const [choice, setChoice] = useState<{ readonly id: TaskId | null } | null>(null);
  // A new link (a created task, a Recent Decisions row) takes over from the builder's earlier choice.
  const [choiceFor, setChoiceFor] = useState(linkedId);
  if (choiceFor !== linkedId) {
    setChoiceFor(linkedId);
    setChoice(null);
  }
  const openId = choice ? choice.id : linkedId;
  const { goal: linkedGoalId } = useSearch({ from: '/board' });
  // How many cards each column draws; a column grows by a page as its foot scrolls into view.
  const [drawn, setDrawn] = useState<Readonly<Record<string, number>>>({});
  const drawnOf = (column: LayoutColumn): number => {
    const page = drawn[columnKeyId(column.key)] ?? BOARD_PAGE;
    // The open task's card is always drawn, so its column shows it.
    const open = column.tasks.findIndex((t) => t.id === openId);
    return Math.max(page, open + 1);
  };
  /** Draws at least `count` cards of the column with this key; a column never shrinks under the builder. */
  const drawAtLeast = (key: LayoutColumn['key'], count: number) => {
    const id = columnKeyId(key);
    setDrawn((was) => ({ ...was, [id]: Math.max(was[id] ?? BOARD_PAGE, count) }));
  };
  const drawMore = (column: LayoutColumn) => {
    drawAtLeast(column.key, drawnOf(column) + BOARD_PAGE);
  };
  const setOpenId = (id: TaskId | null) => {
    // The card a closing drawer showed stays drawn, so its column does not shrink under the builder.
    for (const column of layout) {
      const at = column.tasks.findIndex((t) => t.id === openId);
      if (at >= 0) drawAtLeast(column.key, at + 1);
    }
    setChoice({ id });
    // A drawer the link opened keeps the link in step, so a reload does not reopen a task the builder closed.
    if (linkedId !== null)
      void navigate({
        to: '/board',
        search: {
          ...(id === null ? {} : { task: id }),
          ...(linkedGoalId === undefined ? {} : { goal: linkedGoalId }),
        },
        replace: true,
        // The drawer asked before it closed; its edits are reported until it unmounts, so the router must
        // not ask a second time.
        ignoreBlocker: true,
      });
  };
  const batchOf = (ws: WorkstreamSummaryDto | undefined) =>
    ws?.batchId ? batchById.get(ws.batchId) : undefined;
  const runOf = (task: TaskDto) => {
    const ws = task.workstreamId ? workstreamById.get(task.workstreamId) : undefined;
    return boardRun(task, ws, batchOf(ws));
  };
  // Looked up among every task, so a search or Goal filter never unmounts a drawer mid-edit.
  const openTask = openable.find((t) => t.id === openId);
  // A CI fix batch finds the root that holds the pull request's required checks among all of them.
  // The CI line names a fix by its task's title (CI-decides spec §5), so a fix batch carries that.
  const allBatches = withFixTaskTitles([...batchById.values()], workstreams);
  // The steps a card's lines are said from are in the run, which the run list leaves out: read for the cards
  // that say something about their run.
  const cardRuns = layout
    .flatMap((c) => c.tasks)
    .flatMap((task) => {
      const { workstream: ws, batch } = runOf(task);
      const run = cardWorkstream(task, ws, batch, allBatches);
      return run === undefined ? [] : [run];
    });
  const runSteps = useRunSteps(cardRuns);
  const cardRunOf = (task: TaskDto) => {
    const { workstream: ws, batch } = runOf(task);
    const run = cardWorkstream(task, ws, batch, allBatches);
    return run === undefined ? undefined : withSteps(run, runSteps);
  };
  // Local delivery has no pull request to place.
  const pullRequests = project.delivery === Delivery.PullRequest;
  const landingOf = (task: TaskDto, batch: BatchDto | undefined): string | undefined =>
    pullRequests ? landingLine(task, batch, project.baseBranch) : undefined;
  const allTasks = new Map(layout.flatMap((c) => c.tasks).map((t) => [t.id, t] as const));
  const places = queuePlaces(workstreams, batchById);
  // What the card says about a Start: asked and on its way, or refused and why.
  const noteOf = (task: TaskDto) => {
    const { workstream: ws, batch } = runOf(task);
    return actions.note(
      task,
      canStart(task, ws?.state, shippedAnywayAndClosed(ws, batch), heldOnCard(ws)),
    );
  };
  const drop = (taskId: TaskId, target: DropTarget) => {
    // A card moved past the drawn ones is drawn where it lands, rather than vanishing below them.
    drawAtLeast(target.key, target.index + 1);
    actions.apply(resolveDrop(layout, taskId, target, started), allTasks.get(taskId));
  };
  const accepts = (taskId: TaskId, target: DropTarget) => {
    const kind = resolveDrop(layout, taskId, target, started).kind;
    return kind === 'move' || kind === 'start';
  };
  return (
    <Stack flex="1 1 0px" mih={COLUMNS_MIN_HEIGHT} data-testid="board-columns">
      {actions.notice ? (
        <Alert color="yellow" withCloseButton onClose={actions.dismiss}>
          {actions.notice}
        </Alert>
      ) : null}
      {actions.failure ? (
        <Alert color="red" title={actions.failure.title}>
          {actions.failure.error.message}
        </Alert>
      ) : null}
      {retry.error ? (
        <Alert color="red" title="Couldn't retry the task">
          {retry.error.message}
        </Alert>
      ) : null}
      {abandon.error ? (
        <Alert color="red" title="Couldn't abandon the batch">
          {abandon.error.message}
        </Alert>
      ) : null}
      {closeTask.error ? (
        <Alert color="red" title="Couldn't close the task">
          {closeTask.error.message}
        </Alert>
      ) : null}
      {reopenTask.error ? (
        <Alert color="red" title="Couldn't reopen the task">
          {reopenTask.error.message}
        </Alert>
      ) : null}
      {/* Files dropped on a card attach to its task; an open drawer takes the whole window instead. */}
      <AttachTarget
        boxless
        disabled={openTask !== undefined}
        inputLabel="Choose files for a card"
        onFiles={(files, over) => {
          const task = [...allTasks.values()].find((t) => t.id === over);
          if (task === undefined) {
            notifications.show({
              color: 'gray',
              message: 'Drop files on a card to attach them to its task.',
            });
            return;
          }
          void attachWithNotice(task, files);
        }}
      >
        <BoardScroll open={openTask?.id ?? null}>
          <BoardDnd
            layout={layout}
            shown={(column) => column.tasks.slice(0, drawnOf(column))}
            onDrop={drop}
            accepts={accepts}
            onOpen={(task) => {
              if (task.id !== openId)
                guard.attempt(() => {
                  setOpenId(task.id);
                });
            }}
            renderColumn={(column, cards, listRef, targeted) => (
              <BoardColumn
                listRef={listRef}
                targeted={targeted}
                label={column.label}
                count={column.tasks.length}
                hint={columnHint(column)}
                rail={isRail(column, turned, searching)}
                rows={isHuman(column)}
                {...(isCollapsible(column.key) && !searching
                  ? {
                      onToggle: () => {
                        toggleFold(column.key);
                      },
                    }
                  : {})}
                footer={
                  isDone(column) && olderDone && drawnOf(column) >= column.tasks.length ? (
                    // Done holds the newest finished tasks only; the rest of the history is asked for.
                    <Button variant="subtle" size="xs" onClick={onShowAllDone}>
                      Show Older
                    </Button>
                  ) : isReady(column) ? (
                    // Hovered, it takes a card's tone, the column's own step up.
                    <CreateButton
                      label="Add Task"
                      onClick={onAddTask}
                      hoverTone="var(--tendb-color-card)"
                    />
                  ) : null
                }
              >
                {cards}
                {drawnOf(column) < column.tasks.length ? (
                  <LoadMoreRow
                    page={drawnOf(column)}
                    label="Show More"
                    onMore={() => {
                      drawMore(column);
                    }}
                  />
                ) : null}
              </BoardColumn>
            )}
            rows={isHuman}
            runs={(cards) => goalRuns(cards, goalTitles)}
            renderCard={(task, row) => {
              const { workstream: ws, batch } = runOf(task);
              return (
                <TaskCard
                  task={task}
                  workstream={cardRunOf(task)}
                  batch={batch}
                  batches={allBatches}
                  gateCommand={stepCheck}
                  startNote={noteOf(task)}
                  place={ws ? places.get(ws.id) : undefined}
                  names={names}
                  evalMarkers={evalMarkers.data?.tasks[task.id]}
                  autoStart={project.autoStart}
                  selected={task.id === openId}
                  row={row}
                />
              );
            }}
            renderLink={(task) => (noteOf(task)?.inbox ? <InboxLink /> : null)}
            summary={(task) => {
              const { workstream: ws, batch } = runOf(task);
              return cardSummary(
                task,
                project.areas,
                cardRunOf(task),
                batch,
                stepCheck,
                landingOf(task, batch) ?? null,
                noteOf(task),
                ws ? places.get(ws.id) : undefined,
                allBatches,
                placementOpen(task, ws?.state) ? placementLabel(task.workspaceMode) : null,
                batch ? batchTaskCount(batch, workstreams) : 1,
                project.autoStart,
              );
            }}
            renderMenu={(task) => {
              const { workstream: ws, batch, closeFinishes } = runOf(task);
              const passPage = batch?.passId != null;
              // A pass's batch ships with its pass and is abandoned with it, never on its own.
              const canAbandon =
                batch !== undefined &&
                batch.passId == null &&
                (batch.state === BatchState.Open || batch.state === BatchState.Failed);
              return (
                <TaskCardMenu
                  task={task}
                  batch={batch}
                  latest={ws?.state}
                  onItsCard={heldOnCard(ws)}
                  shippedAnywayClosed={shippedAnywayAndClosed(ws, batch)}
                  // A pass's page is held and stopped from the Workbench (Take Out), never from here.
                  hold={passPage ? null : holdOption(task, ws)}
                  onHold={() => {
                    actions.hold(task.id);
                  }}
                  {...(isHeld(ws) || isSpent(task, ws)
                    ? {
                        onRemove: () => {
                          actions.remove(task.id);
                        },
                      }
                    : {})}
                  {...(canRunNext(task, ws?.state, batch)
                    ? {
                        onRunNext: () => {
                          retry.reset();
                          abandon.reset();
                          closeTask.reset();
                          reopenTask.reset();
                          actions.runNext(task);
                        },
                      }
                    : {})}
                  {...(ws && !passPage && canCancelRun(task, ws)
                    ? {
                        onCancelRun: () => {
                          setCancelling(ws);
                        },
                      }
                    : {})}
                  {...(ws && canRetryRun(task, ws, batch)
                    ? {
                        onRetry: () => {
                          abandon.reset();
                          closeTask.reset();
                          retry.mutate({ id: ws.id });
                        },
                      }
                    : {})}
                  {...(closeFinishes ||
                  (ws && (canCloseRun(ws, batch) || closedPullRequestAwaits(task, ws, batch)))
                    ? {
                        onCloseTask: () => {
                          retry.reset();
                          abandon.reset();
                          reopenTask.reset();
                          // A Close that finishes the task holds nothing up, so no link is released.
                          const waiting = closeFinishes ? [] : waitingOn(peers.values(), task.id);
                          if (waiting.length > 0) setReleasing({ taskId: task.id, waiting });
                          else closeTask.mutate(task.id);
                        },
                        closeLine: closeFinishes ? finishNote(task) : closeNote(batch),
                      }
                    : {})}
                  {...(task.status === TaskStatus.Done && pullRequestClosed(batch)
                    ? {
                        onReopenTask: () => {
                          retry.reset();
                          abandon.reset();
                          closeTask.reset();
                          reopenTask.mutate(task.id);
                        },
                      }
                    : {})}
                  {...(batch && canAbandon
                    ? {
                        onAbandon: () => {
                          retry.reset();
                          closeTask.reset();
                          abandon.mutate(batch.id);
                        },
                        abandonRefusal: abandonNote(batch, workstreams).refusal,
                      }
                    : {})}
                  starting={noteOf(task)?.kind === 'starting'}
                  parkedDependency={parkedDependencyOf(task, peers)}
                  moves={menuMoves(layout, task.id, started)}
                  onMove={(target) => {
                    drop(task.id, target);
                  }}
                  onStart={() => {
                    actions.apply({ kind: 'start', taskId: task.id }, task);
                  }}
                />
              );
            }}
          />
        </BoardScroll>
      </AttachTarget>
      {openTask ? (
        <ProjectTaskDrawer
          key={openTask.id}
          project={project}
          taskId={openTask.id}
          onStart={() => {
            actions.apply({ kind: 'start', taskId: openTask.id }, openTask);
          }}
          startNote={noteOf(openTask)}
          onCancelRun={setCancelling}
          onOpenWorkbench={() => {
            void navigate({ to: '/workbench' });
          }}
          onClose={() => {
            setOpenId(null);
          }}
        />
      ) : null}
      <ReleaseDependentsModal
        verb="Close"
        waiting={releasing?.waiting ?? null}
        pending={closeTask.isPending}
        onClose={() => {
          setReleasing(null);
        }}
        onConfirm={() => {
          if (!releasing) return;
          closeTask.mutate(
            { taskId: releasing.taskId, releaseDependents: true },
            {
              onSettled: () => {
                setReleasing(null);
              },
            },
          );
        }}
      />
      <CancelRunModal
        run={cancelling}
        onClose={() => {
          setCancelling(null);
        }}
      />
    </Stack>
  );
}

export function BoardView() {
  const { projects, project, select } = useSelectedProject();
  const navigate = useNavigate();
  const { task, goal: linkedGoalId, newTask } = useSearch({ from: '/board' });
  // The project whose whole history the Done column was asked for; the list holds the newest finished
  // tasks until then, and a task a link names, however old.
  const [historyOf, setHistoryOf] = useState<ProjectId | null>(null);
  const showAllDone = historyOf !== null && historyOf === project?.id;
  const linkedReach = useNamedReach(project?.id ?? null, task === undefined ? [] : [task]);
  const goals = useGoals(project?.id ?? null);
  // The goal the filter shows, by ID so it follows the refetched list. A link's `goal` starts the
  // filter (a Factory row opens the task among its goal's tasks); the Select clears or changes it
  // as usual, and a new link replaces it.
  const [filterGoalId, setFilterGoalId] = useState<GoalId | null>(linkedGoalId ?? null);
  const [filterLinkedFor, setFilterLinkedFor] = useState(linkedGoalId);
  if (filterLinkedFor !== linkedGoalId) {
    setFilterLinkedFor(linkedGoalId);
    setFilterGoalId(linkedGoalId ?? null);
  }
  const goalList = goals.data?.goals ?? [];
  // A filter on a goal that is gone (another project's, or deleted) shows everything.
  const filterGoal = goalList.find((g) => g.goal.id === filterGoalId);
  // A chosen goal's finished tasks are all asked for, however old.
  const reach: ListReach | undefined = showAllDone
    ? { history: true }
    : filterGoal
      ? { ...linkedReach, goalId: filterGoal.goal.id }
      : linkedReach;
  const tasks = useTasks(project?.id ?? null, reach);
  const columns = useBoardColumns(project?.id ?? null);
  const workstreams = useWorkstreams({ active: false }, reach);
  const batches = useBatches(project?.id ?? null, reach);
  const linked = useLinkedTask(task, projects.data ?? [], project?.id ?? null, select);
  const [taskOpen, taskModal] = useDisclosure(false);
  const [linearOpen, linearModal] = useDisclosure(false);
  // The title a link asked New Task to open with; the link is dropped once it has been read.
  const [taskTitle, setTaskTitle] = useState<string | null>(null);
  const [titleLinkedFor, setTitleLinkedFor] = useState<string | undefined>(undefined);
  if (titleLinkedFor !== newTask) {
    setTitleLinkedFor(newTask);
    if (newTask !== undefined) {
      setTaskTitle(newTask);
      taskModal.open();
    }
  }
  useEffect(() => {
    if (newTask === undefined) return;
    void navigate({
      to: '/board',
      search: {
        ...(task === undefined ? {} : { task }),
        ...(linkedGoalId === undefined ? {} : { goal: linkedGoalId }),
      },
      replace: true,
    });
  }, [newTask, task, linkedGoalId, navigate]);
  const [taskStatus, setTaskStatus] = useState<{ pending: boolean; error: string | null }>({
    pending: false,
    error: null,
  });
  const [sheetOpen, sheet] = useDisclosure(false);
  const [search, setSearch] = useState('');
  const [searchProject, setSearchProject] = useState(project?.id);
  if (searchProject !== project?.id) {
    setSearchProject(project?.id);
    setSearch('');
  }
  const closeNewTask = (): void => {
    taskModal.close();
    setTaskTitle(null);
  };
  // The goal whose ready tasks the batch sheet is proposing.
  const [sheetGoalId, setSheetGoalId] = useState<GoalId | null>(null);

  const taskList = tasks.data ?? [];
  const sheetGoal = goalList.find((g) => g.goal.id === sheetGoalId);
  const goalTitles = new Map(goalList.map((g) => [g.goal.id, g.goal.title] as const));
  // Without the columns a parked card has nowhere to go, so it is left out rather than shown in a derived column.
  const shownTasks = columns.data ? taskList : taskList.filter((t) => t.boardColumnId === null);
  const goalTasks = filterGoal
    ? shownTasks.filter((t) => t.goalId === filterGoal.goal.id)
    : shownTasks;
  const visibleTasks = goalTasks.filter((t) => taskMatchesSearch(t, search));
  // Mounting every card is the slow part of opening the Board, and a navigation commits synchronously, so the
  // cards would hold the first paint. Deferred, the shell (title, header, skeleton) paints first and the cards
  // fill in on the next render, which React can yield out of.
  const columnsReady = tasks.isSuccess && (columns.data !== undefined || columns.isError);
  const columnsShown = useDeferredValue(columnsReady, false);
  const workstreamById = new Map((workstreams.data ?? []).map((ws) => [ws.id, ws]));
  const statusOf = (t: TaskDto) =>
    shownStatus(t, t.workstreamId === null ? undefined : workstreamById.get(t.workstreamId));
  const layout = boardLayout(columns.data ?? [], visibleTasks, statusOf);
  // Counted over every finished task, so a search that narrows Done never hides the way to older ones. A chosen
  // goal's are all here already.
  const olderDone =
    !showAllDone &&
    !filterGoal &&
    (boardLayout(columns.data ?? [], shownTasks, statusOf).find(isDone)?.tasks.length ?? 0) >=
      LIST_SETTLED_WINDOW;
  const searchMatchesNothing = search.trim() !== '' && columnsReady && visibleTasks.length === 0;
  const batchList = batches.data ?? [];
  const batchById = new Map(batchList.map((b) => [b.id, b]));
  const peers = new Map(taskList.map((t) => [t.id, t]));
  const started = startedDependents(taskList, workstreamById);
  // The header's Start Ready Tasks proposes from every ready task, so its count ignores the goal filter.
  const readyCount = boardLayout(columns.data ?? [], shownTasks).find(isReady)?.tasks.length ?? 0;

  return (
    <Stack flex="1 1 0px">
      <TitleRow
        title="Board"
        {...(project ? { meta: <ScopeBadge name={project.name} projectId={project.id} /> } : {})}
      />
      {project ? (
        <PageIntro
          toolbar={
            <>
              {filterGoal ? (
                <GoalLine
                  summary={filterGoal}
                  ready={readyCountOf(filterGoal.goal.id, taskList)}
                  onStartReady={() => {
                    setSheetGoalId(filterGoal.goal.id);
                  }}
                  onOpenGoal={() => {
                    void navigate({ to: '/goals', search: { goal: filterGoal.goal.id } });
                  }}
                />
              ) : (
                <span />
              )}
              <Group gap="xs" wrap="nowrap">
                <BoardSearchField value={search} onChange={setSearch} />
                {goalList.length === 0 ? null : (
                  <Select
                    aria-label="Goal"
                    // 220 px where there is room, narrower in a narrow window so it never pushes the split button out.
                    w="clamp(96px, 20vw, 220px)"
                    allowDeselect={false}
                    data={[
                      { value: ALL_GOALS, label: 'All Goals' },
                      ...goalList.map((g) => ({ value: g.goal.id, label: g.goal.title })),
                    ]}
                    value={filterGoal?.goal.id ?? ALL_GOALS}
                    onChange={(id) => {
                      setFilterGoalId(goalList.find((g) => g.goal.id === id)?.goal.id ?? null);
                    }}
                  />
                )}
                <SplitButton
                  leftSection={<IconPlus size={16} stroke={1.5} />}
                  onClick={taskModal.open}
                  menuLabel="More board actions"
                  menu={
                    <>
                      <Menu.Item
                        leftSection={<IconPlayerPlay size={16} stroke={1.5} />}
                        disabled={readyCount === 0}
                        onClick={sheet.open}
                      >
                        {/* The count shares the label's baseline; as a right section it centers on a different box. */}
                        <Group justify="space-between" align="baseline" wrap="nowrap" gap="md">
                          <span>Start Ready Tasks</span>
                          <Text span size="xs" c="dimmed">
                            {readyCount === 0 ? 'Nothing in Ready' : `${String(readyCount)} ready`}
                          </Text>
                        </Group>
                      </Menu.Item>
                      <ImportFromLinearItem project={project} onOpenList={linearModal.open} />
                      <Menu.Item
                        leftSection={<IconColumns size={16} stroke={1.5} />}
                        onClick={() => {
                          void navigate({
                            to: '/settings/$section',
                            params: { section: SettingsSectionKey.BoardColumns },
                          });
                        }}
                      >
                        Add Column
                      </Menu.Item>
                    </>
                  }
                >
                  New Task
                </SplitButton>
              </Group>
            </>
          }
        />
      ) : null}

      {project ? <MissingRepoNotice key={`repo:${project.id}`} projectId={project.id} /> : null}
      {projects.isError ? (
        <Alert color="red" title="Couldn't load the projects">
          {projects.error.message}
        </Alert>
      ) : null}
      {tasks.isError ? (
        <Alert color="red" title="Couldn't load the tasks">
          {tasks.error.message}
        </Alert>
      ) : null}
      {columns.isError ? (
        <Alert color="red" title="Couldn't load the board columns">
          <Stack gap={4}>
            <Text size="sm">{columns.error.message}</Text>
            {columns.data ? null : (
              <Text size="sm">Parked tasks are hidden until the columns load.</Text>
            )}
          </Stack>
        </Alert>
      ) : null}
      {workstreams.isError ? (
        <Alert color="red" title="Couldn't load the workstreams">
          {workstreams.error.message}
        </Alert>
      ) : null}
      {batches.isError ? (
        <Alert color="red" title="Couldn't load the batches">
          {batches.error.message}
        </Alert>
      ) : null}
      {linked.missing ? (
        <Alert color="yellow" title="That task no longer exists">
          The link points to a task that has been removed, so there is nothing to open.
        </Alert>
      ) : null}
      {linked.error ? (
        <Alert color="red" title="Couldn't find the task's project">
          {linked.error.message}
        </Alert>
      ) : null}
      {projects.isPending ||
      (project && (tasks.isPending || columns.isPending)) ||
      (columnsReady && !columnsShown) ? (
        <BoardSkeleton projectId={project?.id ?? null} layout={layout} />
      ) : null}
      {searchMatchesNothing ? (
        <Group gap="xs">
          <Text size="sm" c="dimmed" role="status">
            No tasks match "{search.trim()}".
          </Text>
          {olderDone && project ? (
            <Button
              variant="subtle"
              size="compact-sm"
              onClick={() => {
                setHistoryOf(project.id);
              }}
            >
              Show Older
            </Button>
          ) : null}
        </Group>
      ) : null}
      {project && columnsReady && columnsShown ? (
        <BoardColumns
          key={project.id}
          projectId={project.id}
          project={project}
          layout={layout}
          workstreamById={workstreamById}
          batchById={batchById}
          workstreams={workstreams.data ?? []}
          peers={peers}
          started={started}
          onAddTask={taskModal.open}
          linkedId={task ?? null}
          openable={shownTasks}
          goalTitles={filterGoal ? NO_GOAL_TITLES : goalTitles}
          searching={search.trim() !== ''}
          // Beside "No tasks match" when nothing does, so never in the Done column as well.
          olderDone={olderDone && !searchMatchesNothing}
          onShowAllDone={() => {
            setHistoryOf(project.id);
          }}
        />
      ) : null}

      {project ? (
        // A key of its own: BoardColumns, a sibling, is keyed by the same project ID.
        <BatchSheet
          key={`batch-${project.id}`}
          project={project}
          opened={sheetOpen}
          onClose={sheet.close}
        />
      ) : null}
      {project && sheetGoal ? (
        <BatchSheet
          key={sheetGoal.goal.id}
          project={project}
          opened
          goal={{ id: sheetGoal.goal.id, title: sheetGoal.goal.title }}
          onClose={() => {
            setSheetGoalId(null);
          }}
        />
      ) : null}
      {project && linearOpen ? (
        <ImportLinearModal
          key={`linear-import-${project.id}`}
          project={project}
          opened
          onClose={linearModal.close}
          onOpenTask={(id) => {
            void navigate({ to: '/board', search: { task: id } });
          }}
        />
      ) : null}
      {project ? (
        <FormModal
          opened={taskOpen}
          onClose={closeNewTask}
          title="New Task"
          error={taskStatus.error}
          actions={
            <>
              <Button variant="default" onClick={closeNewTask}>
                Cancel
              </Button>
              <Button type="submit" form={NEW_TASK_FORM_ID} loading={taskStatus.pending}>
                Create Task
              </Button>
            </>
          }
        >
          <NewTaskForm
            key={`${project.id}:${taskTitle ?? ''}`}
            formId={NEW_TASK_FORM_ID}
            {...(taskTitle === null ? {} : { initial: { title: taskTitle } })}
            onStatus={setTaskStatus}
            project={project}
            tasks={taskList}
            onCreated={(created) => {
              closeNewTask();
              // The new card lands at the foot of its column, so the drawer is how the builder finds it.
              void navigate({
                to: '/board',
                search: {
                  task: created.id,
                  ...(linkedGoalId === undefined ? {} : { goal: linkedGoalId }),
                },
                replace: true,
              });
            }}
          />
        </FormModal>
      ) : null}
    </Stack>
  );
}
