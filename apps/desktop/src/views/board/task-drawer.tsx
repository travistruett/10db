import {
  BoardStatus,
  SYSTEM_COLUMN_LABEL,
  TaskStatus,
  isTerminal,
  type AccountId,
  type AreaDef,
  type BatchDto,
  type EvalMarkerDto,
  type TaskDto,
  type TaskId,
  type WorkstreamSummaryDto,
} from '@10db/contracts';
import {
  ActionIcon,
  Box,
  Button,
  Group,
  Menu,
  Modal,
  Stack,
  Tabs,
  Text,
  Title,
  Tooltip,
} from '@mantine/core';
import { useClipboard } from '@mantine/hooks';
import {
  IconCopy,
  IconDots,
  IconExternalLink,
  IconLayoutKanban,
  IconListCheck,
  IconPencil,
} from '@tabler/icons-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useActivityRows } from '../../daemon/activity-queries';
import { useTaskDiscussion } from '../../daemon/chat-queries';
import { useTaskAttachments, useTaskLinks } from '../../daemon/task-attachment-queries';
import { useInbox, usePatchTask } from '../../daemon/queries';
import { useRunSteps, withSteps } from '../../daemon/run-steps';
import { SurfaceDrawer } from '../../shell/surface-drawer';
import { useReportUnsaved } from '../../shell/unsaved-guard';
import { attachTaskOf } from '../inbox/inbox-card';
import { cardOfRun } from '../inbox/task-card-answer';
import { OpenSourceSession } from '../sessions/open-source-session';
import { CARD_LINE_ICON } from './card-line-icon';
import { ciLine } from './ci-line';
import { shownStatus } from './column-of';
import { criteriaToSuggest, SUGGEST_CRITERIA } from './criteria-to-suggest';
import { parkedDependencyOf } from './parked-dependency';
import { ExternalLink, PullRequestLink } from './pull-request-link';
import type { StartNote } from './start-note';
import { TaskActivity } from './task-activity';
import { TaskFiles } from './task-attachments';
import { TaskBrief } from './task-brief';
import { cardName } from './task-card';
import { TaskAsk, TaskChat } from './task-chat';
import {
  draftChanged,
  taskDraftOf,
  taskPatchOf,
  type TaskDraft,
  type TaskEditScope,
} from './task-draft';
import { TaskEditForm } from './task-edit-form';
import classes from './task-drawer.module.css';
import { openProblems, taskHeadline, type TaskHeadline } from './task-headline';
import { ActionAnswer } from './task-now';
import { taskQuestions } from './task-questions';
import { taskTimeline } from './task-timeline';
import { useSuggestedCriteria } from './use-suggested-criteria';
import { useTaskActions, type TaskAction } from './use-task-actions';
import { ModalActions } from '../../shell/modal-actions';

const DrawerTab = {
  Brief: 'brief',
  Chat: 'chat',
  Files: 'files',
  Activity: 'activity',
} as const;
type DrawerTab = (typeof DrawerTab)[keyof typeof DrawerTab];

const isTab = (value: string | null): value is DrawerTab =>
  Object.values<string | null>(DrawerTab).includes(value);

