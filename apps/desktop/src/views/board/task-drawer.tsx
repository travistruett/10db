import {
  isTerminal,
  NEW_TASK_NO_AREAS,
  NEW_TASK_NO_CRITERIA,
  reviewRounds,
  BoardStatus,
  SYSTEM_COLUMN_LABEL,
  TaskStatus,
  WorkstreamState,
  type AccountId,
  type AreaDef,
  type BatchDto,
  type Effort,
  type ModelSetting,
  type Notice,
  type Rigor,
  type TaskDto,
  type TaskId,
  type TaskKind,
  type WorkstreamSummaryDto,
} from '@10db/contracts';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Group,
  List,
  Modal,
  MultiSelect,
  Stack,
  Tabs,
  Text,
  Textarea,
  Title,
  Tooltip,
} from '@mantine/core';
import { useState } from 'react';
import { useTaskNotices } from '../../daemon/activity-queries';
import { useRunSteps, withSteps, type RunWithSteps } from '../../daemon/run-steps';
import { SectionLabel } from '../../shell/section-label';
import { SurfaceDrawer } from '../../shell/surface-drawer';
import { useReportUnsaved } from '../../shell/unsaved-guard';
import { OpenPlanSession } from '../sessions/plan/open-plan-session';
import { TaskGoalLink } from '../goals/task-goal-link';
import { OpenTaskLink } from '../sessions/open-task-link';
import { PlanContextDisclosure } from './plan-context-disclosure';
import { ReleaseDependentsModal, useWaitingOn } from './release-dependents-modal';
import { TaskSizeLine } from '../sessions/plan/task-size-line';
import {
  useCloseTask,
  useHoldTask,
  usePatchTask,
  useRemoveTask,
  useReopenTask,
  useRetryWorkstream,
  useRunNext,
  useStartTask,
  useStartTaskOver,
} from '../../daemon/queries';
import { StateBadge } from '../factory/state-badge';
import { canRetry } from '../factory/workstream-state';
import { ReviewRoundsList } from '../review/review-rounds-list';
import { boardAreaLabel } from './area-label';
import { criteriaLines } from './areas-text';
import { closeNote, finishNote } from './batch/close-note';
import { CopyTaskId } from './copy-task-id';
import { BatchPanel } from './batch-panel';
import { ciLine, ciStatus } from './ci-line';
import {
  draftOf,
  landingChanged,
  landingFromDraft,
  landingLine,
  type LandingDraft,
} from './landing-draft';
import { sameSetting } from '../settings/model-setting-options';
import { ModelSettingSelect } from '../settings/model-setting-select';
import { KeptWork } from './kept-work';
import { ShipTogether } from './ship-together';
import { useTaskLinearPosts } from '../../daemon/linear-queries';
import { LinearTab } from './linear-tab';
import { TaskAttachments } from './task-attachments';
import { TaskPictures } from './task-pictures';
import { TaskPlan } from './task-plan';
import { TaskReport } from './task-report';
import { TaskEvalCoverage } from './eval-marker';
import { TaskForYou } from './task-for-you';
import { TaskRadarWhy } from './task-radar-why';
import { TaskSkips } from './task-skips';
import { LandingField } from './landing-field';
import { placementOpen } from './placement';
import { PlacementBadge } from './placement-badge';
import { PlacementChoice } from './placement-choice';
import { ExternalLink, PullRequestLink } from './pull-request-link';
import { TaskPreviewLink } from './task-preview-link';
import { RunningApps } from '../../shell/running-apps';
import { TryItNotes } from './try-it-notes';
import { IconExternalLink, IconLayoutKanban, IconListCheck } from '@tabler/icons-react';
import { ordinal, runNextNote } from './queue-place';
import { canRunNext } from './run-next';
import { QuestionRoutesLine } from './question-routes-line';
import { rigorSourceLine } from './sizing-source';
import {
  CriterionMarkBadge,
  EffortPinSelect,
  KindSources,
  KindsSelect,
  RigorSelect,
} from './task-fields';
import { canCancelRun } from './task-cancel';
import { holdOption, isHeld, type HoldOption } from './task-hold';
import { holdsSavedWorkOnly, isSpent } from './task-spent';
import { TitleField, WhyField } from './task-words-fields';
import {
  canCloseRun,
  canRetryRun,
  canStartOver,
  failureLine,
  PASS_PAGE_QUEUED,
  pullRequestClosed,
  shippedAnywayAndClosed,
  shippedAtLimitLine,
  taskHistory,
  taskNotices,
} from './task-state';

type DrawerTab = 'overview' | 'reviews' | 'linear' | 'edit';

