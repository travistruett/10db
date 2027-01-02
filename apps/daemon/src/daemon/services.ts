import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import {
  fromAgent,
  ACTIVE_STATES,
  type AppAnswer,
  AppTargetKind,
  AreaRole,
  endedOnBranch,
  JudgeDecision,
  JudgeOutcome,
  RigorSource,
  runsDecisions,
  type AcceptanceChecking,
  type EvalsDto,
  TaskKindSource,
  type Rigor,
  type TaskDto,
  type TaskKind,
  CatalogueAttempt,
  type AccountDto,
  type AccountId,
  type ListReach,
  type CatalogueStatusDto,
  type BatchId,
  ConflictError,
  COPY_NEEDS_REVIEW,
  PassCopyState,
  Delivery,
  TaskStatus,
  InvalidError,
  StepRole,
  WorkspaceMode,
  NotFoundError,
  isDaemonAddress,
  kindsOfTask,
  refuseRigorBelowKinds,
  APP_URL_IS_DAEMON,
  type McpServerStatusDto,
  ProjectInput,
  PassClosePageChoice,
  PassState,
  SharedChoiceKind,
  ProjectLanding,
  type ProjectDto,
  type ProjectFileSnapshot,
  type ProjectPatch,
  WorkstreamState,
  type SystemCheckDto,
  type CodexFeaturesDto,
  type PassAbandonedDto,
  type PassId,
  type PassJoinRequest,
  type TakeOutResultDto,
  type TaskId,
  TaskMessageId,
  TaskMessageKind,
  type TaskLanding,
  type WorkstreamId,
  WorkstreamSummaryDto,
  type FigmaSignInsDto,
  type LinearSignInsDto,
  effectiveWatchpoints,
  type PrecedentScope,
  type ProjectWatchpointsDto,
  type Watchpoint,
  type WatchpointCoverageDto,
  type ProjectId,
  type AppPreviewHealthDto,
  type NewTaskInput,
  type OpenTaskMove,
  type PlacementMoveRequest,
  type TaskInput,
  type EvalCandidateDto,
  type EvalSuiteKey,
  type EvalSweepDto,
  type EvalSwitchBody,
  NewEvalOrigin,
  type NewEvalBody,
  projectHarness,
  harnessesOf,
  signInHarnessOf,
  OnboardingWhy,
  StopRefusal,
  type AppTarget,
  type PassOpenInEditorRequest,
  type InboxItemDto,
  Answerer,
  isWaitingCard,
  OPEN_PASS_STATES,
  type PassOpenedDto,
} from '@10db/contracts';
import {
  closeTask,
  findOpenByFoldKey,
  getBatch,
  removeTaskFromBoard,
  reopenTask,
  deleteBoardColumn,
  getGoal,
  updateGoal,
  getMcpApproval,
  findOpenPass,
  getProject,
  getSmallProposalLimit,
  setSmallProposalLimit,
  getNotesFolder,
  setNotesFolder,
  isFrictionLogOn,
  setFrictionLogOn,
  getPass,
  getPassProgress,
  getTask,
  getWorkstream,
  getWorkstreamRow,
  holdTask,
  HoldReason,
  insertBoardColumn,
  insertPerson,
  insertProject,
  insertTask,
  latestEventSeq,
  listLivePasses,
  listKinds,
  watchpointCost,
  projectMetrics,
  defaultAccountId,
  findAccountRow,
  getPostedNotice,
  getJudgeConfig,
  latestWorkstreamOf,
  openGoalDigest,
  getAccount,
  type DbReader,
  listAccountModels,
  listOpenRouterMeasures,
  listAccounts,
  listBatches,
  listBoardColumns,
  listEventsAfter,
  listGoalSummaries,
  listQaChecklist,
  setQaChecklistItemDone,
  listInbox,
  listLinearPosts,
  pageActivity,
  clearActivityAttention,
  readActivityAttention,
  RULE_WINDOW_DAYS,
  ruleStats,
  pageInbox,
  inboxCardContext,
  listModelProfiles,
  listPeople,
  listPersonas,
  archiveProject,
  listActiveProjects,
  listArchivedProjects,
  listProjects,
  restoreProject,
  listProjectViews,
  answeredAssumptionsSince,
  listRoutingRules,
  listPassTasks,
  listTasks,
  countTaskAttachments,
  listTaskWindowPlaces,
  readTaskWindow,
  listTaskThread,
  listSkipsForWorkstream,
  listWorkstreamPlaces,
  listWorkstreams,
  moveTask,
  openPassTurn,
  passHoldingTask,
  patchBoardColumn,
  patchProject,
  moveOpenTasks,
  openTasksToMove,
  patchTask,
  placeTaskByRule,
  placementRuleMoves,
  judgeCallSaidNo,
  readTaskSizing,
  recordJudgeOutcome,
  type WriteContext,
  resumeTask,
  runNext,
  setRoutingRules,
  takeOffer,
  undoHazardAddition,
  isAllowThisOffer,
  offerAllowThis,
  offeredText,
  offerToAgent,
  readProjectWatchpoints,
  readYourWatchpoints,
  writeProjectWatchpoints,
  writeYourWatchpoints,
} from '@10db/db';
import { openChecksOf } from '../acceptance';
import {
  MoveCause,
  type AccountMoves,
  type AccountService,
  type AutoCeiling,
  signInOpensFor,
  type McpSignIns,
  reconcileRefusedPairs,
} from '../accounts';
import { authoringPrompts, OVERRIDE_WINDOW_DAYS } from '../assumptions';
import type { DictationTidy } from '../dictation';
import type { Clock } from '../clock';
import { accountAgent } from './account-agent';
import { refuseAgentStart } from './agent-start';
import { windowBatches, windowRunIds, windowTaskIds } from './list-window';
import { syncWarning, type BenchmarkSync } from '../benchmarks';
import type { BenchmarkApiServices } from './benchmark-services';
import {
  buildModelRows,
  groupMeasuresByModel,
  modelMeasures,
  speedProviderFor,
  type CatalogueSync,
} from '../catalogue';
import {
  linearLinkOf,
  linearStartHolds,
  linkableTask,
  tasksWithoutLinearLink,
  type LinearReadServices,
  worksFromLinear,
} from '../linear';
import { dropPair } from '../mcp';
import { placementAfterEdit, proposePlacement } from '../placement';
import type { SizingService } from '../sizing';
import { createTaskAreaPicker } from './task-area-pick';
import type { Judge } from '../judge';
import type { DecisionReplay } from '../decision-replay';
import type { Logger } from '../log';
import {
  type AgentCaller,
  type ApiServices,
  type KindOf,
  newProjectYours,
  newTaskYours,
  projectPatchYours,
  refuseApproval,
  refuseHeldMerge,
  refuseYours,
  taskPatchYours,
  undoYours,
  type TaskLookupServices,
  type TaskRemovalServices,
  type TaskStarted,
} from '../api';
import {
  createFailedRestarts,
  readCleanupReport,
  runSkippedCalls,
  shipFailureFoldKey,
  shipTogetherOf,
  splitShipTogether,
  pictureSummaryOf,
  undoHandMadeRemoval,
  workstreamChanges,
  type BatchStarter,
  type LandingProtections,
  type PassOpenInput,
  type PassPullRequests,
  type Shipper,
  type TryCopies,
  watchpointHitsOf,
} from '../delivery';
import type { AppRuntime, ProjectApp } from '../app-runtime';
import {
  agentUpdateSetting,
  HARNESS_TRAITS,
  markGhRequired,
  setAgentUpdateChoice,
  withAgentStatus,
  type AgentTools,
  type LoginEnvReader,
} from '../environment';
import type { EventBus, LiveFrames, StateStore } from '../events';
import { inspectFolder, proposeAreas, proposeSetupAreas, type AreaNamer } from '../folders';
import { adoptGoal } from '../goals';
import { areaOverlaps, classifyPath } from '../guard';
import { readTrackedFiles } from '../shape';
import { taskSession } from '../chat';
import {
  FiledEvalTask,
  fileEvalTaskOnce,
  filedEvalTask,
  suitesOfTasks,
  type EvalLiveRuns,
  type EvalSweeps,
  type EvalsAssessor,
  type EvalSuggester,
  type EvalsService,
} from '../evals';
import { releasingWrite } from './release-dependents';
import type { Git } from '../git';
import { coverageSubjects, sumCoverage, type WatchpointCoverageReader } from '../watchpoints';
import { hazardAssessmentDto, type HazardAssessor } from '../hazards';
import {
  clearOnboardingCard,
  clearUnprovenSignInCard,
  createActivityActions,
  createAgentChanges,
  patchBack,
  refuseChangedSince,
  earlierMcpApproval,
  openFailedCardFor,
  postWaitingSettledNotice,
  prerequisiteDepths,
  answeredByAgents,
  readDelegation,
  requestMcpApproval,
  setDelegation,
  withdrawStartHoldCard,
  type InboxService,
} from '../inbox';
import type { SlackConnections } from '../stakeholders';
import {
  createTurnFiles,
  goalPassPages,
  landsAtClose,
  openTurn,
  openFailure,
  passStartPreview,
  passTurnChanges,
  passView,
  sharedUnlanded,
  TakeOutWithin,
  taskTurns,
  turnFileDiff,
  turnLog,
  type PassCloses,
  type PassJoined,
  type TakeOutInput,
} from '../pass';
import type { AgentSkill } from '../agent-skill';
import type { KeepAwake } from '../keep-awake';
import type { OffsiteBackup } from '../backups';
import type { BandTrialReview, Runner } from '../runner';
import type { Admission, QueueWaits, Scheduler } from '../scheduler';
import type { NightReportService } from '../night-report';
import type { UpdatesService } from '../updates';
import type { StatusService } from '../status';
import { capacitySettings, machineFacts, setCapacitySettings } from '../load';
import type { GateSlots } from '../verify';
import {
  ProjectMcpError,
  readRegisteredConfigFileIn,
  readRepoMcp,
  type RepoMcp,
} from '../sessions';
import {
  allowFoundHosts,
  allowHostsForBuilder,
  allowNetworkHost,
  keepSetupHosts,
  laneAutoMode,
  listNetworkHosts,
  removeNetworkHost,
  setLaneAutoMode,
  unallowedFoundHosts,
} from '../permissions';
import { findRegistryHosts } from '../registries';
import { withConventionalCommands } from './command-conventions';
import { rolePicks } from '../routing';
import {
  listStoppedRuns,
  playbookInputs,
  proposeCandidates,
  readStoppedRun,
  resolveStepPlan,
  routingInputs,
  startTaskWithPlan,
  stopOf,
} from '../team';
import { lastCommandRuns, readProofShot, type Pictures } from '../pictures';
import type { Onboarding } from '../onboarding';
import type { Preview, RunningPassApps } from '../preview';
import { refreshProjectFile, withDraftFile } from '../project-file';
import {
  checkNotesFolder,
  refuseArchived,
  refuseArchiveWhileRunning,
  type NotesFolderPlaces,
  type ProjectIcons,
} from '../projects';
import type { TaskThread } from '../conversation';
import type { GithubApiServices } from './github-services';
import type { JudgeApiServices } from './judge-services';
import type { StakeholderApiServices } from './stakeholder-services';
import type { KnowledgeApiServices } from './knowledge-services';
import type { ServiceConnector } from './connect-service';
import type { PrecedentService } from '../inbox';
import type { InterviewServices } from '../interviews';
import type { TrustServices } from './trust-services';
import type { ProjectTrustServices } from './project-trust-services';
import { createPlaybookServices } from './playbook-services';
import type { ShapeApiServices } from './shape-services';
import type { ConversationApiServices } from './conversation-services';
import type { ChatApiServices } from './chat-services';
import type { PlanRecordServices } from '../api';
import { gateCallsDocker } from './docker-need';
import type { ListenerReader } from './listening-ports';
import type { AddressProbe } from './loopback-probe';
import { suggestSettings } from './suggest-settings';
import { readWorkbenchSetupSource, requireWorkbenchRevision } from './workbench-revision';
import { checkoutConflictsWithRoot } from './worktree-root';
import type { DataTransfer } from './data-transfer';

/**
 * What the run list reads: the runs `windowRunIds` keeps of the tasks each live project's task list sends
 * (`windowTaskIds`, same `reach`), so a view that reads both finds a task's run; every run for all of history.
 * It reads each task's window place, not its whole row.
 */