export interface TaskDrawerProps {
  readonly task: TaskDto;
  /** Where the card sits: a human column's name, or the state column it shows in. */
  readonly columnName: string;
  /** The project's tasks, for what the task waits on and whether one of them is parked. */
  readonly peers: ReadonlyMap<
    TaskId,
    Pick<TaskDto, 'title' | 'shortTitle' | 'status' | 'boardColumnId'>
  >;
  readonly workstream?: WorkstreamSummaryDto;
  /** The batch the workstream ships in; its branch, pull request and actions show in the drawer. */
  readonly batch?: BatchDto;
  /** A pass left the task with a cancelled run the drawer doesn't show: Close marks it Done. */
  readonly closeFinishes: boolean;
  /** Every batch of the project: a CI fix batch finds the root that holds the required checks. */
  readonly batches: readonly BatchDto[];
  /** Every workstream, so the batch knows its members; used for Ship anyway and fix tasks. */
  readonly workstreams: readonly WorkstreamSummaryDto[];
  /** Whether a task here can run in a separate copy; the control shows only while the placement is open. */
  readonly placementEditable: boolean;
  /** The project's gate command, named beside a failed gate's exit code. */
  readonly gateCommand: string | null;
  /** The project's account, whose models the task's own model setting offers. */
  readonly accountId: AccountId;
  readonly autoStart: boolean;
  /** The eval suites the task's change touched, as its card has them. */
  readonly evals?: readonly EvalMarkerDto[];
  /** Starts the task afresh, where the view that holds the drawer can say how the start went. */
  readonly onStart?: () => void;
  /** What a Start asked for has come to, in place of the task's own line. */
  readonly startNote: StartNote | null;
  /** Cancels the task's run once the builder confirms; the board holds the confirm. */
  readonly onCancelRun: (workstream: WorkstreamSummaryDto) => void;
  /** A queued task's place in line, counting from 1. */
  readonly place?: number;
  /**
   * The project's base branch, when it delivers by pull request: the form then says where the
   * task lands, and lets the builder change it until the task has run.
   */
  readonly pullRequestBase?: string;
  /**
   * The project's areas, which give the task's pages their labels. An open task that isn't running can
   * have its areas changed here; while it runs, they are only shown.
   */
  readonly projectAreas: readonly AreaDef[];
  /** Opens the Workbench, from a task waiting for the pass that holds Your folder. */
  readonly onOpenWorkbench: () => void;
  /** Opens the task on the Board, for the drawer opened over another view. */
  readonly onOpenBoard?: () => void;
  readonly onClose: () => void;
}

/**
 * A task's drawer. Its head stays put: where the task stands, its title, and four tabs. Brief says what to do now
 * and what must be true when the task is done; Chat holds what the builder asked about it, from the box at the foot;
 * Files what they handed it; Activity what happened to it. Editing takes the body and the foot over, from the menu.
 */