export interface TaskDrawerProps {
  readonly task: TaskDto;
  /** Where the card sits: a human column's name, or the state column it follows. */
  readonly columnName: string;
  readonly peers: ReadonlyMap<TaskId, Pick<TaskDto, 'title'>>;
  /** The task's workstream, when it has one; its state shows above the fields. */
  readonly workstream?: WorkstreamSummaryDto;
  /** The batch the workstream ships in; its branch, pull request and actions show in the drawer. */
  readonly batch?: BatchDto;
  /** A pass left the task with a cancelled run the drawer doesn't show: Close marks it Done. */
  readonly closeFinishes?: boolean;
  /** Every batch of the project: a CI fix batch finds the root that holds the required checks. */
  readonly batches?: readonly BatchDto[];
  /** Every workstream, so the batch knows its members; used for Ship anyway and fix tasks. */
  readonly workstreams?: readonly WorkstreamSummaryDto[];
  /**
   * Whether the project delivers by pull request, the only delivery where a task can run in a
   * separate copy; the placement control shows only then, and only while the placement is open.
   */
  readonly placementEditable?: boolean;
  /** The project's gate command, named beside a failed gate's exit code. */
  readonly gateCommand?: string | null;
  /** The project's account, whose models the task's own model setting offers; the field shows only with it. */
  readonly accountId?: AccountId;
  /** Starts the task afresh: offered when a failed run shipped anyway and its pull request closed. */
  readonly onStart?: () => void;
  /** Cancels the task's run once the builder confirms; the board holds the confirm. */
  readonly onCancelRun?: (workstream: WorkstreamSummaryDto) => void;
  /** A queued task's place in line, counting from 1. */
  readonly place?: number;
  /**
   * The project's base branch, when it delivers by pull request: the drawer then says where the
   * task lands, and lets the builder change it until the task has run.
   */
  readonly pullRequestBase?: string;
  /**
   * The project's areas, which give the task's pages their labels. With them, an open task that isn't
   * running can have its areas changed here; without them, or while it runs, they are only shown.
   */
  readonly projectAreas?: readonly AreaDef[];
  /**
   * Offers Open Session when a plan's session made the task. Without it, the drawer asks nothing; without it (a drawer outside the router), nothing.
   */
  readonly offersPlanSession?: boolean;
  /** Opens the Workbench, from a task waiting for the pass that holds Your folder. */
  readonly onOpenWorkbench?: () => void;
  /** Opens the task on the Board, for the drawer opened over another view. */
  readonly onOpenBoard?: () => void;
  readonly onClose: () => void;
}