function runListFilter(
  db: DbReader,
  live: ReadonlySet<ProjectId>,
  reach: ListReach,
): { readonly ids?: readonly WorkstreamId[] } {
  if (reach.history === true) return {};
  const windowed = [...live].flatMap((projectId) => {
    const places = listTaskWindowPlaces(db, projectId);
    const kept = windowTaskIds(places, reach);
    return places.filter((t) => kept.has(t.id));
  });
  return { ids: [...windowRunIds(listWorkstreamPlaces(db), windowed, reach)] };
}

/** An account that is still in use: an archived one is as good as unknown to a read that prices on it. */
function liveAccount(db: DbReader, id: AccountId): AccountDto {
  const account = getAccount(db, id);
  if (account.archived) throw new NotFoundError('account', id);
  return account;
}

/**
 * The keys taken off the task by hand once it has `kinds`: those it held and no longer does join
 * `kindsOff`, and one it has put back leaves it.
 */
function kindsOffAfter(task: TaskDto, kinds: readonly TaskKind[]): string[] {
  const now = new Set(kinds.map((k) => k.key));
  const removed = task.kinds.map((k) => k.key).filter((key) => !now.has(key));
  return [...new Set([...task.kindsOff.filter((key) => !now.has(key)), ...removed])];
}

/** A task neither done nor cancelled: the Board's marks are for these. */
function live(task: TaskDto): boolean {
  return task.status !== TaskStatus.Done && task.status !== TaskStatus.Cancelled;
}

/**
 * Records, in the builder's write, that the builder changed what the judge set: the rigor it chose, a kind
 * it added that the builder took off, or one it said no to that the builder added.
 */
function recordOverrides(
  ctx: WriteContext,
  task: TaskDto,
  rigor: Rigor | null | undefined,
  kinds: readonly TaskKind[] | undefined,
): void {
  const calls = readTaskSizing(ctx.tx, task.id)?.sizingCalls;
  if (calls === undefined) return;
  if (
    rigor !== undefined &&
    task.rigorSource === RigorSource.Judge &&
    task.rigor !== rigor &&
    calls.rigor !== null
  )
    recordJudgeOutcome(ctx, calls.rigor, JudgeOutcome.Overridden);
  if (kinds === undefined) return;
  const now = new Set(kinds.map((k) => k.key));
  const held = new Set(task.kinds.map((k) => k.key));
  for (const kind of task.kinds) {
    const call = calls.kinds[kind.key];
    if (kind.source === TaskKindSource.Judge && !now.has(kind.key) && call !== undefined)
      recordJudgeOutcome(ctx, call, JudgeOutcome.Overridden);
  }
  for (const key of now) {
    const call = calls.kinds[key];
    // Only a kind the judge answered `no` to: one an agent took off was put back, not argued with.
    if (
      !held.has(key) &&
      !task.kindsOff.includes(key) &&
      call !== undefined &&
      judgeCallSaidNo(ctx.tx, call, key)
    )
      recordJudgeOutcome(ctx, call, JudgeOutcome.Overridden);
  }
}

/** How many of a card's conversation's last messages the Inbox shows beside a question. */
const CARD_CONTEXT_MESSAGES = 3;

/** Why a running app is not stopped now, in the words the builder reads. */
const STOP_REFUSAL = {
  [StopRefusal.Pass]:
    'This app serves the pages open in the UI Workbench: finish or discard them to stop it.',
  [StopRefusal.Preview]: 'A Preview window is showing it now. Close the Preview first.',
  [StopRefusal.LiveRun]: "A task's run is using this copy. Stop the run first.",
  [StopRefusal.Share]: 'A review link is showing it. End the link to stop it.',
  [StopRefusal.Leased]: 'Something is using it right now. Try again in a moment.',
} as const;

/** Whether two targets name the same work. */
function sameTarget(a: AppTarget, b: AppTarget): boolean {
  switch (a.kind) {
    case AppTargetKind.Pass:
      return b.kind === AppTargetKind.Pass && a.passId === b.passId;
    case AppTargetKind.Task:
      return b.kind === AppTargetKind.Task && a.taskId === b.taskId;
    case AppTargetKind.Scratch:
      return b.kind === AppTargetKind.Scratch && a.projectId === b.projectId;
    case AppTargetKind.Onboarding:
      return b.kind === AppTargetKind.Onboarding && a.projectId === b.projectId;
    case AppTargetKind.Share:
      return (
        b.kind === AppTargetKind.Share && a.linkId === b.linkId && a.generation === b.generation
      );
  }
}