export function TaskDrawer({
  task,
  columnName,
  peers,
  workstream: listedRun,
  batch,
  closeFinishes,
  batches,
  workstreams,
  placementEditable,
  gateCommand,
  accountId,
  autoStart,
  evals = [],
  onStart,
  startNote,
  onCancelRun,
  place,
  pullRequestBase,
  projectAreas,
  onOpenWorkbench,
  onOpenBoard,
  onClose,
}: TaskDrawerProps) {
  // The run list leaves out a run's steps: the plan, the review rounds and what shipped at the limit are
  // read from the run itself.
  const runSteps = useRunSteps(listedRun === undefined ? [] : [listedRun]);
  const run = listedRun === undefined ? undefined : withSteps(listedRun, runSteps);
  const inbox = useInbox().data ?? [];
  const activity = useActivityRows({ task: task.id });
  const patch = usePatchTask();
  const [tab, setTab] = useState<DrawerTab>(DrawerTab.Brief);
  // The form's fields while the builder edits; null while they read.
  const [draft, setDraft] = useState<TaskDraft | null>(null);
  // The form was opened to write the acceptance criteria, so it starts there.
  const [writing, setWriting] = useState(false);
  const [refused, setRefused] = useState<{
    readonly error: string;
    readonly field: 'landing' | null;
  } | null>(null);
  // What leaving the form unsaved goes on to, while the builder is asked about it.
  const [discarding, setDiscarding] = useState<'close' | 'read' | null>(null);

  const scope: TaskEditScope = {
    // Areas are the claims each launch takes, so they change between lanes; the daemon refuses while a
    // run still holds them.
    areas: task.status === TaskStatus.Open && task.boardStatus !== BoardStatus.InProgress,
    // Once the task has run its batch decides where its pull request lands.
    landing: pullRequestBase !== undefined && task.workstreamId === null,
  };
  const dirty = draft !== null && draftChanged(task, draft, scope);
  useReportUnsaved(dirty);

  const stopEditing = (): void => {
    setDraft(null);
    setRefused(null);
    setDiscarding(null);
    patch.reset();
  };
  // Every way out of the drawer (close button, Escape, outside click) comes through here.
  const requestClose = (): void => {
    if (dirty) setDiscarding('close');
    else onClose();
  };
  const save = (): void => {
    if (draft === null) return;
    const made = taskPatchOf(task, draft, scope);
    if (!made.ok) {
      setRefused(made);
      return;
    }
    setRefused(null);
    patch.mutate({ taskId: task.id, patch: made.patch }, { onSuccess: stopEditing });
  };

  const actions = useTaskActions({
    task,
    run,
    batch,
    closeFinishes,
    parkedDependency: parkedDependencyOf(task, peers),
    onStart,
    onCancelRun,
    onClosed: onClose,
  });
  const headline = taskHeadline({
    task,
    run,
    batch,
    batches,
    startNote,
    place,
    autoStart,
    names: new Map([...peers].map(([id, peer]) => [id, cardName(peer)])),
    evals,
  });
  // A pass's page is answered and signed off in the Workbench, never here.
  const card = batch?.passId == null ? cardOfRun(inbox, run) : null;
  const events = taskTimeline(run, batch, activity.rows);
  const files =
    (useTaskAttachments(task.id).data?.length ?? 0) + (useTaskLinks(task.id).data?.length ?? 0);
  const live = run !== undefined && !isTerminal(run.state);
  const editing = draft !== null;
  // A card on the Brief that asks for files takes a drop itself, and its answer comes from it.
  const cardTakesFiles = tab === DrawerTab.Brief && card !== null && attachTaskOf(card) !== null;
  const chat = useTaskDiscussion(task.id);
  const suggested = useSuggestedCriteria(task, chat, () => {
    setTab(DrawerTab.Brief);
  });
  // The box at the foot asks, whichever button the question came from.
  const ask = useRef<(question: string) => void>(null);
  useEffect(() => {
    if (criteriaToSuggest.take(task.id)) ask.current?.(SUGGEST_CRITERIA);
  }, [task.id]);
  // The thread scrolls on its own, so the body gives it all of its room.
  const threadShown = !editing && tab === DrawerTab.Chat && chat !== null;

  return (
    <SurfaceDrawer
      opened
      onClose={requestClose}
      label="Task"
      closeOnClickOutside
      title={<TaskPlace columnName={columnName} headline={headline} />}
      actions={
        <>
          {onOpenBoard === undefined ? null : (
            <Tooltip label="Open on Board" withArrow>
              <ActionIcon
                variant="subtle"
                color="gray"
                aria-label="Open on Board"
                onClick={onOpenBoard}
              >
                <IconLayoutKanban size={18} stroke={1.5} />
              </ActionIcon>
            </Tooltip>
          )}
          <OpenSourceSession taskId={task.id} />
          <TaskLinks task={task} batch={batch} batches={batches} />
          <TaskMenu
            task={task}
            more={actions.more}
            editing={editing}
            onEdit={() => {
              setWriting(false);
              setDraft(taskDraftOf(task));
            }}
          />
        </>
      }
      pinned={
        <Stack gap="md">
          <Title order={3} size={17} fw={600} lh={1.35} style={{ overflowWrap: 'anywhere' }}>
            {editing ? 'Edit Task' : task.title}
          </Title>
          {editing ? null : (
            <Tabs
              classNames={{ list: classes['tabs'] ?? '', tab: classes['tab'] ?? '' }}
              value={tab}
              onChange={(value) => {
                if (isTab(value)) setTab(value);
              }}
            >
              <Tabs.List>
                <Tabs.Tab value={DrawerTab.Brief}>Brief</Tabs.Tab>
                <Tabs.Tab value={DrawerTab.Chat}>Chat</Tabs.Tab>
                <Tabs.Tab value={DrawerTab.Files} rightSection={tabCount(files)}>
                  Files
                </Tabs.Tab>
                <Tabs.Tab value={DrawerTab.Activity} rightSection={tabCount(events.length)}>
                  Activity
                </Tabs.Tab>
              </Tabs.List>
            </Tabs>
          )}
        </Stack>
      }
      fill={threadShown}
      footer={
        <>
          {editing ? (
            <EditBar
              message={
                refused?.error ??
                (patch.error
                  ? `Couldn't save: ${patch.error.message}`
                  : live
                    ? "Changes apply from the task's next session."
                    : null)
              }
              failed={refused !== null || patch.error !== null}
              saving={patch.isPending}
              onCancel={() => {
                if (dirty) setDiscarding('read');
                else stopEditing();
              }}
              onSave={save}
            />
          ) : null}
          {/* Kept while the task is edited, so a question half written is still there after it. */}
          <TaskAsk
            hidden={editing}
            task={task}
            chat={chat}
            questions={taskQuestions({
              kind: headline.kind,
              done: task.status === TaskStatus.Done || task.boardStatus === BoardStatus.Done,
              question: card !== null,
              problems: openProblems(run).length > 0,
              waitsOnTasks: (task.unmetDependencies ?? []).length > 0,
              criteria: task.acceptanceCriteria.length > 0,
            })}
            askRef={ask}
            chatShown={tab === DrawerTab.Chat}
            onAsk={() => {
              setTab(DrawerTab.Chat);
            }}
          />
        </>
      }
    >
      {/* The menu works from everywhere, so what it answers shows where the headline and its buttons don't. */}
      {!threadShown &&
      (editing || tab !== DrawerTab.Brief || card !== null) &&
      actions.answer !== null ? (
        <Box pb="md">
          <ActionAnswer answer={actions.answer} />
        </Box>
      ) : null}
      {draft !== null ? (
        <TaskEditForm
          task={task}
          draft={draft}
          startsAtCriteria={writing}
          scope={scope}
          onChange={(change) => {
            setDraft({ ...draft, ...change });
            if (refused?.field === 'landing' && change.landing !== undefined) setRefused(null);
          }}
          landingError={refused?.field === 'landing' ? refused.error : null}
          latest={run?.state}
          batch={batch}
          accountId={accountId}
          projectAreas={projectAreas}
          pullRequestBase={pullRequestBase}
          placementEditable={placementEditable}
        />
      ) : tab === DrawerTab.Brief ? (
        <TaskBrief
          task={task}
          run={run}
          batch={batch}
          headline={headline}
          actions={actions}
          card={card}
          peers={peers}
          workstreams={workstreams}
          gateCommand={gateCommand}
          // Only a pull-request project is given its base, so a batch with a worktree and none is a local copy.
          localCopy={pullRequestBase === undefined}
          onOpenWorkbench={onOpenWorkbench}
          suggested={suggested}
          onSuggest={() => {
            ask.current?.(SUGGEST_CRITERIA);
          }}
          onWrite={() => {
            setWriting(true);
            setDraft(taskDraftOf(task));
          }}
        />
      ) : tab === DrawerTab.Chat ? (
        <TaskChat task={task} run={run} chat={chat} actions={actions} suggested={suggested} />
      ) : tab === DrawerTab.Files ? null : (
        <TaskActivity
          events={events}
          hasMore={activity.hasMore}
          loadingMore={activity.loadingMore}
          onMore={activity.loadMore}
          error={(activity.error ?? activity.moreError)?.message ?? null}
        />
      )}
      {/* Over every tab but Chat, whose box takes a paste of its own: a file dropped on the Brief lands here too. */}
      {editing || tab === DrawerTab.Chat || cardTakesFiles ? null : (
        <TaskFiles
          taskId={task.id}
          shown={tab === DrawerTab.Files}
          onGiven={() => {
            // Leaving the Brief would lose what is typed on its card.
            if (tab !== DrawerTab.Brief || card === null) setTab(DrawerTab.Files);
          }}
        />
      )}
      {actions.dialog}
      <Modal
        opened={discarding !== null}
        onClose={() => {
          setDiscarding(null);
        }}
        title="Discard Your Changes to This Task?"
        centered
        size="sm"
      >
        <ModalActions>
          <Button
            variant="default"
            onClick={() => {
              if (discarding === 'close') onClose();
              else stopEditing();
            }}
          >
            Discard
          </Button>
          <Button
            data-autofocus
            onClick={() => {
              setDiscarding(null);
            }}
          >
            Keep Editing
          </Button>
        </ModalActions>
      </Modal>
    </SurfaceDrawer>
  );
}