/** A task's details: what it is and how it runs, editable where the daemon allows. */
export function TaskDrawer({
  task,
  columnName,
  peers,
  workstream: listedRun,
  batch,
  closeFinishes = false,
  batches = [],
  workstreams = [],
  placementEditable = false,
  gateCommand = null,
  accountId,
  onStart,
  onCancelRun,
  place,
  pullRequestBase,
  projectAreas,
  offersPlanSession,
  onOpenWorkbench,
  onOpenBoard,
  onClose,
}: TaskDrawerProps) {
  // The run list leaves out a run's steps: the plan, the review rounds and what shipped at the limit are
  // read from the run itself.
  const runSteps = useRunSteps(listedRun === undefined ? [] : [listedRun]);
  const workstream = listedRun === undefined ? undefined : withSteps(listedRun, runSteps);
  const patch = usePatchTask();
  // The placement is saved on its own the moment it is chosen, so its refusal stays beside it.
  const placementPatch = usePatchTask();
  // A follow-up of a Linear-linked task reports to its source's issue, so the link is the daemon's to say.
  const linear = useTaskLinearPosts(task.id).data;
  const linearLink = linear?.link ?? null;
  // A task with no issue in a project that works from Linear shows the tab too, to link one.
  const linearLinkable = linear?.linkable === true;
  const placementIsOpen = placementOpen(task, workstream?.state);
  const [landing, setLanding] = useState<LandingDraft>(() => draftOf(task.landing));
  const [landingError, setLandingError] = useState<string | null>(null);
  // Once the task has run its batch decides where its pull request lands.
  const landingEditable = task.workstreamId === null;
  const initialCriteria = task.acceptanceCriteria.join('\n');
  const [title, setTitle] = useState(task.title);
  const [why, setWhy] = useState(task.why);
  const wordsChanged = why.trim() !== task.why;
  const [description, setDescription] = useState(task.description);
  const [criteria, setCriteria] = useState(initialCriteria);
  // Rigor and kinds follow the live task until the builder edits them, so a judge answer that lands while the
  // drawer is open is neither hidden nor sent back as the builder's change.
  const [rigorEdit, setRigorEdit] = useState<{ readonly value: Rigor | null } | null>(null);
  const [kindsEdit, setKindsEdit] = useState<TaskKind[] | null>(null);
  const rigor = rigorEdit === null ? task.rigor : rigorEdit.value;
  const kinds = kindsEdit ?? task.kinds;
  const [effortPin, setEffortPin] = useState<Effort | null>(task.effortPin);
  const kindsChanged =
    kindsEdit !== null &&
    (kindsEdit.length !== task.kinds.length ||
      kindsEdit.some((k) => !task.kinds.some((t) => t.key === k.key && t.source === k.source)));
  const [modelSetting, setModelSetting] = useState<ModelSetting | null>(task.modelSetting);
  const modelSettingChanged = !sameSetting(modelSetting, task.modelSetting);
  // Areas are the claims each launch takes, so they change between lanes; the daemon refuses while a
  // run still holds them.
  const areasEditable =
    projectAreas !== undefined &&
    task.status === TaskStatus.Open &&
    task.boardStatus !== BoardStatus.InProgress;
  const [areas, setAreas] = useState<string[]>([...task.areas]);
  const areasChanged =
    areasEditable &&
    (areas.length !== task.areas.length || areas.some((a) => !task.areas.includes(a)));
  const [error, setError] = useState<string | null>(null);
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const waitsOn = task.dependsOn.flatMap((id) => {
    const peer = peers.get(id);
    return peer ? [peer.title] : [];
  });
  const live = workstream !== undefined && !isTerminal(workstream.state);
  const limitLine = shippedAtLimitLine(workstream);
  // Overview is where a drawer opens; the form and its Save bar are on Edit alone.
  const [tab, setTab] = useState<DrawerTab>('overview');
  const rounds = reviewRounds(workstream?.steps ?? []);

  const dirty =
    title !== task.title ||
    why !== task.why ||
    description !== task.description ||
    criteria !== initialCriteria ||
    rigor !== task.rigor ||
    kindsChanged ||
    effortPin !== task.effortPin ||
    modelSettingChanged ||
    areasChanged ||
    (pullRequestBase !== undefined && landingEditable && landingChanged(task.landing, landing));

  useReportUnsaved(dirty);

  // Every way out (close button, Escape, outside click, Cancel) comes through here.
  const requestClose = () => {
    if (dirty) {
      setConfirmingDiscard(true);
    } else {
      onClose();
    }
  };

  const save = () => {
    const lines = criteriaLines(criteria);
    if (title.trim() === '') {
      setError('Give the task a title');
      return;
    }
    if (lines.length === 0) {
      setError(NEW_TASK_NO_CRITERIA);
      return;
    }
    if (areasEditable && areas.length === 0) {
      setError(NEW_TASK_NO_AREAS);
      return;
    }
    const changesLanding =
      pullRequestBase !== undefined && landingEditable && landingChanged(task.landing, landing);
    const where = landingFromDraft(landing);
    if (changesLanding && !where.ok) {
      setLandingError(where.error);
      return;
    }
    setError(null);
    setLandingError(null);
    patch.mutate(
      {
        taskId: task.id,
        patch: {
          title: title.trim(),
          description: description.trim(),
          acceptanceCriteria: lines,
          ...(rigor !== task.rigor ? { rigor } : {}),
          ...(kindsChanged ? { kinds } : {}),
          ...(effortPin !== task.effortPin ? { effortPin } : {}),
          ...(wordsChanged ? { why: why.trim() } : {}),
          ...(areasChanged ? { areas } : {}),
          ...(modelSettingChanged ? { modelSetting } : {}),
          ...(changesLanding && where.ok ? { landing: where.landing } : {}),
        },
      },
      { onSuccess: onClose },
    );
  };
  const message =
    error ??
    (patch.error
      ? `Couldn't save: ${patch.error.message}`
      : live
        ? "Changes apply from the task's next session."
        : null);

  return (
    <SurfaceDrawer
      opened
      onClose={requestClose}
      label="Task"
      closeOnClickOutside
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
          <TaskLinks task={task} batch={batch} batches={batches} />
        </>
      }
    >
      <Stack gap="md">
        <StatusLine
          task={task}
          columnName={columnName}
          workstream={workstream}
          // A pass's page is held and stopped from the Workbench (Take Out), never from here.
          holdable={batch?.passId == null ? holdOption(task, workstream) : null}
          batch={batch}
          closeFinishes={closeFinishes}
          batches={batches}
          place={place}
          onClosed={onClose}
          {...(onCancelRun && batch?.passId == null ? { onCancelRun } : {})}
        />
        <Stack gap={4}>
          <Title order={3} size={16} fw={600}>
            {task.title}
          </Title>
          {task.why ? (
            <Text size="sm" c="dimmed">
              {task.why}
            </Text>
          ) : null}
          <TaskGoalLink task={task} />
          {/* Read from the run, so a finished task keeps saying it. */}
          {workstream?.pulledAt ? (
            <Text size="sm" c="dimmed">
              10db started this: the lane pull, allowed by Auto-start.
            </Text>
          ) : null}
        </Stack>
        <RunningApps />
        {batch?.passId == null ? <TryItNotes task={task} /> : null}
        <TaskNotices
          taskId={task.id}
          notices={[...taskNotices(workstream, batch), ...taskHistory(workstream, batch)]}
        />
        {task.keptWork === true ? <KeptWork taskId={task.id} /> : null}
        <ShipTogether task={task} />
        {batch && task.status === TaskStatus.Done && pullRequestClosed(batch) ? (
          <ClosedPullRequest taskId={task.id} batch={batch} onClosed={onClose} />
        ) : null}
        {batch && task.status === TaskStatus.Open && shippedAnywayAndClosed(workstream, batch) ? (
          <ClosedPullRequest
            taskId={task.id}
            batch={batch}
            onClosed={onClose}
            {...(onStart ? { onStart } : {})}
          />
        ) : null}
        {limitLine ? (
          <Alert color="orange" variant="light" data-testid="shipped-at-limit">
            {limitLine}
          </Alert>
        ) : null}
        <Tabs
          value={tab}
          onChange={(value) => {
            if (
              value === 'overview' ||
              value === 'reviews' ||
              value === 'linear' ||
              value === 'edit'
            )
              setTab(value);
          }}
          // Only the open tab is drawn. What was typed lives in this component, so it survives a switch.
          keepMounted={false}
        >
          <Tabs.List>
            <Tabs.Tab value="overview">Overview</Tabs.Tab>
            <Tabs.Tab
              value="reviews"
              rightSection={
                rounds.length > 0 ? (
                  <Badge size="xs" circle variant="light" color="gray">
                    {rounds.length}
                  </Badge>
                ) : null
              }
            >
              Reviews
            </Tabs.Tab>
            {task.external?.kind === 'linear' || linearLink !== null || linearLinkable ? (
              <Tabs.Tab value="linear">Linear</Tabs.Tab>
            ) : null}
            <Tabs.Tab value="edit">Edit</Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value="overview" pt="lg">
            <Stack gap="xl">
              <TaskForYou workstreamId={workstream?.id} />
              <TaskRadarWhy taskId={task.id} />
              <TaskEvalCoverage taskId={task.id} projectId={task.projectId} />
              {task.acceptanceCriteria.length > 0 ? (
                <Stack gap="xs">
                  <SectionLabel>What It Promises</SectionLabel>
                  {task.acceptanceCriteria.length > 0 ? (
                    <List size="sm" spacing={2} aria-label="What it promises">
                      {task.acceptanceCriteria.map((line, index) => {
                        const mark = task.criterionMarks.find((m) => m.criterion === line);
                        return (
                          <List.Item key={`${String(index)}:${line}`}>
                            {mark === undefined ? (
                              line
                            ) : (
                              <Group gap="xs" wrap="nowrap" align="flex-start">
                                <Text size="sm" style={{ flex: 1 }}>
                                  {line}
                                </Text>
                                <CriterionMarkBadge mark={mark} />
                              </Group>
                            )}
                          </List.Item>
                        );
                      })}
                    </List>
                  ) : null}
                </Stack>
              ) : null}
              <TaskAttachments taskId={task.id} label={<SectionLabel>Attachments</SectionLabel>} />
              <QuestionRoutesLine task={task} />
              {waitsOn.length > 0 ? (
                <Stack gap="xs" data-testid="waits-on">
                  <SectionLabel>Waits On</SectionLabel>
                  {waitsOn.map((waitTitle, index) => (
                    <Text key={`${String(index)}:${waitTitle}`} size="sm">
                      {waitTitle}
                    </Text>
                  ))}
                </Stack>
              ) : null}
              {batch ? (
                <Stack gap="xs">
                  <SectionLabel>Branch</SectionLabel>
                  <BatchPanel
                    batch={batch}
                    workstreams={workstreams}
                    gateCommand={gateCommand}
                    // Only a pull-request project is given its base, so a batch with a worktree and none is a local copy.
                    localCopy={pullRequestBase === undefined}
                    onOpenWorkbench={onOpenWorkbench}
                  />
                </Stack>
              ) : null}
              <TaskPlan steps={workstream?.steps ?? []} label={<SectionLabel>Plan</SectionLabel>} />
              <TaskReport
                steps={workstream?.steps ?? []}
                label={<SectionLabel>Implementation Report</SectionLabel>}
              />
              <TaskPictures taskId={task.id} />
              <TaskSkips workstream={workstream} />
              {/* An earlier run's skips stay here, each with its own Run These Now, once its card is gone. */}
              {workstreams
                .filter((w) => w.taskId === task.id && w.id !== workstream?.id)
                .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
                .map((w) => (
                  <TaskSkips key={w.id} workstream={w} earlier />
                ))}
              <TaskSizeLine taskId={task.id} />
              <PlanContextDisclosure taskId={task.id} />
              {offersPlanSession === true ? <OpenPlanSession target={{ taskId: task.id }} /> : null}
              <OpenTaskLink taskId={task.id} projectId={task.projectId} />
            </Stack>
          </Tabs.Panel>
          <Tabs.Panel value="reviews" pt="md">
            {workstream && rounds.length > 0 ? (
              <ReviewRoundsList steps={workstream.steps} />
            ) : (
              <Text size="sm" c="dimmed">
                Nobody has reviewed this task yet.
              </Text>
            )}
          </Tabs.Panel>
          <Tabs.Panel value="linear" pt="md">
            <LinearTab taskId={task.id} />
          </Tabs.Panel>
          <Tabs.Panel value="edit" pt="md">
            <Stack gap="lg">
              <TitleField value={title} onChange={setTitle} />
              <WhyField value={why} onChange={setWhy} />
              {areasEditable ? (
                <MultiSelect
                  label="Areas"
                  description="Fixed once the task starts."
                  // The task's own areas are listed too: one the project has no area for still has a label.
                  data={[...new Set([...projectAreas.map((area) => area.name), ...task.areas])].map(
                    (name) => ({ value: name, label: boardAreaLabel(name, projectAreas) }),
                  )}
                  value={areas}
                  onChange={setAreas}
                />
              ) : task.areas.length > 0 ? (
                <Stack gap={4}>
                  <Text size="sm" fw={500}>
                    Areas
                  </Text>
                  <Group gap={6}>
                    {task.areas.map((area) => (
                      <Badge key={area} size="sm" variant="light" color="gray" tt="none" fw={500}>
                        {boardAreaLabel(area, projectAreas ?? [])}
                      </Badge>
                    ))}
                  </Group>
                </Stack>
              ) : null}
              <Textarea
                label="Description"
                autosize
                minRows={2}
                maxRows={12}
                value={description}
                onChange={(e) => {
                  setDescription(e.currentTarget.value);
                }}
              />
              <Textarea
                label="Acceptance Criteria"
                description="One per line. A reviewer checks each."
                autosize
                minRows={2}
                maxRows={16}
                value={criteria}
                onChange={(e) => {
                  setCriteria(e.currentTarget.value);
                }}
              />
              <KindsSelect
                label="Kinds"
                description="What the work touches."
                value={kinds}
                onChange={(next) => {
                  setKindsEdit(next);
                }}
              />
              <KindSources value={kinds} />
              <RigorSelect
                label="Rigor"
                description={`How much process the task gets. ${rigorSourceLine(task)}.`}
                value={rigor}
                projectId={task.projectId}
                kindKeys={kinds.map((k) => k.key)}
                onChange={(next) => {
                  setRigorEdit({ value: next });
                }}
              />
              {accountId === undefined ? null : (
                <ModelSettingSelect
                  label="Model"
                  description="Overrides the playbook for this task."
                  accountIds={[accountId]}
                  value={modelSetting}
                  noneLabel="No override"
                  unofferedWarning="This project's account does not offer this model, so the task will not start on it. Choose another model, or No override."
                  onChange={setModelSetting}
                />
              )}
              <EffortPinSelect
                label="Effort"
                description="For every step. Automatic follows the playbook."
                value={effortPin}
                onChange={setEffortPin}
              />
              {pullRequestBase === undefined ? null : landingEditable ? (
                <LandingField
                  baseBranch={pullRequestBase}
                  value={landing}
                  error={landingError}
                  onChange={(draft) => {
                    setLanding(draft);
                    setLandingError(null);
                  }}
                />
              ) : (
                <Stack gap={2}>
                  <Text size="sm" fw={500}>
                    Where It Lands
                  </Text>
                  <Text size="sm">{landingLine(task, batch, pullRequestBase)}</Text>
                </Stack>
              )}
              {placementIsOpen ? <PlacementBadge task={task} /> : null}
              {placementIsOpen && placementEditable ? (
                <Stack gap={4}>
                  <PlacementChoice
                    task={task}
                    showReason={false}
                    pending={placementPatch.isPending}
                    onChange={(workspaceMode) => {
                      placementPatch.mutate({ taskId: task.id, patch: { workspaceMode } });
                    }}
                  />
                  {placementPatch.error ? (
                    <Text size="sm" c="red" role="alert">
                      {placementPatch.error.message}
                    </Text>
                  ) : null}
                </Stack>
              ) : null}
            </Stack>
            {/* Pinned to the drawer's bottom edge, so Save never scrolls away. It is on Edit alone. */}
            <Group
              justify="space-between"
              wrap="nowrap"
              pos="sticky"
              mt="xl"
              mx="calc(var(--surface-drawer-inset) * -1)"
              mb="calc(var(--surface-drawer-inset) * -1)"
              px="var(--surface-drawer-inset)"
              py="md"
              bg="var(--mantine-color-body)"
              style={{
                // The drawer's body pads its content, and a sticky edge is measured inside that padding.
                bottom: 'calc(var(--surface-drawer-inset) * -1)',
                borderTop: '1px solid var(--mantine-color-default-border)',
                zIndex: 'var(--mantine-z-index-app)',
              }}
            >
              <Text
                size="sm"
                c={error !== null || patch.error ? 'red' : 'dimmed'}
                role="alert"
                lineClamp={2}
              >
                {message ?? ''}
              </Text>
              <Group gap="sm" wrap="nowrap" style={{ flex: 'none' }}>
                <Button variant="default" onClick={requestClose}>
                  Cancel
                </Button>
                <Button onClick={save} loading={patch.isPending}>
                  Save Changes
                </Button>
              </Group>
            </Group>
          </Tabs.Panel>
        </Tabs>
      </Stack>
      <Modal
        opened={confirmingDiscard}
        onClose={() => {
          setConfirmingDiscard(false);
        }}
        title="Discard Your Changes to This Task?"
        centered
        size="sm"
      >
        <Group justify="flex-end" gap="sm">
          <Button variant="default" onClick={onClose}>
            Discard
          </Button>
          <Button
            data-autofocus
            onClick={() => {
              setConfirmingDiscard(false);
            }}
          >
            Keep Editing
          </Button>
        </Group>
      </Modal>
    </SurfaceDrawer>
  );
}