/** The HTTP layer's view of the daemon: reads go to the database, writes go through the state store. */
export function createServices(deps: {
  readonly state: StateStore;
  readonly clock: Clock;
  readonly bus: EventBus;
  readonly liveFrames: LiveFrames;
  readonly runner: Runner;
  readonly scheduler: Scheduler;
  /** What each queued run waits for, as the scheduler's last tick found it. */
  readonly waits: Pick<QueueWaits, 'get'>;
  readonly inbox: InboxService;
  /** Where each Slack workspace stands: Open leaves out what Waiting holds only while its workspace is connected. */
  readonly slackConnections: Pick<SlackConnections, 'connectedTeams'>;
  readonly keepAwake: KeepAwake;
  readonly bandTrial: BandTrialReview;
  /** How each base lands pull requests, as stored; the board and the settings show it. */
  readonly landingProtections: Pick<LandingProtections, 'withBatch' | 'withProject'>;
  readonly offsite: Pick<OffsiteBackup, 'status' | 'setFolder'>;
  /** Export, restore and pointing a restored project at its repository. */
  readonly dataTransfer: DataTransfer;
  readonly agentSkill: AgentSkill;
  /** The one gate in front of new lanes, for Factory's note. */
  readonly admission: Pick<Admission, 'status'>;
  /** The daemon's gate slots, whose limit Settings › Capacity reads and sets. */
  readonly gateSlots: Pick<GateSlots, 'limit' | 'setLimit'>;
  readonly status: Pick<StatusService, 'current'>;
  /** The night report: computed from the store for a window and saved as Markdown. */
  readonly nightReport: NightReportService;
  readonly updates: UpdatesService;
  /** Probes the tools and gh's login; the services keep its last answer. */
  readonly systemCheck: () => Promise<SystemCheckDto>;
  /** The login shell's environment as last read; null where none is (tests). */
  readonly loginEnv: Pick<LoginEnvReader, 'status' | 'tryAgain'> | null;
  /** The features the pinned Codex lists, or why they can't be read. */
  readonly codexFeatures: () => Promise<CodexFeaturesDto>;
  /** The pinned Claude Code and Codex, read for each request; null where none are managed. */
  readonly agents: AgentTools | null;
  readonly benchmarks: BenchmarkSync;
  /** The sync's status and the Artificial Analysis key. */
  readonly benchmarkApi: BenchmarkApiServices;
  /** The model catalogue in use, for the model list's names and runnability. */
  readonly catalogue: Pick<CatalogueSync, 'status' | 'catalogue'>;
  /** Fetches the catalogue and reads every account's list; a call during a run joins it. */
  readonly refreshModels: (opts: { readonly force: boolean }) => Promise<void>;
  /** Whether this daemon fetches the catalogue at all; off, the status says so. */
  readonly catalogueOn: boolean;
  /** Whether OpenRouter's measures may show: an OpenRouter account is picked for decisions and no kill switch is on. */
  readonly openRouterOn: () => boolean;
  /** `TENDB_JUDGE=off` or `TENDB_BENCHMARKS=off`: OpenRouter is never read. */
  readonly openRouterOff: boolean;
  readonly judge: JudgeApiServices;
  readonly decisionReplay: DecisionReplay;
  /** gh's login and the Sign In that changes it. */
  readonly github: GithubApiServices;
  /** People, the Slack connection, timers, routes and sends. */
  readonly stakeholders: StakeholderApiServices;
  readonly shape: ShapeApiServices;
  /** The conversation routes (sessions spec §10), over the explore engine. */
  readonly conversation: ConversationApiServices;
  /** A chat's own routes (sessions spec §10). */
  readonly chat: ChatApiServices;
  /** Importing a planning effort into a Plan. */
  readonly planRecord: PlanRecordServices;
  readonly knowledge: KnowledgeApiServices;
  readonly interviews: InterviewServices;
  readonly tidyDictation: DictationTidy;
  readonly thread: TaskThread;
  /** A task's attached files: kept by their hash and checked for secrets. */
  readonly attachments: Pick<
    ApiServices,
    | 'addTaskAttachment'
    | 'listTaskAttachments'
    | 'removeTaskAttachment'
    | 'taskAttachmentThumbnail'
    | 'openTaskAttachment'
    | 'listTaskLinks'
    | 'addTaskLink'
    | 'removeTaskLink'
  >;
  readonly pictures: Pictures;
  /** Runs a project's app commands in a copy made for the test, and the picture it keeps. */
  readonly commandTests: Pick<TryCopies, 'run' | 'stepOf' | 'problemOf' | 'askOf'>;
  /** The copy apps one daemon service runs. */
  readonly appRuntime: Pick<
    AppRuntime,
    'resources' | 'seen' | 'open' | 'expect' | 'waiting' | 'stop'
  >;
  /** Open the App: the project's scratch app. */
  readonly projectApp: ProjectApp;
  readonly appPreviewHealth: (projectId: ProjectId) => AppPreviewHealthDto;
  /** What 10db works out of a project's app: its run, started when a project is added. */
  readonly onboarding: Onboarding;
  readonly dataDir: string;
  /** Where no project's notes folder may be, read as one is saved. */
  readonly notesFolderPlaces: () => NotesFolderPlaces;
  /** The dev server 10db runs for a project while a pass is open. */
  readonly preview: Preview;
  /** Each pass's app in its copy, which Restart Preview starts again, and the setup action run before it. */
  readonly passApps: Pick<RunningPassApps, 'copyLog' | 'restart' | 'setupAction'>;
  /** The port the API listens on; null until it does. */
  readonly daemonPort: () => number | null;
  readonly starter: BatchStarter;
  /** Starts each Run These Now follow-up its source now lets start. */
  readonly startFollowUps: () => void;
  /** The sizing in flight, which a start from the Board, the API or a chat waits for. */
  readonly sizing: Pick<SizingService, 'settled'>;
  /** Picks the areas of a task made with none. */
  readonly areaJudge: Pick<Judge, 'off' | 'ready' | 'choose'>;
  readonly log: Logger;
  /** How long that wait is at most. */
  readonly sizingWaitMs: number;
  /** Opens a pass in the project's delivery queue (`openPass` with its lease and put-back). */
  readonly openPass: (input: PassOpenInput) => Promise<PassOpenedDto>;
  /** Takes a task out of its pass in the project's delivery queue, stopping its lane through the runner. */
  readonly takeOut: (input: TakeOutInput) => Promise<TakeOutResultDto>;
  /** Abandons a pass in the project's delivery queue, stopping its lanes through the runner. */
  readonly abandonPass: (passId: PassId) => Promise<PassAbandonedDto>;
  readonly openPassInEditor: (
    passId: PassId,
    signal: AbortSignal,
    target?: PassOpenInEditorRequest,
  ) => Promise<void>;
  readonly openTaskInEditor: (taskId: TaskId, signal: AbortSignal) => Promise<void>;
  /** Try Again on a pass's copy: queues it again from the step that failed, answers its ask or checks it again. */
  readonly retryPassCopy: (passId: PassId, answer?: AppAnswer) => void;
  /** Adds pages to an open pass in the project's delivery queue (`joinPass` with its lease and put-back). */
  readonly joinPass: (passId: PassId, input: PassJoinRequest, by: Answerer) => Promise<PassJoined>;
  /** Marks a task done by the merged pull request the builder or an agent names, once GitHub says it merged. */
  readonly markTaskDone: TaskRemovalServices['markTaskDone'];
  /** Discards a task's saved Workbench work in its project's delivery queue. */
  readonly discardKeptWork: (taskId: TaskId) => Promise<void>;
  /** As `discardKeptWork`, with a write run in the same transaction: a refusal keeps the work. */
  readonly discardKeptWorkWith: <T>(
    taskId: TaskId,
    inWrite: (ctx: WriteContext) => T,
  ) => Promise<T>;
  readonly passPullRequests: Pick<PassPullRequests, 'preview' | 'open'>;
  /** A pass's close: its lists and its confirm, which queues the close in the delivery queue. */
  readonly closes: Pick<PassCloses, 'preview' | 'close' | 'continueClose'>;
  /** Signs off a Ready page in the project's delivery queue, stopping its lane through the runner. */
  readonly signOff: (passId: PassId, taskId: TaskId) => void;
  /** Cancels a page's waiting sign-off. */
  readonly cancelSignOff: (passId: PassId, taskId: TaskId) => void;
  readonly shipper: Shipper;
  readonly accounts: AccountService;
  /** What 10db's own work counted against a project's daily ceiling today. */
  readonly autoCeiling: Pick<AutoCeiling, 'today'>;
  readonly moves: Pick<AccountMoves, 'move'>;
  /** Undo of a sign-in repair 10db started: ends its run, removes its task and restores the failed card. */
  readonly cancelSignInRepair: (projectId: ProjectId, taskId: TaskId) => Promise<void>;
  /** Where worktrees are made; a project's checkout may not overlap it. */
  readonly worktreeRoot: string;
  /** The daemon's git, for inspecting a folder before it is a project. */
  readonly git: Git;
  /** Whether origin, for the checkout at `repoPath`, has the branch. Throws when origin can't be asked. */
  readonly branchOnOrigin: (repoPath: string, branch: string) => Promise<boolean>;
  /** 10db's own places a project may not be: the data dir, the lane temp root, the worktree root. */
  readonly protectedRoots: readonly string[];
  /** Names and merges proposed areas; null leaves them named from their paths. */
  readonly areaNamer: AreaNamer | null;
  /** Projects' uploaded icons in the data directory. */
  readonly projectIcons: ProjectIcons;
  /** What listens on this Mac, for the Workbench setup's app address. */
  readonly listeners: ListenerReader;
  /** Whether something answers at a loopback address, for the Workbench setup's app address. */
  readonly probe: AddressProbe;
  /** Counts the files each watchpoint covers in a project's checkout; kept warm by the daemon. */
  readonly watchpointCoverage: Pick<WatchpointCoverageReader, 'read'>;
  /** Works out each project's hazards from its repository. */
  readonly hazards: Pick<HazardAssessor, 'assess'>;
  /** Reads each project's committed eval results and keeps the manifest an agent recorded. */
  readonly evals: EvalsService;
  /** Assesses each project's evals with a model, on add, on a commit to eval files, and on request. */
  readonly evalsAssessor: Pick<EvalsAssessor, 'assess' | 'status'>;
  /** Answers the New Eval wizard's suggest buttons with a model of the project's account. */
  readonly evalSuggester: EvalSuggester;
  /** Runs a suite's live arm when the builder presses Run. */
  readonly evalLive: EvalLiveRuns;
  readonly evalSweeps: EvalSweeps;
  /** What a suite may try, as the candidates route and a sweep's ordering read it. */
  readonly evalCandidates: (
    projectId: ProjectId,
    suiteKey: EvalSuiteKey,
  ) => Promise<EvalCandidateDto[]>;
  /** Records a new project's checkout as the daemon trusts it (lane sandbox spec D13). */
  readonly pinCheckout: (repoPath: string) => void;
  /** Settings › Trust: the switches, the builder's plugins and each project's preview. */
  readonly trust: TrustServices & ProjectTrustServices;
  /** Reads what a kind made routine by Run and Make Routine runs, once the answer has committed. */
  readonly precedents: Pick<PrecedentService, 'settleHashes'>;
  /** Settings › MCP Servers' sign-ins. */
  readonly mcpSignIns: McpSignIns;
  readonly linearSignIns: { list(): Promise<LinearSignInsDto> };
  readonly linearReads: Pick<
    LinearReadServices,
    'getLinearReads' | 'setLinearReads' | 'checkLinearReads'
  >;
  readonly connector: ServiceConnector;
  readonly figmaSignIns: { list(): Promise<FigmaSignInsDto> };
}): ApiServices & TaskRemovalServices & TaskLookupServices {
  const db = deps.state.db;
  const { projectApp } = deps;
  // What the sweep knows of the file, so one just committed counts as soon as Settings or a share asks.
  const projectFiles = {
    state: deps.state,
    git: deps.git,
    logger: deps.log,
    proposal: (projectId: ProjectId) => deps.onboarding.proposal(projectId),
    landed: (projectId: ProjectId) => deps.onboarding.landedCommit(projectId),
    proof: (projectId: ProjectId, file: Pick<ProjectFileSnapshot, 'actions' | 'copy'>) =>
      deps.onboarding.fileProof(projectId, file),
  };
  const setupActionOf = (passId: PassId): string | null => deps.passApps.setupAction(passId);
  const effectiveWatchpointsOf = (projectId: ProjectId): ProjectWatchpointsDto => {
    getProject(db, projectId);
    const entries = readProjectWatchpoints(db, projectId);
    return { effective: effectiveWatchpoints(readYourWatchpoints(db), entries), entries };
  };
  const watchpointCoverage = deps.watchpointCoverage;
  const coverageIn = (
    project: { id: ProjectId; repoPath: string },
    applying: readonly Watchpoint[],
    yours: readonly Watchpoint[],
  ): Promise<WatchpointCoverageDto> =>
    watchpointCoverage.read(project, coverageSubjects(applying, yours));
  const restarts = createFailedRestarts(deps);
  const catalogueStatus = (): CatalogueStatusDto => ({
    ...deps.catalogue.status(),
    ...(deps.catalogueOn ? {} : { lastAttempt: CatalogueAttempt.Off }),
  });
  // A turn's files are read once per pair of kept commits, which never change.
  const turnFiles = createTurnFiles(deps.git);
  // The tool check and gh's login are probed on the first request and on a recheck, never otherwise.
  let lastCheck: Promise<SystemCheckDto> | null = null;
  async function readSystemCheck(recheck: boolean): Promise<SystemCheckDto> {
    if (recheck || lastCheck === null) {
      const probing = deps.systemCheck();
      lastCheck = probing;
      // A failed probe is not remembered, so the next request tries again.
      probing.catch(() => {
        if (lastCheck === probing) lastCheck = null;
      });
    }
    // A recheck starts fetching again a copy that failed and asks upstream for its newest release; the
    // answer says a copy is fetching rather than waiting on its download.
    if (recheck) await Promise.all([deps.agents?.retry(), deps.loginEnv?.tryAgain()]);
    const checked = markGhRequired(
      await lastCheck,
      listActiveProjects(db).some((p) => p.delivery === Delivery.PullRequest),
    );
    return {
      // The pinned copies are read per request: they are fetched in the background and upstream moves on.
      ...(deps.agents
        ? withAgentStatus(checked, deps.agents.statuses(), agentUpdateSetting(db))
        : checked),
      // Read per request: a login shell that couldn't be read is tried again in the background.
      ...(deps.loginEnv === null ? {} : { loginEnv: deps.loginEnv.status() }),
      // Read per request: the tool check is kept from the first request until a recheck, but a sync can fail or recover at any time.
      benchmarkSync: syncWarning(deps.benchmarks.status()),
    };
  }

  /**
   * A task that lands in a branch other than its project's base is built from that branch, so it has
   * to be on origin; refused here, before the task exists, in the words the builder reads.
   */
  async function refuseMissingBranch(
    project: Pick<ProjectDto, 'repoPath' | 'baseBranch' | 'delivery'>,
    branch: string,
    elsewhere: string,
  ): Promise<void> {
    if (project.delivery !== Delivery.PullRequest || branch === project.baseBranch) return;
    let there: boolean;
    try {
      there = await deps.branchOnOrigin(project.repoPath, branch);
    } catch (error) {
      throw new InvalidError(
        `10db couldn't ask origin whether it has ${branch}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (!there)
      throw new InvalidError(
        `origin has no branch named ${branch}. Create it on origin, or choose another place for ${elsewhere} to land.`,
      );
  }

  const pickAreas = createTaskAreaPicker({ db, judge: deps.areaJudge, log: deps.log });

  /**
   * The task as it will be stored: the builder's areas as given, else the judge's pick or the fallback. The
   * judge is asked only with a Decisions account that answers directly: a plan login's one-shot session is
   * too slow for a create.
   */
  async function withAreas(projectId: ProjectId, given: NewTaskInput): Promise<TaskInput> {
    if (given.areas !== undefined && given.areas.length > 0)
      return { ...given, areas: given.areas };
    const areas = await pickAreas(projectId, {
      title: given.title,
      description: given.description ?? '',
      acceptanceCriteria: given.acceptanceCriteria,
    });
    return { ...given, areas };
  }

  const kindOfAccount: KindOf = (id) => findAccountRow(db, id)?.kind;

  async function makeTask(
    projectId: ProjectId,
    given: NewTaskInput,
    by: Answerer,
  ): Promise<TaskDto> {
    refuseArchived(db, projectId);
    await refuseMissingLandingBranch(getProject(db, projectId), given.landing);
    // The judge is asked after the refusals that don't need areas; the kind and rigor checks run inside the write.
    const input = await withAreas(projectId, given);
    const task = deps.state.write((ctx) => {
      refuseYours(by, newTaskYours(input, getProject(ctx.tx, projectId)));
      const known = listKinds(ctx.tx);
      const byBuilder = by === Answerer.Builder;
      const kinds = byBuilder
        ? (input.kinds ?? [])
        : (input.kinds ?? []).map(({ key }) => ({ key, source: TaskKindSource.Agent }));
      refuseRigorBelowKinds({ rigor: input.rigor ?? null, taskKinds: kinds, kinds: known });
      return insertTask(
        ctx,
        projectId,
        { ...input, kinds },
        proposePlacement(getProject(ctx.tx, projectId), {
          areas: input.areas,
          kinds: kindsOfTask(kinds, known),
          workspaceMode: input.workspaceMode,
        }),
        byBuilder ? RigorSource.Builder : RigorSource.Agent,
      );
    });
    deps.scheduler.requestTick();
    return task;
  }

  /** A close that lands the pass itself, with no pull request to leave for the builder, is a merge. */
  async function refuseHeldClose(passId: PassId, by: Answerer): Promise<void> {
    const pass = getPass(db, passId);
    if (!(await landsAtClose(deps, pass))) return;
    // A pass's batch never merges by itself, so whether work is held is asked of its tasks.
    const held = listPassTasks(db, passId).some((task) => task.landing.kind === 'hold');
    refuseHeldMerge(by, getProject(db, pass.projectId), held);
  }

  /**
   * A failure still waiting for 10db that someone other than the builder settles without answering its card closes
   * before the builder was told, so Activity says who did what.
   */
  const tellSettledUnseen = (
    card: InboxItemDto | undefined,
    settled: {
      readonly what: string;
      readonly by: Answerer | undefined;
      readonly note?: string | undefined;
    },
  ): void => {
    const { what, by, note } = settled;
    if (card === undefined || !isWaitingCard(card)) return;
    if (by === undefined || by === Answerer.Builder) return;
    deps.state.write((ctx) => {
      postWaitingSettledNotice(ctx, card, { what, by, note });
    });
  };

  /** A sweep with the task Switch to its winner already filed, so a reopened window links it. */
  const withSwitchTask = (sweep: EvalSweepDto): EvalSweepDto => ({
    ...sweep,
    switchTask:
      sweep.winner === null
        ? null
        : filedEvalTask(db, FiledEvalTask.switchTo(sweep.projectId, sweep.suiteKey, sweep.winner)),
  });

  /** The project's catch-all area, or its first, for a task whose files name none. */
  const fallbackAreas = (project: ProjectDto): string[] => [
    (project.areas.find((a) => a.catchAll === true) ?? project.areas[0])?.name ?? '',
  ];

  async function fileNewEvalTask(projectId: ProjectId, request: NewEvalBody): Promise<TaskDto> {
    const project = getProject(db, projectId);
    const draft = await deps.evals.draftTask(projectId, project.repoPath, request);
    // The task works in the areas the behavior's files fall in.
    const named = new Set(
      request.where.flatMap((path) => classifyPath(path, project.areas, []).areas),
    );
    const task = {
      title: draft.title,
      why: draft.why,
      description: draft.description,
      acceptanceCriteria: [...draft.acceptanceCriteria],
      areas: named.size > 0 ? [...named] : fallbackAreas(project),
    };
    return makeTask(projectId, task, Answerer.Agent);
  }

  async function fileSwitchTask(
    projectId: ProjectId,
    suiteKey: EvalSuiteKey,
    request: EvalSwitchBody,
  ): Promise<TaskDto> {
    const project = getProject(db, projectId);
    const draft = await deps.evals.draftSwitch(projectId, project.repoPath, suiteKey, request);
    // A covered glob names its folder by the literal text before its first wildcard.
    const named = new Set(
      draft.coveredPaths.flatMap(
        (glob) => classifyPath(glob.split(/[*?[{]/u)[0] ?? '', project.areas, []).areas,
      ),
    );
    const task = {
      title: draft.title,
      why: draft.why,
      description: draft.description,
      acceptanceCriteria: [...draft.acceptanceCriteria],
      areas: named.size > 0 ? [...named] : fallbackAreas(project),
    };
    return makeTask(projectId, task, Answerer.Agent);
  }

  async function refuseMissingLandingBranch(
    project: ProjectDto,
    landing: TaskLanding | undefined,
  ): Promise<void> {
    if (landing?.kind !== 'branch') return;
    await refuseMissingBranch(project, landing.branch, 'this task');
  }

  /** The same refusal for a project default that names a branch, when a patch or a new project sets it. */
  async function refuseMissingDefaultBranch(
    project: Pick<ProjectDto, 'repoPath' | 'baseBranch' | 'delivery' | 'landing' | 'landingBranch'>,
    patch: Pick<ProjectPatch, 'landing' | 'landingBranch' | 'delivery' | 'baseBranch'>,
  ): Promise<void> {
    if (patch.landing === undefined && patch.landingBranch === undefined) return;
    const landing = patch.landing ?? project.landing;
    const branch = patch.landingBranch ?? project.landingBranch;
    if (landing !== ProjectLanding.Branch || branch === null) return;
    await refuseMissingBranch(
      {
        repoPath: project.repoPath,
        baseBranch: patch.baseBranch ?? project.baseBranch,
        delivery: patch.delivery ?? project.delivery,
      },
      branch,
      'new tasks',
    );
  }
  /** Saves a project's settings as the one who asked may. */
  async function saveProject(
    id: ProjectId,
    patch: ProjectPatch,
    {
      by,
      agent = null,
      mayWrite,
    }: {
      readonly by: Answerer;
      /** The agent whose change Activity tells in the same write; null when nothing is to be told. */
      readonly agent?: AgentCaller | null;
      /** Sees the project as the write is about to change it, and throws to stop it. */
      readonly mayWrite?: (project: ProjectDto) => void;
    },
  ): Promise<ProjectDto> {
    const { workbenchRevision, ...projectPatch } = patch;
    // A page loaded at 10db's own port would reach its API with the dev session.
    const port = deps.daemonPort();
    if (projectPatch.appUrl != null && port !== null && isDaemonAddress(projectPatch.appUrl, port))
      throw new InvalidError(APP_URL_IS_DAEMON);
    await refuseMissingDefaultBranch(getProject(db, id), projectPatch);
    const setupApply =
      workbenchRevision === undefined
        ? null
        : {
            revision: workbenchRevision,
            source: await readWorkbenchSetupSource(db, deps.git, id),
          };
    // Read after the last wait, so the write below changes the project this was judged against.
    const before = getProject(db, id);
    refuseYours(by, projectPatchYours(projectPatch, before, kindOfAccount));
    mayWrite?.(before);
    const tell = (ctx: WriteContext) => {
      if (agent !== null) agentChanges.tellSettings(ctx, before, Object.keys(patch), agent);
    };
    const saved =
      projectPatch.accountId === undefined
        ? deps.state.write((ctx) => {
            if (setupApply !== null)
              requireWorkbenchRevision(ctx, id, setupApply.source, setupApply.revision);
            const project = patchProject(ctx, id, projectPatch);
            tell(ctx);
            return project;
          })
        : // The account through the move, with the other fields in the same write.
          deps.moves.move(
            id,
            projectPatch.accountId,
            { cause: MoveCause.Builder },
            {
              patch: projectPatch,
              // In the move's write, so the change and its line stand or fall together.
              inWrite: tell,
            },
          );
    // A fix in Settings closes the card of a harness choice the table refuses, without a restart.
    reconcileRefusedPairs(deps.state, saved, deps.log);
    // The lane pull runs after a tick, so Auto-start turned on or given more room starts at once.
    if (
      saved.autoStart &&
      (projectPatch.autoStart !== undefined || projectPatch.autoStartPerDay !== undefined)
    )
      deps.scheduler.requestTick();
    return saved;
  }
  const agentChanges = createAgentChanges({ state: deps.state, log: deps.log });
  const activityActions = createActivityActions({
    state: deps.state,
    // Undo puts a project back on the account 10db moved it from, as the builder's own move does.
    moves: {
      moveProject: (projectId, accountId) => {
        deps.moves.move(projectId, accountId, { cause: MoveCause.Builder });
      },
      // Undo forgets the pair's record only; no claim moves back.
      forgetClaimDeadlock: (a, b) => {
        const found = deps.state.write((ctx) => dropPair(ctx, a, b));
        if (!found) throw new ConflictError('This claim deadlock has no record any more');
      },
      cancelSignInRepair: deps.cancelSignInRepair,
      // Undo makes a removed hand-made worktree again from its branch and copies its saved files back.
      restoreWorktree: (action) =>
        undoHandMadeRemoval({ state: deps.state, git: deps.git }, action),
      // The same save as Settings makes, so it checks what a save checks.
      restoreProjectFields: async (action, by) => {
        const project = getProject(db, action.projectId);
        const unchanged = (now: ProjectDto) => {
          refuseChangedSince(db, now, action.fields);
        };
        unchanged(project);
        await saveProject(project.id, patchBack(action, project), { by, mayWrite: unchanged });
      },
    },
  });
  /** What was found of a project's evals, with where 10db's own assessment of them stands. */
  async function readEvalsPage(projectId: ProjectId): Promise<EvalsDto> {
    const read = await deps.evals.read(projectId, getProject(db, projectId).repoPath);
    return { ...read, assessment: deps.evalsAssessor.status(projectId) };
  }
  /** The task's latest run when it ended holding only its branch, else null. */
  const heldRunOf = (taskId: TaskId): WorkstreamId | null => {
    const run = latestWorkstreamOf(db, taskId);
    return run !== undefined && endedOnBranch(run) ? run.id : null;
  };
  return {
    // Computed per read: one indexed query per project, and the board reads the list once per change.
    listProjects: () => {
      const now = deps.clock.now();
      const since = new Date(
        now.getTime() - OVERRIDE_WINDOW_DAYS * 24 * 60 * 60 * 1000,
      ).toISOString();
      return listProjectViews(db).map((p) => {
        const project = deps.landingProtections.withProject({
          ...p,
          authoringPrompts: authoringPrompts(answeredAssumptionsSince(db, p.id, since), now),
        });
        return {
          ...project,
          currentBatch:
            project.currentBatch === null
              ? null
              : deps.landingProtections.withBatch(project.currentBatch),
          openBatches: project.openBatches.map(deps.landingProtections.withBatch),
        };
      });
    },
    listArchivedProjects: () => listArchivedProjects(db),
    archiveProject(projectId) {
      refuseArchiveWhileRunning(db, projectId);
      // The preview and the hazard look stop on the change this write announces.
      deps.state.write((ctx) => {
        archiveProject(ctx, projectId);
      });
      // Its run, copy, picture and record go with it.
      deps.onboarding.forget(projectId).catch((error: unknown) => {
        deps.log.warn({ err: error, projectId }, 'onboarding could not forget an archived project');
      });
      // A live eval is the builder's spend in this checkout: it ends with the project's work, its stop command run
      // in the background. Both always run, so a sweep that fails to stop never leaves its live run going; each
      // settles on its own and its failure is the stop's own to record.
      void Promise.allSettled([
        deps.evalSweeps.stopProject(projectId),
        deps.evalLive.stopProject(projectId),
      ]);
    },
    restoreProject(projectId) {
      deps.state.write((ctx) => {
        restoreProject(ctx, projectId);
      });
    },
    setProjectIcon: (projectId, bytes) => deps.projectIcons.set(projectId, bytes),
    removeProjectIcon: (projectId) => deps.projectIcons.remove(projectId),
    moveProjectTasks(projectId, input: PlacementMoveRequest): OpenTaskMove {
      refuseArchived(db, projectId);
      const project = getProject(db, projectId);
      // A task with a join pending keeps its placement, as a single rule move does; so does one the
      // project's copies could not take, which would only start in Your folder again.
      // A task whose plan cannot be made yet (no areas, a step over the ceiling) stays with that as its
      // reason: one such task must not fail the move for every other.
      const unfit = (taskId: TaskId): string | null => {
        try {
          return deps.starter.copyUnfit(project, getTask(db, taskId));
        } catch (error) {
          return error instanceof Error ? error.message : String(error);
        }
      };
      const skip = (taskId: TaskId) =>
        deps.starter.joiningProblem(taskId) ??
        (project.delivery === Delivery.Local && project.workspaceMode === WorkspaceMode.Worktree
          ? unfit(taskId)
          : null);
      if (input.dryRun === true) return { dryRun: true, ...openTasksToMove(db, projectId, skip) };
      return deps.state.write((ctx) => moveOpenTasks(ctx, projectId, skip));
    },
    projectIcon: (projectId) => deps.projectIcons.read(projectId),
    async createProject(input, by) {
      const asked = ProjectInput.parse(input);
      refuseYours(by, newProjectYours(asked, defaultAccountId(db), kindOfAccount));
      if (!existsSync(join(asked.repoPath, '.git'))) {
        throw new InvalidError(`${asked.repoPath} is not a git repository`);
      }
      // Stored by real path: a registered path that leads elsewhere later is refused as moved.
      const config = { ...asked, repoPath: realpathSync.native(asked.repoPath) };
      if (checkoutConflictsWithRoot(deps.worktreeRoot, config.repoPath)) {
        throw new InvalidError(
          `${config.repoPath} overlaps the worktree root ${deps.worktreeRoot}: a checkout may not contain it or lie inside it. Set TENDB_WORKTREE_ROOT to a directory elsewhere.`,
        );
      }
      await refuseMissingDefaultBranch(
        { ...config, landingBranch: null, landing: ProjectLanding.Merge },
        config,
      );
      const filled = await withConventionalCommands(config);
      const project = deps.state.write((ctx) => insertProject(ctx, filled));
      deps.pinCheckout(project.repoPath);
      // A repository that already has a `10db.json` runs by it from the start.
      await refreshProjectFile(projectFiles, project.id);
      // The registries the project's own files name are allowed from the start; reading them runs nothing.
      allowFoundHosts(deps.state, project.id, await findRegistryHosts(project.repoPath));
      // Add Project finishes at once: the run reads the repository behind it.
      deps.onboarding.start(project.id, OnboardingWhy.AddProject, { repair: true });
      return getProject(db, project.id);
    },
    listTasks: (projectId) => listTasks(db, projectId),
    listTaskWindow(projectId, reach) {
      const window = readTaskWindow(db, projectId);
      const kept = windowTaskIds(window.places, reach);
      // The card's paperclip: how many files and links a task carries, counted in the query.
      const carried = countTaskAttachments(db, projectId);
      const reportsToLinear = worksFromLinear(db, projectId);
      // Inherited Linear links can reach a parent outside the window. Other projects hydrate only rows returned.
      const all = window.tasks(reportsToLinear ? undefined : kept);
      // A chain's parents may be outside the window, so its depths are read from the whole list.
      const depths = prerequisiteDepths(window.descriptions);
      // Why Auto-start passes over a task, by the last read of its Linear issue.
      const holds = linearStartHolds(db, all);
      const tasks = all
        .filter((t) => kept.has(t.id))
        .map((t) => {
          const attachmentCount = carried.get(t.id);
          const prerequisiteDepth = live(t) ? depths.get(t.id) : undefined;
          const autoStartHold = live(t) ? holds.get(t.id) : undefined;
          return {
            ...t,
            ...(attachmentCount === undefined ? {} : { attachmentCount }),
            ...(prerequisiteDepth === undefined ? {} : { prerequisiteDepth }),
            ...(autoStartHold === undefined ? {} : { autoStartHold }),
          };
        });
      if (!reportsToLinear) return tasks;
      // The Board marks a live task that reports to no Linear issue, its own or its source's. A source may be
      // outside the window, so the whole list is what the chains are read from.
      const unlinked = tasksWithoutLinearLink(db, projectId, all);
      return tasks.map((t) =>
        live(t) && t.external == null && unlinked.has(t.id)
          ? { ...t, linearUnlinked: true as const }
          : t,
      );
    },
    createTask: makeTask,
    newEvalTask(projectId, request) {
      const key =
        request.origin === NewEvalOrigin.PickModels && request.suiteKey !== undefined
          ? FiledEvalTask.pickModels(projectId, request.suiteKey)
          : null;
      return fileEvalTaskOnce(deps.state, key, () => fileNewEvalTask(projectId, request));
    },
    switchEvalModel(projectId, suiteKey, request) {
      return fileEvalTaskOnce(
        deps.state,
        FiledEvalTask.switchTo(projectId, suiteKey, request.model),
        () => fileSwitchTask(projectId, suiteKey, request),
      );
    },
    holdTask: (taskId, byAgent) =>
      deps.state.write((ctx) =>
        holdTask(ctx, taskId, byAgent ? HoldReason.Agent : HoldReason.Builder),
      ),
    settleSizing: (taskIds) => deps.sizing.settled(taskIds, deps.sizingWaitMs),
    startTask(taskId, input, opts) {
      refuseArchived(db, getTask(db, taskId).projectId);
      if (opts?.byAgent === true)
        refuseAgentStart(db, taskId, input?.fresh === true, opts.afterDependencies === true);
      // A held task already has its run, and its batch and worktree if it has them: it only queues again.
      const held = latestWorkstreamOf(db, taskId);
      if (held?.state === WorkstreamState.Held) {
        const workstream = deps.state.write((ctx) => {
          const resumed = resumeTask(ctx, taskId);
          // A run recovery held for stopping 10db while starting is the builder's to start again.
          withdrawStartHoldCard(ctx, held);
          return resumed;
        });
        deps.scheduler.requestTick();
        return { kind: 'workstream', workstream };
      }
      // A failed run in an open batch is run again in it, as the failure card's Retry does, unless
      // the builder asked to start over: then the batch holding only that attempt ends first. The same
      // when the task's placement moved since: a retry would stay in the batch, where the task no
      // longer runs, so it starts over in its new placement, unless its landing holds it there, which
      // supersede refuses saying so.
      let left: BatchId | null = null;
      if (input?.fresh || restarts.placementMoved(taskId)) left = restarts.supersede(taskId, opts);
      else {
        const retried = restarts.continueRun(taskId);
        if (retried) {
          deps.scheduler.requestTick();
          return { kind: 'workstream', workstream: retried };
        }
      }
      // Here a new run replaces the failed one, whether the builder started over or its batch
      // couldn't take it again (none, or no longer open).
      const superseded: WorkstreamId | null =
        held?.state === WorkstreamState.Failed ? held.id : null;
      const project = getProject(db, getTask(db, taskId).projectId);
      // A task placed in a separate copy of a local project is cut a batch, as a pull-request task is.
      const task = getTask(db, taskId);
      // One that cannot be a copy (no review step, a deps hazard, off the base, no gate, copies off)
      // moves to Your folder with the reason and starts there.
      const unfit =
        project.delivery === Delivery.Local && task.workspaceMode === WorkspaceMode.Worktree
          ? deps.starter.copyUnfit(project, task)
          : null;
      if (unfit !== null)
        deps.state.write((ctx) =>
          placeTaskByRule(ctx, taskId, { workspaceMode: WorkspaceMode.Shared, reason: unfit }),
        );
      const inCopy =
        project.delivery === Delivery.Local &&
        unfit === null &&
        task.workspaceMode === WorkspaceMode.Worktree;
      const started: TaskStarted =
        project.delivery === Delivery.PullRequest || inCopy
          ? { kind: 'batch', batch: deps.starter.startTask(taskId, opts) }
          : { kind: 'workstream', workstream: startTaskWithPlan(deps.state, taskId, opts) };
      // The batch it left no longer waits on the attempt it started over from.
      if (left) deps.shipper.checkBatch(left);
      // The failed run is left behind by the new one; its card's Retry would be refused.
      if (superseded) deps.inbox.cancelForWorkstream(superseded);
      deps.scheduler.requestTick();
      return started;
    },
    runNext(taskId) {
      const result = deps.state.write((ctx) => runNext(ctx, taskId));
      deps.scheduler.requestTick();
      return result;
    },
    startBatch(projectId, input, opts) {
      refuseArchived(db, projectId);
      return deps.starter.startBatch(projectId, input, opts);
    },
    // The store lists oldest first; the API answers newest first.
    listBatchWindow(projectId, reach) {
      if (reach.history === true)
        return windowBatches(listBatches(db, { projectId }), [], new Set(), reach).map(
          deps.landingProtections.withBatch,
        );
      const places = listTaskWindowPlaces(db, projectId);
      const inWindow = windowTaskIds(places, reach);
      const leftOut = new Set(places.filter((t) => !inWindow.has(t.id)).map((t) => t.id));
      return windowBatches(
        listBatches(db, { projectId }),
        listWorkstreamPlaces(db, { projectId }),
        leftOut,
        reach,
      ).map(deps.landingProtections.withBatch);
    },
    async openPass(projectId, input, by) {
      refuseArchived(db, projectId);
      let opened: PassOpenedDto;
      try {
        opened = await deps.openPass({
          projectId,
          name: input.name,
          taskIds: input.taskIds,
          ...(input.pageCap === undefined ? {} : { pageCap: input.pageCap }),
          ...(input.pages === undefined ? {} : { pages: input.pages }),
          ...(input.goalId === undefined ? {} : { goalId: input.goalId }),
          ...(input.model === undefined ? {} : { model: input.model }),
          ...(input.effort === undefined ? {} : { effort: input.effort }),
          send: { firstMessage: input.firstMessage, by },
        });
      } catch (error) {
        throw openFailure(error);
      }
      deps.scheduler.requestTick();
      return { ...opened, waiting: [...opened.waiting] };
    },
    async takeOutPage(passId, taskId, input) {
      const pass = getPass(db, passId);
      const task = getTask(db, taskId);
      if (pass.state !== PassState.Open)
        throw new ConflictError(
          `"${pass.name}" is ${pass.state.toLowerCase()}: a page is removed only while it is open`,
        );
      if (passHoldingTask(db, task)?.id !== passId)
        throw new ConflictError(`${task.title} is not one of the pages of "${pass.name}"`);
      // A Drop is taken only for a change of the page the preview offers it for.
      const offered = new Map(
        (await sharedUnlanded(deps, { passId, taskId })).map((c) => [c.seq, c.dropRefusal]),
      );
      for (const choice of input.shared) {
        if (choice.choice !== SharedChoiceKind.Drop) continue;
        if (!offered.has(choice.seq))
          throw new ConflictError(
            `Shared change ${String(choice.seq)} is not one of ${task.title}'s that has not landed`,
          );
        const refused = offered.get(choice.seq);
        if (refused)
          throw new ConflictError(
            `Shared change ${String(choice.seq)} cannot be dropped: ${refused}`,
          );
      }
      return deps.takeOut({
        taskId,
        within: TakeOutWithin.Alone,
        shared: input.shared,
        discard: input.discard,
      });
    },
    async takeOutPreview(passId, taskId) {
      const pass = getPass(db, passId);
      const task = getTask(db, taskId);
      if (passHoldingTask(db, task)?.id !== passId)
        throw new ConflictError(`${task.title} is not one of the pages of "${pass.name}"`);
      return { shared: await sharedUnlanded(deps, { passId, taskId }) };
    },
    abandonPass(passId) {
      const pass = getPass(db, passId);
      if (!OPEN_PASS_STATES.includes(pass.state))
        throw new ConflictError(
          `"${pass.name}" is ${pass.state.toLowerCase()}: pages can be discarded only while they are open or closing`,
        );
      return deps.abandonPass(passId);
    },
    openPassInEditor: (passId, signal, target) => deps.openPassInEditor(passId, signal, target),
    retryPassCopy: (passId, answer) => {
      deps.retryPassCopy(passId, answer);
    },
    livePasses: () => listLivePasses(db).map((pass) => passView(db, pass.id, setupActionOf)),
    passStart: (projectId) =>
      passStartPreview(
        {
          db,
          git: deps.git,
          gateCallsDocker: (project) => gateCallsDocker(deps.git, project),
          appProject: (project) => {
            const draft = deps.onboarding.passDraft(project.id);
            return draft === null
              ? project
              : withDraftFile(project, draft, deps.onboarding.get(project.id)?.profile ?? null);
          },
        },
        projectId,
      ),
    async addPassPages(passId, input, by) {
      await deps.joinPass(passId, input, by);
      deps.scheduler.requestTick();
      return passView(db, passId, setupActionOf);
    },
    discardKeptWork: (taskId) => deps.discardKeptWork(taskId),
    openChecks: (taskId) => openChecksOf(db, getTask(db, taskId).id),
    shipTogether: (taskId) => shipTogetherOf(db, getTask(db, taskId).id),
    async splitPullRequest(taskId) {
      refuseArchived(db, getTask(db, taskId).projectId);
      const batches = await splitShipTogether(
        {
          state: deps.state,
          cancel: (id) => deps.runner.cancel(id),
          startApart: (projectId, input, apart) => deps.starter.startApart(projectId, input, apart),
          inbox: deps.inbox,
          shipper: deps.shipper,
        },
        taskId,
      );
      deps.scheduler.requestTick();
      return batches;
    },
    goalPassPages: (goalId) => goalPassPages({ db, git: deps.git }, goalId),
    taskTurns: (taskId) => taskTurns({ db, git: deps.git, files: turnFiles }, taskId),
    turnFileDiff: (taskId, turnId, path) =>
      turnFileDiff({ db, git: deps.git }, taskId, turnId, path),
    turnActivity: (turnId) => turnLog(db, turnId),
    passCopyLog: async (passId) => {
      const { state } = getPass(db, passId).copy;
      if (state !== PassCopyState.Starting) return { tail: '' };
      return { tail: await deps.passApps.copyLog(passId) };
    },
    openedTurn: (taskId, turnId) => {
      openTurn(deps.state, taskId, turnId);
    },
    workbenchSetup: async (projectId, signal) => {
      const source = await readWorkbenchSetupSource(db, deps.git, projectId);
      const { project } = source;
      const areas = await proposeSetupAreas(
        { git: deps.git },
        project,
        source.open,
        signal,
        source.head ?? undefined,
      );
      const pages = areas.proposed.filter((a) => a.role === AreaRole.Page).map((a) => a.globs);
      const settingsCommit = source.originBase ?? source.head;
      const suggested = await suggestSettings(
        {
          git: deps.git,
          listeners: deps.listeners,
          probe: deps.probe,
          asker: deps.areaNamer,
          daemonPort: deps.daemonPort,
          clock: deps.clock,
        },
        project,
        pages,
        signal,
        settingsCommit === null
          ? undefined
          : { commit: settingsCommit, fromOrigin: source.originBase !== null },
      );
      return {
        revision: source.revision,
        current: { areas: project.areas, leftOutPages: project.leftOutPages },
        areas,
        ...suggested,
      };
    },
    areaOverlaps: async (projectId) => {
      const project = getProject(db, projectId);
      return areaOverlaps(await readTrackedFiles(project.repoPath), project);
    },
    passClosePreview: (passId) => deps.closes.preview(passId),
    async closePass(passId, input, by) {
      if (input.pages.some((page) => page.choice === PassClosePageChoice.SignOff))
        refuseApproval(by);
      await refuseHeldClose(passId, by);
      return deps.closes.close(passId, input);
    },
    async continueClose(passId, by) {
      await refuseHeldClose(passId, by);
      return deps.closes.continueClose(passId);
    },
    signOffPage: (passId, taskId) => {
      deps.signOff(passId, taskId);
    },
    cancelSignOff: (passId, taskId) => {
      deps.cancelSignOff(passId, taskId);
    },
    passPullRequest: (passId) => deps.passPullRequests.preview(passId),
    openPassPullRequest: (passId, input) => deps.passPullRequests.open(passId, input),
    async sendToAgent(taskId, noticeId, by) {
      const task = getTask(db, taskId);
      const message = TaskMessageId.safeParse(noticeId);
      const onThread =
        message.success &&
        listTaskThread(db, taskId).some(
          (m) => m.id === message.data && m.kind === TaskMessageKind.Notice,
        )
          ? offeredText(db, message.data)
          : null;
      const pass = passHoldingTask(db, task);
      const inHeader =
        pass === undefined
          ? null
          : (getPassProgress(db, pass.id).notices.find((n) => n.id === noticeId && n.sendable)
              ?.text ?? null);
      const text = onThread ?? inHeader;
      if (text === null) throw new ConflictError('That notice offers nothing to send to the agent');
      // A thread notice is sent once: its offer is taken as it is sent, and put back if the send fails.
      const offered = message.success && onThread !== null ? message.data : null;
      // A go-ahead names a call of this pass's page; with no open pass there is nothing to approve.
      const allowThis = offered !== null && isAllowThisOffer(db, offered);
      if (allowThis) refuseApproval(by);
      if (allowThis && pass?.state !== PassState.Open)
        throw new ConflictError('That go-ahead can only go to a page open in the UI Workbench');
      if (offered !== null && deps.state.write((ctx) => takeOffer(ctx, offered)) === null)
        throw new ConflictError('That notice was sent to the agent already');
      try {
        // Sent by whoever pressed: an agent's press asks for nothing in the builder's name.
        return await deps.thread.postTaskMessage(taskId, { text, pictures: [] }, by);
      } catch (error) {
        if (offered !== null)
          deps.state.write((ctx) => {
            // A pass that closed while the send was pending has dropped its go-aheads for good.
            if (!allowThis) offerToAgent(ctx, offered, text);
            else if (passHoldingTask(ctx.tx, getTask(ctx.tx, taskId))?.state === PassState.Open)
              offerAllowThis(ctx, offered, text);
          });
        throw error;
      }
    },
    async stopPage(taskId) {
      const task = getTask(db, taskId);
      const pass = passHoldingTask(db, task);
      if (pass?.state !== PassState.Open)
        throw new ConflictError(`${task.title} is not a page open in the UI Workbench`);
      if (task.workstreamId === null) return;
      // A turn running, or a lane starting one: a page waiting for the builder is left as it is.
      const working =
        openPassTurn(db, taskId) !== undefined ||
        (deps.runner.isRunning(task.workstreamId) &&
          getWorkstream(db, task.workstreamId).state !== WorkstreamState.WaitingHuman);
      if (working) await deps.runner.stopPassLane(task.workstreamId);
    },
    listGoals: (projectId) => listGoalSummaries(db, projectId),
    listQaChecklist: (projectId, goalId) => {
      getProject(db, projectId);
      if (goalId !== null) getGoal(db, goalId);
      return listQaChecklist(db, { projectId, goalId });
    },
    setQaChecklistItemDone: (id, done) =>
      deps.state.write((ctx) => setQaChecklistItemDone(ctx, id, done)),
    metrics: (projectId, days) => {
      getProject(db, projectId);
      const config = getJudgeConfig(db);
      const account = config.accountId === null ? undefined : findAccountRow(db, config.accountId);
      const answers =
        !deps.openRouterOff &&
        account !== undefined &&
        !account.archived &&
        runsDecisions(account.kind);
      const acceptance: AcceptanceChecking = !answers
        ? { on: false, reason: 'no_account' }
        : !config.enabled || !config.decisions[JudgeDecision.Acceptance].enabled
          ? { on: false, reason: 'off' }
          : { on: true };
      return { ...projectMetrics(db, projectId, deps.clock.now(), days), acceptance };
    },
    // The view mark advances in the same transaction that reads the window it closes.
    openGoalDigest: (goalId) => deps.state.write((ctx) => openGoalDigest(ctx, goalId)),
    shipBatch(id, by) {
      const batch = getBatch(db, id);
      const project = getProject(db, batch.projectId);
      if (project.delivery === Delivery.Local) refuseHeldMerge(by, project, !batch.autoMerge);
      return deps.shipper.ship(id);
    },
    abandonBatch(id, answerer) {
      const waiting = findOpenByFoldKey(db, getBatch(db, id).projectId, shipFailureFoldKey(id));
      const batch = deps.shipper.abandon(id);
      tellSettledUnseen(waiting, { what: 'abandoned the batch', by: answerer });
      return batch;
    },
    adoptGoal: (projectId, input) => adoptGoal(deps, projectId, input),
    getGoal: (id) => getGoal(db, id),
    updateGoal: (id, patch) => deps.state.write((ctx) => updateGoal(ctx, id, patch)),
    listWorkstreams({ active, reach, batchId }) {
      const live = new Set(listActiveProjects(db).map((p) => p.id));
      const states = active ? { states: ACTIVE_STATES } : {};
      // One batch's runs are few and asked for by name, so they need no window.
      const filter =
        batchId !== undefined
          ? { batchId, ...states }
          : active
            ? states
            : runListFilter(db, live, reach);
      const stops = new Map(listStoppedRuns(db).map(({ id, run }) => [id, run]));
      return (
        listWorkstreams(db, filter)
          .filter((w) => live.has(w.projectId))
          // The summary schema drops the step rows: the list stays small and a run's own read carries them.
          .map((run) =>
            WorkstreamSummaryDto.parse({
              ...run,
              wait: deps.waits.get(run.id) ?? null,
              stopped: stopOf(run, stops.get(run.id)),
            }),
          )
      );
    },
    readWorkstream(id) {
      const run = getWorkstream(db, id);
      return {
        ...run,
        wait: deps.waits.get(id) ?? null,
        stopped: stopOf(run, readStoppedRun(db, id)),
      };
    },
    async cancelWorkstream(id) {
      await deps.runner.cancel(id);
      return getWorkstream(db, id);
    },
    workstreamChanges: async (id, scope) => {
      const turns =
        scope === undefined ? null : await passTurnChanges({ db, git: deps.git }, id, scope);
      return turns ?? workstreamChanges({ db, git: deps.git }, id);
    },
    taskSession: (taskId) => taskSession(db, taskId),
    listWorkstreamSkips(id) {
      getWorkstream(db, id);
      return listSkipsForWorkstream(db, id);
    },
    runSkippedCalls(id, makeRoutine = false) {
      getWorkstream(db, id);
      const madeRoutine: { programKey: string; scope: PrecedentScope }[] = [];
      const followUp = deps.state.write((ctx) =>
        runSkippedCalls(
          ctx,
          id,
          makeRoutine
            ? (kind) => {
                madeRoutine.push(kind);
              }
            : undefined,
        ),
      );
      deps.startFollowUps();
      // What each kind runs is read once the write has committed.
      if (madeRoutine.length > 0)
        void deps.precedents.settleHashes(followUp.projectId, madeRoutine);
      return followUp;
    },
    retryWorkstream(id, note, answerer) {
      const waiting = openFailedCardFor(db, getWorkstreamRow(db, id));
      const theirs = answerer === Answerer.Agent && note !== undefined ? fromAgent(note) : note;
      const ws = deps.starter.retry(id, theirs);
      tellSettledUnseen(waiting, { what: 'retried the run', by: answerer, note });
      deps.scheduler.requestTick();
      return ws;
    },
    listInbox({ states }) {
      const live = new Set(listActiveProjects(db).map((p) => p.id));
      return listInbox(db, states ? { states } : {}).filter((i) => live.has(i.projectId));
    },
    pageInbox: (query) =>
      pageInbox(db, query, {
        connectedTeams: deps.slackConnections.connectedTeams(),
      }),
    pageActivity: (query) => pageActivity(db, query),
    activityAttention: () => readActivityAttention(db),
    markActivitySeen: () => {
      deps.state.write((ctx) => {
        clearActivityAttention(ctx);
      });
    },
    ruleStats(query) {
      const now = deps.clock.now();
      const since = new Date(now.getTime() - RULE_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();
      return { since, rules: ruleStats(db, { projectId: query.project ?? null, now }) };
    },
    tellAgentChange: agentChanges.tell,
    undoActivity(seq, by) {
      const undo = getPostedNotice(db, seq)?.data.decision?.undo;
      if (undo?.state === 'undoable')
        refuseYours(
          by,
          undoYours(undo.action, {
            project: (id) => getProject(db, id),
            patchBack,
            kindOf: kindOfAccount,
          }),
        );
      return activityActions.undo(seq, by);
    },
    askNextTime: (seq, asking) => {
      activityActions.askNextTime(seq, asking);
    },
    inboxCardContext: (id) => inboxCardContext(db, id, CARD_CONTEXT_MESSAGES),
    answerInbox(id, answer, answerer) {
      const item = deps.inbox.answer(id, answer, answerer);
      deps.scheduler.requestTick();
      return item;
    },
    eventsAfter: (after, limit) => listEventsAfter(db, after, limit),
    subscribe: (listener) => deps.bus.subscribe(listener),
    subscribeLive: (listener) => deps.liveFrames.subscribe(listener),
    codexFeatures: () => deps.codexFeatures(),
    systemCheck: ({ recheck }) => readSystemCheck(recheck),
    setAgentUpdates: async (enabled) => {
      setAgentUpdateChoice(deps.state, enabled);
      // Turned on, upstream is asked at once rather than at the next poll.
      if (agentUpdateSetting(db).enabled) await deps.agents?.retry();
      return readSystemCheck(false);
    },
    fetchAgentAgain: async (tool) => {
      await deps.agents?.fetchAgain(tool);
      return readSystemCheck(false);
    },
    yourWatchpoints: () => readYourWatchpoints(db),
    setYourWatchpoints(watchpoints) {
      deps.state.write((ctx) => {
        writeYourWatchpoints(ctx, watchpoints);
      });
      return readYourWatchpoints(db);
    },
    projectWatchpoints: (projectId) => effectiveWatchpointsOf(projectId),
    setProjectWatchpoints(projectId, entries) {
      getProject(db, projectId);
      deps.state.write((ctx) => {
        writeProjectWatchpoints(ctx, projectId, entries);
      });
      return effectiveWatchpointsOf(projectId);
    },
    watchpointHits: (id) => watchpointHitsOf(db, id),
    watchpointCoverage: (projectId) =>
      coverageIn(
        getProject(db, projectId),
        effectiveWatchpointsOf(projectId).effective,
        readYourWatchpoints(db),
      ),
    yourWatchpointCoverage: async () => {
      const yours = readYourWatchpoints(db);
      return sumCoverage(
        await Promise.all(listActiveProjects(db).map((project) => coverageIn(project, yours, []))),
        coverageSubjects(yours),
      );
    },
    watchpointCost: (projectId) => {
      if (projectId !== null) getProject(db, projectId);
      return watchpointCost(db, deps.clock.now(), projectId ?? undefined);
    },
    bandTrial: () => deps.bandTrial.view(db),
    keepAwake: () => deps.keepAwake.status(),
    setKeepAwake: (mode) => deps.keepAwake.setMode(mode),
    exportData: (dir, by) => deps.dataTransfer.exportData(dir, by),
    restoreData: (input) => deps.dataTransfer.restoreData(input),
    missingRepos: () => deps.dataTransfer.missingRepos(),
    setRepoPath: (projectId, repoPath) => deps.dataTransfer.setRepoPath(projectId, repoPath),
    offsiteBackup: () => deps.offsite.status(),
    setOffsiteBackup: (folder) => deps.offsite.setFolder(folder),
    agentSkill: () => deps.agentSkill.status(),
    setAgentSkill: (enabled) => deps.agentSkill.setEnabled(enabled),
    agentSkillInfo: () => ({ version: deps.agentSkill.shippedVersion() }),
    cleanupReport: () => readCleanupReport(db),
    capacitySettings: () => ({ ...capacitySettings(db), gateSlots: deps.gateSlots.limit }),
    setCapacitySettings(input) {
      const saved = setCapacitySettings(deps.state, input);
      // A body without the gate limit, from an app older than it, keeps the limit in effect.
      if (input.gateSlots !== undefined) deps.gateSlots.setLimit(input.gateSlots);
      // A higher cap launches queued work at once rather than on the next tick.
      deps.scheduler.requestTick();
      return { ...saved, gateSlots: deps.gateSlots.limit };
    },
    machineFacts,
    admission: () => deps.admission.status(),
    status: () => deps.status.current(),
    nightReport: (query) => deps.nightReport.report(query),
    updates: () => deps.updates.updates(),
    markUpdatesRead: (input) => deps.updates.markRead(input),
    fixUpdate: (input) => deps.updates.fix(input),
    lanePermissions: () => ({ autoMode: laneAutoMode(db) }),
    setLanePermissions(autoMode) {
      deps.state.write((ctx) => {
        setLaneAutoMode(ctx, autoMode);
      });
      return { autoMode };
    },
    inboxDelegation: () => ({
      delegation: readDelegation(db, deps.state.now()),
      answeredByAgents: answeredByAgents(db, deps.state.now()),
    }),
    setInboxDelegation: (input) => ({
      delegation: deps.state.write((ctx) => setDelegation(ctx, input.delegation)),
      answeredByAgents: answeredByAgents(db, deps.state.now()),
    }),
    eventsHead: () => latestEventSeq(db),
    listNetworkHosts(projectId) {
      getProject(db, projectId);
      return listNetworkHosts(db, projectId);
    },
    allowNetworkHost: (projectId, host) => allowNetworkHost(deps.state, projectId, host),
    removeNetworkHost: (projectId, host) => removeNetworkHost(deps.state, projectId, host),
    async scanNetworkHosts(projectId) {
      const project = getProject(db, projectId);
      // Only listed: a lane may have written these files, so the builder allows each host by name.
      return unallowedFoundHosts(db, projectId, await findRegistryHosts(project.repoPath));
    },
    getHazardAssessment(projectId) {
      getProject(db, projectId);
      return hazardAssessmentDto(db, projectId);
    },
    evals: (projectId) => readEvalsPage(projectId),
    evalSuggest: (projectId, request, signal) =>
      deps.evalSuggester.suggest(projectId, request, signal),
    async assessEvals(projectId) {
      getProject(db, projectId);
      await deps.evalsAssessor.assess(projectId);
      return readEvalsPage(projectId);
    },
    evalModels(projectId) {
      return deps.evals.models(projectId, getProject(db, projectId).repoPath);
    },
    async evalMarkers(projectId) {
      const found = await suitesOfTasks(
        db,
        deps.evals,
        getProject(db, projectId).repoPath,
        listTasks(db, projectId),
      );
      return {
        tasks: Object.fromEntries(
          [...found].map(([taskId, suites]) => [
            taskId,
            suites.map((s) => ({ suiteKey: s.suiteKey, label: s.label, state: s.state })),
          ]),
        ),
      };
    },
    async taskEvalCoverage(taskId) {
      const task = getTask(db, taskId);
      const found = await suitesOfTasks(db, deps.evals, getProject(db, task.projectId).repoPath, [
        task,
      ]);
      return { suites: found.get(taskId) ?? [] };
    },
    evalSuite(projectId, key, run) {
      return deps.evals.suite(projectId, getProject(db, projectId).repoPath, key, run);
    },
    evalCandidates: (projectId, suiteKey) => deps.evalCandidates(projectId, suiteKey),
    async evalLivePreview(projectId, suiteKey, models) {
      const preview = await deps.evalLive.preview(projectId, suiteKey, models);
      return {
        ...preview,
        pickModelsTask: filedEvalTask(db, FiledEvalTask.pickModels(projectId, suiteKey)),
      };
    },
    evalLiveBilling(projectId, suiteKey, accountId) {
      return deps.evalLive.billing(projectId, suiteKey, accountId);
    },
    startEvalSweep(projectId, suiteKey, body) {
      return deps.evalSweeps.start(projectId, suiteKey, body);
    },
    latestEvalSweep(projectId, suiteKey) {
      getProject(db, projectId);
      const sweep = deps.evalSweeps.latest(projectId, suiteKey);
      return sweep === null ? null : withSwitchTask(sweep);
    },
    getEvalSweep(projectId, sweepId) {
      return withSwitchTask(deps.evalSweeps.get(projectId, sweepId));
    },
    stopEvalSweep(projectId, sweepId) {
      return deps.evalSweeps.stop(projectId, sweepId);
    },
    startEvalLive(projectId, suiteKey, previewHash, billing) {
      return deps.evalLive.start(projectId, suiteKey, previewHash, { billing });
    },
    stopEvalLive(projectId, runId) {
      return deps.evalLive.stop(projectId, runId);
    },
    evalLiveRuns(projectId, suiteKey) {
      getProject(db, projectId);
      return deps.evalLive.list(projectId, suiteKey);
    },
    recordEvalManifest(projectId, manifest) {
      return deps.evals.record(projectId, getProject(db, projectId).repoPath, manifest);
    },
    async lookAgainAtHazards(projectId, signal) {
      getProject(db, projectId);
      const outcome = await deps.hazards.assess(projectId, signal);
      return outcome.ok
        ? { ok: true, assessment: hazardAssessmentDto(db, projectId), added: outcome.added }
        : { ok: false, message: outcome.message };
    },
    undoHazardAddition(projectId, additionId) {
      getProject(db, projectId);
      deps.state.write((ctx) => {
        undoHazardAddition(ctx, projectId, additionId);
      });
      return hazardAssessmentDto(db, projectId);
    },
    listPersonas: () => listPersonas(db, { includeArchived: true }),
    listPeople: () => listPeople(db),
    createPerson: (input) => deps.state.write((ctx) => insertPerson(ctx, input)),
    ...deps.judge,
    previewJudgeReplay: (query) => deps.decisionReplay.preview(query),
    startJudgeReplay: (request) => deps.decisionReplay.start(request),
    listJudgeReplays: () => deps.decisionReplay.list(),
    ...deps.github,
    ...deps.stakeholders,
    ...deps.trust,
    mcpSignIns: () => deps.mcpSignIns.list(),
    linearSignIns: () => deps.linearSignIns.list(),
    getLinearReads: (projectId) => deps.linearReads.getLinearReads(projectId),
    setLinearReads: (projectId, input) => deps.linearReads.setLinearReads(projectId, input),
    checkLinearReads: (projectId) => deps.linearReads.checkLinearReads(projectId),
    connectService: (service, projectId) => deps.connector.connect(service, projectId),
    figmaSignIns: () => deps.figmaSignIns.list(),
    startMcpSignIn: (input) => deps.mcpSignIns.start(input),
    ...createPlaybookServices(deps.state),
    ...deps.shape,
    ...deps.conversation,
    ...deps.chat,
    ...deps.planRecord,
    ...deps.knowledge,
    ...deps.interviews,
    tidyDictation: deps.tidyDictation,
    ...deps.thread,
    ...deps.attachments,
    taskLinearPosts: (taskId) => {
      const found = linearLinkOf(db, taskId);
      return {
        link: found?.link ?? null,
        followUpOf:
          found?.followUpOf == null
            ? null
            : { id: found.followUpOf.id, title: found.followUpOf.title },
        posts: listLinearPosts(db, taskId),
        ...(found === null && linkableTask(db, getTask(db, taskId)) ? { linkable: true } : {}),
      };
    },
    taskScreens: (taskId) => deps.pictures.screens(taskId),
    taskPictureSummary: (taskId) => {
      // The task first: an unknown one is refused before anything else is read.
      const task = getTask(db, taskId);
      return pictureSummaryOf(db, task, deps.pictures.outlook(taskId), deps.clock.now());
    },
    screenPicture: (screenId) => deps.pictures.screenFile(screenId),
    taskDesignCheck: (taskId) => deps.pictures.designCheck(taskId),
    designCheckPicture: (checkId, part) => deps.pictures.designCheckFile(checkId, part),
    picturesStatus: (projectId) => deps.pictures.status(projectId),
    checkSignIn: (projectId) => deps.pictures.checkSignIn(projectId),
    projectCommands: async (projectId) => {
      // Settings asks as it opens, so a file just committed shows without waiting for the next sweep.
      await refreshProjectFile(projectFiles, projectId);
      const runs = lastCommandRuns(db, getProject(db, projectId));
      return {
        runs,
        testing: deps.commandTests.stepOf(projectId),
        testProblem: deps.commandTests.problemOf(projectId),
        testAsk: deps.commandTests.askOf(projectId),
        // A picture from before the sign-in failed, or its command changed, proves nothing now.
        shotAt:
          runs.signIn?.ok === true ? (readProofShot(deps.dataDir, projectId)?.at ?? null) : null,
        health: deps.appPreviewHealth(projectId),
      };
    },
    projectCommandsShot: (projectId) => {
      getProject(db, projectId);
      const shot = readProofShot(deps.dataDir, projectId);
      if (shot === null) throw new NotFoundError('signed-in picture', projectId);
      return new Uint8Array(shot.png);
    },
    onboardingRun: (projectId) => {
      getProject(db, projectId);
      return deps.onboarding.get(projectId);
    },
    startOnboarding: (projectId, body) => {
      getProject(db, projectId);
      return deps.onboarding.start(projectId, OnboardingWhy.WorkItOut, body);
    },
    backgroundOnboarding: (projectId) => {
      getProject(db, projectId);
      deps.onboarding.background(projectId);
    },
    retryOnboarding: (projectId) => {
      getProject(db, projectId);
      return deps.onboarding.retry(projectId);
    },
    openOnboardingAsTask: (projectId) => {
      getProject(db, projectId);
      return deps.onboarding.openAsTask(projectId);
    },
    commitOnboarding: async (projectId, signal, body) => {
      getProject(db, projectId);
      const run = await deps.onboarding.commit(projectId, signal);
      // The hosts the proof allowed for itself go to the project's tasks and checks only on the builder's Commit.
      const used = deps.onboarding.get(projectId)?.runHosts ?? [];
      if (body.keepHosts && used.length > 0)
        keepSetupHosts(
          deps.state,
          projectId,
          used.map((entry) => entry.host),
        );
      return run;
    },
    allowOnboardingHosts: (projectId, body) => {
      getProject(db, projectId);
      // Checked first: a refused click writes nothing.
      if (deps.onboarding.inFlight(projectId)) throw new ConflictError('it is running');
      allowHostsForBuilder(deps.state, projectId, body.hosts);
      return deps.onboarding.retry(projectId);
    },
    keepOnboardingHosts: (projectId) => {
      getProject(db, projectId);
      return deps.onboarding.keepJudgedHosts(projectId);
    },
    notNowOnboarding: (projectId) => {
      getProject(db, projectId);
      deps.onboarding.notNow(projectId);
      clearOnboardingCard({ state: deps.state, inbox: deps.inbox }, projectId, 'Not now');
    },
    stopOnboarding: (projectId) => {
      getProject(db, projectId);
      return deps.onboarding.halt(projectId);
    },
    speedUpOnboarding: async (projectId, stops) => {
      getProject(db, projectId);
      await deps.onboarding.speedUp(projectId, stops);
    },
    startOnboardingAnyway: (projectId) => {
      getProject(db, projectId);
      deps.onboarding.startAnyway(projectId);
    },
    onboardingPicture: (projectId) => {
      getProject(db, projectId);
      const picture = deps.onboarding.picture(projectId);
      if (picture === null) throw new NotFoundError('onboarding picture', projectId);
      return new Uint8Array(picture);
    },
    onboardingFile: async (projectId) => {
      getProject(db, projectId);
      const file = await deps.onboarding.file(projectId);
      if (file === null) throw new NotFoundError('onboarding file', projectId);
      return file;
    },
    onboardingLog: (projectId) => {
      getProject(db, projectId);
      return { text: deps.onboarding.log(projectId) };
    },
    appStatuses: () => [...deps.onboarding.statuses()],
    testProjectCommands: (projectId, answer) => {
      getProject(db, projectId);
      // The run's progress and its end are read from `projectCommands`.
      deps.commandTests
        .run(projectId, answer === undefined ? {} : { answer })
        .then((result) => {
          // The saved dev login signed in in a copy: the card saying it was not proven there is withdrawn.
          if (result.ok && result.route !== null)
            clearUnprovenSignInCard({ state: deps.state, inbox: deps.inbox }, projectId);
        })
        .catch((error: unknown) => {
          deps.log.warn({ projectId, err: error }, 'a command test failed');
        });
    },
    previewSignIn: (projectId) => {
      getProject(db, projectId);
      return deps.pictures.signInForPreview(projectId);
    },
    browserSignIn: (projectId, route) => {
      getProject(db, projectId);
      return deps.pictures.browserSignIn(projectId, route);
    },
    taskPreview: (taskId) => {
      getTask(db, taskId);
      return deps.pictures.previewOfTask(taskId);
    },
    openTaskPreview: (taskId, answer, how) => {
      getTask(db, taskId);
      return deps.pictures.openTaskPreview(taskId, answer, how);
    },
    stopTaskPreview: async (taskId) => {
      getTask(db, taskId);
      const cancelled = await deps.pictures.cancelTaskPreview(taskId);
      const refusal = await deps.appRuntime.stop(
        { kind: AppTargetKind.Task, taskId },
        { unshown: true },
      );
      // A start the builder let go of may go on for a run that needs the app: the builder's part is over.
      if (refusal !== null && !cancelled) throw new ConflictError(STOP_REFUSAL[refusal]);
    },
    openTaskInEditor: (taskId, signal) => deps.openTaskInEditor(getTask(db, taskId).id, signal),
    appRuntimeResources: () => deps.appRuntime.resources(),
    stopApp: async (target) => {
      const row = deps.appRuntime.resources().apps.find((app) => sameTarget(app.target, target));
      const refusal = row?.refusesStop ?? null;
      if (refusal !== null) throw new ConflictError(STOP_REFUSAL[refusal]);
      await deps.appRuntime.stop(target);
      return deps.appRuntime.resources();
    },
    projectApp: (projectId) => projectApp.stateOf(projectId),
    openProjectApp: (projectId, answer, how) => projectApp.open(projectId, answer, how),
    appRuntimeSeen: (copyIds) => {
      for (const copyId of copyIds) deps.appRuntime.seen(copyId);
    },
    restartPreview: async (projectId) => {
      getProject(db, projectId);
      const open = findOpenPass(db, projectId);
      // Only a ready copy has an app to restart; the restart's health wait is not the request's.
      if (open?.copy.state === PassCopyState.Ready)
        // A start that fails is the pass header's notice, so nothing here waits on or reports it.
        void deps.passApps.restart(open.id).catch(() => undefined);
      await deps.preview.restart(projectId);
    },
    ...deps.benchmarkApi,
    listModels: (accountId) =>
      buildModelRows({
        profiles: listModelProfiles(db),
        offers: listAccountModels(db),
        accounts: listAccounts(db),
        catalogue: deps.catalogue.catalogue(),
        openRouter: groupMeasuresByModel(
          deps.openRouterOn() ? listOpenRouterMeasures(db) : [],
          deps.catalogue.catalogue(),
        ),
        now: deps.clock.now(),
        ...(accountId === undefined ? {} : { account: liveAccount(db, accountId) }),
      }),
    modelMeasures: (model, accountId) =>
      modelMeasures({
        model,
        rows: listOpenRouterMeasures(db),
        catalogue: deps.catalogue.catalogue(),
        keyed: deps.openRouterOn(),
        off: deps.openRouterOff,
        accountProvider:
          accountId === undefined ? null : speedProviderFor(liveAccount(db, accountId).kind),
      }),
    modelPicks: (accountId, rigor, projectId) => {
      const account = liveAccount(db, accountId);
      // A missing project is a 404, not the global playbook.
      const project = projectId === undefined ? null : getProject(db, projectId);
      return {
        accountId,
        picks: rolePicks(
          {
            ...routingInputs(db, {
              accountId,
              harness:
                project === null ? signInHarnessOf(account.kind) : projectHarness(project, account),
            }),
            playbook: playbookInputs(db, projectId ?? null).playbook,
          },
          rigor,
        ),
      };
    },
    listAccountOffers: () => listAccountModels(db),
    catalogueStatus,
    // The builder asked, so every account is read whatever the day's earlier reads were.
    refreshModels: async () => {
      await deps.refreshModels({ force: true });
      return catalogueStatus();
    },
    patchProject: (id, patch, by, client = null) =>
      saveProject(id, patch, { by, agent: by === Answerer.Agent ? { client } : null }),
    listAccounts: () =>
      deps.accounts.list().map((account) => {
        // A kind no harness runs has no sign-in to open and no agent to name, so it carries neither.
        const harness = harnessesOf(account.kind)[0];
        return harness === undefined
          ? account
          : {
              ...account,
              signInOpens: signInOpensFor(HARNESS_TRAITS[harness].mcpSignIn),
              agent: accountAgent(account.kind, harness),
            };
      }),
    createAccount: (input) => deps.accounts.create(input),
    patchAccount: (id, patch) => deps.accounts.patch(id, patch),
    archiveAccount: (id) => deps.accounts.archive(id),
    setAccountSecret: (id, input) => deps.accounts.setSecret(id, input),
    accountIdentity: (id) => deps.accounts.identity(id),
    connectingAccount: () => deps.accounts.connecting(),
    connectAccount: (id) => deps.accounts.connect(id),
    cancelAccountConnect: (id) => deps.accounts.cancelConnect(id),
    accountUsage: (id, month) => deps.accounts.usage(id, month),
    autoCeilingToday: (projectId) => deps.autoCeiling.today(projectId),
    listAccountPauses: () => deps.accounts.pauses(),
    resumeAccount: (id) => deps.accounts.resume(id),
    listRoutingRules(projectId) {
      getProject(db, projectId);
      return listRoutingRules(db, projectId);
    },
    setRoutingRules: (projectId, input) =>
      deps.state.write((ctx) => setRoutingRules(ctx, projectId, input)),
    getSmallProposalLimit(projectId) {
      getProject(db, projectId);
      return { limit: getSmallProposalLimit(db, projectId) };
    },
    setSmallProposalLimit(projectId, input) {
      deps.state.write((ctx) => {
        getProject(ctx.tx, projectId);
        setSmallProposalLimit(ctx, projectId, input.limit);
      });
      return { limit: input.limit };
    },
    getNotesFolder(projectId) {
      getProject(db, projectId);
      return { path: getNotesFolder(db, projectId) };
    },
    setNotesFolder(projectId, { path }) {
      const why = path === null ? undefined : checkNotesFolder(path, deps.notesFolderPlaces()).why;
      if (why !== undefined) throw new InvalidError(why);
      deps.state.write((ctx) => {
        getProject(ctx.tx, projectId);
        setNotesFolder(ctx, projectId, path);
      });
      return { path };
    },
    getFrictionLog(projectId) {
      getProject(db, projectId);
      return { on: isFrictionLogOn(db, projectId) };
    },
    setFrictionLog(projectId, input) {
      deps.state.write((ctx) => {
        getProject(ctx.tx, projectId);
        setFrictionLogOn(ctx, projectId, input.on);
      });
      return { on: input.on };
    },
    removeTask(id, input) {
      const held = heldRunOf(id);
      const closed = deps.state.write((ctx) => releasingWrite(ctx, id, input, removeTaskFromBoard));
      // The run's card closes through the inbox service, as any cancelled run's does.
      if (held !== null) deps.inbox.cancelForWorkstream(held);
      return closed;
    },
    async removeTaskDiscardingSavedWork(id, input) {
      const held = heldRunOf(id);
      const closed = await deps.discardKeptWorkWith(id, (ctx) =>
        releasingWrite(ctx, id, input, removeTaskFromBoard),
      );
      if (held !== null) deps.inbox.cancelForWorkstream(held);
      return closed;
    },
    getTask: (id) => getTask(db, id),
    closeTask(id, input, answerer) {
      const run = latestWorkstreamOf(db, id);
      const waiting = run === undefined ? undefined : openFailedCardFor(db, run);
      const closed = deps.state.write((ctx) => releasingWrite(ctx, id, input, closeTask));
      tellSettledUnseen(waiting, { what: 'closed the task', by: answerer });
      return closed;
    },
    markTaskDone: (id, prUrl) => deps.markTaskDone(id, prUrl),
    reopenTask: (id) => deps.state.write((ctx) => reopenTask(ctx, id)),
    async patchTask(id, patch, by) {
      await refuseMissingLandingBranch(getProject(db, getTask(db, id).projectId), patch.landing);
      // The store refuses a task whose run holds its claims; a join still pending has not written yet.
      if (patch.workspaceMode !== undefined || patch.areas !== undefined)
        deps.starter.refuseIfJoining(id);
      // The areas or kinds can now match the placement rule. The store moves the task to a separate
      // copy only if it hasn't started and the builder hasn't placed it.
      return deps.state.write((ctx) => {
        const task = getTask(ctx.tx, id);
        refuseYours(by, taskPatchYours(patch, task));
        const known = listKinds(ctx.tx);
        const byBuilder = by === Answerer.Builder;
        // An added kind is whoever's asked, whatever source the call carried; one the task holds keeps its own.
        const added = byBuilder ? TaskKindSource.Builder : TaskKindSource.Agent;
        const patched = patch.kinds?.map(
          ({ key }) => task.kinds.find((held) => held.key === key) ?? { key, source: added },
        );
        // Nor does an agent that sends the builder's own rigor back take their pin.
        const pinned = task.rigorSource === RigorSource.Builder && patch.rigor === task.rigor;
        const kinds = patched ?? task.kinds;
        // A rigor or kinds the patch leaves out are the task's own, so the pair is checked as it will stand.
        if (patch.rigor !== undefined || patch.kinds !== undefined)
          refuseRigorBelowKinds({
            rigor: patch.rigor === undefined ? task.rigor : patch.rigor,
            taskKinds: kinds,
            kinds: known,
          });
        // The areas or kinds can now match the placement rule, so it is asked again.
        const proposed =
          patch.areas === undefined && patch.kinds === undefined
            ? undefined
            : placementAfterEdit({
                project: getProject(ctx.tx, task.projectId),
                areas: patch.areas ?? task.areas,
                kinds,
                known,
              });
        // A join still pending has not written yet, so a move the rule would make would collide with it.
        if (placementRuleMoves(task, proposed)) deps.starter.refuseIfJoining(id);
        if (byBuilder) recordOverrides(ctx, task, patch.rigor, patched);
        const kindsOff =
          patched !== undefined && patch.kindsOff === undefined
            ? kindsOffAfter(task, patched)
            : patch.kindsOff;
        const patchedTask = patchTask(
          ctx,
          id,
          {
            ...patch,
            ...(patched === undefined ? {} : { kinds: patched }),
            ...(kindsOff === undefined ? {} : { kindsOff }),
          },
          proposed,
          byBuilder || pinned ? RigorSource.Builder : RigorSource.Agent,
        );
        // A copy lands only after a review, and the playbook (resolved here, not in the store) says
        // whether the task's process runs one; the write rolls back when it doesn't.
        if (
          patchedTask.workspaceMode === WorkspaceMode.Worktree &&
          (patch.workspaceMode !== undefined ||
            patch.rigor !== undefined ||
            patch.kinds !== undefined ||
            patch.landing !== undefined) &&
          getProject(ctx.tx, patchedTask.projectId).delivery === Delivery.Local &&
          !resolveStepPlan(ctx.tx, id).steps.some((step) => step.role === StepRole.Review)
        )
          throw new InvalidError(COPY_NEEDS_REVIEW);
        return patchedTask;
      });
    },
    moveTask: (id, move) => deps.state.write((ctx) => moveTask(ctx, id, move)),
    listBoardColumns(projectId) {
      getProject(db, projectId);
      return listBoardColumns(db, projectId);
    },
    createBoardColumn(projectId, input) {
      getProject(db, projectId);
      return deps.state.write((ctx) => insertBoardColumn(ctx, projectId, input));
    },
    patchBoardColumn: (id, patch) => deps.state.write((ctx) => patchBoardColumn(ctx, id, patch)),
    deleteBoardColumn: (id, del) => deps.state.write((ctx) => deleteBoardColumn(ctx, id, del)),
    proposeCandidates: (projectId, size, goalId) => proposeCandidates(db, projectId, size, goalId),
    inspectFolder: (path) =>
      inspectFolder(
        {
          git: deps.git,
          projects: listProjects(db),
          protectedRoots: deps.protectedRoots,
          registryHosts: findRegistryHosts,
        },
        path,
      ),
    async projectBranches(projectId) {
      const facts = await deps.git.inspect(getProject(db, projectId).repoPath);
      return { branches: 'refused' in facts ? [] : facts.branches.map((b) => ({ ...b })) };
    },
    proposeAreas: (path, signal) =>
      proposeAreas(
        { git: deps.git, namer: deps.areaNamer, protectedRoots: deps.protectedRoots },
        path,
        signal,
      ),
    reviewProjectMcp(projectId) {
      const project = getProject(db, projectId);
      let repo: RepoMcp;
      try {
        repo = readRepoMcp(project.repoPath, readRegisteredConfigFileIn);
      } catch (error) {
        throw error instanceof ProjectMcpError ? new InvalidError(error.message) : error;
      }
      return repo.servers.map(({ review }): McpServerStatusDto => {
        const approval = getMcpApproval(db, projectId, review.name, review.configHash);
        if (approval) return { ...review, verdict: approval.verdict, inboxId: null };
        return {
          ...review,
          verdict: 'pending',
          inboxId: requestMcpApproval(
            deps.inbox,
            projectId,
            review,
            earlierMcpApproval(db, projectId, review.name),
          ).id,
        };
      });
    },
  };
}