/** How many a tab holds, beside its name; nothing when it holds none. */
const tabCount = (count: number): ReactNode =>
  count === 0 ? null : (
    <Text span size="xs" c="dimmed">
      {count}
    </Text>
  );

/** Where the task's card sits on the Board, with the mark and color its card wears. */
function TaskPlace({
  columnName,
  headline,
}: {
  readonly columnName: string;
  readonly headline: TaskHeadline;
}) {
  const Glyph = CARD_LINE_ICON[headline.kind];
  const color =
    headline.color === 'gray'
      ? 'var(--mantine-color-dimmed)'
      : `var(--mantine-color-${headline.color}-text)`;
  return (
    <Group gap={6} wrap="nowrap" data-testid="task-place">
      <Glyph size={16} stroke={1.75} color={color} aria-hidden style={{ flex: 'none' }} />
      <Text size="sm" fw={500} c={color} truncate>
        {columnName}
      </Text>
    </Group>
  );
}

/** The links out of a task: its pull request, the CI job behind its checks, and the tracker issue it came from. */
function TaskLinks({
  task,
  batch,
  batches,
}: {
  readonly task: TaskDto;
  readonly batch: BatchDto | undefined;
  readonly batches: readonly BatchDto[];
}) {
  const ci = ciLine(batch, batches);
  // A CI link to the pull request itself (queued, conflicting) would repeat the pull request link.
  const ciLink = ci?.link && ci.link.url !== batch?.prUrl ? ci.link : null;
  const pullRequest = task.doneByPr ?? batch?.prUrl;
  return (
    <>
      {pullRequest ? <PullRequestLink url={pullRequest} button /> : null}
      {ciLink ? (
        <ExternalLink
          url={ciLink.url}
          label={ciLink.label}
          icon={<IconListCheck size={18} stroke={1.5} />}
        />
      ) : null}
      {task.external == null ? null : (
        <ExternalLink
          url={task.external.url}
          label={task.external.id}
          icon={<IconExternalLink size={18} stroke={1.5} />}
        />
      )}
    </>
  );
}