/** The small caps label above an Overview section. */
/**
 * The drawer's toolbar: the task's pull request, the CI job behind its checks, the tracker issue it came
 * from, and its ID to copy. Links the task doesn't have are left out.
 */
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
  return (
    <>
      <TaskPreviewLink task={task} batch={batch} size="sm" />
      {batch?.prUrl ? <PullRequestLink url={batch.prUrl} button /> : null}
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
      <CopyTaskId id={task.id} />
    </>
  );
}

/**
 * What stands beside the task's state that asks the builder nothing: another task's hazard it waits
 * for, a conflict its batch has with the base. The line is what the card says; the body says the rest
 * and how to fix it, with its line breaks, then the task's notices from Activity. Nothing when there is none.
 */
function TaskNotices({
  taskId,
  notices: standing,
}: {
  readonly taskId: TaskId;
  readonly notices: readonly Notice[];
}) {
  // What the daemon posted about the task follows the notices its batch and run stand on.
  const posted = useTaskNotices(taskId);
  const notices = [...standing, ...posted];
  if (notices.length === 0) return null;
  return (
    <Stack gap="xs" data-testid="task-notice">
      {notices.map((notice) => (
        <Alert
          key={notice.key}
          variant="light"
          color={notice.tone === 'warning' ? 'orange' : 'blue'}
          title={notice.line}
        >
          <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
            {notice.body}
          </Text>
        </Alert>
      ))}
    </Stack>
  );
}