/** Everything about a task that is not the thing to do now: editing it, its ID, and what stops or removes it. */
function TaskMenu({
  task,
  more,
  editing,
  onEdit,
}: {
  readonly task: TaskDto;
  readonly more: readonly TaskAction[];
  readonly editing: boolean;
  readonly onEdit: () => void;
}) {
  const clipboard = useClipboard();
  return (
    <Menu position="bottom-end" withinPortal width={260}>
      <Menu.Target>
        <ActionIcon variant="subtle" color="gray" aria-label="Task menu">
          <IconDots size={18} stroke={1.5} />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Item
          leftSection={<IconPencil size={16} stroke={1.5} />}
          disabled={editing}
          onClick={onEdit}
        >
          Edit Task
        </Menu.Item>
        <Menu.Item
          leftSection={<IconCopy size={16} stroke={1.5} />}
          title={task.id}
          onClick={() => {
            clipboard.copy(task.id);
          }}
        >
          Copy Task ID
        </Menu.Item>
        {more.length === 0 ? null : <Menu.Divider />}
        {more.map((action) => (
          <Menu.Item
            key={action.key}
            disabled={action.pending === true || (action.refusal ?? null) !== null}
            {...(action.danger === true ? { color: 'red' } : {})}
            onClick={action.run}
          >
            {action.label}
            {action.note === undefined ? null : (
              <Text size="xs" c="dimmed">
                {action.note}
              </Text>
            )}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}

/** Save and Cancel on the drawer's foot while its form is open, with why a save was refused. */
function EditBar({
  message,
  failed,
  saving,
  onCancel,
  onSave,
}: {
  readonly message: string | null;
  readonly failed: boolean;
  readonly saving: boolean;
  readonly onCancel: () => void;
  readonly onSave: () => void;
}) {
  return (
    <>
      <Text
        size="sm"
        c={failed ? 'red' : 'dimmed'}
        role="alert"
        lineClamp={2}
        style={{ flex: 1, minWidth: 0 }}
      >
        {message ?? ''}
      </Text>
      <Button variant="default" onClick={onCancel}>
        Cancel
      </Button>
      <Button onClick={onSave} loading={saving}>
        Save Changes
      </Button>
    </>
  );
}

/** A card's column as the Board shows it: its human column's name, or the state column it sits in. */
export function columnNameOf(
  task: Pick<TaskDto, 'boardColumnId' | 'boardStatus'>,
  humanColumns: ReadonlyMap<string, string>,
  run: WorkstreamSummaryDto | undefined,
): string {
  return task.boardColumnId === null
    ? SYSTEM_COLUMN_LABEL[shownStatus(task, run)]
    : (humanColumns.get(task.boardColumnId) ?? 'Parked');
}