/**
 * The one status line: where the task stands, where its checks stand, the links out to its pull
 * request and CI job, and what the builder can do about the run. For a failed run it adds why; for a
 * queued one its place in line, Run Next and Hold; for a held one Start and Remove, and Remove for one
 * with nothing left in it (`isSpent`) or only saved work (`holdsSavedWorkOnly`). The state is the
 * run's while it is live or failed, else the column the card sits in ("In review", "Done").
 */
function StatusLine({
  task,
  columnName,
  workstream,
  holdable,
  batch,
  closeFinishes,
  batches,
  place,
  onClosed,
  onCancelRun,
}: {
  readonly onCancelRun?: (workstream: WorkstreamSummaryDto) => void;
  readonly task: TaskDto;
  readonly columnName: string;
  readonly workstream: RunWithSteps | undefined;
  /** Hold for a started task that has not run, or why it can't be held; null when there is nothing to hold. */
  readonly holdable: HoldOption | null;
  readonly batch: BatchDto | undefined;
  readonly closeFinishes: boolean;
  readonly batches: readonly BatchDto[];
  readonly place: number | undefined;
  readonly onClosed: () => void;
}) {
  const taskId = task.id;
  const retry = useRetryWorkstream();
  const [note, setNote] = useState('');
  const closeTask = useCloseTask();
  const runNext = useRunNext();
  const hold = useHoldTask();
  const start = useStartTask();
  const startOver = useStartTaskOver();
  const remove = useRemoveTask();
  // Open tasks that wait on this one: closing or removing it asks first, then releases them.
  const waiting = useWaitingOn(task);
  const [releasing, setReleasing] = useState<'Close' | 'Remove' | null>(null);
  // Spent but for saved work: Remove asks first, then discards the work with the task.
  const savedOnly = holdsSavedWorkOnly(task, workstream);
  const failed = workstream !== undefined && canRetry(workstream.state);
  // A run the daemon would refuse to retry (shipped anyway, closed, parked, replaced, moved) offers no
  // Retry; once its pull request closed, the panel below closes it.
  const retryable = workstream !== undefined && canRetryRun(task, workstream, batch);
  const startableOver = workstream !== undefined && canStartOver(task, workstream, batch);
  const closable =
    closeFinishes ||
    (workstream !== undefined && canCloseRun(workstream, batch) && !pullRequestClosed(batch));
  // A parked task never takes a lane, so putting it first would change nothing.
  const queued = workstream !== undefined && canRunNext(task, workstream.state, batch);
  // A pass's queued page is not in the line: it waits for the builder in the UI Workbench.
  const passPageQueued = workstream?.state === WorkstreamState.Queued && batch?.passId != null;
  const held = isHeld(workstream);
  // A finished run is no state to show: the column says it. A live, held or failed one is.
  const runState = workstream !== undefined && (!isTerminal(workstream.state) || failed);
  const ci = ciLine(batch, batches);
  const busy = hold.isPending || start.isPending || startOver.isPending || remove.isPending;
  const refusal = [hold, start, startOver, remove].find((m) => m.error)?.error?.message ?? null;
  return (
    <Stack gap={4} data-testid="status-line">
      <Group justify="space-between" align="center" gap="xs">
        <Group gap="xs" align="center">
          {passPageQueued ? (
            <>
              <Text size="sm" fw={500}>
                {PASS_PAGE_QUEUED.state}
              </Text>
              <Text size="xs" c="dimmed">
                {PASS_PAGE_QUEUED.hint}
              </Text>
            </>
          ) : runState ? (
            <StateBadge
              state={workstream.state}
              nextAction={workstream.nextAction}
              handingOff={workstream.handingOff}
            />
          ) : (
            <Badge variant="light" color="gray" size="sm">
              {columnName}
            </Badge>
          )}
          {queued && place !== undefined ? (
            <Text size="xs" c="dimmed">
              {place === 1 ? 'next in line' : `${ordinal(place)} in line`}
            </Text>
          ) : null}
          {ci ? (
            <Badge
              variant="light"
              color={ci.color}
              size="sm"
              data-testid="ci-line"
              data-color={ci.color}
            >
              {ciStatus(ci.line)}
            </Badge>
          ) : null}
        </Group>
        <Group gap="xs">
          {queued ? (
            <Button
              size="xs"
              variant="default"
              loading={runNext.isPending}
              onClick={() => {
                runNext.mutate(taskId);
              }}
            >
              Run Next
            </Button>
          ) : null}
          {holdable?.kind === 'hold' ? (
            <Button
              size="xs"
              variant="default"
              disabled={busy}
              loading={hold.isPending}
              onClick={() => {
                hold.mutate(taskId);
              }}
            >
              Hold
            </Button>
          ) : null}
          {holdable?.kind === 'refused' ? (
            // A disabled button gets no pointer events, so the tooltip hangs on its wrapper. The reason
            // never names the task: the builder is already looking at it.
            <Tooltip label={holdable.reason} withArrow>
              <span data-testid="hold-refused">
                <Button size="xs" variant="default" disabled aria-description={holdable.reason}>
                  Hold
                </Button>
              </span>
            </Tooltip>
          ) : null}
          {held ? (
            <Button
              size="xs"
              variant="default"
              disabled={busy}
              loading={start.isPending}
              onClick={() => {
                start.mutate(taskId);
              }}
            >
              Start
            </Button>
          ) : null}
          {held || isSpent(task, workstream) || savedOnly ? (
            <Button
              size="xs"
              variant="default"
              color="red"
              disabled={busy}
              loading={remove.isPending}
              onClick={() => {
                if (waiting.length > 0 || savedOnly) setReleasing('Remove');
                else remove.mutate(taskId, { onSuccess: onClosed });
              }}
            >
              Remove
            </Button>
          ) : null}
          {retryable ? (
            <Button
              size="xs"
              variant="default"
              loading={retry.isPending}
              onClick={() => {
                closeTask.reset();
                const text = note.trim();
                retry.mutate(
                  text === '' ? { id: workstream.id } : { id: workstream.id, note: text },
                );
              }}
            >
              Retry
            </Button>
          ) : null}
          {startableOver ? (
            <Button
              size="xs"
              variant="default"
              title="Starts the task again from the base branch in a new batch; the failed attempt's batch is abandoned and its branch kept."
              disabled={busy}
              loading={startOver.isPending}
              onClick={() => {
                closeTask.reset();
                retry.reset();
                startOver.mutate(taskId);
              }}
            >
              Start Over
            </Button>
          ) : null}
          {onCancelRun && workstream && canCancelRun(task, workstream) ? (
            <Button
              size="xs"
              variant="default"
              color="red"
              disabled={busy}
              onClick={() => {
                onCancelRun(workstream);
              }}
            >
              Cancel Run
            </Button>
          ) : null}
          {closable ? (
            <Button
              size="xs"
              variant="default"
              loading={closeTask.isPending}
              onClick={() => {
                retry.reset();
                // A Close that finishes the task holds nothing up, so no link is released.
                if (!closeFinishes && waiting.length > 0) setReleasing('Close');
                else closeTask.mutate(taskId, { onSuccess: onClosed });
              }}
            >
              Close Task
            </Button>
          ) : null}
        </Group>
      </Group>
      {held ? (
        <Text size="xs" c="dimmed">
          {task.blocked?.why ?? 'Held'}. It keeps its worktree and takes no lane. Start it to queue
          it again, or Remove it to delete its worktree and branch.
        </Text>
      ) : null}
      {refusal !== null ? (
        <Text size="xs" c="red" role="alert">
          {refusal}
        </Text>
      ) : null}
      {/* A run that offers no Retry is told what happened, not what Retry would do. */}
      {failed ? <Text size="sm">{failureLine(workstream, retryable)}</Text> : null}
      {failed && workstream.failureReason !== null ? (
        <Text size="xs" c="dimmed">
          {workstream.failureReason}
        </Text>
      ) : null}
      {retryable ? (
        <Textarea
          label="Note for the Next Session"
          placeholder="Optional"
          description="The session the retry starts gets this note, and the review’s findings too when a review sent the work back."
          size="xs"
          autosize
          minRows={1}
          maxRows={6}
          maxLength={4000}
          value={note}
          onChange={(e) => {
            setNote(e.currentTarget.value);
          }}
        />
      ) : null}
      {closable ? (
        <Text size="xs" c="dimmed">
          {closeFinishes ? finishNote(task) : closeNote(batch)}
        </Text>
      ) : null}
      {runNext.data ? (
        <Text size="xs" c="dimmed">
          {runNextNote(null, runNext.data.waitingOn)}
        </Text>
      ) : null}
      {runNext.error ? (
        <Text
          size="xs"
          c="red"
          role="alert"
        >{`Couldn't run it next: ${runNext.error.message}`}</Text>
      ) : null}
      {retry.error ? (
        <Text size="xs" c="red" role="alert">{`Couldn't retry: ${retry.error.message}`}</Text>
      ) : null}
      {closeTask.error ? (
        <Text size="xs" c="red" role="alert">{`Couldn't close: ${closeTask.error.message}`}</Text>
      ) : null}
      <ReleaseDependentsModal
        verb={releasing ?? 'Close'}
        savedWork={releasing === 'Remove' && savedOnly}
        waiting={releasing ? waiting : null}
        pending={closeTask.isPending || remove.isPending}
        onClose={() => {
          setReleasing(null);
        }}
        onConfirm={() => {
          const input = {
            taskId,
            ...(waiting.length > 0 ? { releaseDependents: true as const } : {}),
            ...(releasing === 'Remove' && savedOnly ? { discardSavedWork: true as const } : {}),
          };
          const done = {
            onSuccess: onClosed,
            onSettled: () => {
              setReleasing(null);
            },
          };
          if (releasing === 'Remove') remove.mutate(input, done);
          else closeTask.mutate(input, done);
        }}
      />
    </Stack>
  );
}

/**
 * A task whose pull request closed without merging goes back to the builder: run it again, or close
 * it to take it off the Board. A finished task is reopened into Ready; a failed run shipped anyway
 * is still open, so it is started again (`onStart`) from where it is.
 */
function ClosedPullRequest({
  taskId,
  batch,
  onClosed,
  onStart,
}: {
  readonly taskId: TaskId;
  readonly batch: BatchDto;
  readonly onClosed: () => void;
  readonly onStart?: () => void;
}) {
  const reopen = useReopenTask();
  const closeTask = useCloseTask();
  const waiting = useWaitingOn({ id: taskId, projectId: batch.projectId });
  const [releasing, setReleasing] = useState(false);
  const error = reopen.error ?? closeTask.error;
  return (
    <Stack gap={4}>
      <Text size="sm" c="red">
        The pull request closed without merging.
      </Text>
      <Group gap="xs" wrap="nowrap">
        {onStart ? (
          <Button
            size="xs"
            variant="default"
            onClick={() => {
              closeTask.reset();
              onStart();
              onClosed();
            }}
          >
            Start Again
          </Button>
        ) : (
          <Button
            size="xs"
            variant="default"
            loading={reopen.isPending}
            onClick={() => {
              closeTask.reset();
              reopen.mutate(taskId, { onSuccess: onClosed });
            }}
          >
            Reopen Task
          </Button>
        )}
        <Button
          size="xs"
          variant="default"
          loading={closeTask.isPending}
          onClick={() => {
            reopen.reset();
            if (waiting.length > 0) setReleasing(true);
            else closeTask.mutate(taskId, { onSuccess: onClosed });
          }}
        >
          Close Task
        </Button>
      </Group>
      <Text size="xs" c="dimmed">
        {onStart
          ? 'Start again runs the task afresh.'
          : 'Reopen puts the task back in Ready to run again.'}{' '}
        {closeNote(batch)}
      </Text>
      {error ? (
        <Text size="xs" c="red" role="alert">{`Couldn't update the task: ${error.message}`}</Text>
      ) : null}
      <ReleaseDependentsModal
        verb="Close"
        waiting={releasing ? waiting : null}
        pending={closeTask.isPending}
        onClose={() => {
          setReleasing(false);
        }}
        onConfirm={() => {
          closeTask.mutate(
            { taskId, releaseDependents: true },
            {
              onSuccess: onClosed,
              onSettled: () => {
                setReleasing(false);
              },
            },
          );
        }}
      />
    </Stack>
  );
}

/** A card's column for the drawer: its human column's name, or the state column it follows. */
export function columnNameOf(
  task: Pick<TaskDto, 'boardColumnId' | 'boardStatus'>,
  humanColumns: ReadonlyMap<string, string>,
): string {
  return task.boardColumnId === null
    ? SYSTEM_COLUMN_LABEL[task.boardStatus]
    : (humanColumns.get(task.boardColumnId) ?? 'Parked');
}
