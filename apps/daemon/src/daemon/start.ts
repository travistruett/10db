import { createEvalCandidateList } from './eval-candidate-list';
import {
  applyAcceptanceAnswer,
  createUnprovenMoves,
  markByJudge,
  markByRules,
  settleFixTaskSource,
  settleLandedRuns,
} from '../acceptance';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { availableParallelism, homedir, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve, upgradeWebSocket, type WebSocketServerLike } from '@hono/node-server';
import {
  AcceptanceChoice,
  AccountKind,
  Provider,
  ConversationOwnerKind,
  Delivery,
  TaskStatus,
  type ChatId,
  type ConversationId,
  EventType,
  ConflictError,
  InvalidError,
  InboxItemId,
  JUDGE_TIMEOUT_MS,
  JudgeDecision,
  noOpenRouterSync,
  PROTOCOL_VERSION,
  RoutedBy,
  AgentSkillNotInstallable,
  isTerminal,
  harnessRule,
  requireProjectHarness,
  WorkstreamId,
  HoldFor,
  WorkstreamState,
  type InboxAnswer,
  type InboxItemDto,
  type PrecedentScope,
  type ProjectDto,
  type AccountId,
  Effort,
  ModelTier,
  type ConnectableService,
  BatchId,
  BatchState,
  PassCopyState,
  PassCopyWaitKind,
  PassState,
  QueueWaitKind,
  type PassId,
  type ProjectId,
  type ShapeId,
  type SystemCheckDto,
  type CodexFeaturesDto,
  TaskId,
  type CopyId,
  harnessesOf,
  SecondOpinionState,
  OnboardingState,
  TITLE_MAX,
  OnboardingStopReason,
  BrowserState,
} from '@10db/contracts';
import {
  addStockHazardCommands,
  chatOfConversation,
  getChat,
  countBatchesInFlight,
  countWaitingOnCard,
  listLanesAtWork,
  listOpenByFoldKeyPrefix,
  listRunningGates,
  isLaneWaitingOnCard,
  getBatch,
  getInboxItem,
  createStore,
  DB_MIGRATIONS_DIR,
  deleteAppSetting,
  getWorkstreamRow,
  deleteSessionEventsEndedBefore,
  findAccountRow,
  lanesByAccount,
  getAccountRow,
  hasModelProfiles,
  listAccountModels,
  listAccounts,
  getAppSetting,
  getJudgeConfig,
  getProject,
  getCopyName,
  nameUnnamedCopies,
  listWorkstreamPlaces,
  getSession,
  getTask,
  latestWorkstreamOf,
  listPermissionRules,
  listActiveProjects,
  listLivePasses,
  listBatchIds,
  listWorkstreamIdsInBatches,
  passOfBatch,
  listProjects,
  liveWorkstreamIds,
  migrateDatabase,
  openDatabase,
  patchAccount,
  patchTask,
  queryCount,
  refuseGatewayAccounts,
  seedDefaultAccount,
  setAppSetting,
  getSessionOfConversationThread,
} from '@10db/db';
import { HARNESS_PLUGIN_DIR, readDefaultPersonas, readSkillBody } from '@10db/harness';
import { WebSocketServer } from 'ws';
import {
  createAccountCardAnswers,
  createAccountLimits,
  createAccountMoves,
  createAccountPauses,
  createAccountPreparer,
  createAccountRuntime,
  createAccountService,
  reconcileAllRefusedPairs,
  createAutoCeiling,
  createModelListWait,
  createListRefresh,
  createMcpSignIns,
  createMoveBack,
  MoveCause,
  giveOpenRouterHomes,
  removeLegacyOpenRouterKey,
  createStartGate,
  createStartFailures,
  createOutageBreaker,
  createAgentTrial,
  createUsageReports,
  type AccountLimits,
} from '../accounts';
import { createPushService, createVapidKeyStore, startPushSender } from '../push';
import { createApp, type SelfUpdateServices } from '../api';
import { createAgentOsSync } from '../agent-os';
import { IDLE_SOCKETS_STAY_OPEN, Listener } from '../listeners';
import {
  createBenchmarkSync,
  createOpenRouterSync,
  type BenchmarkSync,
  type OpenRouterSync,
} from '../benchmarks';
import {
  createAccountLists,
  createCatalogueSync,
  readCatalogueSnapshot,
  reconcileProfiles,
  resumeModelMarks,
  type Catalogue,
} from '../catalogue';
import {
  createDecisionModelList,
  createJudge,
  createCreditsWatch,
  createJudgeOutageWatch,
  type JudgeCallHealth,
  type JudgeService,
  type SessionAsker,
  type SessionScope,
} from '../judge';
import { createBenchmarkServices } from './benchmark-services';
import { checkoutState } from './checkout-state';
import { createTaskAreaPicker } from './task-area-pick';
import { keepSocketsAlive } from './socket-keepalive';
import { createShortTitleService } from '../short-titles';
import { createSizingService, readTaskPicturesNeed } from '../sizing';
import { settleSecondOpinionModel } from './decision-offer';
import { createJudgeLogRetention } from './judge-log-retention';
import { createJudgeCredentialReader, createJudgeServices } from './judge-services';
import { tidyKeychain } from './keychain-tidy';
import {
  createLinearImport,
  createLinearIssueImport,
  answerReporterCard,
  createConventionReader,
  createLinearReconciler,
  createLinearReporter,
  createLinearReadService,
  createLinearStartGate,
  loopLinkHolderOf,
  queueIssueCheck,
  reporterConversations,
  reporterHooks,
  reporterSettings,
  subscribeIssueMatches,
  subscribeLinearEvents,
  type LinearReporter,
} from '../linear';
import {
  createDoneFindings,
  createRadar,
  createRadarLaunch,
  createRadarRuns,
  createRadarSchedule,
  createRadarTopics,
  createReleaseFeed,
  radarHooks,
} from '../radar';
import { createServiceConnector } from './connect-service';
import { createLinearSignIns } from './linear-sign-ins';
import { createFigmaSignIns } from './figma-sign-ins';
import { createReporterLaunch } from './reporter-launch';
import { createStakeholderApiServices } from './stakeholder-services';
import {
  boundTeam,
  cleanUpSlackSignIns,
  createReplyWatches,
  createSlackClients,
  createSlackConnections,
  createStakeholderSends,
  createTimerWatch,
  createTriage,
  draftOnOpen,
  projectSlack,
  readSlackSharing,
  routedAway,
  sweepDrafts,
  type SlackClients,
} from '../stakeholders';
import { createTrustServices } from './trust-services';
import { createProjectTrustServices } from './project-trust-services';
import {
  backupBeforeMigrating,
  applyPendingRestore,
  backupDatabase,
  createOffsiteBackup,
  hasPendingMigrations,
  pruneBackups,
  scheduleNightlyBackup,
} from '../backups';
import { systemClock, type Clock } from '../clock';
import { startLagMonitor } from '../loop-lag';
import { createWorkMeter, installWorkMeter, meteredCallback, WorkKind } from '../slow-work';
import {
  createDeviceService,
  createPairingCodes,
  createSocketRegistry,
  createTickets,
} from '../devices';
import { createDecisionReplay } from '../decision-replay';
import {
  createSharingService,
  createSharingSettings,
  createTailscaleRun,
  findTailscaleCli,
  readTailnetName,
  TAILNET_NAME_TIMEOUT_MS,
  lsofHolderOf,
  startShareListener,
} from '../sharing';
import { createDoorHost, gateDoorLaunch, type DoorLaunch } from '../review-door';
import {
  createControlClient,
  applyFeedbackAnswer,
  createMailbox,
  createReviewCrops,
  createReviewLinks,
  feedbackForMessage,
  createRouterConnection,
  createRouterSettings,
  createRouterSetup,
  type ReviewLinks,
} from '../review-links';
import { createSharedApps } from '../review-preview';
import { createTunnel } from '../review-tunnel';
import {
  allCheckouts,
  createBaseUpdates,
  createDependencyChanges,
  type DependencyChanges,
  createLaneBaseMerges,
  createMigrationsBase,
  createBatchCardAnswers,
  createBranchCardAnswers,
  createCiStopAnswers,
  createGuardrailHoldAnswers,
  answerWatchpointCardBeforeShipper,
  createWatchpointHoldAnswers,
  createGhCardAnswers,
  createStartCardAnswers,
  createLostMigrationsAnswers,
  createWorktreeCardAnswers,
  createBatchStarter,
  createDeliveryJobs,
  createLandingProtections,
  createPrWatch,
  afterPassLanding,
  answerPassRetargetCard,
  createKeptWorkGate,
  putBackAtStart,
  createPassPullRequests,
  createSlackPicturePost,
  type SlackPicturePost,
  passGateKind,
  createShipper,
  type Shipper,
  createNodeModulesTemplates,
  createWorktreeDependencies,
  createWorktreeGenerators,
  createCopyTeardown,
  createDevMigrate,
  DEV_MIGRATE_TIMEOUT_MS,
  DEFAULT_DELIVERY_LIMITS,
  flagWorktreeMissing,
  flagWrongBranch,
  resolveBranchReadyCards,
  resumeRestoredBatch,
  moveRetiredLandings,
  createPassCopyRuns,
  resumeReadyPasses,
  openPass,
  retryPassCopy,
  readPnpmVersion,
  readPnpmPin,
  readNodePin,
  resolveNode,
  recoverBatches,
  remakeRestoredCopies,
  waitingForThisMac,
  keptRoot,
  closeFinishedSkippedCards,
  closeSkippedCardsThatTell,
  closeStartRefusalsUnderTitleKeys,
  resolveCoveredFindingCards,
  resolveFinishedAssumptionCards,
  resolveFinishedFailedCards,
  resolveRerunFailedCards,
  resolveOverBatchCards,
  resolveShippedReviewCards,
  settleLeftOutByReviewCards,
  createStoppedRuns,
  closeGoneMergedWorktreeCards,
  closeGoneOrphanWorktreeCards,
  countPrunedBackups,
  createFinishedWorkSweep,
  createHandMadeFolderLook,
  createTryCopies,
  readCopyJournal,
  removeMergedBranches,
  resolvePnpm,
  queuePassSettle,
  resumePassSettles,
  settleClosedPass,
  copyIdForBatch,
  subscribeCopyQueue,
  subscribeMergeWaits,
  subscribeKeptWorkLanding,
  subscribeLaneBranchSweep,
  subscribePassSettles,
  subscribePrWatch,
  subscribeShipTrigger,
  applySkippedChoice,
  applyBaseRedAnswer,
  createBaseRedResume,
  networkCall,
  raiseSkippedCard,
  skipCardRunOf,
  skipFollowUpStarter,
  sweepOrphanStacks,
  sweepUnlistedRuns,
  taskChangedFiles,
  templatesRoot,
  type DeliveryContext,
  type DeliveryLimits,
  type PassCopyDeps,
  type PassOnboarding,
  type PassOpenWithCopyDeps,
  type SkipFollowUpDeps,
  type StoppedRuns,
} from '../delivery';
import {
  applyAssumptionAnswer,
  settleClosedAssumptions,
  startPendingChangeTasks,
} from '../assumptions';
import { createCopySetup } from '../copy-setup';
import { watchProjectFiles } from '../project-file';
import { createProjectFileProposer } from './project-file-proposal';
import type { LogLevel } from '../env';
import {
  AccountLaunchError,
  ACCOUNT_NAMES_VERIFIED_ON,
  type AgentTool,
  CODEX_VERIFIED_ON,
  ModelNotLaunchableError,
  sessionConfigDir,
  createLauncher,
  exportAwsCredentials,
  downloadFile,
  ensurePinned,
  extractZipWithTar,
  REQUIRED_TOOLS,
  slackBotAccount,
  readAccountSecretAsync,
  unavailableKeychain,
  type AgentTools,
  agentUpdateSetting,
  type Keychain,
  type GhLoginProbe,
  type ResolvedTools,
  projectAgentOf,
  type AccountAgent,
  toolReadyOn,
} from '../environment';
import { outboundFetch } from '../outbound';
import {
  createEventBus,
  createLiveFrames,
  createStateStore,
  type LiveFrames,
  type StateStore,
} from '../events';
import { createGit, memoryPinStore, resolveGit, runGit } from '../git';
import { oneLine, readCommitted, readComposeServices } from '../folders';
import { createHazardAssessor, subscribeHazardAssessment } from '../hazards';
import {
  announceCoverage,
  backgroundSubjects,
  createWatchpointCoverage,
  ReviewerUnavailableError,
  subscribeWatchpointCoverage,
  type ReviewerAsk,
} from '../watchpoints';
import {
  createGh,
  createGithubBudget,
  createSystemGhExec,
  resolveGh,
  spawnGhLogin,
  type Gh,
  type GhLoginSpawn,
  type GhTools,
} from '../github';
import { createGithubServices } from './github-services';
import {
  applyPrecedentConflictAnswer,
  applySignInSetupChoice,
  addKeepOffToOpenHookCards,
  cannotSignInCard,
  clearPictureSignInCard,
  createAutoCeilingAnswers,
  createAutoCeilingCards,
  createAutoStartNotices,
  createGuardrailAnswers,
  createInboxService,
  createCreditsCard,
  createJudgeOutageCard,
  createOffsiteBackupCard,
  applyIceboxRetireAnswer,
  applyRepeatFindingsAnswer,
  retireUntouchedFiled,
  createOutOfMovesAnswers,
  createParkAnswers,
  createPrecedentService,
  createStatusSweep,
  createGateCrashAnswers,
  createGateCrashes,
  createGateCrashSweep,
  isPassLocalhostCard,
  PassLocalhostChoice,
  raiseNoSignInOffer,
  raisePassLocalhostCard,
  raisePictureSignInCard,
  clearOnboardingCard,
  clearUnprovenSignInCard,
  noteSignInSetupTry,
  turnSettingUpCardsToStatus,
  projectFileChangedCardInput,
  raiseOnboardingCard,
  signInNotNowFor,
  settleEndedSignInSetup,
  unprovenSignInCard,
  withdrawStaleConversationCards,
} from '../inbox';
import { repairKnowledgeIndex } from '../knowledge';
import { backfillAttachmentRevisions } from '../plan-record';
import { guessPendingPageLabels, seedPendingPageLabels } from './page-label-guess';
import {
  createAgentSkill,
  openSkillMailbox,
  type AgentSkillPlacement,
  type SkillMailbox,
} from '../agent-skill';
import {
  addTaskAttachment,
  addTaskLink,
  attachmentThumbnail,
  openTaskAttachment,
  removeTaskAttachment,
  removeTaskLink,
  taskAttachments,
  taskLinks,
} from '../attachments';
import { createKeepAwake, systemCaffeinate, type CaffeinateSpawner } from '../keep-awake';
import {
  capacitySettings,
  savedGateSlots,
  createDiskHold,
  createLaneTempDirs,
  createFileChangeServiceWatch,
  createLoadMonitor,
  containerMemory,
  systemProcessSnapshot,
  createMemoryHold,
  type EngineMemory,
  engineMemory,
  systemFileChangeService,
  systemFreeBytes,
  systemMemoryPressure,
  type LoadMonitorOptions,
} from '../load';
import { createLogger, openLogFile, rotateLogFile, type Logger } from '../log';
import { protectedPaths } from '../guard';
import { createBuilderMcpHandler, createBuilderTools } from '../builder';
import type { LaneBrief } from '../briefing';
import {
  createExploreEngine,
  createLiveRegistry,
  createTaskThread,
  pictureLimitsFor,
} from '../conversation';
import {
  chatFolder,
  chatHooks,
  createChatLiveSessions,
  createChatService,
  applyChatWorkAnswer,
  chatRoot,
  createChatWorkService,
  createChatWorkStateReader,
  createTitleRowGit,
  type ChatWorkService,
  finishSeals,
  createChatTools,
  createConversationFiles,
  sessionsSettings,
} from '../chat';
import {
  ClaimWaits,
  createClaimDeadlockAnswers,
  createMcpHandler,
  forgetEndedPairs,
  forgetEndedParks,
  forgetEndedYields,
  hasHolds,
  mintSessionToken,
  releaseAnsweredHolds,
  withdrawStaleClaimWaits,
} from '../mcp';
import {
  answerMoveToCopy,
  answerPassCard,
  askSignOff,
  cancelSignOffWait,
  closeGateOf,
  createPassCloses,
  discardKeptWork,
  discardKeptWorkWith,
  createEditorLookup,
  createFolderOpener,
  joinPass,
  openPassInEditor,
  openTaskFolderInEditor,
  putBackKeptWork,
  resumePassWork,
  startAbandon,
  startSignOff,
  type SignOffDeps,
  subscribeMergedPasses,
  subscribeSignOffWaits,
  takeOut,
  type AbandonDeps,
  type MoveToCopyDeps,
  type FolderOpener,
  type OpenInEditorDeps,
  type PassWorkDeps,
  type TakeOutDeps,
} from '../pass';
import {
  copyOfTask,
  BROWSER_PIN,
  createBrowserHost,
  createBrowserLaunches,
  createPlaywrightCamera,
  createGuestPageCheck,
  createSignedInLoad,
  createSignInReporter,
  createSignInRepairStarter,
  markNotNow,
  type SignInRepairStarter,
  createCommandRecorder,
  launchChromium,
  refusedCamera,
  MISSED_AFTER_MS,
  routedPages,
  startPictures,
  startPruning,
  type PageCamera,
  type Pictures,
  type SignInDeps,
} from '../pictures';
import { createAppPreviewHealthMonitor } from '../app-preview-health';
import { createAppRuntime, createProjectApp, type AppRuntime } from '../app-runtime';
import {
  createLaneBrowsers,
  systemPortReaders,
  type LaneBrowsers,
  type LaunchLaneDriver,
  type PortReaders,
  launchPlaywrightDriver,
} from '../lane-browser';
import {
  maskedLogTail,
  appAnswers,
  appStatusAt,
  createPassApps,
  createWorktreePreviews,
  openPreviewLedger,
  startPreview,
  type Preview,
} from '../preview';
import { createProjectIcons } from '../projects';
import {
  CLEAN_SHUTDOWN_KEY,
  recoverOnStartup,
  systemProcesses,
  type ProcessTerminator,
} from '../recovery';
import { offeredModels } from '../routing';
import {
  createScreenBroker,
  createScreens,
  devUiMayRead,
  devUiOrigins,
  renderMayRead,
} from '../screens';
import {
  createShapeJev,
  createShapeService,
  gitTrackedFiles,
  reviewerHooks,
  shapeAgentModels,
  type ShapeLaunch,
} from '../shape';
import { createKnowledgeServices } from './knowledge-services';
import { createPlanRecordServices } from './plan-record-services';
import { createShapeServices } from './shape-services';
import { createConversationServices } from './conversation-services';
import { createChatApiServices } from './chat-services';
import {
  contextDirOf,
  createSecondOpinionReturn,
  createSecondOpinionRuns,
  createSecondOpinions,
  opinionsOf,
  secondOpinionHooks,
} from '../second-opinion';
import { createChatChanges } from './chat-changes';
import { createChatMove } from './chat-move';
import { createChatWorktrees } from './chat-worktrees';
import {
  createFullAccessPreparer,
  createReporterPreparer,
  createShapePreparer,
  createTakeoverPreparer,
} from './shape-session-tools';
import {
  applyCheckAnswer,
  applyPlanAnswer,
  RunnerNotStartedError,
  type StartSignOff,
  createBandTrialReview,
  createLiveSessions,
  createRunner,
  DEFAULT_RUNNER_LIMITS,
  gateFacts,
  handOverEdits,
  ownsFolderWork,
  type Runner,
  type RunnerLimits,
  type StopPassLane,
  startTurnChecks,
  startWait,
  TURN_CHECK_TIMEOUT_MS,
  withTurnChecks,
  applyHeldAnswer,
  yieldClaimsWhileWaiting,
} from '../runner';
import { resolveSandboxRuntime, resolveServedAppDir } from '../paths';
import {
  claimSandboxRoots,
  coreShare,
  createDirectoryListings,
  createGateSandbox,
  createLaneSandbox,
  createLedgerSweep,
  reapLaneProcessLedgers,
  secretFilesIn,
  dockerAccess,
  sweepSystemTempDirs,
  sweepSystemTempFiles,
  type SweepReport,
  socketComposeEngine,
  socketCopyStacks,
  socketParkEngine,
  systemProcessTable,
  tmutilExclusion,
  warmOpenReads,
  type BackupExclusion,
  type CoreBudget,
  type LaneProcessSetup,
  type LedgerSweep,
  type SandboxRuntime,
} from '../sandbox';
import { createFolderHold } from '../folder-hold';
import {
  applyReviewRoundsSizing,
  createNightReportService,
  NIGHT_ENDS_HOUR,
} from '../night-report';
import { createUpdatesService } from '../updates';
import { createStatusService } from '../status';
import {
  createAdmission,
  createLanePull,
  createQueueWaits,
  createScheduler,
  type LanePull,
  type Scheduler,
} from '../scheduler';
import {
  createStallCardAnswers,
  createStallSweep,
  forgetEndedRestarts,
  settlePrerequisiteCards,
  type StallSweep,
} from '../stalls';
import {
  createDrain,
  createScriptInstaller,
  createSelfUpdate,
  createSelfUpdateCardAnswers,
  githubCommitSubjects,
  githubHeadOfMain,
  createPublishedRelease,
  UpdateChannel,
  githubMainIsAhead,
  holdBoth,
  midSessionWork,
  passCopiesOnTheirWay,
  passesInUse,
  cannotUpdate,
  selfUpdateSetting,
  selfUpdateWaitMinutes,
  setSelfUpdateChoice,
  setSelfUpdateWaitMinutes,
  updateWaitsOn,
  type BuildInfo,
  type ScriptInstaller,
  type SelfUpdate,
} from '../self-update';
import {
  codexHomeProviderOf,
  apiKeyHelperCommand,
  codexHomes,
  connectorProbeRoot,
  markOnboarded,
  readRepoConfigFileIn,
  sweepConnectorProbeRoot,
  webReach,
  type AgentAdapter,
} from '../sessions';
import {
  createOpener,
  createTakeoverService,
  liveTakeoverTempDirs,
  prepareTakeover,
  type TakeoverServers,
  type TakeoverService,
  type TakeoverSource,
} from '../takeover';
import { conversationRun, planConversationModel, routingInputs, seedTeam } from '../team';
import {
  admitGate,
  createGateRunner,
  createGateSlots,
  GatePriority,
  gateCostOf,
  limitGates,
  type GateCost,
  type GateRequest,
} from '../verify';
import { CLIENT_APP } from '../version';
import { createWatcher, systemWatch, type WatchFn, type Watcher } from '../watcher';
import { autoDocker } from './auto-docker';
import { GATE_HOLD_RETRY_MS, holdStaleGates } from './gate-hold';
import { commandCallsDocker, MAX_DOCKER_SCAN_BYTES, originBaseCommit } from './docker-need';
import { createAppStart, dockerAnswers, type AppStart } from '../app-start';
import { createProjectPinStore } from './checkout-pins';
import { resolveNoticeCards } from './notice-sweep';
import {
  createCheckoutTrustedHandler,
  createGitCardAnswers,
  createGitRefusalHandler,
  refusedTrustCheckouts,
} from './git-refusal';
import { acquireInstanceLock } from './instance-lock';
import { startLandingSweep } from './landing-sweep';
import { startBootSteps } from './boot-steps';
import { takeFrozenKill } from './frozen-kill';
import { devUiToken, removeRuntimeFiles, writeRuntimeFiles } from '../runtime-files';
import { createAnswerWriter } from './answer-writer-launch';
import { createPageDescriber } from './page-description-launch';
import { createSessionJudge } from './judge-session';
import { prepareProjectQuestion, type ProjectQuestionDeps } from './project-question';
import { createAreaNamer } from './area-namer';
import { createTagSuggester } from '../tag-suggestions';
import { systemListeners, type ListenerReader } from './listening-ports';
import { loopbackProbe, type AddressProbe } from './loopback-probe';
import {
  createEvalLiveRuns,
  createEvalSweeps,
  createEvalsAssessor,
  createEvalsService,
  createEvalSuggester,
  subscribeEvalAssessment,
} from '../evals';
import { droppingEdgeWrite, droppingWrite } from './release-dependents';
import { runLsof } from '../lsof';
import { removedNetworkHosts } from '../permissions';
import {
  createOnboarding,
  baseHasFile,
  createProver,
  createRunHosts,
  createUnlistedHostJudge,
  createRepair,
  leftoversOf,
  onboardingTools,
  watchStacks,
  type Onboarding,
} from '../onboarding';
import { createDataTransfer } from './data-transfer';
import { createServices } from './services';
import {
  allSandboxRootsOf,
  keepRootsOutOfBackups,
  laneWrittenRootsOf,
  namedSandboxRoots,
  openSandboxRoots,
  sandboxDepsOf,
  sandboxesFor,
  type SandboxRootOptions,
} from './sandbox-roots';
import { assertWorktreeRootAllowed, DEFAULT_WORKTREE_BASE, worktreeRootFor } from './worktree-root';

/** How long one Slack call may take before it counts as unreachable. */
const SLACK_TIMEOUT_MS = 15_000;
/** How often a post Slack refused is tried again while its Inbox item is open. */
const SLACK_PICTURE_RETRY_MS = 15 * 60_000;
/** How long a finished task's session.context and session.activity rows are kept. */
const SESSION_EVENTS_RETENTION_MS = 14 * 24 * 60 * 60 * 1000;
/** Rows deleted per write, so the writer lock is held briefly and other work runs between batches. */
const SESSION_EVENTS_PRUNE_BATCH = 2_000;

export interface DaemonOptions {
  readonly dataDir: string;
  readonly port: number;
  /** An adapter, or a factory that gets the daemon's logger (the Claude adapter logs into daemon.log). */
  readonly adapter: AgentAdapter | ((logger: Logger) => AgentAdapter);
  readonly logLevel: LogLevel;
  /**
   * The sandbox every lane and every gate runs under. Its roots (tests) move what it makes off the
   * machine's: `tmpRoot` the temp dirs of Claude lanes, gates and MCP servers (`laneTempRoot()`),
   * `codexLaneTempRoot` a ChatGPT lane's (`~/.10db/lanes`), `filesRoot` the sealed files, env files
   * and process ledgers (`~/.10db/run`), and `systemTempRoots` the system temp dirs every ChatGPT
   * lane writes (`SYSTEM_TEMP_ROOTS`), swept once the daemon listens. `runtime` (tests) replaces srt,
   * which runs the gate. Required,
   * so no caller can forget it: null runs lanes and gates unsandboxed, which only fake sessions and
   * tests ask for, and the Claude adapter refuses such a session. `processes` (tests) replaces how
   * lane processes are read and signalled, for the sessions and for the start-up sweep of a dead
   * daemon's leftovers. `backups` (tests) replaces `tmutil addexclusion`, which asks Time Machine to
   * skip each root.
   */
  readonly sandbox:
    | (SandboxRootOptions & {
        readonly runtime?: SandboxRuntime;
        readonly processes?: LaneProcessSetup;
        readonly backups?: BackupExclusion;
      })
    | null;
  /**
   * Where worktrees are made: a base directory, under which a level named after the data dir is
   * added. Defaults to `~/.10db/worktrees`. Nothing is created there until the first worktree is cut.
   */
  readonly worktreeRoot?: string;
  /**
   * The builder's home, whose instructions, skills and installed plugins come along into each session
   * (Settings › Trust). Defaults to the user's home; tests give a temp one.
   */
  readonly builderHome?: string;
  /** Read for the builder's principles until Settings names a folder (`TENDB_AGENT_OS_FOLDER`). */
  readonly agentOsFolder?: string;
  /**
   * Whether this daemon installs the shipped `10db-task` skill into the builder's home, and where the
   * shipped copy is. Absent: from source, nothing is installed.
   */
  readonly agentSkill?: AgentSkillPlacement;
  /** better_sqlite3.node for bundled runs; source runs leave it unset. */
  readonly sqliteBinding?: string;
  /**
   * Stops the daemon so that whatever supervises it starts it again, which applies a staged restore.
   * Absent, nothing here can restart it.
   */
  readonly onRestartRequested?: () => void;
  readonly clock?: Clock;
  /**
   * The browser for pictures of the builder's app (Workbench spec §10): the pinned Chromium (the entry
   * point), or a camera given with how its build is fetched (tests pass a fake one). Absent, the daemon
   * takes no pictures and fetches nothing, so an in-process test never downloads a browser.
   */
  readonly pictures?:
    | { readonly kind: 'pinned' }
    | { readonly kind: 'given'; readonly camera: PageCamera; readonly prepare: () => void };
  /**
   * The review road: the door, the tunnel and this Mac's connection to its review router (Settings › Remote
   * Access › Review Links). Off unless given, so an in-process test never starts the door or reads the
   * Keychain for it; the entry point gives it. `doorDir` is the door's folder, kept short for its socket's path.
   */
  readonly reviewRoad?: { readonly doorDir: string };
  /**
   * The lane browser: the pinned build (the entry point), or a driver tests give. Absent, lanes get no
   * browser tools and nothing is fetched.
   */
  readonly laneBrowser?:
    | { readonly kind: 'pinned' }
    | { readonly kind: 'given'; readonly launch: LaunchLaneDriver; readonly readers: PortReaders };
  /**
   * Lane caps across all projects; each account has its own `laneCap`. Absent, the cap is the
   * Capacity setting, read at each tick.
   */
  readonly caps?: { readonly global: number };
  /**
   * The monitors that read the whole Mac: the load guard, the file-event probe, the look at macOS's file-change
   * service and the hand-made worktree look. Off unless given, so a test never reads the runner's machine; the entry point turns them on for
   * the bundled daemon, or with `TENDB_MONITORS=on`. A given `load` starts the guard by itself.
   */
  readonly monitors?: boolean;
  /**
   * Watch free disk and hold new lanes below the Capacity floor. Off unless given, so a test never
   * reads the runner's disk; the entry point turns it on with `monitors`, unless `TENDB_DISK=off`.
   * `freeBytes` replaces the volume read (tests); absent, it reads the volume the worktree root is on.
   */
  readonly disk?: { readonly freeBytes?: () => number | null };
  /**
   * Watch memory pressure and the container engine's free memory and hold new lanes while it is short.
   * Off unless given, so a test never reads the runner's memory; the entry point turns it on with
   * `monitors`, unless `TENDB_DISK=off`. `pressure` and `engine` replace the reads (tests).
   */
  readonly memory?: {
    readonly pressure?: () => Promise<number | null>;
    readonly engine?: () => Promise<EngineMemory | null>;
  };
  /** Recovery attempts, fix attempts, the gate timeout and the gate slots; merged over the runner defaults. */
  readonly limits?: Partial<RunnerLimits>;
  /** How long a lane lease lasts before the scheduler renews it. */
  readonly leaseMs?: number;
  /** How often the scheduler looks for work when nothing asks it to. */
  readonly tickMs?: number;
  /** How long a start from the Board, the API or the builder's MCP waits for sizing in flight; 4 s when left out. */
  readonly sizingWaitMs?: number;
  /** The GitHub CLI wrapper; tests pass a fake. */
  readonly gh?: Gh;
  /** Starts `gh auth login` for Sign In; tests pass a fake, so none signs in for real. */
  readonly githubLoginSpawn?: GhLoginSpawn;
  /** The login environment fetch, push and gh run in (main.ts builds it from the login shell). */
  readonly networkEnv?: () => Readonly<Record<string, string>>;
  readonly deliveryLimits?: Partial<DeliveryLimits>;
  /** How often shipped pull requests are read; defaults to 2 minutes. */
  readonly prWatchIntervalMs?: number;
  /** How long a provider stays paused when its usage limit gives no reset time. */
  readonly defaultPauseMs?: number;
  /** The environment sessions and gates start from: the captured login shell in production. */
  readonly loginEnv?: Readonly<Record<string, string>>;
  /** Where account secrets are read and written: the login Keychain in production. */
  readonly keychain?: Keychain;
  readonly processes?: ProcessTerminator;
  readonly migrationsDir?: string;
  /** The builder's Artificial Analysis key (the Keychain in production); absent means no sync. */
  readonly aaKey?: () => string | null;
  /** `TENDB_BENCHMARKS=off`: the key is neither read nor written, and the status says off. */
  readonly benchmarksOff?: boolean;
  /** Sharing finds and runs no Tailscale CLI (`TENDB_TAILSCALE=off`). */
  readonly tailscaleOff?: boolean;
  /** The Tailscale CLI to run (`TENDB_TAILSCALE_CLI`), in place of the search for the installed one. */
  readonly tailscaleCli?: string;
  /**
   * The gh to run (`TENDB_GH_PATH`), an absolute path, in place of the search of the install prefixes. It
   * counts only while it is an existing executable file; otherwise the search runs.
   */
  readonly ghPath?: string;
  /** The built served app the share listener serves at `/app/`; absent when this build carries none. */
  readonly appDir?: string | null;
  readonly fetch?: typeof fetch;
  /** The `fetch` a Plan session's Figma tools post a mock-up with and read assets with; the real one by default. */
  readonly figmaFetch?: typeof fetch;
  /** Opens a Plan mock-up's Figma frame in the builder's browser; `/usr/bin/open` by default. */
  readonly openUrl?: (url: string) => Promise<void>;
  /** Opens a pass's copy in the builder's editor; `open -a` by default. */
  readonly folderOpener?: FolderOpener;
  /**
   * Fetch the model catalogue from models.dev and keep it fresh. Off unless given, so a test never reaches
   * the network; the entry point turns it on unless `TENDB_CATALOGUE=off`.
   */
  readonly catalogueSync?: boolean;
  /** The file holding the catalogue the release embeds, read when nothing is stored; absent or missing means none. */
  readonly catalogueSnapshot?: string;
  /**
   * Talk to Slack with the bot token in the Keychain. Off unless given, so a test never reaches the
   * network; the entry point turns it on unless `TENDB_SLACK=off`.
   */
  readonly slack?: boolean;
  /** `TENDB_JUDGE=off`: the OpenRouter key is never read and no decision calls OpenRouter. */
  readonly judgeOff?: boolean;
  /** How every lane's brief carries its Plan and knowledge (`TENDB_LANE_BRIEF`); absent pastes them whole. */
  readonly laneBrief?: LaneBrief;
  /**
   * Read OpenRouter's scores and per-provider speed with the decisions account's key. Off unless given, so a
   * test never reaches the network; the entry point turns it on unless a kill switch is set. Never runs with
   * `judgeOff` or `benchmarksOff`.
   */
  readonly openRouterSync?: boolean;
  /**
   * Ask each project's own account for short names of its long task titles. Off unless given, so a test never
   * asks a model it did not mean to; the entry point turns it on unless `TENDB_JUDGE=off`.
   */
  readonly shortTitles?: boolean;
  /** What listens on this Mac, for the Workbench setup's app address; `lsof` unless given. */
  readonly listeners?: ListenerReader;
  /** Whether a loopback address answers, for the Workbench setup's app address; one GET unless given. */
  readonly probe?: AddressProbe;
  /** The harness plugin folder the default personas are read from. */
  readonly harnessDir?: string;
  readonly allowedOrigins?: readonly string[];
  /** The one browser origin to accept beside `allowedOrigins` or the webview's (`TENDB_DEV_UI_ORIGIN`). */
  readonly devUiOrigin?: string;
  /** A fixed UI token (dev and Playwright); otherwise a random one per start. */
  readonly uiToken?: string;
  /** The live channel conversations stream on; one is made when none is given. */
  readonly liveFrames?: LiveFrames;
  readonly caffeinate?: CaffeinateSpawner;
  /** The system check, given the git and gh the daemon resolved so it reports the ones it runs. */
  readonly systemCheck?: (
    resolved: ResolvedTools,
    ghLogin: GhLoginProbe,
  ) => Promise<SystemCheckDto>;
  /** The features the pinned Codex lists, for Settings › Harness; none wired (tests) lists nothing and says so. */
  readonly codexFeatures?: () => Promise<CodexFeaturesDto>;
  /** The pinned Claude Code and Codex the daemon runs; the system check reports them. None where nothing is managed (tests). */
  readonly agents?: AgentTools;
  /**
   * An adapter on a candidate copy of an agent CLI, for the account check a newer release passes before
   * new sessions use it. Absent (tests, fake sessions), a release is adopted on its `--version` alone.
   */
  readonly agentTrialAdapter?: (tool: AgentTool, path: string, logger: Logger) => AgentAdapter;
  /** `false` turns the file watcher off (tests that don't need it). */
  readonly watch?: WatchFn | false;
  /**
   * What this bundle was built from (main.ts reads `build-info.json`); absent for a run from source,
   * which shows no commit and never updates itself. The bundle replaces itself only when `updatable`.
   */
  readonly build?: BuildInfo | null;
  /** Self-update overrides: tests pass a short interval, a fake main and a fake installer. */
  readonly selfUpdate?: {
    readonly intervalMs?: number;
    readonly headOf?: (repo: string) => Promise<string>;
    readonly isAhead?: (repo: string, base: string, head: string) => Promise<boolean>;
    readonly commitSubjects?: (
      repo: string,
      base: string,
      head: string,
    ) => Promise<readonly string[]>;
    readonly installer?: ScriptInstaller;
  };
  /** What reads the load and the busy processes, and how much and how long counts as overloaded; tests replace them. */
  readonly load?: Pick<
    LoadMonitorOptions,
    'read' | 'processes' | 'sampleMs' | 'overloadFactor' | 'sustainedMs' | 'clearFactor'
  >;
}

export interface RunningDaemon {
  readonly url: string;
  readonly port: number;
  readonly mcpUrl: string;
  readonly token: string;
  readonly state: StateStore;
  readonly runner: Runner;
  readonly scheduler: Scheduler;
  readonly benchmarks: BenchmarkSync;
  /**
   * Fetches the catalogue, reads every account's list again, rebuilds the model profiles and then updates scores. A
   * call during a run joins it. With `force` every account is read even when the fetch failed; without it a failed
   * fetch leaves alone the accounts read in the last day. Does nothing when `catalogueSync` is off.
   */
  refreshModels(opts: { readonly force: boolean }): Promise<void>;
  /** What routine decisions ask; reads the OpenRouter key from `keychain` for each call. */
  readonly judge: JudgeService;
  stop(): Promise<void>;
}

/** The Tauri webview's origins. A browser origin, such as a Vite dev UI, is opted in by `devUiOrigin`. */
const UI_ORIGINS = ['tauri://localhost', 'http://tauri.localhost'] as const;
/** The session env when none is wired (tests): enough PATH for a gate to find git and test. */
const DEFAULT_SESSION_PATH = '/usr/bin:/bin';

const DEFAULTS = {
  leaseMs: 60_000,
  tickMs: 2_000,
  defaultPauseMs: 30 * 60_000,
  nightlyBackupHour: 3,
  nightlyBackupsKept: 7,
  /** Database copies kept in the folder the builder picked for the off-Mac copy. */
  offsiteBackupsKept: 3,
  preMigrateBackupsKept: 5,
  /** How often main is looked at: one cheap gh call a minute, so a new commit is seen within one. */
  selfUpdateIntervalMs: 60_000,
} as const;

/** The served app's picker script, which the review door serves to the app's frame; null when none is built. */
function servedPickerFile(): string | null {
  const dir = resolveServedAppDir();
  const file = dir === null ? null : join(dir, 'review-picker.js');
  return file !== null && existsSync(file) ? file : null;
}

/** Used when no system check is wired (tests): every tool reads as not found. */
function noSystemCheck(): Promise<SystemCheckDto> {
  return Promise.resolve({
    loginEnv: { source: 'inherited', warning: 'The login environment was not captured' },
    claudeCode: { verifiedOn: ACCOUNT_NAMES_VERIFIED_ON, warning: null },
    codex: { verifiedOn: CODEX_VERIFIED_ON, warning: null },
    tools: REQUIRED_TOOLS.map((t) => ({
      name: t.name,
      path: null,
      version: null,
      required: t.required,
      signedIn: null,
    })),
    agents: [],
    benchmarkSync: null,
  });
}

export async function startDaemon(opts: DaemonOptions): Promise<RunningDaemon> {
  // Every outbound call the daemon makes goes through this one fetch.
  const outbound = opts.fetch ?? outboundFetch;
  // Before anything runs git: the one git every daemon git call runs, from a fixed install prefix,
  // never a PATH, and only one that can be told to read no attributes.
  const gitBin = await resolveGit();
  // gh from the same prefixes; a missing one fails each gh call as not installed, as the system check says.
  let ghBin = resolveGh(opts.ghPath);
  // Read on every call, so a gh installed after startup (found again on Check Again) is the one run.
  const ghTools: GhTools = {
    get gh() {
      return ghBin;
    },
    git: gitBin,
  };
  const clock = opts.clock ?? systemClock;
  const startedAt = clock.now();
  mkdirSync(join(opts.dataDir, 'logs'), { recursive: true });
  // The desktop shell shows these on its startup screen while the API is not up yet.
  const bootSteps = startBootSteps(opts.dataDir, () => clock.now().getTime());
  bootSteps.reached('Taking the data folder');
  // On the system clock, not the injected one: the waits here are for another process.
  const lock = await acquireInstanceLock(opts.dataDir, {
    ...(opts.sqliteBinding ? { nativeBinding: opts.sqliteBinding } : {}),
  });
  const logPath = join(opts.dataDir, 'logs', 'daemon.log');
  rotateLogFile(logPath);
  const logFile = openLogFile(logPath);
  logFile.keepRotated(clock);
  const logger = createLogger({ level: opts.logLevel, destination: logFile.destination });
  /**
   * Ends the log file and waits for its descriptor to close. A stop right after start would otherwise
   * leak the descriptor, and the stream's late open fails once a test has removed the data directory.
   */
  const closeLog = (): Promise<void> => logFile.close();
  const adapter = typeof opts.adapter === 'function' ? opts.adapter(logger) : opts.adapter;
  // A probe that a crash cut off leaves its scratch folders; none is ever reused.
  await sweepConnectorProbeRoot(connectorProbeRoot(opts.dataDir)).catch((error: unknown) => {
    logger.warn({ err: error }, 'could not empty the connector probe folder');
  });

  bootSteps.reached('Opening the database');
  const backupsDir = join(opts.dataDir, 'backups');
  // A restore asked for before this start replaces the database now, while nothing has it open.
  try {
    const restored = applyPendingRestore({
      dataDir: opts.dataDir,
      backupsDir,
      now: startedAt,
      ...(opts.sqliteBinding ? { nativeBinding: opts.sqliteBinding } : {}),
    });
    if (restored) logger.info({ kept: restored.kept }, 'restored from an export');
  } catch (error) {
    lock.release();
    await closeLog();
    throw error;
  }
  const db = openDatabase(
    join(opts.dataDir, '10db.sqlite'),
    opts.sqliteBinding ? { nativeBinding: opts.sqliteBinding } : {},
  );
  const migrationsDir = opts.migrationsDir ?? DB_MIGRATIONS_DIR;
  if (hasPendingMigrations(db, migrationsDir)) {
    bootSteps.reached('Backing up and updating the database');
    const { removed, failed } = await backupBeforeMigrating(
      db,
      backupsDir,
      startedAt,
      DEFAULTS.preMigrateBackupsKept,
    );
    if (removed.length > 0) {
      logger.info({ removed: removed.length }, 'old pre-migrate backups removed');
    }
    if (failed.length > 0) {
      logger.warn({ failed }, 'old pre-migrate backups could not be removed');
    }
  }
  migrateDatabase(db, migrationsDir);
  // Before anything parses an account: a retired kind would fail there with no hint of what to remove.
  refuseGatewayAccounts(db);
  // Before the knowledge check below: the first run rewrites the file, which can renumber the rows the search
  // indexes point at, and the rewrite rebuilds them. Nothing else runs or listens yet.
  const judgeLogStore = createStore(db, () => clock.now());
  const judgeLog = createJudgeLogRetention({
    db,
    write: (fn) => judgeLogStore.write(fn).value,
    now: () => clock.now(),
    logger: logger.child({ component: 'judge-log' }),
  });
  await judgeLog.run();
  // An index out of step with its table is rebuilt and logged; one that can't be rebuilt leaves search
  // off (the list route says so) and the daemon running. No card: it asks the builder nothing.
  const knowledgeIndex = repairKnowledgeIndex(db, logger.child({ component: 'knowledge' }));

  // The sandbox's roots, made private before anything is put there. A refused one refuses every lane
  // session and gate, as a temp dir the sandbox can't make does.
  const sandboxRoots = opts.sandbox ? openSandboxRoots(opts.sandbox, homedir()) : null;
  /** Logs what a sweep of the system temp dirs removed, or which daemon's mark kept it. */
  const logSweep = (report: SweepReport, what: string): void => {
    if (report.removed === 0 && report.failed === 0 && report.sharedWith === null) return;
    logger.info(
      { removed: report.removed, failed: report.failed, sharedWith: report.sharedWith },
      `swept ${what} from the system temp dirs`,
    );
  };
  // The roots lanes write: Claude lanes', ChatGPT lanes', and the system temp dirs, which Codex's base
  // policy opens to every ChatGPT lane. With no sandbox no lane runs, so none is.
  const laneWrittenRoots = sandboxRoots === null ? [] : laneWrittenRootsOf(sandboxRoots);
  const allSandboxRoots = sandboxRoots === null ? [] : allSandboxRootsOf(sandboxRoots);
  const builderHome = opts.builderHome ?? homedir();
  // Where this daemon's worktrees live, as a real path. A root that could hold lane-written files or
  // the daemon's own is refused before anything else starts.
  let worktreeRoot: string;
  try {
    worktreeRoot = worktreeRootFor(opts.worktreeRoot ?? DEFAULT_WORKTREE_BASE, opts.dataDir);
    assertWorktreeRootAllowed(worktreeRoot, {
      checkouts: listProjects(db).map((project) => project.repoPath),
      dataDir: opts.dataDir,
      sandboxRoots: allSandboxRoots,
    });
  } catch (error) {
    db.$client.close();
    lock.release();
    await closeLog();
    throw error;
  }

  const bus = createEventBus((error) => {
    logger.error({ err: error }, 'event listener failed');
  });
  const state = createStateStore(
    createStore(db, () => clock.now()),
    bus,
  );
  // Whether each project's app, sign-in and copies work, said once when it changes.
  const appPreviewHealth = createAppPreviewHealthMonitor({
    state,
    bus,
    logger: logger.child({ component: 'app-preview-health' }),
  });
  // How each project's app commands last went, for Settings.
  const commandRan = createCommandRecorder(
    state,
    logger.child({ component: 'command-runs' }),
    (projectId) => {
      appPreviewHealth.check(projectId);
    },
  );
  // Who holds Your folder (a lane, a chat's turn, a takeover), and the waits for it: memory only, so a
  // restart drops the waits.
  const folderHold = createFolderHold({ state, bus });
  // A live frame goes to the event socket's clients and is never stored.
  const liveFrames =
    opts.liveFrames ??
    createLiveFrames((error) => {
      logger.error({ err: error }, 'live frame listener failed');
    });
  // Specs and evals kept before revisions existed get their revision 1, before anything reads them.
  backfillAttachmentRevisions(state);
  // A copy made before copies had names gets one before any command of its own can run.
  state.write(nameUnnamedCopies);
  // The projects there are when page labels first ship wait for a label guess; later ones never do.
  seedPendingPageLabels(state);
  // A malformed persona file throws and the daemon doesn't start, the same policy as a failed migration.
  seedTeam(state, readDefaultPersonas(opts.harnessDir ?? HARNESS_PLUGIN_DIR));
  // Projects keep the hazard lists they were added with; give them the stock commands added since, once.
  state.write((ctx) => {
    addStockHazardCommands(ctx);
  });
  const agentSkill = createAgentSkill({
    state,
    placement: opts.agentSkill ?? {
      kind: 'not_installable',
      reason: AgentSkillNotInstallable.FromSource,
      shippedDir: null,
    },
    home: builderHome,
    logger,
  });
  // A failed install is kept for Settings and never stops the daemon.
  agentSkill.atStart();
  const launcher = createLauncher({
    base: opts.loginEnv ?? { PATH: DEFAULT_SESSION_PATH },
    clientApp: CLIENT_APP,
    keychain: opts.keychain ?? unavailableKeychain,
  });
  // The builder's current login is the default account, so a project made without one binds to it: the
  // login shell's own Claude Code directory, else Claude Code's default.
  const seeded = state.write((ctx) =>
    seedDefaultAccount(ctx, { expectedIdentity: null, configDir: launcher.loginConfigDir() }),
  );
  // A relative login directory was ignored, so the default account landed on Claude Code's default directory: say so when it is seeded.
  const ignoredLoginDir = launcher.loginConfigDirWarning();
  if (seeded && ignoredLoginDir) logger.warn({}, ignoredLoginDir);
  const benchmarks = createBenchmarkSync({
    state,
    clock,
    fetch: outbound,
    readKey: opts.aaKey ?? (() => null),
    logger: logger.child({ component: 'benchmarks' }),
  });
  benchmarks.start();
  // The accounts' lists and the refresh that follows each fetch are made further down, once the adapter and the
  // start gate exist; they are named here so the catalogue can reach them when it runs.
  let snapshot: { readonly value: Catalogue | null } | undefined;
  const catalogue = createCatalogueSync({
    state,
    clock,
    fetch: outbound,
    logger: logger.child({ component: 'catalogue' }),
    snapshot: () => {
      // The file is part of the install and does not change while the process runs.
      snapshot ??= {
        value: opts.catalogueSnapshot ? readCatalogueSnapshot(opts.catalogueSnapshot) : null,
      };
      return snapshot.value;
    },
    onChanged: (changed) => {
      rebuildProfiles(changed);
    },
    afterSync: (fetched) => refreshAccountModels(fetched),
  });
  const accountLists = createAccountLists({
    state,
    clock,
    catalogue: () => catalogue.catalogue(),
    logger: logger.child({ component: 'catalogue' }),
  });
  const judgeKeychain = opts.keychain ?? unavailableKeychain;
  const linearReads = createLinearReadService({
    state,
    keychain: judgeKeychain,
    send: outbound,
    changed: (projectId) => {
      lateLinearReporter?.wake(projectId);
    },
  });
  linearReads.start();
  const decisionModels = createDecisionModelList({ fetch: outbound, clock });
  const readJudgeCredential = createJudgeCredentialReader({
    state,
    keychain: judgeKeychain,
    off: opts.judgeOff === true,
  });
  // The inbox is built after the judge, so the outage watch is set once it exists.
  let watchJudgeOutage: ((health: JudgeCallHealth) => void) | null = null;
  // The project-account questions need the account pauses, built later; until then none is asked.
  let sessionJudge: ((scope: SessionScope) => SessionAsker | null) | null = null;
  // The runner is built before the project questions it asks a watchpoint reviewer on; set where they are.
  let watchpointReviewer: ReviewerAsk | null = null;
  const judge = createJudge({
    state,
    clock,
    onCallHealth: (health) => watchJudgeOutage?.(health),
    sessionJudge: (scope) => sessionJudge?.(scope) ?? null,
    fetch: outbound,
    decisionModelIds: () => decisionModels.ids(),
    readCredential: readJudgeCredential,
    off: opts.judgeOff === true,
    logger: logger.child({ component: 'judge' }),
  });
  const decisionReplay = createDecisionReplay({
    state,
    clock,
    fetch: outbound,
    models: decisionModels,
    readCredential: readJudgeCredential,
    off: opts.judgeOff === true,
    logger: logger.child({ component: 'decision-replay' }),
  });
  /** The live OpenRouter accounts, the one Decisions run on first. */
  const liveOpenRouterAccounts = (): AccountId[] => {
    const decisions = getJudgeConfig(state.db).accountId;
    return listAccounts(state.db)
      .filter((a) => !a.archived && a.kind === AccountKind.OpenRouter)
      .map((a) => a.id)
      .sort((a, b) => Number(b === decisions) - Number(a === decisions));
  };
  // OpenRouter's scores and speeds are read with the decisions account's key, and never under either kill switch.
  const openRouterSync: OpenRouterSync | null =
    opts.openRouterSync === true && opts.judgeOff !== true && opts.benchmarksOff !== true
      ? createOpenRouterSync({
          state,
          clock,
          fetch: outbound,
          readKey: async () => {
            // The Decisions account's key when it is an OpenRouter account, else any live OpenRouter account's; an
            // Anthropic key or a Bedrock token must never go to openrouter.ai.
            for (const id of liveOpenRouterAccounts()) {
              const credential = await readJudgeCredential(id);
              if (credential?.kind === AccountKind.OpenRouter) return credential.key;
            }
            return null;
          },
          offered: () => {
            const live = new Set(
              listAccounts(state.db)
                .filter((a) => !a.archived)
                .map((a) => a.id),
            );
            return new Set(
              listAccountModels(state.db)
                .filter((m) => !m.unusable && live.has(m.accountId))
                .map((m) => m.model),
            );
          },
          catalogue: () => catalogue.catalogue(),
          decisionModelIds: async () => {
            try {
              return (await decisionModels.list()).models
                .filter((m) => m.cantCall === null)
                .map((m) => m.id);
            } catch {
              return [];
            }
          },
          logger: logger.child({ component: 'benchmarks' }),
        })
      : null;
  giveOpenRouterHomes(state, join(opts.dataDir, 'accounts'));
  // The key an older version kept in its own item is not used any more; an OpenRouter account holds its own.
  if (opts.judgeOff !== true) removeLegacyOpenRouterKey(judgeKeychain, logger);
  // A config saved before the second opinion on limits existed reads with OpenRouter's model for it.
  if (opts.judgeOff !== true)
    state.write((ctx) => {
      const decisions = getJudgeConfig(ctx.tx).accountId;
      settleSecondOpinionModel(
        ctx,
        decisions === null ? undefined : findAccountRow(ctx.tx, decisions),
      );
    });
  openRouterSync?.start();
  const instanceId = randomUUID();
  const live = createLiveSessions();
  const limits: RunnerLimits = { ...DEFAULT_RUNNER_LIMITS, ...opts.limits };
  const processes = opts.processes ?? systemProcesses;
  let mcpUrl = '';
  // The inbox, pauses and runner call into each other, so each reaches the others through these
  // references; they are set before anything can fire a callback.
  let runner: Runner | null = null;
  let shipperRef: Shipper | null = null;
  let chatWorkRef: ChatWorkService | null = null;
  let scheduler: Scheduler | null = null;
  let stallWatch: StallSweep | null = null;
  // An answer to a project's gate-crash card closes it; Run Gate Again frees the project's held gates.
  const gateCrashAnswers = createGateCrashAnswers({
    releaseHeldGates: (projectId) =>
      (runner?.releaseHeldGates(projectId) ?? 0) + (shipperRef?.releaseHeldGates(projectId) ?? 0),
  });
  // A waiting update drains the factory: no lane, session, task gate or ship starts until it installs.
  const updateDrain = createDrain();
  // Up from the moment an install takes over until the app quits or the install fails. An install at
  // an idle moment has no drain, and a Shape turn does not go through the scheduler it pauses.
  const installHold = createDrain();
  // A task that starts waiting for a claim may be waiting on one that needs a lane to finish.
  const claimWaits = new ClaimWaits({
    onWait: () => {
      scheduler?.requestTick();
    },
    // During the drain a holder that runs nothing (queued, parked before its next session or gate, or
    // waiting on a card with a live session) frees no claim until the update installs. A wait on it
    // would keep its session running, and the update waits for that session to end, so the wait is
    // refused and the session ends by itself.
    parked: (id) =>
      updateDrain.draining &&
      runner !== null &&
      (!runner.isRunning(id) || runner.isParked(id) || isLaneWaitingOnCard(state.db, id)),
  });
  let answerBatchCard: ReturnType<typeof createBatchCardAnswers> | null = null;
  let answerOutOfMovesCard: ReturnType<typeof createOutOfMovesAnswers> | null = null;
  let answerStallCard: ((item: InboxItemDto, answer: InboxAnswer) => void) | null = null;
  let answerAccountCard: ((item: InboxItemDto, answer: InboxAnswer) => void) | null = null;
  let answerAutoCeilingCard: ((item: InboxItemDto, answer: InboxAnswer) => void) | null = null;
  let answerGitCard: ((item: InboxItemDto, answer: InboxAnswer) => void) | null = null;
  // Made once `git` is, below the inbox service that routes the answers to it.
  let guardrailAnswers: ReturnType<typeof createGuardrailAnswers> | null = null;
  // Made once the shipper is, below the inbox service that routes the answers to it.
  let guardrailHoldAnswers: ReturnType<typeof createGuardrailHoldAnswers> | null = null;
  let watchpointHoldAnswers: ReturnType<typeof createWatchpointHoldAnswers> | null = null;
  let answerSelfUpdateCard: ((item: InboxItemDto, answer: InboxAnswer) => void) | null = null;
  // Started once recovery is through; a launch before then waits for no before picture.
  let pictures: Pictures | null = null;
  // The on-demand pictures of a Design review and `check_design`, which run well after the pictures start.
  const picturesNow: Pick<
    Pictures,
    'shootNow' | 'drawMockup' | 'bytesOf' | 'rehearse' | 'awaitRehearsals' | 'takeStoryNotes'
  > = {
    shootNow: (input) =>
      pictures?.shootNow(input) ?? Promise.reject(new Error('Pictures have not started yet')),
    drawMockup: (projectId, html) =>
      pictures?.drawMockup(projectId, html) ??
      Promise.reject(new Error('Pictures have not started yet')),
    bytesOf: (sha256) => pictures?.bytesOf(sha256) ?? 0,
    rehearse: (reportId, waitMs) =>
      pictures?.rehearse(reportId, waitMs) ??
      Promise.reject(new Error('Pictures have not started yet')),
    // Nothing is rehearsed before pictures start, so nothing is waited for.
    awaitRehearsals: (reportIds, waitMs) =>
      pictures?.awaitRehearsals(reportIds, waitMs) ?? Promise.resolve(true),
    takeStoryNotes: (workstreamId) => pictures?.takeStoryNotes(workstreamId) ?? [],
  };
  let preview: Preview | null = null;
  // Set where the pass apps are made, which is after the install's own wiring.
  let restartPassApp: ((passId: PassId) => void) | null = null;
  let appStart: AppStart | null = null;
  // The API's port, once it listens: an app address may not name it, and no picture is taken before.
  let listenPort: number | null = null;
  const listening = Promise.withResolvers<number>();
  let answerBranchCard: ((item: InboxItemDto, answer: InboxAnswer) => void) | null = null;
  let answerCiStopCard: ((item: InboxItemDto, answer: InboxAnswer) => void) | null = null;
  let answerGhCard: ((item: InboxItemDto, answer: InboxAnswer) => void) | null = null;
  let answerStartCard: ((item: InboxItemDto, answer: InboxAnswer) => void) | null = null;
  let answerLostMigrationsCard: ((item: InboxItemDto, answer: InboxAnswer) => void) | null = null;
  let answerWorktreeCard: ((item: InboxItemDto, answer: InboxAnswer) => void) | null = null;
  let answerPassCards: ((item: InboxItemDto, answer: InboxAnswer) => void) | null = null;
  let startPageSignOff: StartSignOff | null = null;
  // Starts the follow-ups Run these now made, once the services that start tasks exist.
  let startFollowUps = (): void => undefined;
  // Starts the task Set Up Sign-In made, once the services that start tasks exist.
  let startSignInSetup: (taskId: TaskId) => void = () => undefined;
  // Starts, and takes back, the task 10db made to repair a repeated sign-in failure, once the services exist.
  let signInRepairs: SignInRepairStarter | null = null;
  // Starts the task of a test file that flaked again, once those services exist.
  let startFlakyFix: (taskId: TaskId) => void = () => undefined;
  // Starts the fix task of a base branch that stays red, once those services exist.
  let startBaseFix: (taskId: TaskId) => void = () => undefined;
  // Starts the prerequisite a question's answer filed, once those services exist.
  let startAnsweredPrerequisite: (taskId: TaskId) => void = () => undefined;

  // A claim deadlock card's answer makes a task yield its claim, or cancels it as the Board does.
  const answerDeadlockCard = createClaimDeadlockAnswers({
    state,
    cancel: (id) => {
      if (!runner) throw new RunnerNotStartedError();
      return runner.cancel(id);
    },
    waits: claimWaits,
    log: logger,
  });
  // "Park the task" on a lane's question stops the run, as a cancel from the Board does, and parks it.
  const parkAnswers = createParkAnswers({
    state,
    cancel: (id) => {
      if (!runner) throw new RunnerNotStartedError();
      return runner.cancel(id);
    },
    log: logger,
  });
  // Slack is reached only when the entry point turned it on, and only with the bot token in the Keychain.
  const slackClients: SlackClients | null =
    opts.slack === true
      ? createSlackClients({
          state,
          keychain: judgeKeychain,
          fetch: outbound,
          clock,
          timeoutMs: SLACK_TIMEOUT_MS,
        })
      : null;
  const sends = createStakeholderSends({
    state,
    slack: slackClients,
    clock,
    log: logger.child({ component: 'stakeholder-sends' }),
    hasToken: async (teamId) => (await judgeKeychain.readAsync(slackBotAccount(teamId))) !== null,
    slackFor: (projectId) => projectSlack(state.db, projectId).teamId,
    boundTo: (projectId) => boundTeam(state.db, projectId),
    parkFor: (id) => {
      runner?.parkFor(id);
    },
  });
  const draftOpts = {
    afterDraft: (id: InboxItemId): void => {
      sends.afterDraft(id).catch((error: unknown) => {
        logger.warn({ err: error, cardId: id }, 'a drafted question could not be sent');
      });
    },
    log: logger.child({ component: 'drafts' }),
  };
  // A question no explicit route claimed is routed by the judge right after its card commits.
  const triage = createTriage({
    state,
    judge,
    log: logger.child({ component: 'triage' }),
    // A card routed away from the builder is drafted, and the sessions waiting on it park, so the
    // stakeholder's words are answered through the card and never reach a live ask_human call.
    afterRouted: (id) => {
      const after = state.write((ctx) => draftOnOpen(ctx, getInboxItem(ctx.tx, id), draftOpts));
      // Read after the draft, which hands a person's card back to the builder for want of Slack. A
      // card that now goes to someone else parks its sessions; one left with the builder waits live.
      // A lane nobody watches waits on no card, so it has no session to park.
      if (routedAway(getInboxItem(state.db, id))) runner?.parkFor(id);
      after?.();
    },
  });
  // Standing approvals: candidates, their card and the answers. It reads the base through `git`, made below.
  const precedents = createPrecedentService({
    state,
    clock,
    log: logger.child({ component: 'precedents' }),
    readerFor: (project) => readCommitted(git, project, project.repoPath),
  });
  const inbox = createInboxService({
    state,
    judgeOff: opts.judgeOff === true,
    parkWaiting: (id) => {
      runner?.parkFor(id);
    },
    onQuestionOpened: (ctx, item) =>
      item.routedBy === RoutedBy.TriagePending
        ? () => {
            void triage.run(item.id);
          }
        : draftOnOpen(ctx, item, draftOpts),
    onParkedAnswer: (target, item) => {
      runner?.deliverParkedAnswer(target, item);
    },
    onParkAnswer: parkAnswers,
    log: logger,
    onFeedbackAnswerInWrite: applyFeedbackAnswer,
    onFlagAnswerInWrite: (ctx, item, answer) => {
      const held = applyHeldAnswer(runner, ctx, item, answer, logger);
      const retried = answerReporterCard(ctx, item, answer);
      applyPrecedentConflictAnswer(ctx, item, answer);
      applyRepeatFindingsAnswer(ctx, item, answer);
      applyIceboxRetireAnswer(ctx, item, answer);
      // File Fix Task on a red base branch's card files one task to fix the branch.
      applyBaseRedAnswer(ctx, item, answer);
      const madeRoutine: { programKey: string; scope: PrecedentScope }[] = [];
      let after: (() => void) | undefined;
      if (
        applySkippedChoice(ctx, item, answer, (kind) => {
          madeRoutine.push(kind);
        })
      ) {
        after = () => {
          startFollowUps();
          // The hash of what each kind runs is read once the answer is committed.
          if (madeRoutine.length > 0) void precedents.settleHashes(item.projectId, madeRoutine);
        };
      } else {
        const notNow = signInNotNowFor(ctx, item, answer);
        if (notNow !== null) markNotNow(ctx, notNow.projectId, notNow.command);
        const setUp = applySignInSetupChoice(ctx, item, answer);
        if (setUp !== null)
          after = () => {
            startSignInSetup(setUp);
          };
        else if (chatWorkRef !== null)
          after = applyChatWorkAnswer(chatWorkRef, logger, ctx, item, answer);
      }
      // A Revert on a guardrail stray-write card runs as a job once the answer is committed.
      const reverting = guardrailAnswers?.onAnswer(ctx, item, answer);
      // Merge or Close on a held pull request's card: the approval is stored in this write.
      const holding = guardrailHoldAnswers?.onAnswerInWrite(ctx, item, answer);
      const crashDone = gateCrashAnswers.onAnswerInWrite(ctx, item, answer);
      if (
        retried === null &&
        reverting === undefined &&
        holding === undefined &&
        crashDone === undefined &&
        held === undefined
      )
        return after;
      return () => {
        after?.();
        held?.();
        reverting?.();
        holding?.();
        crashDone?.();
        if (retried !== null) lateLinearReporter?.wake(retried);
      };
    },
    onCheckAnswer: (ctx, item, answer) => {
      const signOffPage = startPageSignOff;
      if (!runner || !signOffPage) throw new RunnerNotStartedError();
      return applyCheckAnswer(runner, ctx, item, answer, signOffPage);
    },
    onAcceptanceAnswer: (ctx, item, answer) => {
      applyAcceptanceAnswer(ctx, item, answer);
      // Accepting or dropping a criterion can make a loop issue's chain verified, so its status is checked now.
      if (answer.choice !== AcceptanceChoice.Accept && answer.choice !== AcceptanceChoice.Drop)
        return undefined;
      const target = item.targets[0];
      const holder =
        target === undefined
          ? null
          : loopLinkHolderOf(ctx.tx, getWorkstreamRow(ctx.tx, target.workstreamId).taskId);
      if (holder === null) return undefined;
      queueIssueCheck(ctx, holder, `answer:${item.id}`);
      return () => lateLinearReporter?.poke(holder);
    },
    onWatchpointAnswer: (ctx, item, answer, answerer) => {
      // Merge or Send Back on a Look card that holds a pull request: the shipper arms it or closes it once committed.
      if (watchpointHoldAnswers === null)
        return answerWatchpointCardBeforeShipper(ctx, item, answer, answerer);
      return watchpointHoldAnswers.onAnswerInWrite(ctx, item, answer, answerer);
    },
    onAssumptionAnswer: (ctx, item, answer) =>
      applyAssumptionAnswer(
        ctx,
        item,
        answer,
        () => {
          startFollowUps();
        },
        (taskId) => {
          startAnsweredPrerequisite(taskId);
        },
      ),
    onPlanAnswer: (ctx, item, answer) => {
      if (!runner) throw new RunnerNotStartedError('plan');
      return applyPlanAnswer(runner, ctx, item, answer);
    },
    onFlagAnswer: (item, answer, context) => {
      runner?.retryTurn(item, answer);
      answerBatchCard?.(item, answer, context);
      answerOutOfMovesCard?.(item, answer, context);
      answerAccountCard?.(item, answer);
      answerAutoCeilingCard?.(item, answer);
      answerGitCard?.(item, answer);
      answerSelfUpdateCard?.(item, answer);
      answerBranchCard?.(item, answer);
      answerCiStopCard?.(item, answer);
      answerGhCard?.(item, answer);
      answerStartCard?.(item, answer);
      answerLostMigrationsCard?.(item, answer);
      answerWorktreeCard?.(item, answer);
      answerPassCards?.(item, answer);
      answerDeadlockCard(item, answer);
      answerStallCard?.(item, answer);
    },
  });
  const watch = createJudgeOutageWatch({
    clock,
    logger: logger.child({ component: 'judge' }),
    sink: createJudgeOutageCard({ state, inbox, clock }),
  });
  watchJudgeOutage = watch;
  // The Decisions account's OpenRouter credit is read at most once an hour; with the sync's switch off none is read.
  const creditsWatch = createCreditsWatch({
    state,
    clock,
    fetch: outbound,
    readCredential: readJudgeCredential,
    sink: createCreditsCard({ state, inbox }),
    logger: logger.child({ component: 'judge' }),
  });
  if (opts.openRouterSync === true && opts.judgeOff !== true) creditsWatch.start();
  // A card a stopped daemon left is closed at once when the judge is off.
  if (opts.judgeOff === true) watch({ kind: 'off' });
  const nightReport = createNightReportService({
    db: state.db,
    clock,
    log: logger,
    dir: join(opts.dataDir, 'night-reports'),
    machineLaneCap: () => capacitySettings(state.db).machineLaneCap,
  });
  // Holds that pause work and end by themselves show as a line in the app's header, not as Inbox cards.
  const status = createStatusService({
    clock,
    onChange: (dto) => {
      state.write((ctx) => {
        ctx.emit({
          type: EventType.StatusChanged,
          entityType: 'app',
          entityId: 'status',
          data: dto,
        });
      });
    },
  });
  // Near the account's GitHub rate limit, background reads slow down and the status line says so.
  const githubBudget = createGithubBudget({
    status,
    now: () => clock.now().getTime(),
    onError: (error) => {
      logger.debug({ err: error }, "could not read GitHub's rate limits");
    },
  });
  // A lane that finds no model profile for its account waits for the profiles instead of retrying every tick.
  const modelWait = createModelListWait({
    db,
    clock,
    inbox,
    status,
    logger: logger.child({ component: 'catalogue' }),
    onReleased: () => {
      scheduler?.requestTick();
    },
  });
  /**
   * Writes the model profiles from `catalogue` and ends the wait of every account they now cover. The rebuild is
   * idempotent, so it runs from a fetch, an account list, the catalogue the daemon already holds at start and
   * when an account is created, with no network.
   */
  function rebuildProfiles(from: Catalogue): void {
    state.write((ctx) => {
      reconcileProfiles(ctx, from);
    });
    modelWait.release((id) => {
      // An account no harness runs lists no models, so there is nothing to wait for.
      const harness = harnessesOf(getAccountRow(db, id).kind)[0];
      return harness === undefined || hasModelProfiles(db, harness);
    });
  }
  // Sustained overload holds new lane sessions and gates and shows a status line naming what is busy.
  const laneTempDirs = createLaneTempDirs();
  const loadGuard = createLoadMonitor({
    state,
    inbox,
    status,
    clock,
    logger: logger.child({ component: 'load' }),
    daemonPid: process.pid,
    tempRoot: sandboxRoots?.temp ?? null,
    tempDirs: laneTempDirs,
    onCleared: () => {
      scheduler?.requestTick();
    },
    ...opts.load,
  });
  // What holds a lane's next session and a task's gate: an overloaded Mac, or the drain. Low disk
  // holds only new lanes: a lane that has started finishes, and its ship frees the disk.
  const startHold = holdBoth([loadGuard, updateDrain]);
  const diskHold = createDiskHold({
    freeBytes: opts.disk ? (opts.disk.freeBytes ?? systemFreeBytes(worktreeRoot)) : () => null,
    floorBytes: () => capacitySettings(state.db).diskFloorGb * 1_000_000_000,
    db: state.db,
    inbox,
    logger: logger.child({ component: 'disk' }),
  });
  // The runner is made below. A lane parked or waiting on a card is waiting on a person and runs
  // nothing.
  const busyLanes = (): number => {
    const live = runner;
    if (live === null) return 0;
    return liveWorkstreamIds(state.db).filter(
      (id) => live.isRunning(id) && !live.isParked(id) && !isLaneWaitingOnCard(state.db, id),
    ).length;
  };
  // What each lane session and gate keeps its test and build workers to, so parallel ones don't
  // multiply each project's own worker count. gateSlots is made below; this is read only once a
  // session or a gate starts.
  const coreBudget = (): CoreBudget => {
    const lanes = busyLanes();
    // The gates running now, this one included: an idle second slot takes no cores from the first.
    const share = coreShare(availableParallelism(), lanes, Math.max(1, gateSlots.busy));
    logger.info(
      { budget: share, busyLanes: lanes, gatesRunning: gateSlots.busy, loadavg: loadavg() },
      'gave a sandbox its core budget',
    );
    return { share, readCheckoutFile: readRepoConfigFileIn };
  };
  // Short memory holds new lanes only, like low disk: a gate, a ship and a teardown are what free it.
  const memoryHold = createMemoryHold({
    // gateSlots is made below; the hold reads it only once started.
    busy: () => gateSlots.busy > 0 || busyLanes() > 0,
    floorBytes: () => capacitySettings(state.db).memoryFloorGb * 1_000_000_000,
    pressure: opts.memory
      ? (opts.memory.pressure ?? systemMemoryPressure)
      : () => Promise.resolve(null),
    engine: opts.memory
      ? (opts.memory.engine ??
        engineMemory({
          sockets: () => dockerAccess(homedir(), launcher.projectEnv()).sockets,
          wanted: () => listProjects(state.db).some((project) => project.sandboxDocker),
        }))
      : () => Promise.resolve(null),
    clock,
    db: state.db,
    inbox,
    logger: logger.child({ component: 'memory' }),
  });
  const fileChangeService = createFileChangeServiceWatch({
    read: systemFileChangeService,
    clock,
    db: state.db,
    inbox,
    logger: logger.child({ component: 'file-changes' }),
  });
  const laneCaps = opts.caps ?? {
    get global() {
      return capacitySettings(state.db).machineLaneCap;
    },
  };
  // The one gate in front of new lanes: the load, free disk, memory and the drain.
  const admission = createAdmission({
    load: loadGuard,
    disk: diskHold,
    memory: memoryHold,
    drain: updateDrain,
    updateHold: () => updateDrain.draining || installHold.draining,
    laneCap: () => laneCaps.global,
    db: state.db,
  });
  // The watcher is made after git, which it reads through; until then no copy is watched.
  let watcherOfCopies: Pick<Watcher, 'removing'> | null = null;
  const git = createGit({
    onRemoving: (path) => watcherOfCopies?.removing(path) ?? Promise.resolve(() => undefined),
    onRefused: createGitRefusalHandler({ db: state.db, inbox, logger }),
    onTrusted: createCheckoutTrustedHandler({ db: state.db, inbox }),
    onBookkeepingDropped: (root, dropped) => {
      for (const { rel, writtenBy } of dropped)
        logger.info(
          { root, path: rel, writtenBy },
          'left a Claude Code bookkeeping file out of a commit',
        );
    },
    onSecretsLeftOut: (root, paths) => {
      logger.info({ root, paths }, 'left secret files out of a commit');
    },
    refusedCheckouts: refusedTrustCheckouts(state.db),
    pins: createProjectPinStore(state, memoryPinStore()),
    bin: gitBin,
    checkouts: () => listProjects(state.db).map((project) => project.repoPath),
    // Where sandboxed lanes and gates make their temp dirs, and the system temp dir every ChatGPT
    // lane writes. With no sandbox no lane runs, so nothing lane-written lies in them.
    laneRoots: [...laneWrittenRoots, worktreeRoot],
    worktreeRoot,
  });
  // srt, which runs every gate and every repo stdio MCP server.
  const runtime = opts.sandbox ? (opts.sandbox.runtime ?? resolveSandboxRuntime()) : null;
  if (sandboxRoots?.refusal) {
    logger.error(
      { err: sandboxRoots.refusal.message },
      'a sandbox root was refused, so no lane session or gate can start',
    );
  }
  // Before any session or gate starts: what a crashed run left in the roots is stale. A refused root
  // is neither swept nor claimed.
  const claimedRoots =
    sandboxRoots?.refusal === null
      ? claimSandboxRoots(
          {
            temps: [sandboxRoots.temp, sandboxRoots.codexLanes],
            files: sandboxRoots.files,
          },
          process.pid,
          // The servers of a chat still in the builder's terminal run on, so their temp dirs stay.
          liveTakeoverTempDirs(db, opts.dataDir),
        )
      : null;
  // Off the event loop and never waited on by a start: `tmutil` can be slow, and a root it could
  // not exclude costs backup space, not a lane. `stop()` ends what still runs.
  const backupsAbort = new AbortController();
  const rootsKeptOutOfBackups =
    sandboxRoots === null
      ? Promise.resolve()
      : keepRootsOutOfBackups(
          sandboxRoots,
          opts.sandbox?.backups ?? tmutilExclusion,
          logger.child({ component: 'sandbox' }),
          backupsAbort.signal,
        );
  if (
    claimedRoots &&
    (claimedRoots.removed > 0 || claimedRoots.failed > 0 || claimedRoots.sharedWith !== null)
  ) {
    logger.info(
      {
        removed: claimedRoots.removed,
        failed: claimedRoots.failed,
        sharedWith: claimedRoots.sharedWith,
      },
      'swept the sandbox roots',
    );
  }
  // Before recovery and before any session: processes the lane sessions of a daemon that died left
  // running (a lane's background loops reparent to launchd when their session goes) are stopped
  // from the ledgers those sessions kept in the files root. Each ledger names its daemon: one
  // sharing the root that still runs keeps its own, and every dead one's is reaped even then. What a
  // machine whose processes can't be read leaves is swept again while the daemon runs, and so is
  // what a session of this daemon could not stop as it ended; the next start takes whatever is
  // still left.
  const laneProcesses = opts.sandbox?.processes ?? { table: systemProcessTable };
  let ledgerSweep: LedgerSweep | null = null;
  if (sandboxRoots !== null && sandboxRoots.refusal === null) {
    const ledgerRoot = sandboxRoots.files;
    let sweepFailing = false;
    ledgerSweep = createLedgerSweep(ledgerRoot, laneProcesses, {
      onSwept: (report) => {
        sweepFailing = false;
        if (report.ledgers === 0) return;
        logger.info(
          { ledgers: report.ledgers, stopped: report.stopped },
          'stopped the processes ended lane sessions left running',
        );
      },
      onFailed: (error) => {
        // Once until a sweep reads the machine again: one runs every half minute meanwhile.
        if (sweepFailing) return;
        sweepFailing = true;
        logger.warn(
          { err: error instanceof Error ? error.message : String(error) },
          'could not stop the processes ended lane sessions left running; trying again',
        );
      },
    });
    try {
      const reaped = await reapLaneProcessLedgers(ledgerRoot, laneProcesses);
      if (reaped.ledgers > 0) {
        logger.info(
          { ledgers: reaped.ledgers, stopped: reaped.stopped },
          'stopped the processes a previous daemon’s lane sessions left running',
        );
      }
    } catch (error) {
      logger.error(
        { err: error instanceof Error ? error.message : String(error) },
        'could not stop the processes a previous daemon’s lane sessions left running; trying again while the daemon runs',
      );
      ledgerSweep.later();
    }
  }
  // Every browser, pictures' and each lane's, is launched and found under one lock, and they share one
  // fetch of the pinned build: the fetch is lazy, and neither fetches while the other does.
  const browserLaunches = createBrowserLaunches();
  const pinnedBuild = (() => {
    let current: Promise<string> | null = null;
    let fetching = false;
    return {
      ready(): Promise<string> {
        if (current !== null) return current;
        fetching = true;
        const made = ensurePinned(opts.dataDir, BROWSER_PIN, {
          download: downloadFile,
          extract: extractZipWithTar,
        }).then(
          (exe) => {
            fetching = false;
            return exe;
          },
          (error: unknown) => {
            // A refused fetch is tried again by the next ask.
            fetching = false;
            current = null;
            throw error;
          },
        );
        current = made;
        return made;
      },
      fetching: () => fetching,
    };
  })();
  const laneBrowsers: LaneBrowsers | null =
    opts.laneBrowser === undefined
      ? null
      : createLaneBrowsers({
          dataDir: opts.dataDir,
          ledgers:
            ledgerSweep && sandboxRoots ? { sweep: ledgerSweep, root: sandboxRoots.files } : null,
          processes: laneProcesses,
          launches: browserLaunches,
          build: pinnedBuild,
          launch:
            opts.laneBrowser.kind === 'given' ? opts.laneBrowser.launch : launchPlaywrightDriver,
          readers:
            opts.laneBrowser.kind === 'given'
              ? opts.laneBrowser.readers
              : systemPortReaders(homedir(), process.env, laneProcesses.table, clock),
          // `pictures` is set after this runs: it is read when a session's browser launches.
          signIn: (projectId, signal) =>
            pictures === null
              ? Promise.resolve({ kind: 'failed', problem: 'The dev login did not sign in' })
              : pictures.laneSignIn(projectId, signal),
          copySignIn: (projectId, site, held, signal) =>
            pictures === null
              ? Promise.resolve({ kind: 'failed', problem: 'The dev login did not sign in' })
              : pictures.laneCopySignIn(projectId, site, held, signal),
          daemonPort: () => listenPort,
          clock,
          logger: logger.child({ component: 'lane-browser' }),
        });
  // After the reap, before any lane session or gate can start: a sealed file of 10db's in a system
  // temp dir is readable to every ChatGPT lane, and a ledger there could be one a lane wrote.
  if (sandboxRoots !== null) {
    logSweep(sweepSystemTempFiles(sandboxRoots.systemTemps), "10db's files");
  }
  // Every command a separate copy runs is told the copy's name beside its id. A command test's copy
  // has no row; its name comes from the test, made further on.
  const copyName = (copyId: CopyId) =>
    getCopyName(state.db, copyId) ?? readCopyJournal(state.db, copyId)?.copyName ?? null;
  const copyStacks = socketCopyStacks(() => dockerAccess(homedir(), launcher.projectEnv()).sockets);
  // Built once delivery and the browser exist; delivery reaches it through this.
  let appRuntime: AppRuntime | null = null;
  // Shared by every session's secret walks, so a start lists again only the folders that changed.
  const directoryListings = createDirectoryListings();
  // Every lane session and every gate runs in one of these; over a refused root both refuse.
  const sandboxes =
    opts.sandbox && sandboxRoots && runtime
      ? sandboxesFor(sandboxRoots, {
          lane: () =>
            createLaneSandbox({
              // The home the setup is found in is the one its paths are judged and named by.
              home: builderHome,
              dataDir: opts.dataDir,
              loginConfigDir: launcher.loginConfigDir(),
              loginCodexHome: launcher.loginCodexHome(),
              gitDirs: (repo) => git.gitDirs(repo),
              ...sandboxDepsOf(sandboxRoots),
              ...(opts.sandbox?.processes === undefined
                ? {}
                : { processes: opts.sandbox.processes }),
              ...(ledgerSweep === null ? {} : { ledgers: ledgerSweep }),
              log: logger.child({ component: 'sandbox' }),
              runtime,
              worktreeRoot,
              coreBudget,
              copyName,
              listDirectory: directoryListings,
            }),
          gate: () =>
            createGateSandbox({
              home: homedir(),
              dataDir: opts.dataDir,
              loginConfigDir: launcher.loginConfigDir(),
              loginCodexHome: launcher.loginCodexHome(),
              gitDirs: (repo) => git.gitDirs(repo),
              ...sandboxDepsOf(sandboxRoots),
              log: logger.child({ component: 'sandbox' }),
              runtime,
              copyName,
            }),
        })
      : null;
  // Shared by every gate: a task's, at its green run, and a batch's, at ship. One limiter caps them
  // all, so the machine never runs more than `limits.gateSlots` at once.
  // Every project's gate gets its Docker switch as it stands, and 10db turns it on when the gate
  // needs Docker (`auto-docker.ts`); an install or a generator names no project and is left alone.
  const evalsService = createEvalsService({
    state,
    git,
    logger: logger.child({ module: 'evals' }),
  });
  const gateRunner = autoDocker(
    createGateRunner({
      sandbox: sandboxes?.gate ?? null,
      logger: logger.child({ component: 'gate' }),
      copyName,
    }),
    {
      state,
      inbox,
      logger: logger.child({ component: 'gate' }),
      baseCommit: (repoPath, baseBranch) => originBaseCommit(git, repoPath, baseBranch),
      readBase: async (repoPath, commit, path) => {
        const read = await git.fileAt(repoPath, commit, path, MAX_DOCKER_SCAN_BYTES);
        return read.kind === 'file' ? read.text : null;
      },
    },
  );
  // A limit saved in Settings › Capacity wins over `TENDB_GATE_SLOTS`, which wins over the default.
  // A second gate starts only beside a light one, with cores to spare and the load under the guard's.
  const gateSlots = createGateSlots(
    savedGateSlots(state.db) ?? limits.gateSlots,
    (candidate, running) =>
      admitGate(candidate, running, { cores: availableParallelism(), load: loadavg()[0] ?? 0 }),
  );
  const gateCost = (request: GateRequest): GateCost | null =>
    request.project.id === undefined
      ? null
      : gateCostOf(state.db, request.project.id, request.command);
  const gateLoad = (): number => loadavg()[0] ?? 0;
  // A suite's live arm, run only when the builder presses Run: the unslotted runner (a paid eval never
  // holds or waits for a gate slot), its processes in a ledger. What a crash left is stopped here, after
  // the ledger reap above and before any route serves.
  const evalLiveRuns = createEvalLiveRuns({
    gates: gateRunner,
    ledgers:
      ledgerSweep && sandboxRoots
        ? { sweep: ledgerSweep, root: sandboxRoots.files, processes: laneProcesses }
        : null,
    sandboxed: sandboxes?.gate != null,
    dataDir: opts.dataDir,
    state,
    evals: evalsService,
    checkouts: () => allCheckouts(state.db),
    env: () => launcher.projectEnv(),
    logger: logger.child({ component: 'eval-live' }),
    clock,
    fetch: outbound,
    // The key the account already holds: a live eval's spend is read with it, and nothing new is stored.
    keySecret: async (accountId) => {
      const account = findAccountRow(state.db, accountId);
      if (account === undefined || account.archived) return null;
      const secret = await readAccountSecretAsync(account, opts.keychain ?? unavailableKeychain);
      return secret.state === 'set' ? secret.secret : null;
    },
  });
  await evalLiveRuns.recoverAtStart();
  const evalCandidates = createEvalCandidateList({
    db: state.db,
    evals: evalsService,
    catalogue,
    clock,
  });
  // A sweep a crash left `running` ends after its run did: nothing resumes.
  const evalSweeps = createEvalSweeps({
    state,
    live: evalLiveRuns,
    evals: evalsService,
    candidates: evalCandidates,
    logger: logger.child({ component: 'eval-sweeps' }),
  });
  evalSweeps.recoverAtStart();
  // A final gate that fails because the project's dev stack isn't up to date waits, with one card,
  // instead of failing the task. It wraps the limiter, so a waiting gate holds no slot.
  const gateHoldDeps = {
    clock,
    state,
    inbox,
    logger: logger.child({ component: 'gate' }),
    retryMs: GATE_HOLD_RETRY_MS,
    held: new Map<ProjectId, number>(),
  };
  // A task's gate has no hold here: the runner holds it, for the load and the drain, before it takes
  // its batch's turn and its slot, so a held gate keeps neither.
  const gate = holdStaleGates(
    limitGates(gateRunner, {
      slots: gateSlots,
      clock,
      logger: logger.child({ component: 'gate' }),
      coreBudget,
      cost: gateCost,
      load: gateLoad,
    }),
    gateHoldDeps,
  );
  // A batch's shipping gate belongs to a ship that has begun, and a drain lets that finish: only
  // the load holds it. No new ship begins during the drain (`holdShips`).
  const shipGate = holdStaleGates(
    limitGates(gateRunner, {
      slots: gateSlots,
      clock,
      logger: logger.child({ component: 'gate' }),
      hold: loadGuard,
      coreBudget,
      cost: gateCost,
      load: gateLoad,
    }),
    gateHoldDeps,
  );
  // The check after a Workbench turn is advice: same load hold and slots, but it waits behind any
  // gate that decides whether work lands.
  const turnCheckGate = limitGates(gateRunner, {
    slots: gateSlots,
    clock,
    logger: logger.child({ component: 'gate' }),
    hold: loadGuard,
    priority: GatePriority.Advice,
    coreBudget,
    cost: gateCost,
    load: gateLoad,
  });
  guardrailAnswers = createGuardrailAnswers({
    state,
    git,
    clock,
    logger: logger.child({ component: 'guardrail-revert' }),
    home: builderHome,
  });
  const answerGit = createGitCardAnswers(git);
  answerGitCard = (item, answer) => {
    // A re-trust reads the checkout first; a refusal it meets raises its own card.
    answerGit(item, answer).catch((error: unknown) => {
      logger.error({ err: error }, 'could not re-trust a checkout');
    });
  };
  const deliveryJobs = createDeliveryJobs(logger.child({ component: 'delivery' }));
  // What the install and the generators of a worktree run with: the gate's sandbox and login env.
  const worktreeTools = {
    gate: gateRunner,
    clock,
    dataDir: opts.dataDir,
    logger: logger.child({ component: 'worktree-install' }),
    sessionEnv: () => launcher.projectEnv(),
    rules: (project: ProjectDto) => listPermissionRules(state.db, project.id, null),
    checkouts: () => allCheckouts(state.db),
    timeoutMs: limits.gateTimeoutMs,
    copyIdOf: (batchId: BatchId) => copyIdForBatch(state.db, batchId),
    resolvePnpm,
    pnpmPin: (project: ProjectDto, packageDir: string) => readPnpmPin(git, project, packageDir),
    pnpmVersion: readPnpmVersion,
    nodePin: (project: ProjectDto, packageDir: string) => readNodePin(git, project, packageDir),
    resolveNode,
    templates: createNodeModulesTemplates({
      root: templatesRoot(opts.dataDir),
      logger: logger.child({ component: 'node-modules-template' }),
    }),
  };
  const delivery: DeliveryContext = {
    copyApps: {
      quiesce: (copyId) => appRuntime?.quiesce(copyId) ?? Promise.resolve(),
      resume: (copyId) => {
        appRuntime?.resume(copyId);
      },
    },
    state,
    folderHold,
    git,
    gh:
      opts.gh ??
      createGh(createSystemGhExec(ghTools), (message) => {
        logger.warn(
          { err: message },
          'GitHub refused the shared pull request query, so each is read on its own',
        );
      }),
    inbox,
    jobs: deliveryJobs,
    logger: logger.child({ component: 'delivery' }),
    clock,
    limits: {
      ...DEFAULT_DELIVERY_LIMITS,
      gateTimeoutMs: limits.gateTimeoutMs,
      ...opts.deliveryLimits,
    },
    networkEnv: opts.networkEnv ?? (() => ({ PATH: DEFAULT_SESSION_PATH })),
    held: () => admission.held(),
    onWorkQueued: () => {
      scheduler?.requestTick();
    },
    // An ordinary start of a taken-out task puts its saved work back in the checkout it runs in.
    putBack: (input) =>
      putBackKeptWork({ state, git, inbox, jobs: deliveryJobs, logger, clock }, input),
    worktreeRoot,
    keptRoot: keptRoot(),
    composeEngine: socketComposeEngine(),
    copyContainers: socketParkEngine(() => dockerAccess(homedir(), launcher.projectEnv()).sockets),
    copyStacks,
    // Not behind the gate slots: waiting out a long gate would hold the cut. A cut whose lockfile has
    // a template clones it; the first cut of a lockfile downloads the whole tree (the run's store is
    // empty), so several such cuts at once are several downloads.
    dependencies: createWorktreeDependencies(worktreeTools),
    generators: createWorktreeGenerators(worktreeTools),
    // Bound late: the pictures start after delivery is wired, and a daemon may run none.
    holdCopyCaptures: (batchId, signal) =>
      pictures?.holdCopy(batchId, signal) ?? Promise.resolve(() => undefined),
    copyTeardown: createCopyTeardown({
      gate: gateRunner,
      clock,
      dataDir: opts.dataDir,
      logger: logger.child({ component: 'copy-teardown' }),
      ran: commandRan,
      timeoutMs: limits.gateTimeoutMs,
      sessionEnv: () => launcher.projectEnv(),
      rules: (project) => listPermissionRules(state.db, project.id, null),
      checkouts: () => allCheckouts(state.db),
    }),
    // The builder's declared migrate command, in their own folder: the project's dev database only.
    devMigrate: createDevMigrate({
      gate: gateRunner,
      clock,
      dataDir: opts.dataDir,
      logger: logger.child({ component: 'dev-migrate' }),
      timeoutMs: DEV_MIGRATE_TIMEOUT_MS,
      sessionEnv: () => launcher.projectEnv(),
      rules: (project) => listPermissionRules(state.db, project.id, null),
      checkouts: () => allCheckouts(state.db),
      usesDocker: (project, command) => commandCallsDocker(git, project, command),
    }),
  };
  answerBranchCard = createBranchCardAnswers(delivery);
  answerCiStopCard = createCiStopAnswers(delivery);
  // A pass's work in Your folder, and its cards (set below, once its take-outs are built).
  const passWork: PassWorkDeps = { state, git, inbox, jobs: delivery.jobs, logger, clock };
  const starter = createBatchStarter(delivery);
  // Rules and the judge size each new or edited task; a start from the Board, the API or the builder's
  // MCP waits for the sizing still in flight (`settleSizing`).
  const sizing = createSizingService({
    state,
    bus,
    judge,
    clock,
    log: logger.child({ component: 'sizing' }),
    joiningProblem: (taskId) => starter.joiningProblem(taskId),
    classifyCriteria: { byRules: markByRules, byJudge: markByJudge },
    routedPages: (taskId) => {
      const task = getTask(state.db, taskId);
      return routedPages(getProject(state.db, task.projectId), task);
    },
  });
  answerStartCard = createStartCardAnswers({ state, starter });
  answerLostMigrationsCard = createLostMigrationsAnswers(delivery);
  // One for the runner and the shipper alike, so a batch's verify and shipping gates run in turn.
  const baseUpdates = createBaseUpdates(delivery);
  // Before a task gets the migrations hazard, from request_claim or at its start.
  const migrationsBase = createMigrationsBase(delivery, baseUpdates);
  // A lane's own ask for its base (merge_base), merged in the batch's turn too.
  const laneBaseMerges = createLaneBaseMerges(delivery, baseUpdates);
  // A lane's dependency change, installed in the batch's turn by the daemon (install_dependencies).
  const installedChanges = createDependencyChanges(delivery, baseUpdates);
  // A served app of the pass's copy reads what the install changed: it starts again once an install lands.
  const dependencyChanges: DependencyChanges = {
    install: async (batchId, signal) => {
      const outcome = await installedChanges.install(batchId, signal);
      const pass = outcome.kind === 'installed' ? passOfBatch(state.db, batchId) : undefined;
      if (pass?.copy.state === PassCopyState.Ready) restartPassApp?.(pass.id);
      return outcome;
    },
  };
  const gateCrashes = createGateCrashes({
    state,
    logger: logger.child({ component: 'gate-crash' }),
  });
  const shipper = createShipper({
    ...delivery,
    crashes: gateCrashes,
    startFlakyFix: (taskId) => {
      startFlakyFix(taskId);
    },
    gate: shipGate,
    holdShips: () => updateDrain.draining,
    yieldHeldClaims: (id, inboxId) =>
      yieldClaimsWhileWaiting({ state, git: delivery.git }, id, inboxId),
    baseUpdates,
    clock,
    dataDir: opts.dataDir,
    judge,
    sessionEnv: () => launcher.projectEnv(),
    identifyProcess: (pid) => processes.identify(pid),
    isRunning: (id) => runner?.isRunning(id) ?? false,
    load: loadGuard,
    gateFacts: (input) =>
      gateFacts(
        {
          db: state.db,
          git: delivery.git,
          clock,
          holdOf: (id) => runner?.gateHoldOf(id) ?? null,
        },
        input,
      ),
  });
  shipperRef = shipper;
  guardrailHoldAnswers = createGuardrailHoldAnswers(delivery, shipper);
  watchpointHoldAnswers = createWatchpointHoldAnswers(delivery, shipper);
  // Where a project's pictures go in Slack: a pass's pull request and a finished task each post once.
  const picturePost: SlackPicturePost | null =
    slackClients === null
      ? null
      : createSlackPicturePost({
          state,
          inbox,
          logger: logger.child({ component: 'slack-pictures' }),
          skipped: (taskId) => {
            const outlook = pictures?.outlook(taskId);
            return outlook?.kind === 'skipped' ? outlook.reason : null;
          },
          channelOf: (projectId) => {
            const sharing = readSlackSharing(state.db, projectId);
            // The channel belongs to the workspace it was picked in; another binding now leaves it unused.
            if (
              !sharing.enabled ||
              sharing.teamId === null ||
              sharing.channelId === null ||
              projectSlack(state.db, projectId).teamId !== sharing.teamId
            )
              return null;
            return {
              teamId: sharing.teamId,
              channelId: sharing.channelId,
              enabledAt: sharing.enabledAt ?? null,
            };
          },
          clientFor: (teamId) => slackClients.clientFor(teamId),
        });
  // A pass's pull request: its push and draft in the delivery key, its gate and one review outside it.
  const passPullRequests = createPassPullRequests({
    ...delivery,
    gate: shipGate,
    holdShips: () => updateDrain.draining,
    clock,
    dataDir: opts.dataDir,
    sessionEnv: () => launcher.projectEnv(),
    identifyProcess: (pid) => processes.identify(pid),
    slack: picturePost,
    review: {
      adapter,
      launch: (project, model) => {
        const account = getAccountRow(state.db, project.accountId);
        const session = launcher.session(
          account,
          requireProjectHarness(project, account),
          model,
          listAccountModels(state.db, account.id),
        );
        return { model: session.model, env: session.env, expect: session.expect };
      },
      scratchRoot: tmpdir(),
    },
  });
  answerWorktreeCard = createWorktreeCardAnswers(delivery, {
    starter,
    abandon: (id) => shipper.abandon(id),
  });
  answerStallCard = createStallCardAnswers({
    state,
    cancel: (id) => {
      if (!runner) throw new RunnerNotStartedError();
      return runner.cancel(id);
    },
    retry: (id) => {
      starter.retry(id);
      scheduler?.requestTick();
    },
    dropPrerequisite: (id) => {
      state.write((ctx) => {
        droppingWrite(ctx, id);
      });
      scheduler?.requestTick();
    },
    dropDependency: (taskId, dependsOnId) => {
      state.write((ctx) => {
        droppingEdgeWrite(ctx, taskId, dependsOnId);
      });
      scheduler?.requestTick();
    },
    startPrerequisite: (taskId) => {
      startOnItsOwn(taskId, 'prerequisite of a waiting task');
    },
    abandon: (id) => {
      shipper.abandon(id);
    },
    log: logger,
  });
  answerBatchCard = createBatchCardAnswers({
    retry: (id, note, context) => {
      starter.retry(id, note, { context });
      scheduler?.requestTick();
    },
    shipper,
  });
  const unprovenMoves = createUnprovenMoves(state);
  answerOutOfMovesCard = createOutOfMovesAnswers({
    db,
    ...unprovenMoves,
    dropUnproven: (id) => {
      unprovenMoves.dropUnproven(id);
      // Dropping the open checks can make a loop issue's chain verified, so its status is checked now.
      const holder = loopLinkHolderOf(db, getWorkstreamRow(db, id).taskId);
      if (holder === null) return;
      state.write((ctx) => {
        queueIssueCheck(ctx, holder, `dropped:${id}:${ctx.now}`);
      });
      lateLinearReporter?.poke(holder);
    },
    moreFixes: (id, more, forceInside) => {
      shipper.moreFixes(id, more, forceInside);
    },
    fixWithNote: (id, note, failure) => {
      shipper.fixWithNote(id, note, failure);
    },
    abandon: (id) => {
      shipper.abandon(id);
    },
    shipWithout: (id, workstreamId) => {
      shipper.shipWithout(id, workstreamId);
    },
    retry: (id, note, context) => {
      starter.retry(id, note, { context });
      scheduler?.requestTick();
    },
    cancel: (id) => {
      if (!runner) throw new RunnerNotStartedError();
      return runner.cancel(id);
    },
    restartStalled: (id, restartOpts) => {
      if (!runner) throw new RunnerNotStartedError();
      return runner.restartStalled(id, restartOpts);
    },
    stopHung: (id) => {
      stallWatch?.stopHung(id);
    },
    restarting: (id) => {
      stallWatch?.restarting(id);
    },
    log: logger,
  });
  const watcher =
    opts.watch === false
      ? null
      : createWatcher({
          state,
          bus,
          inbox,
          git,
          logger,
          clock,
          watch: opts.watch ?? systemWatch,
          ...(opts.monitors === true ? { probeDir: join(opts.dataDir, 'file-event-probe') } : {}),
        });
  watcherOfCopies = watcher;
  const sharingSettings = createSharingSettings(state);
  const bandTrial = createBandTrialReview({ state, logger });
  const keepAwake = createKeepAwake({
    state,
    spawn: opts.caffeinate ?? systemCaffeinate,
    daemonPid: process.pid,
    logger,
    reachable: () => sharingSettings.enabled() && sharingSettings.stayReachable(),
  });
  const offsite = createOffsiteBackup({
    state,
    builderHome,
    dataDir: opts.dataDir,
    backupsDir,
    clock,
    logger,
    keep: DEFAULTS.offsiteBackupsKept,
    alert: createOffsiteBackupCard({ state, inbox }),
    ...(opts.sqliteBinding ? { sqliteBinding: opts.sqliteBinding } : {}),
  });
  const agentOs = createAgentOsSync({
    state,
    clock,
    logger: logger.child({ component: 'agent-os' }),
    builderHome,
    ...(opts.agentOsFolder === undefined ? {} : { defaultFolder: opts.agentOsFolder }),
  });
  const accountPauses = createAccountPauses({
    state,
    clock,
    inbox,
    stopAccount: (id) => runner?.stopAccount(id, 'paused') ?? Promise.resolve(),
    onResume: () => {
      scheduler?.requestTick();
    },
  });
  const startGate = createStartGate();
  const startFailures = createStartFailures({ db, inbox });
  const outageBreaker = createOutageBreaker({
    state,
    clock,
    pauses: accountPauses,
    inbox,
    startFailures,
    adapter,
    launcher,
    startGate,
    dataDir: opts.dataDir,
    loadHeld: () => loadGuard.holding(),
    logger: logger.child({ component: 'accounts' }),
  });
  const accounts = createAccountRuntime({
    state,
    clock,
    inbox,
    pauses: accountPauses,
    defaultPauseMs: opts.defaultPauseMs ?? DEFAULTS.defaultPauseMs,
    startFailures,
    outages: outageBreaker,
  });
  const reports = createUsageReports({
    clock,
    staleMs: opts.defaultPauseMs ?? DEFAULTS.defaultPauseMs,
  });
  // Built after the moves, which tell it when a project moved.
  let accountLimits: AccountLimits | null = null;
  // Built later. A move wakes it, so the project's updates held for a Linear sign-in go out on the new account,
  // and so does a Retry on its Inbox card, so the failed updates go out now.
  let lateLinearReporter: Pick<LinearReporter, 'wake' | 'poke'> | null = null;
  const moveBack = createMoveBack({
    state,
    clock,
    inbox,
    pauses: accountPauses,
    reports,
    defaultPauseMs: opts.defaultPauseMs ?? DEFAULTS.defaultPauseMs,
    back: (projectId, to) => {
      moves.move(projectId, to, { cause: MoveCause.MoveBack });
    },
  });
  const moves = createAccountMoves({
    state,
    inbox,
    pauses: accountPauses,
    moveBack,
    handOff: (projectId, accountId, reason) => {
      runner?.handOff(projectId, accountId, reason);
    },
    onMoved: (projectId) => {
      accountLimits?.forget(projectId);
      scheduler?.requestTick();
      lateLinearReporter?.wake(projectId);
    },
  });
  accountLimits = createAccountLimits({
    state,
    clock,
    inbox,
    pauses: accountPauses,
    moves,
    reports,
  });
  answerAccountCard = createAccountCardAnswers({
    resume: (id, about) => {
      accountPauses.resume(id, about);
    },
    confirm: (id, identity, answering) => {
      state.write((ctx) => patchAccount(ctx, id, { expectedIdentity: identity }));
      accounts.saved(id, answering);
      scheduler?.requestTick();
    },
    move: (projectId, to, why, answering) => {
      moves.move(projectId, to, why, { answering });
    },
    stay: (projectId) => {
      moves.stay(projectId);
    },
    recheck: (id, projectId, answering, forgetIdentity) => {
      preparer.retry(getAccountRow(state.db, id), projectId, answering, { forgetIdentity });
    },
    raiseCap: (id, toUsd, answering) => {
      // A cap raised since the card was written is never lowered by it.
      const raised = Math.max(toUsd, getAccountRow(state.db, id).monthlyCapUsd ?? 0);
      state.write((ctx) => patchAccount(ctx, id, { monthlyCapUsd: raised }));
      accounts.saved(id, answering);
      scheduler?.requestTick();
    },
    clearModels: (taskIds) => {
      state.write((ctx) => {
        for (const id of taskIds) patchTask(ctx, id, { modelSetting: null });
      });
    },
  });
  // 10db's own work stops for the day at the project's ceiling; a Carry On Today wakes the scheduler.
  const autoCeiling = createAutoCeiling({ state, clock });
  const autoCeilingCards = createAutoCeilingCards({ state, inbox, ceiling: autoCeiling });
  answerAutoCeilingCard = createAutoCeilingAnswers({
    carryOn: (projectId, day) => {
      autoCeiling.carryOn(projectId, day);
      scheduler?.requestTick();
    },
  });
  const preparer = createAccountPreparer({
    state,
    clock,
    inbox,
    adapter,
    lists: accountLists,
    launcher,
    startGate,
    dataDir: opts.dataDir,
    logger: logger.child({ component: 'accounts' }),
    onReady: () => {
      scheduler?.requestTick();
    },
  });
  const listRefresh = createListRefresh({
    state,
    clock,
    adapter,
    launcher,
    startGate,
    lists: accountLists,
    dataDir: opts.dataDir,
    fetch: outbound,
    logger: logger.child({ component: 'catalogue' }),
  });
  // What runs after every fetch of the catalogue: each account's list is read again through the identity probe, then
  // the profiles are rebuilt from what the accounts now offer. Scores for the models that changed are read after the
  // profiles exist, so a new model has a row to put them on.
  async function refreshAccountModels(fetched: boolean): Promise<void> {
    // After a failed fetch only accounts not read in the last day are read, so a retry loop does not probe them all;
    // the builder's own refresh reads every account.
    const everyAccount = fetched || forced;
    const builderAsked = forced;
    forced = false;
    await listRefresh.readAll({ staleOnly: !everyAccount });
    const current = catalogue.catalogue();
    if (current !== null) rebuildProfiles(current);
    // Scores come last, so every new model has a row to put them on; with no key or benchmarks off nothing is fetched.
    await benchmarks.syncForCatalogue({ force: builderAsked });
  }
  // One path for the daily timer, the start-up catch-up and the Models page: a call during a run joins it.
  // Off, nothing is fetched and no account is probed.
  const modelRefreshOn = opts.catalogueSync === true;
  /** A forced refresh is waiting for the run in flight to read the accounts. */
  let forced = false;
  const refreshModels = async ({ force }: { readonly force: boolean }): Promise<void> => {
    if (!modelRefreshOn) return;
    forced ||= force;
    await catalogue.sync();
    // A run already past its read never saw the request: read once more.
    if (forced) await refreshAccountModels(true);
  };
  // Profiles come from the catalogue the daemon holds (the stored copy, else the release's snapshot), not from a
  // fetch: a daemon that never fetches still plans and launches on real models. The rebuild is idempotent, so a
  // fetch that lands later only changes what differs.
  const held = catalogue.catalogue();
  if (held !== null) rebuildProfiles(held);
  if (modelRefreshOn) catalogue.start();
  const accountService = createAccountService({
    state,
    clock,
    dataDir: opts.dataDir,
    keychain: opts.keychain ?? unavailableKeychain,
    launcher,
    adapter,
    lists: accountLists,
    // Off, a finished sign-in reads no list either.
    listRefresh: modelRefreshOn ? listRefresh : { readOne: () => Promise.resolve() },
    startGate,
    runtime: accounts,
    pauses: accountPauses,
    outages: outageBreaker,
    logger: logger.child({ component: 'accounts' }),
    liveLanes: (id) => lanesByAccount(db).get(id) ?? 0,
    onSaved: () => {
      scheduler?.requestTick();
    },
    onCreated: () => {
      const held = catalogue.catalogue();
      if (held !== null) rebuildProfiles(held);
    },
  });
  // The data directory, and the default account's sign-in wherever the login shell keeps it.
  const guarded = protectedPaths({
    dataDir: opts.dataDir,
    home: homedir(),
    loginConfigDir: launcher.loginConfigDir(),
  });
  // Shape conversations (spec §5): a read-only session per conversation on the project's account and
  // the `plan` role's model. The MCP address is known once the server listens, so it is read lazily.
  // `see_screen` (§5.5): the window draws a screen on the daemon's request, held to reads by a token
  // that belongs to that one request.
  const screenBroker = createScreenBroker();
  // Where each plan's folder lives: `<data>/shapes/<plan>`.
  const shapesDir = join(opts.dataDir, 'shapes');
  const screens = createScreens({
    state,
    broker: screenBroker,
    filesDir: shapesDir,
  });
  const laneSandbox = sandboxes?.lane ?? null;
  // One engine runs every explore conversation's session (sessions spec §6.1); Plan registers on it.
  const exploreEngine = createExploreEngine({
    state,
    adapter,
    clock,
    log: logger.child({ component: 'explore' }),
    dataDir: opts.dataDir,
    frames: liveFrames,
    // A waiting update starts no new turn: a conversation's session is no lane, and the install
    // would cut off one that began during the drain, or while the install starts.
    hold: holdBoth([updateDrain, installHold]),
    bus,
    mintToken: mintSessionToken,
    // A start the account runtime holds (a pause, a monthly cap) waits it out, as a lane's does.
    accountBlocked: (accountId, projectId) =>
      accounts.blocked(getAccountRow(db, accountId), projectId),
    defaultPauseMs: opts.defaultPauseMs ?? DEFAULTS.defaultPauseMs,
    withdrawCard: (id) => {
      inbox.withdraw(id);
    },
  });
  const conversationModels = (projectId: ProjectId, accountId?: AccountId) => {
    const found = getProject(db, projectId);
    // Radar's picker lists the account a run resolves to, which may not be the project's own.
    const project = accountId === undefined ? found : { ...found, accountId };
    const inputs = routingInputs(db, {
      accountId: project.accountId,
      harness: requireProjectHarness(found, getAccountRow(db, project.accountId)),
    });
    return {
      default: planConversationModel(db, project, null)?.model ?? null,
      offered: offeredModels(inputs.profiles),
    };
  };
  const conversationLaunch = (
    projectId: ProjectId,
    chosen: string | null,
    effort: Effort | null,
  ): ShapeLaunch => {
    const project = getProject(db, projectId);
    const row = getAccountRow(db, project.accountId);
    const run = conversationRun(db, project, chosen, effort);
    if (run === undefined) throw new InvalidError(`${row.label} offers no model for planning`);
    // The builder's pick runs at the conversation's effort snapped to that model's own efforts; one the
    // account has stopped offering gives way to the Plan cell's model.
    const modelId = run.model;
    const harness = requireProjectHarness(project, row);
    const session = launcher.session(row, harness, modelId, listAccountModels(db, row.id));
    return {
      cwd: project.repoPath,
      model: session.model,
      modelId,
      effort: run.effort,
      agentModels: shapeAgentModels(row.kind, harness),
      env: session.env,
      account: session.expect,
      fullAccess: () => {
        const taken = launcher.takeover(row, harness, modelId, listAccountModels(db, row.id));
        return {
          apiKeyHelper:
            taken.apiKeyHelperAccount === null
              ? null
              : apiKeyHelperCommand(taken.keychainService, taken.apiKeyHelperAccount),
          // An API key with no helper stays in the env, where Claude Code would run in auto mode over it.
          keyInEnv:
            taken.scrub ||
            (row.kind === AccountKind.AnthropicApiKey && taken.apiKeyHelperAccount === null),
          defaultConfigDir: row.configDir === null,
        };
      },
      access: {
        checkout: project.repoPath,
        home: homedir(),
        protectedReads: guarded.map((p) => p.path),
        sandboxRoots: allSandboxRootsOf(sandboxRoots ?? namedSandboxRoots({}, homedir())),
      },
    };
  };
  // Plan's and a chat's sessions run commands only in a read-only lane sandbox; with none they run none.
  const conversationPrepare =
    laneSandbox === null
      ? undefined
      : createShapePreparer({
          state,
          inbox,
          git,
          logger: logger.child({ component: 'shape' }),
          laneSandbox,
          protectedPaths: guarded,
          projectEnv: () => launcher.projectEnv(),
          exportAwsCredentials,
          builderHome,
          laneWritableRoots: [worktreeRoot, ...allSandboxRoots],
          worktreeBase: worktreeRoot,
          codexLaneTempRoot: (sandboxRoots ?? namedSandboxRoots({}, homedir())).codexLanes,
          listDirectory: directoryListings,
        });
  // A Full access chat's session: no sandbox of its own, so it needs none to start.
  const conversationPrepareFullAccess = createFullAccessPreparer({
    state,
    inbox,
    git,
    logger: logger.child({ component: 'shape' }),
    laneSandbox,
    protectedPaths: guarded,
    projectEnv: () => launcher.projectEnv(),
    exportAwsCredentials,
    builderHome,
    laneWritableRoots: [worktreeRoot, ...allSandboxRoots],
    worktreeBase: worktreeRoot,
    codexLaneTempRoot: (sandboxRoots ?? namedSandboxRoots({}, homedir())).codexLanes,
    listDirectory: directoryListings,
  });
  // The chat's open sessions: the shape service takes a session's owed planning rules from them.
  const chatLive = createChatLiveSessions();
  const shape = createShapeService({
    state,
    adapter,
    owedRules: (conversationId, sessionId) =>
      chatLive.get(conversationId, sessionId)?.planRules?.take() ?? null,
    noSubagents: (conversationId, sessionId) =>
      chatLive.get(conversationId, sessionId)?.noSubagents() ?? true,
    engine: exploreEngine,
    clock,
    log: logger.child({ component: 'shape' }),
    filesDir: shapesDir,
    joiningProblem: (taskId) => starter.joiningProblem(taskId),
    judge,
    screens,
    pictures: picturesNow,
    figmaFetch: opts.figmaFetch ?? outbound,
    ...(opts.openUrl === undefined ? {} : { openUrl: opts.openUrl }),
    jev: createShapeJev({
      state,
      judge,
      log: logger.child({ component: 'shape-jev' }),
      now: () => clock.now(),
    }),
    models: conversationModels,
    launch: conversationLaunch,
  });
  const chat = createChatService({
    state,
    engine: exploreEngine,
    folderHold,
    worktrees: createChatWorktrees({ state, git }),
    reopenBranch: (chatId) => chatWork.reopen(chatId),
    work: () => chatWork,
    fullAccessNotes: (projectId) => {
      const project = getProject(db, projectId);
      const row = getAccountRow(db, project.accountId);
      // What Full access brings across, by harness: a new harness says here what loads from its own settings.
      const harness = requireProjectHarness(project, row);
      switch (harness) {
        case Provider.Codex:
          return [
            '10db brings your instructions and MCP servers across.',
            'Your ~/.codex settings don’t load yet.',
          ];
        case Provider.Claude:
          return row.configDir === null
            ? ['Your own settings, hooks, skills and MCP servers load.']
            : [
                '10db brings your plugins, instructions and MCP servers across.',
                'Your ~/.claude settings and hooks don’t load on this account.',
              ];
      }
    },
    clock,
    dataDir: opts.dataDir,
    shapesDir,
    log: logger.child({ component: 'chat-service' }),
    now: () => clock.now(),
    modelsOf: conversationModels,
    webSearchOf: (projectId) => {
      const project = getProject(db, projectId);
      return webReach(
        adapter.capabilities(projectAgentOf(project, getAccountRow(db, project.accountId)), null),
      );
    },
    dropContexts: async (row) => {
      // A Running opinion's reviewer still reads its folder; its run deletes it when it ends.
      for (const opinion of opinionsOf(db, row.conversationId).filter(
        (o) => o.state !== SecondOpinionState.Running,
      ))
        await rm(contextDirOf(opts.dataDir, opinion.id), { recursive: true, force: true });
    },
    takeover: () => takeoverService,
    planHeard: (conversationId, itemId) => {
      shape.heard(conversationId, itemId);
    },
  });
  const secondOpinionLog = logger.child({ component: 'second-opinion' });
  const secondOpinionRuns = createSecondOpinionRuns({
    state,
    clock,
    log: secondOpinionLog,
    engine: exploreEngine,
    ret: createSecondOpinionReturn({ state, clock, log: secondOpinionLog, chat }),
    dataDir: opts.dataDir,
    context: {
      db,
      shapesDir,
      secretFiles: (root) => secretFilesIn(root),
      protectedReads: guarded.map((p) => p.path),
      changesOf: (row, only) => createChatChanges({ state, git })(row.id, only),
    },
  });
  const secondOpinions = createSecondOpinions({
    state,
    chat,
    runs: secondOpinionRuns,
    now: () => clock.now(),
  });
  // What the chat's session ran with, for the builder's terminal: a launch that names no secret. The terminal
  // resumes the conversation's saved thread, so it runs on the account and harness of the newest session row that
  // ran that thread, never the project's current pair; the model and effort are the conversation's current ones.
  const takeoverSource = (
    conv: {
      readonly id: ConversationId;
      readonly model: string | null;
      readonly effort: Effort | null;
      readonly providerSessionId: string | null;
    },
    project: ProjectDto,
  ): TakeoverSource => {
    const ran =
      conv.providerSessionId === null
        ? undefined
        : getSessionOfConversationThread(db, conv.id, conv.providerSessionId);
    if (ran === undefined)
      throw new ConflictError("This chat's conversation has no session on record to continue");
    const row = getAccountRow(db, ran.accountId);
    // Archiving removes the account's Keychain item, so a terminal on it would fail without saying why.
    if (row.archived)
      throw new ConflictError(`${row.label} is archived, so this chat can't open in a terminal`);
    const rule = harnessRule(row.kind, ran.provider);
    if (!rule.allowed) throw new ConflictError(rule.why);
    const onThread: ProjectDto = {
      ...project,
      accountId: row.id,
      harnesses: { ...project.harnesses, [row.id]: ran.provider },
    };
    const run = conversationRun(db, onThread, conv.model, conv.effort);
    if (run === undefined) throw new ConflictError(`${row.label} offers no model for a chat`);
    const agent: AccountAgent = { kind: row.kind, harness: ran.provider };
    try {
      const launch = launcher.takeover(
        row,
        agent.harness,
        run.model,
        listAccountModels(db, row.id),
      );
      const chatRow = chatOfConversation(db, conv.id);
      return {
        // Where the session works: its worktree on a branch, the checkout otherwise.
        cwd: chatRow === null ? project.repoPath : chatRoot(chatRow, project).root,
        accountId: row.id,
        ...agent,
        model: launch.model,
        effort: run.effort,
        launch,
        web: webReach(adapter.capabilities(agent, run.model)),
      };
    } catch (error) {
      if (error instanceof AccountLaunchError || error instanceof ModelNotLaunchableError)
        throw new ConflictError(error.message);
      throw error;
    }
  };
  const takeoverServers =
    laneSandbox === null
      ? null
      : createTakeoverPreparer({
          state,
          inbox,
          git,
          logger: logger.child({ component: 'takeover' }),
          laneSandbox,
          protectedPaths: guarded,
          projectEnv: () => launcher.projectEnv(),
          exportAwsCredentials,
          builderHome,
          laneWritableRoots: [worktreeRoot, ...allSandboxRoots],
          worktreeBase: worktreeRoot,
          codexLaneTempRoot: (sandboxRoots ?? namedSandboxRoots({}, homedir())).codexLanes,
        });
  const NO_SANDBOX_NOTE =
    "The sandbox is unavailable, so this terminal has none of the chat's MCP servers or setup.";
  const NO_SANDBOX_SERVERS: TakeoverServers = {
    instructions: null,
    pluginDirs: [],
    projectMcpServers: {},
    yourMcpServers: {},
    notes: [NO_SANDBOX_NOTE],
    tempDirs: [],
    remove: () => Promise.resolve(),
  };
  const takeoverCodexHomes = codexHomes();
  let takeoverService: TakeoverService | null = null;
  const takeover = createTakeoverService({
    state,
    engine: exploreEngine,
    folderHold,
    chats: () => chat,
    work: () => chatWork,
    dataDir: opts.dataDir,
    now: () => clock.now(),
    log: logger.child({ component: 'takeover' }),
    app: () => sessionsSettings(db).terminalApp,
    opener: createOpener(),
    sourceOf: takeoverSource,
    prepare: (input, signal) =>
      prepareTakeover(
        {
          adapter,
          servers: (project, folder, source) => {
            // Without a sandbox nothing of the chat's servers or setup can be launched safely, so the terminal
            // opens without them and the popover says so.
            if (takeoverServers === null) return Promise.resolve(NO_SANDBOX_SERVERS);
            const row = getAccountRow(db, source.accountId);
            // The model is the launch id the source already holds, which the launcher takes as it is.
            const env = launcher.session(
              row,
              source.harness,
              source.model,
              listAccountModels(db, row.id),
            ).env;
            return takeoverServers({
              project,
              folder,
              env,
              configDir: sessionConfigDir(source.harness, env, homedir()),
            });
          },
          onboard: async (source) => {
            const claudeDir = source.launch.set['CLAUDE_CONFIG_DIR'];
            if (claudeDir !== undefined) await markOnboarded(claudeDir, source.cwd);
            const codexDir = source.launch.set['CODEX_HOME'];
            if (codexDir !== undefined)
              await takeoverCodexHomes(codexDir, codexHomeProviderOf(source.kind)).prepare(
                source.cwd,
              );
          },
          newSetId: () => randomBytes(5).toString('hex'),
        },
        input,
        signal,
      ),
    notesOf: (source) => adapter.takeoverNotes(source),
    setupNotes: () => (takeoverServers === null ? [NO_SANDBOX_NOTE] : []),
    changedPaths: (checkout) => git.changedPaths(checkout),
  });
  takeoverService = takeover;
  const firstStartAfterMove = new Set<ChatId>();
  const chatMovesAbort = new AbortController();
  const chatWork = createChatWorkService({
    state,
    engine: exploreEngine,
    folderHold,
    firstStartAfterMove,
    move: createChatMove({ state, delivery, signal: chatMovesAbort.signal }),
    facts: createChatWorkStateReader({
      state,
      git,
      gh: delivery.gh,
      net: () => ({
        env: delivery.networkEnv(),
        timeoutMs: delivery.limits.networkTimeoutMs,
      }),
      folderHold,
      clock,
    }),
    carryOn: (chatId, text, shown) => {
      chat.carryOn(chatId, text, shown);
    },
    log: logger.child({ component: 'chat-work' }),
    now: () => clock.now(),
  });
  chatWorkRef = chatWork;
  exploreEngine.register(
    ConversationOwnerKind.Chat,
    chatHooks({
      precedents: precedents.events,
      live: chatLive,
      state,
      folderHold,
      checkoutState: (checkout) => checkoutState(git, checkout),
      firstStartAfterMove,
      log: logger.child({ component: 'chat' }),
      dataDir: opts.dataDir,
      now: () => clock.now(),
      mcp: {
        get url() {
          return mcpUrl;
        },
      },
      launch: conversationLaunch,
      ...(conversationPrepare === undefined ? {} : { prepare: conversationPrepare }),
      prepareFullAccess: conversationPrepareFullAccess,
      parkForFolder: (chatId) => {
        chat.parkForFolder(chatId);
      },
      backgroundRunning: (conversationId) => exploreEngine.backgroundTaskCount(conversationId) > 0,
      plan: shape.planParts,
      limitsFor: pictureLimitsFor,
      judgeOf: (account, model) => adapter.capabilities(account, model).judge,
      webSearchOf: (account, model) => webReach(adapter.capabilities(account, model)),
      fetchOnlyOf: (account, model) => {
        const caps = adapter.capabilities(account, model);
        return caps.webFetch && !caps.webSearch;
      },
      subagentsOf: (account, model) => adapter.capabilities(account, model).subagents,
      clock,
      judge,
      composeServices: (project) => readComposeServices(git, project),
      readCommitted: (project, checkout) => readCommitted(git, project, checkout),
      firstChange: (chatId, kind) => {
        chatWork.firstChange(chatId, kind);
      },
    }),
  );
  const conversationFiles = createConversationFiles({
    state,
    now: () => clock.now().getTime(),
    trackedFiles: gitTrackedFiles,
  });
  // The marks from an error's wording that ended, or will end, while the daemon was down.
  resumeModelMarks({ state, clock });
  // What each task conversation's session streams now; the runner owns those sessions.
  const laneLive = createLiveRegistry();
  // What each queued run waits for, and each verifying run's gate.
  const queueWaits = createQueueWaits({ state, clock });
  const createdRunner = createRunner({
    starter,
    evals: evalsService,
    judge,
    watchpointReviewer: (projectId, prompt, ask) => {
      if (watchpointReviewer === null)
        return Promise.reject(new ReviewerUnavailableError('The daemon is still starting.'));
      return watchpointReviewer(projectId, prompt, ask);
    },
    precedents: precedents.events,
    gitTools: { git: gitBin, gh: ghBin },
    awaitBeforePicture: (task, signal) => pictures?.awaitBefore(task, signal) ?? Promise.resolve(),
    startFlakyFix: (taskId) => {
      startFlakyFix(taskId);
    },
    protectedPaths: guarded,
    laneSandbox,
    gateSandbox: sandboxes?.gate ?? null,
    codexLaneTempRoot: (sandboxRoots ?? namedSandboxRoots({}, homedir())).codexLanes,
    worktreeRoot,
    builderHome,
    laneWritableRoots: allSandboxRoots,
    hold: startHold,
    drainHold: updateDrain,
    laneTempDirs,
    ...(laneBrowsers === null
      ? {}
      : { endLaneBrowser: (id) => laneBrowsers.end(id), appRuntime: () => appRuntime }),
    state,
    adapter,
    inbox,
    git,
    jobs: deliveryJobs,
    gate,
    gateWaits: queueWaits,
    holdWaits: queueWaits,
    crashes: gateCrashes,
    baseUpdates,
    migrationsBase,
    putBackSaved: (id, signal) => putBackAtStart(delivery, id, signal),
    clock,
    logger,
    exportAwsCredentials,
    dataDir: opts.dataDir,
    live,
    frames: liveFrames,
    laneLive,
    limits,
    mcpUrl: () => mcpUrl,
    skillBody: (name) => readSkillBody(name, opts.harnessDir ?? HARNESS_PLUGIN_DIR),
    launcher,
    startGate,
    modelWait,
    ceiling: autoCeiling,
    accounts: {
      ...accounts,
      prepare: (account, projectId) => {
        preparer.prepare(account, projectId);
      },
      usageReported: (accountId, report) => {
        accountLimits.usageReported(accountId, report);
      },
    },
    onLaneFreed: () => {
      scheduler?.requestTick();
    },
    ...(watcher
      ? { afterSession: (id: WorkstreamId) => watcher.stepEnd(id).then(() => undefined) }
      : {}),
    identifyProcess: (pid) => processes.identify(pid),
    // The reporter is made after the runner; a lane starts only once both exist.
    linearSnapshot: async (taskId) =>
      (await linearReads.snapshot(taskId)) ?? linearReporter.snapshot(taskId),
    ...(opts.laneBrief === undefined ? {} : { laneBrief: opts.laneBrief }),
  });
  runner = createdRunner;
  const closedNoticeCards = resolveNoticeCards(state.db, inbox);
  if (closedNoticeCards > 0) {
    logger.info({ closed: closedNoticeCards }, 'closed open cards that are notices now');
  }
  // A setting-up card an earlier daemon left is a status now, kept in place for the task it names.
  const turnedSettingUp = turnSettingUpCardsToStatus(state);
  if (turnedSettingUp > 0)
    logger.info({ turned: turnedSettingUp }, 'setting-up cards became statuses');
  // One gate for the scheduler and the parks of a lane run's work, which hold the task's next start.
  const keptWork = createKeptWorkGate(delivery);
  // Made once the services it starts tasks through exist; the scheduler starts after that.
  let lanePull: LanePull | null = null;
  const createdScheduler = createScheduler({
    state,
    folderHold,
    // Whether acceptance can read a criterion during the run. Null when it is configured on but couldn't answer
    // just now (a slow or failed key read), so the launch leaves the marks as they are.
    judgeReady: async (projectId) => {
      const config = getJudgeConfig(state.db);
      if (judge.off || !config.enabled || !config.decisions[JudgeDecision.Acceptance].enabled)
        return false;
      return (await judge.ready(JudgeDecision.Acceptance, { projectId })) ? true : null;
    },
    askCriteriaAgain: (taskId) => {
      sizing.askAgain(taskId);
    },
    runner: createdRunner,
    accounts: {
      ...accounts,
      prepare: (account, projectId) => {
        preparer.prepare(account, projectId);
      },
      // Off, no session start reads a list.
      ...(modelRefreshOn
        ? {
            readList: (id: AccountId) => {
              void listRefresh.readIfStale(id);
            },
          }
        : {}),
    },
    connecting: () => accountService.connecting(),
    // A run in Your folder of a local project waits for its task's saved work to go back (call 33).
    keptWork,
    // A lane run's work leaves Your folder before its claims go (the scheduler's park sweep).
    parks: { ctx: delivery, gate: keptWork },
    modelWait,
    clock,
    instanceId,
    logger,
    caps: laneCaps,
    leaseMs: opts.leaseMs ?? DEFAULTS.leaseMs,
    tickMs: opts.tickMs ?? DEFAULTS.tickMs,
    branches: git,
    waitingForThisMac: (repoPath, batchId) => waitingForThisMac(state.db, repoPath, batchId),
    onWrongBranch: (batch, current, checkout) => {
      flagWrongBranch(inbox, batch, current, checkout);
    },
    onBranchReady: (batch) => {
      resolveBranchReadyCards({ db, git, inbox }, batch).catch((error: unknown) => {
        logger.warn({ err: error, batchId: batch.id }, 'could not close a wrong-branch card');
      });
    },
    onBranchRestored: (batch) => {
      resumeRestoredBatch({ db, git, inbox, shipper, logger }, batch).catch((error: unknown) => {
        logger.warn(
          { err: error, batchId: batch.id },
          'could not retry a batch back on its branch',
        );
      });
    },
    onWorktreeMissing: (batch, path) => {
      flagWorktreeMissing(inbox, batch, path);
    },
    awaitedHolders: () => new Set([...claimWaits.awaitedHolders(), ...createdRunner.gateAwaited()]),
    joinsHeldFolder: (id) => createdRunner.joinsHeldFolder(id),
    awaitedClaims: () => claimWaits.awaitedClaims(),
    held: () => admission.held(),
    heldOnlyForLoad: () => admission.heldOnlyForLoad(),
    // The drain begins only from the self-update, which is made after `midSessionWaits`.
    updateHold: () => (updateDrain.draining ? updateWaitsOn(midSessionWaits()) : null),
    advanceCopyQueue: () => {
      starter.advanceCopyQueue();
    },
    waits: queueWaits,
    ceiling: {
      reached: (projectId) => autoCeiling.reached(projectId),
      raise: (projectId, waiting) => {
        autoCeilingCards.raise(projectId, waiting);
      },
      closeEarlierDays: () => {
        autoCeilingCards.closeEarlierDays();
      },
    },
    pull: () => {
      lanePull?.run();
    },
  });
  scheduler = createdScheduler;
  // The watchdog: one Stuck card per run or batch that stopped moving. It writes nothing else.
  const stallSweep = createStallSweep({
    state,
    inbox,
    waits: queueWaits,
    held: () => admission.held(),
    dataDir: opts.dataDir,
    gateTimeoutFloorMs: limits.gateTimeoutMs,
    clock,
    logger: logger.child({ component: 'stalls' }),
    restart: (id) => createdRunner.restartStalled(id),
    isRestarting: (id) => createdRunner.isRestarting(id),
    isRunning: (id) => createdRunner.isRunning(id),
    maxRecoveryAttempts: limits.maxRecoveryAttempts,
  });
  stallWatch = stallSweep;
  // A status card still standing after its deadline becomes the builder's ask.
  const statusSweep = createStatusSweep({
    state,
    clock,
    logger: logger.child({ component: 'status-sweep' }),
  });
  // A project's gate-crash card closes once two of its gates have passed.
  const gateCrashSweep = createGateCrashSweep({
    state,
    clock,
    logger: logger.child({ component: 'gate-crash-sweep' }),
  });

  // The changed-files check after a page's turn (Workbench spec §8.1): advice, through the shared
  // slots at advice priority. Started before recovery, which settles turns a stopped daemon
  // ended and so raises their Ready: a check that daemon left running is stopped first, so a new one
  // never runs beside it or takes its pid's place.
  const {
    checks: turnChecks,
    unsubscribe: unsubscribeTurnChecks,
    begin: beginTurnChecks,
  } = await startTurnChecks({
    state,
    git,
    gate: turnCheckGate,
    bus,
    processes,
    logger: logger.child({ component: 'gate' }),
    clock,
    dataDir: opts.dataDir,
    sessionEnv: () => launcher.projectEnv(),
    identifyProcess: (pid) => processes.identify(pid),
    timeoutMs: Math.min(TURN_CHECK_TIMEOUT_MS, limits.gateTimeoutMs),
  });
  // What the close and Abandon stop of a pass's checks: its pull request's, then its turn check.
  const passShip = withTurnChecks(passPullRequests, turnChecks);

  const cleanShutdown = getAppSetting(db, CLEAN_SHUTDOWN_KEY) !== undefined;
  state.write((ctx) => {
    deleteAppSetting(ctx, CLEAN_SHUTDOWN_KEY);
  });
  // Read only now, with the instance lock held, so a daemon that loses the lock never takes it.
  const frozenKill = takeFrozenKill(opts.dataDir);
  if (frozenKill !== null) {
    logger.warn(
      { killedPid: frozenKill.pid, at: frozenKill.at, frozenAfterMs: frozenKill.frozenAfterMs },
      'the app killed the previous daemon as frozen or stuck starting; runs are not charged for the restart',
    );
  }
  bootSteps.reached('Recovering interrupted work');
  await recoverOnStartup({
    state,
    inbox,
    git,
    jobs: deliveryJobs,
    clock,
    processes,
    maxRecoveryAttempts: limits.maxRecoveryAttempts,
    logger,
    cleanShutdown,
    frozenKill: frozenKill !== null,
  });
  // A stored harness choice a later release refuses runs on the account's default; each project's card says
  // so, whether it runs lanes or only chats, runs Radar or reports.
  reconcileAllRefusedPairs(state, logger);
  // An ended unattended run lists what it skipped while nobody watched, once; the sweep raises the
  // item of a run that ended before a crash, or that recovery just failed.
  const skippedDeps = { state, git, log: logger.child({ component: 'skipped' }) };
  // The raises still reading a run's changed paths, which stop() waits for before the store closes.
  const skippedRaises = new Set<Promise<void>>();
  // A card for a task's skipped calls, or for a write nobody could own, has nothing left to do once the
  // task is finished or abandoned, or its run ends.
  // A batch ships without a run 10db could not finish once nothing else holds it up. It is looked at after the
  // failing write's own card is raised.
  const shipWithoutStopped = (batchId: BatchId | null): void => {
    if (batchId === null) return;
    queueMicrotask(() => {
      try {
        shipper.checkBatch(batchId);
      } catch (error) {
        logger.warn({ err: error, batchId }, 'could not check the batch for a run 10db parked');
      }
    });
  };
  // Made once the project's account can be asked a question; its start looks at every run due before then.
  let stoppedRuns: StoppedRuns | null = null;
  // A change that landed has what a session could still prove filed as fix tasks, and what only the builder can try
  // put on the QA checklist. It is a bus subscriber's work and an hourly sweep's, so it never throws.
  const settleLanded = (ids: readonly WorkstreamId[]): void => {
    if (ids.length === 0) return;
    try {
      settleLandedRuns({ state, log: logger }, ids);
    } catch (error) {
      logger.warn({ err: error }, 'could not settle the landed runs');
    }
  };
  /** Whether a queued run of the project waits to start again on the account (its card is still true). */
  const waitsToStart = (accountId: AccountId, projectId: ProjectId): boolean =>
    getProject(state.db, projectId).accountId === accountId &&
    // The breaker's probes and pause own the card: paused and later runs have no start wait of their own.
    (outageBreaker.holds(accountId) ||
      listWorkstreamPlaces(state.db, {
        states: [WorkstreamState.Queued, WorkstreamState.Starting, WorkstreamState.Running],
        projectId,
      }).some((ws) => startWait(state.db, ws.id).waits > 0));
  const unsubscribeSettled = bus.subscribe((event) => {
    if (event.type === EventType.TaskChanged) {
      closeFinishedSkippedCards(state.db, inbox);
      resolveFinishedFailedCards(state.db, inbox);
      resolveFinishedAssumptionCards(state.db, inbox);
      resolveRerunFailedCards(state.db, inbox);
      resolveCoveredFindingCards(state.db, inbox);
      // A fix task that was cancelled leaves its run's checks with no attempt: that run raises its card now.
      const changed = TaskId.safeParse(event.entityId);
      if (changed.success) {
        try {
          settleFixTaskSource({ state, log: logger }, changed.data);
        } catch (error) {
          logger.warn({ err: error }, 'could not settle the run a fix task was filed for');
        }
      }
    } else if (event.type === EventType.BatchUpdated) {
      // A failed run's card has nothing left to decide once its pull request merged or its batch is gone.
      resolveOverBatchCards(state.db, inbox);
      resolveShippedReviewCards(state.db, inbox, clock.now().getTime());
      const batchId = BatchId.safeParse(event.entityId);
      if (batchId.success) {
        if (getBatch(state.db, batchId.data).state === BatchState.Shipped)
          state.write((w) => {
            settleLeftOutByReviewCards(w, batchId.data);
          });
        settleLanded(listWorkstreamIdsInBatches(state.db, [batchId.data]));
        shipWithoutStopped(batchId.data);
      }
    } else if (
      event.type === EventType.WorkstreamChanged &&
      [WorkstreamState.Done, WorkstreamState.Failed, WorkstreamState.Cancelled].some(
        (ended) => ended === event.data['to'],
      )
    ) {
      watcher?.resolveSettledStrays().catch((error: unknown) => {
        logger.warn({ err: error }, 'could not close the stray-write cards of an ended run');
      });
      // A stopped or cancelled run no longer waits to start: its account's card has nothing left to say.
      accounts.closeIdleStartCards(waitsToStart);
      const ended = WorkstreamId.safeParse(event.entityId);
      if (ended.success) {
        shipWithoutStopped(getWorkstreamRow(state.db, ended.data).batchId);
        stoppedRuns?.check(ended.data);
        // A run delivered in place has no batch to ship: its change has landed once it is done.
        if (event.data['to'] === WorkstreamState.Done) settleLanded([ended.data]);
      }
    }
  });
  const unsubscribeSkipped = bus.subscribe((event) => {
    const id = skipCardRunOf(event);
    if (id === null) return;
    const raised = raiseSkippedCard(skippedDeps, id)
      .catch((error: unknown) => {
        logger.warn({ err: error, workstreamId: id }, 'could not raise the skipped item of a run');
      })
      .finally(() => {
        skippedRaises.delete(raised);
      });
    skippedRaises.add(raised);
  });
  await sweepUnlistedRuns(skippedDeps);
  // Each project's proposal card is recomputed from the rows, and again every hour while one is open.
  precedents.start();
  // Cards an earlier daemon left open that have nothing left to do close now, so a backlog clears
  // without the builder. The stray-write cards close once the watcher has been synced, below.
  const closedAtStart =
    closeFinishedSkippedCards(state.db, inbox) +
    closeSkippedCardsThatTell(state.db, inbox) +
    closeStartRefusalsUnderTitleKeys(state.db, inbox) +
    closeGoneMergedWorktreeCards(state.db, inbox) +
    closeGoneOrphanWorktreeCards(state.db, inbox) +
    resolveOverBatchCards(state.db, inbox) +
    resolveFinishedFailedCards(state.db, inbox) +
    resolveFinishedAssumptionCards(state.db, inbox) +
    resolveRerunFailedCards(state.db, inbox) +
    resolveCoveredFindingCards(state.db, inbox) +
    accounts.closeIdleStartCards(waitsToStart) +
    resolveShippedReviewCards(state.db, inbox, clock.now().getTime());
  if (closedAtStart > 0)
    logger.info({ closed: closedAtStart }, 'closed open cards with nothing left');
  const landingSweep = startLandingSweep({
    state,
    clock,
    inbox,
    log: logger,
    runner: createdRunner,
    settle: settleLanded,
    onQueued: (holder) => lateLinearReporter?.poke(holder),
  });
  // A card a crash left waiting for triage takes the lane's rule, a routed card without its message gets
  // one. A send that was mid-post is looked for by its workspace's reply watch.
  for (const after of state.write((ctx) => sweepDrafts(ctx, draftOpts))) after();
  // Slack tokens are kept by workspace: the old single item and contacts of no signed-in workspace go.
  if (slackClients !== null) cleanUpSlackSignIns({ state, keychain: judgeKeychain, log: logger });
  // Labels say what each item is, and items of removed accounts or workspaces are reported once.
  void tidyKeychain({ state, keychain: judgeKeychain, slack: slackClients !== null, log: logger });
  const slackConnections = createSlackConnections({ state, off: slackClients === null });
  const updates = createUpdatesService({
    state,
    clock,
    connectedTeams: () => slackConnections.connectedTeams(),
  });
  const projectQuestions: ProjectQuestionDeps = {
    adapter,
    launcher,
    db: state.db,
    clock,
    paused: (id) => accountPauses.pausedFor(id) !== null,
    scratchRoot: tmpdir(),
    toolReady: (harness) => toolReadyOn(opts.agents, harness),
  };
  const shortTitles =
    opts.shortTitles === true
      ? createShortTitleService({
          state,
          bus,
          clock,
          log: logger.child({ component: 'short-titles' }),
          ask: async (projectId, question, asked) => {
            const prepared = prepareProjectQuestion(projectQuestions, projectId);
            return prepared.kind === 'declined' ? null : prepared.ask(question, asked);
          },
        })
      : null;
  stoppedRuns = createStoppedRuns({
    state,
    git,
    clock,
    logger: logger.child({ component: 'stopped-runs' }),
    question: (projectId) =>
      prepareProjectQuestion(projectQuestions, projectId, {
        tier: ModelTier.Capable,
        effort: Effort.Medium,
      }),
    retry: (id, options) => {
      starter.retry(id, undefined, options);
      createdScheduler.requestTick();
    },
    park: (id, parked) => {
      createdRunner.parkStoppedRun(id, parked);
    },
    parked: shipWithoutStopped,
  });
  const answerWriter = createAnswerWriter(projectQuestions);
  sessionJudge = createSessionJudge(projectQuestions);
  // The account a watchpoint reviewer runs on, resolved here and nowhere deeper: today the project's own.
  const reviewerAccountFor = (projectId: ProjectId): AccountId =>
    getProject(state.db, projectId).accountId;
  watchpointReviewer = async (projectId, prompt, ask) => {
    // The reviewer decides whether a card is silenced, so it asks at the standard tier and medium effort, not the
    // cheap tier routine decisions use.
    const question = prepareProjectQuestion(projectQuestions, projectId, {
      tier: ModelTier.Balanced,
      effort: Effort.Medium,
    });
    if (question.kind === 'declined')
      throw new ReviewerUnavailableError(
        question.reason === 'no_account'
          ? "The project's account can't take a question now (signed out, paused, or out of usage)."
          : "The project's account can't start a session now.",
      );
    return {
      text: await question.ask(prompt, ask),
      account: reviewerAccountFor(projectId),
      model: question.model,
    };
  };
  const replyWatches = createReplyWatches({
    state,
    slack: slackClients,
    inbox,
    judge,
    sends,
    clock,
    log: logger.child({ component: 'reply-watch' }),
    connections: slackConnections,
    answerWriter,
  });
  // The timers need no Slack: a card comes back to the builder even while Slack is down.
  const timerWatch = createTimerWatch({
    state,
    clock,
    log: logger.child({ component: 'stakeholder-timers' }),
  });
  const changedSends = new Set<Promise<void>>();
  const unsubscribeSends = bus.subscribe((event) => {
    if (event.type !== EventType.InboxChanged) return;
    const id = InboxItemId.safeParse(event.entityId);
    if (!id.success) return;
    const changed = sends
      .onCardChanged(getInboxItem(state.db, id.data))
      .catch((error: unknown) => {
        logger.warn({ err: error, cardId: id.data }, 'could not settle the send of a changed card');
      })
      .finally(() => {
        changedSends.delete(changed);
      });
    changedSends.add(changed);
  });
  // A pass's take-outs and Abandon stop its lanes through the runner, and tell the watcher which
  // files their put-back wrote.
  const stopLane: StopPassLane = (id) => createdRunner.stopPassLane(id);
  const passTakeOuts: TakeOutDeps & SignOffDeps = {
    ...passWork,
    stopLane,
    describePage: createPageDescriber(
      projectQuestions,
      logger.child({ component: 'page-description' }),
    ),
    wrote: (repo, paths) => watcher?.daemonWrote(repo, paths) ?? Promise.resolve(),
    // Once the pass has a pull request, each page committed is pushed to it.
    committed: (passId) => {
      passPullRequests.pushCommitted(passId).catch((error: unknown) => {
        logger.warn({ passId, err: error }, 'committed page not pushed');
      });
    },
  };
  // A Ready page's Sign Off, from its route or its check item; one waiting for another page's hold
  // goes on once that hold closes.
  startPageSignOff = (taskId) => {
    startSignOff(passTakeOuts, taskId);
  };
  const unsubscribeSignOffWaits = subscribeSignOffWaits(bus, passTakeOuts);
  // A pass page that asked for migrations or deps: Move to a Separate Copy takes it out and starts
  // it in a copy, as the Board's Start does.
  const passMoves: MoveToCopyDeps = {
    ...passTakeOuts,
    startInCopy: (taskId) => {
      starter.startTask(taskId);
      createdScheduler.requestTick();
    },
  };
  answerPassCards = (item, answer) => {
    answerPassCard({ ...passWork, folderHold }, item, answer);
    answerPassRetargetCard(delivery, item, answer);
    void answerMoveToCopy(passMoves, item, answer);
    // Turn On has set Allow localhost: every pass of the project waiting there goes on at its app step.
    if (isPassLocalhostCard(item) && answer.choice === PassLocalhostChoice.TurnOn)
      for (const pass of listLivePasses(state.db))
        if (pass.projectId === item.projectId && pass.copy.state === PassCopyState.NeedsLocalhost)
          try {
            retryPassCopy(delivery, passCopies, pass.id);
          } catch (error) {
            logger.warn(
              { passId: pass.id, err: error },
              'a pass waiting at Allow localhost stayed',
            );
          }
  };
  // A pass's copy: cut and installed, then its app, then the saved work put back; a stack project's app is
  // first worked out by the copy setup, a session of the project's own account.
  // The pictures browser the app's sign-in check loads pages with is made further on; each call waits for it.
  const cameraReady = Promise.withResolvers<PageCamera>();
  const passAppCamera: Pick<PageCamera, 'signIn' | 'shoot'> = {
    signIn: async (input) => (await cameraReady.promise).signIn(input),
    shoot: async (input) => (await cameraReady.promise).shoot(input),
  };
  // What an onboarding proof allows for itself and is refused: read by the gate its copies' commands run under.
  const onboardingHosts = createRunHosts();
  const passAppSignIn: SignInDeps = {
    gate: onboardingHosts.gate(gateRunner),
    camera: passAppCamera,
    dataDir: opts.dataDir,
    now: () => clock.now().getTime(),
    sessionEnv: () => launcher.projectEnv(),
    rules: (project) => listPermissionRules(state.db, project.id, null),
    checkouts: () => allCheckouts(state.db),
    answers: appAnswers,
    ran: commandRan,
    stacks: copyStacks,
    copyName,
    statusAt: appStatusAt,
  };
  // Every copy app that is not a pass's runs here: a task's Preview, a lane's pictures, a command test. A pass's
  // task is held on the app its pass runs.
  const copyAppRuntime = createAppRuntime({
    delivery: { ...delivery, logger: logger.child({ component: 'app-runtime' }) },
    dataDir: opts.dataDir,
    signIn: passAppSignIn,
    camera: passAppCamera,
    daemonPort: () => listenPort ?? opts.port,
    memory: () => memoryHold.reading(),
    processes: systemProcessSnapshot(),
    containerMemory: containerMemory(),
    listeners: opts.listeners ?? systemListeners,
    openLedger: () =>
      ledgerSweep && sandboxRoots
        ? openPreviewLedger(
            { sweep: ledgerSweep, root: sandboxRoots.files, processes: laneProcesses },
            (failure, error) => {
              logger.warn({ failure, err: error }, 'a copy app ledger failed');
            },
          )
        : null,
    // Asked only at a hold, by which time the pass apps below exist.
    passLedger: (passId) => passApps.ledgerPath(passId),
  });
  appRuntime = copyAppRuntime;
  // The command test: the project's start, sign-in and teardown, in a copy made for it and removed.
  const commandTests = createTryCopies({
    ...delivery,
    logger: logger.child({ component: 'try-copy' }),
    runtime: copyAppRuntime,
    signIn: passAppSignIn,
  });
  // Signs in at a pass copy's own app and loads a page: the pass app's start check and the copy setup's.
  const passAppSignedInLoad = createSignedInLoad({
    signIn: passAppSignIn,
    camera: passAppCamera,
    project: (projectId) => getProject(state.db, projectId),
  });
  // Each pass's own app, in its copy, on a port 10db picks: under the gate's sandbox, its processes in a ledger.
  const passApps = createPassApps({
    gate: gateRunner,
    state,
    logger: logger.child({ component: 'pass-apps' }),
    clock,
    dataDir: opts.dataDir,
    daemonPort: () => listenPort ?? opts.port,
    signIn: passAppSignIn,
    camera: passAppCamera,
    budget: copyAppRuntime,
    git,
    ledgers:
      ledgerSweep && sandboxRoots
        ? { sweep: ledgerSweep, root: sandboxRoots.files, processes: laneProcesses }
        : null,
  });
  restartPassApp = (passId) => {
    void passApps.restart(passId);
  };
  const copySetup = createCopySetup({
    state,
    git,
    runner: {
      cancel: (id) => runner.cancel(id),
    },
    teardown: delivery.copyTeardown,
    signIn: passAppSignIn,
    signedInLoad: passAppSignedInLoad,
    daemonPort: () => listenPort ?? opts.port,
    onWorkQueued: () => {
      delivery.onWorkQueued();
    },
    copyLog: (passId, log) => {
      passApps.setupLog(passId, log);
    },
    clock,
    logger: logger.child({ component: 'copy-setup' }),
    waitsAtHold: (id) => {
      const kind = queueWaits.get(id)?.kind;
      return kind === QueueWaitKind.Machine || kind === QueueWaitKind.Update;
    },
    ledgers:
      ledgerSweep && sandboxRoots
        ? { sweep: ledgerSweep, root: sandboxRoots.files, processes: laneProcesses }
        : null,
  });
  // What a pass's copy reads of the project's onboarding run, which is built further on.
  const passOnboarding: PassOnboarding = {
    get: (projectId) => onboardingOfFiles?.get(projectId) ?? null,
    start: (projectId, why, options) => {
      if (onboardingOfFiles === null) throw new Error('Onboarding has not started yet');
      return onboardingOfFiles.start(projectId, why, options);
    },
    retry: (projectId) => {
      if (onboardingOfFiles === null) throw new Error('Onboarding has not started yet');
      return onboardingOfFiles.retry(projectId);
    },
    isWorkedOut: (projectId) => onboardingOfFiles?.isWorkedOut(projectId) ?? true,
    passDraft: (projectId) => onboardingOfFiles?.passDraft(projectId) ?? null,
  };
  const passCopyDeps: PassCopyDeps = {
    apps: passApps,
    setup: copySetup,
    onboarding: passOnboarding,
    askAgain: (passId) => {
      pictures?.askAgain(passId);
    },
    stopCaptures: (passId) => pictures?.dropPass(passId) ?? Promise.resolve(),
  };
  const passCopies = createPassCopyRuns(delivery, passCopyDeps);
  const passOpenDeps: PassOpenWithCopyDeps = {
    leaseMs: opts.leaseMs ?? DEFAULTS.leaseMs,
    putBack: (input) => putBackKeptWork(passWork, input),
    copies: passCopies,
  };
  // Close Pass, its steps under the delivery key with its gate and pull request through 7b's seam;
  // a pass whose pull request merged while it was open closes by itself, its unfinished pages
  // carried over to a follow-on pass.
  const passCloses = createPassCloses({
    ...passTakeOuts,
    ship: passShip,
    gateWhere: (pass) => closeGateOf(passGateKind(getProject(state.db, pass.projectId))),
    afterLanding: (passId, range, signal) =>
      afterPassLanding(delivery, passId, range.from, range.to, signal),
    retireCopy: (passId) => passCopies.retire(passId),
    holdShips: () => updateDrain.draining,
    carriedOver: (passId) => {
      queuePassSettle(delivery, passId, settleClosedPass);
    },
    openFollowOn: async (input) => {
      const opened = await openPass(delivery, input, passOpenDeps);
      // Nobody is at the start page to be asked, so a project with Allow localhost off gets its one card.
      const project = getProject(state.db, input.projectId);
      if (!project.sandboxLoopback && project.appUrl !== null)
        raisePassLocalhostCard({ inbox }, project);
      return opened;
    },
  });
  const unsubscribeMergedPasses = subscribeMergedPasses(bus, state.db, passCloses);
  // Abandon Pass stops what ships for the pass first: its pull request's checks and its close.
  const passEditorOpens: OpenInEditorDeps = {
    db: state.db,
    setting: () => sessionsSettings(state.db).editorApp,
    lookup: createEditorLookup(),
    opener: opts.folderOpener ?? createFolderOpener(),
  };
  const passAbandons: AbandonDeps = {
    ...passTakeOuts,
    stopShip: async (passId) => {
      await passShip.stopPassChecks(passId);
      await passCloses.abort(passId);
    },
    stopCopy: (passId) => passCopies.stop(passId),
    retireCopy: (passId) => passCopies.retire(passId),
  };
  // Each open pass goes on from its rows: its folder card, a put-back, take-outs and sign-offs cut short.
  await resumePassWork(passTakeOuts, passCopies);
  // The previous daemon's claim waits ended with it; their cards would name holders nobody waits for.
  withdrawStaleClaimWaits(state, inbox);
  // Nor does a chat's or Plan's session wait on a card from before: its call ended with the daemon.
  withdrawStaleConversationCards(state.db, inbox);
  accountPauses.restore();
  // An outage pause that survived the restart is probed now, so it never lasts for want of a read.
  outageBreaker.restore();
  // A move back that came due reads the pauses.
  moveBack.restore();
  // Where the install scripts and the daemon leave each other files.
  const selfUpdateDir = join(opts.dataDir, 'self-update');
  // The backups the install that started this daemon pruned are part of what cleanup removed. A list
  // that can't be counted is tried at the next start.
  try {
    countPrunedBackups(delivery, selfUpdateDir);
  } catch (error) {
    logger.warn({ err: error }, 'pruned backups not counted');
  }
  await recoverBatches({
    folderHold,
    state,
    git,
    inbox,
    jobs: delivery.jobs,
    processes,
    shipper,
    starter,
    logger: logger.child({ component: 'delivery' }),
    worktrees: { ctx: delivery, root: worktreeRoot },
  });
  // What a restore brought here without its worktree is made again, where the repository is here.
  remakeRestoredCopies({ ctx: delivery, starter, shipper });
  // A batch whose last run settled just before the daemon stopped has had no event since: it ships without a run
  // 10db could not finish now.
  for (const id of listBatchIds(state.db, [BatchState.Open])) shipWithoutStopped(id);
  // The batches' recovery has stopped the gates the last daemon left: the checks recovery's Ready
  // turns asked for may run now.
  beginTurnChecks();
  // What a dead daemon left journalled (a made copy, a command test's) is torn down and removed, without
  // holding the start.
  const copiesSwept = copyAppRuntime.sweep();
  // Pictures of the builder's app (Workbench spec §10): after recovery, so a page recovery made Ready
  // is not shot half settled. The dev login runs through the unslotted gate runner, as an install does.
  // The pinned browser is launched only with a ledger to hold its processes: with the sandbox's roots
  // refused, its host refuses and fetches nothing.
  const browserHost =
    opts.pictures?.kind === 'pinned'
      ? createBrowserHost({
          dataDir: opts.dataDir,
          ledgers:
            ledgerSweep && sandboxRoots ? { sweep: ledgerSweep, root: sandboxRoots.files } : null,
          processes: laneProcesses,
          clock,
          logger: logger.child({ component: 'pictures' }),
          launch: launchChromium,
          launches: browserLaunches,
          ensure: () => pinnedBuild.ready(),
        })
      : null;
  const pictureCamera =
    opts.pictures?.kind === 'given'
      ? opts.pictures.camera
      : browserHost
        ? createPlaywrightCamera(browserHost, logger.child({ component: 'pictures' }))
        : refusedCamera('This daemon takes no pictures');
  cameraReady.resolve(pictureCamera);
  const prepareBrowser =
    opts.pictures?.kind === 'given'
      ? opts.pictures.prepare
      : () => {
          void browserHost?.prepare();
        };
  // The project's dev server in Your folder, kept up while a hold wants it (pictures of a task outside a
  // pass): run under the gate's sandbox, as the dev login is, its processes in a ledger as the browser's are.
  preview = startPreview({
    state,
    bus,
    gate: gateRunner,
    dataDir: opts.dataDir,
    sessionEnv: () => launcher.projectEnv(),
    rules: (project) => listPermissionRules(state.db, project.id, null),
    checkouts: () => allCheckouts(state.db),
    logger: logger.child({ component: 'preview' }),
    ledgers:
      ledgerSweep && sandboxRoots
        ? { sweep: ledgerSweep, root: sandboxRoots.files, processes: laneProcesses }
        : null,
  });
  const previewNow = preview;
  // A worktree lane's own app for one check_design, on a port of its own, under the same sandbox and ledger.
  const worktreePreviews = createWorktreePreviews({
    gate: gateRunner,
    dataDir: opts.dataDir,
    sessionEnv: () => launcher.projectEnv(),
    rules: (project) => listPermissionRules(state.db, project.id, null),
    checkouts: () => allCheckouts(state.db),
    logger: logger.child({ component: 'worktree-preview' }),
    ledgers:
      ledgerSweep && sandboxRoots
        ? { sweep: ledgerSweep, root: sandboxRoots.files, processes: laneProcesses }
        : null,
  });
  // The project's own start command brings its dev stack up when a picture or the dev login finds the
  // app address down, run under the gate's sandbox with Docker allowed.
  const appStartNow = createAppStart({
    state,
    inbox,
    gate: gateRunner,
    dataDir: opts.dataDir,
    clock,
    logger: logger.child({ component: 'app-start' }),
    ran: commandRan,
    sessionEnv: () => launcher.projectEnv(),
    rules: (project) => listPermissionRules(state.db, project.id, null),
    checkouts: () => allCheckouts(state.db),
    dockerSockets: () => dockerAccess(homedir(), launcher.projectEnv()).sockets,
    usesDocker: (project) => commandCallsDocker(git, project, project.appStartCommand),
  });
  appStart = appStartNow;
  // The card an earlier build raised for a failed picture sign-in has a fold key nothing closes now.
  for (const old of listOpenByFoldKeyPrefix(state.db, 'pictures-sign-in:')) inbox.withdraw(old.id);
  // A hook card stores its answers, so an open one raised without Keep Off gains it here.
  addKeepOffToOpenHookCards(state, (projectId, error) => {
    logger.warn({ projectId, err: error }, 'could not add Keep Off to the open hook card');
  });
  pictures = startPictures({
    appRuntime: copyAppRuntime,
    changedFiles: (taskId) => taskChangedFiles({ db: state.db, git }, taskId),
    picturesNeed: (taskId) => readTaskPicturesNeed(state.db, taskId),
    ensureApp: (projectId, signal) => appStartNow.ensureUp(projectId, signal),
    appAnswers,
    logTail: maskedLogTail,
    onNoAnswer: (projectId) => {
      void previewNow.lost(projectId);
    },
    // A finished task's pictures go to its project's Slack channel, once per after.
    onAfterCapture: (taskId) => {
      picturePost?.announceTask(taskId);
    },
    // A project's dev login that fails raises its one card, and one that signs in closes it.
    onSignIn: (report) => {
      if (report.problem === null) clearPictureSignInCard({ state, inbox }, report.projectId);
      else raisePictureSignInCard({ state, inbox }, { ...report, problem: report.problem });
    },
    // A project left with an app address and no dev login is offered one.
    onNoSignIn: (projectId) => {
      raiseNoSignInOffer({ state, inbox }, projectId);
    },
    // The same failure twice, with the app and Docker answering, starts the setup task by itself.
    signInRepair: {
      // A run that edits the project's setup owns its sign-in meanwhile.
      onboardingRunning: (projectId) => {
        const state = onboardingOfFiles?.get(projectId)?.state;
        return (
          state === OnboardingState.Noticing ||
          state === OnboardingState.Proving ||
          state === OnboardingState.Repairing
        );
      },
      // The engine is asked only when the dev login calls Docker: a project that does not is not held up by it.
      dockerAnswers: async (project) =>
        (await commandCallsDocker(git, project, project.devLoginCommand).catch(() => false))
          ? dockerAnswers(dockerAccess(homedir(), launcher.projectEnv()).sockets)
          : null,
      start: (taskId) => {
        signInRepairs?.start(taskId);
      },
    },
    // An on-demand picture (Design review, `check_design`) holds the preview up with no pass open.
    holdApp: (projectId, say) => previewNow.hold(projectId, say),
    // 10db's own dev UI draws nothing without the daemon, so its pictures read it as Open Page's tab does.
    devUi: opts.devUiOrigin ? { origin: opts.devUiOrigin, token: devUiToken(opts.dataDir) } : null,
    state,
    bus,
    signInReporter: createSignInReporter({
      state,
      now: () => clock.now(),
      changed: (projectId) => {
        appPreviewHealth.check(projectId);
      },
    }),
    appPreviewHealth: (projectId) => appPreviewHealth.read(projectId),
    camera: pictureCamera,
    daemonPort: listening.promise,
    prepareBrowser,
    git,
    signIn: {
      gate: gateRunner,
      dataDir: opts.dataDir,
      now: () => clock.now().getTime(),
      sessionEnv: () => launcher.projectEnv(),
      rules: (project) => listPermissionRules(state.db, project.id, null),
      checkouts: () => allCheckouts(state.db),
      answers: appAnswers,
      ran: commandRan,
      stacks: copyStacks,
      copyName,
      statusAt: appStatusAt,
    },
    dataDir: opts.dataDir,
    clock,
    logger: logger.child({ component: 'pictures' }),
  });
  // A task finished just before the daemon stopped, and a post Slack refused, are announced again.
  picturePost?.catchUp(clock.now().getTime() - MISSED_AFTER_MS);
  void picturePost?.retryTasks();
  const pictureRetries = setInterval(
    meteredCallback(WorkKind.Timer, () => {
      void picturePost?.retryTasks();
    }),
    SLACK_PICTURE_RETRY_MS,
  );
  pictureRetries.unref();
  // A separate copy's landing that waits is looked at every minute on the injected clock: the folder
  // watcher reports writes, not HEAD or ref moves, so the timer is the one contract.
  const COPY_RECHECK_MS = 60_000;
  // Runs held on a red base are looked at on the same minute: each card's base tip is read (origin's
  // fetched at most every few minutes) and one due run per card gates in its turn.
  const baseRedFetches = new AbortController();
  const baseRedResume = createBaseRedResume({
    state,
    git,
    fetch: async (repo, branch) => {
      await git.fetch(repo, branch, networkCall(delivery, baseRedFetches.signal));
    },
    clock,
    onLaneFreed: () => {
      scheduler.requestTick();
    },
    logger: logger.child({ component: 'base-red' }),
  });
  // A profile copy's stack left by a Docker outage goes once the engine answers: now, then on that minute.
  const orphanSweeps = new AbortController();
  let sweepingOrphans = false;
  const sweepOrphans = (): void => {
    if (sweepingOrphans) return;
    sweepingOrphans = true;
    void sweepOrphanStacks(delivery, orphanSweeps.signal)
      .catch((error: unknown) => {
        logger.warn({ err: error }, 'left copy stacks not swept');
      })
      .finally(() => {
        sweepingOrphans = false;
      });
  };
  sweepOrphans();
  let copyRecheck = clock.setTimeout(function recheckCopies() {
    sweepOrphans();
    try {
      shipper.recheckCopies();
      passCloses.recheck();
    } catch (error) {
      logger.warn({ err: error }, 'separate copy landings not rechecked');
    }
    void baseRedResume.tick().catch((error: unknown) => {
      logger.warn({ err: error }, 'runs held on a red base not looked at');
    });
    copyRecheck = clock.setTimeout(recheckCopies, COPY_RECHECK_MS);
  }, COPY_RECHECK_MS);
  // Each project's 10db.json as origin's base branch has it, read now and again on a timer; a project
  // with none is offered one.
  const projectFileLogger = logger.child({ component: 'project-file' });
  const projectFileProposer = createProjectFileProposer({
    git,
    gh: delivery.gh,
    logger: projectFileLogger,
    dataDir: opts.dataDir,
    networkEnv: () => delivery.networkEnv(),
    limits: delivery.limits,
  });
  // Built below: the watcher reads from it, and it is told what the watcher reads.
  let onboardingOfFiles: Onboarding | null = null;
  const projectFiles = watchProjectFiles({
    state,
    git,
    clock,
    // A failing sign-in is looked at again when the project's code changes.
    recheck: (projectId) => {
      pictures.recheckSignIn(projectId);
    },
    // The file the builder committed is the project's while the base has none, and is kept true as the base moves.
    proposal: (projectId) => onboardingOfFiles?.proposal(projectId) ?? null,
    baseRead: (projectId, change) => {
      onboardingOfFiles?.baseRead(projectId, change);
    },
    landed: (projectId) => onboardingOfFiles?.landedCommit(projectId) ?? null,
    baseChanged: (projectId, branch) => {
      inbox.flag(projectFileChangedCardInput(projectId, getProject(db, projectId).name, branch));
    },
    logger: projectFileLogger,
    // A project the onboarding has a run for is never proposed a file again: the builder's commit is the
    // proposal, and its pull request is read here instead.
    whenMissing: async (project, signal) => {
      if (onboardingOfFiles?.get(project.id) == null) {
        await projectFileProposer.propose(project, signal);
        return;
      }
      try {
        await onboardingOfFiles.watchCommit(project.id, signal);
      } catch (error) {
        projectFileLogger.warn(
          { err: error, projectId: project.id },
          'a commit of 10db.json not read',
        );
      }
    },
  });
  // Turn pictures go 14 days after their task is done: swept now and once a day.
  const picturePruning = startPruning({
    planFilesDir: (shapeId) => join(shapesDir, shapeId),
    state,
    dataDir: opts.dataDir,
    clock,
    logger: logger.child({ component: 'pictures' }),
  });
  // Tasks made for a branch that is gone from origin land in their project's default now. It asks
  // origin, so it runs beside the start (an offline start waits on no timeout) and ends with it.
  const retiredLandingsAbort = new AbortController();
  const retiredLandings = moveRetiredLandings(delivery, retiredLandingsAbort.signal).catch(
    (error: unknown) => {
      logger.warn({ err: error }, 'tasks on retired landing branches not moved');
    },
  );
  // Pages of the projects listed at the first start take the labels the app's nav shows. It reads
  // git, so it runs beside the start and ends with it.
  const pageLabelsAbort = new AbortController();
  const pageLabels = guessPendingPageLabels(
    { state, git, logger: logger.child({ component: 'page-labels' }) },
    pageLabelsAbort.signal,
  ).catch((error: unknown) => {
    if (!pageLabelsAbort.signal.aborted) logger.warn({ err: error }, 'page labels not guessed');
  });
  const unsubscribeShip = subscribeShipTrigger(bus, state.db, shipper);
  // A copy waiting for room under its project's cap is cut when a copy at work ends, and once now:
  // recovery left a waiting copy as it was, so one whose room opened while the daemon was down goes on.
  const unsubscribeCopyQueue = subscribeCopyQueue(bus, starter);
  starter.advanceCopyQueue();
  // A batch held for a merge is cut once the merge is read, and once now, for one read while the
  // daemon was down.
  const unsubscribeMergeWaits = subscribeMergeWaits(bus, starter);
  starter.advanceMergeWaits();
  // A pass that closes unsettled gets its Move card, and each closed pass is looked at again; a
  // started task's saved work goes once its work lands.
  const unsubscribePassSettles = subscribePassSettles(bus, delivery);
  const unsubscribeKeptWork = subscribeKeptWorkLanding(bus, delivery);
  // A finished lane run's branch goes; recovery queued the ones the stopped daemon left.
  const unsubscribeLaneSweep = subscribeLaneBranchSweep(bus, delivery);
  resumePassSettles(delivery);
  // A close a restart cut short goes on from its last step, once recovery has swept what the stopped
  // daemon left: its scratch gate's worktree and process are its own from here.
  passCloses.resume();
  // Outside the delivery job queues: a slow or offline gh never holds a cut or a ship.
  const lookAtHandMadeFolders = createHandMadeFolderLook(delivery);
  const sweepFinishedWork = createFinishedWorkSweep(delivery, {
    abandon: (id, reason) => shipper.abandon(id, reason),
  });
  const landingProtections = createLandingProtections(delivery, githubBudget);
  const prWatch = createPrWatch({
    ctx: delivery,
    clock,
    ciFix: true,
    startTask: (taskId) => {
      startBaseFix(taskId);
    },
    // A pull request that conflicts gets its base merged in, and a merge GitHub refused is retried.
    landing: shipper,
    // A base that requires up-to-date branches has its pull requests moved onto it one at a time.
    landingLine: landingProtections,
    queueStalled: (run) =>
      accounts.isPaused(getProject(state.db, run.projectId).accountId) ||
      createdScheduler.waitsOnBuilder(run.id),
    atCeiling: (projectId) => autoCeiling.reached(projectId) !== null,
    // A pull request that merges or closes ends the fix session still working on it.
    endFixes: {
      cancel: (id) => createdRunner.cancel(id),
      abandon: (id) => shipper.abandon(id),
    },
    ...(opts.prWatchIntervalMs ? { intervalMs: opts.prWatchIntervalMs } : {}),
    budget: githubBudget,
    // A merged pull request's local branch goes in the round that reads the merge. Then, now and
    // then, what finished and dropped work left is cleared, and, with `monitors`, the builder's
    // hand-made worktrees whose pull request merged are offered for removal: that look reads every
    // process's working directory.
    afterRound: async (signal) => {
      await removeMergedBranches(delivery, signal);
      // A sweep that fails is tried at the next round, and never holds the look below.
      await sweepFinishedWork(signal).catch((error: unknown) => {
        logger.warn({ err: error }, 'finished work not swept');
      });
      if (opts.monitors === true) await lookAtHandMadeFolders(signal);
    },
  });
  const unsubscribePrWatch = subscribePrWatch(bus, prWatch);
  answerGhCard = createGhCardAnswers(prWatch);

  // Lanes start and stop through workstream events; keep-awake and the watcher follow them. Keep-awake also follows
  // `sharing.changed`, which Share, Stop and Stay Reachable each publish.
  const unsubscribeLanes = bus.subscribe((event) => {
    if (event.type === EventType.WorkstreamCreated || event.type === EventType.WorkstreamChanged) {
      keepAwake.refresh();
      watcher?.sync();
      // A start waiting for memory looks again once a lane ends.
      copyAppRuntime.lanesChanged();
    }
    if (event.type === EventType.SharingChanged) keepAwake.refresh();
  });
  // A record saved by anyone may settle, or open, a difference with agent-os at once.
  const unsubscribeAgentOs = bus.subscribe((event) => {
    if (event.type !== EventType.PrincipleSaved) return;
    try {
      agentOs.check();
    } catch (error) {
      logger.warn({ err: error }, 'could not compare agent-os with Knowledge');
    }
  });
  // A task waiting for a chat's turn, and a put-back that waited for it, start once the folder frees.
  const unsubscribeFolderHold = bus.subscribe((event) => {
    if (event.type === EventType.FolderHoldChanged) createdScheduler.requestTick();
  });
  // A yield the builder chose for a task that then ended is never delivered; drop it.
  const unsubscribeYields = forgetEndedYields(bus, claimWaits);
  // A claim deadlock's record outlives neither task of its pair. The bus publishes after the commit.
  const unsubscribeDeadlockPairs = bus.subscribe((event) => {
    if (event.type !== EventType.WorkstreamChanged) return;
    const to = Object.values(WorkstreamState).find((s) => s === event.data['to']);
    if (to !== undefined && isTerminal(to))
      state.write((ctx) => {
        forgetEndedPairs(ctx);
        forgetEndedParks(ctx);
        forgetEndedRestarts(ctx);
      });
  });
  // A cancelled run's task may be the prerequisite others wait behind: its card shows now, not at the
  // sweep's next look. A failed run is left to the sweep, since its failure card is raised after the move.
  const unsubscribeEndedPrerequisites = bus.subscribe((event) => {
    if (event.type !== EventType.WorkstreamChanged) return;
    if (event.data['to'] !== WorkstreamState.Cancelled) return;
    const id = WorkstreamId.safeParse(event.entityId);
    if (!id.success) return;
    try {
      settlePrerequisiteCards(state, getWorkstreamRow(state.db, id.data).projectId);
    } catch (error) {
      logger.warn({ err: error, workstreamId: id.data }, 'could not settle the prerequisite cards');
    }
  });
  // A sign-in setup task's run that ends with neither a saved dev login nor `cannot`: the card says what failed.
  const unsubscribeEndedSignInSetups = bus.subscribe((event) => {
    if (event.type !== EventType.WorkstreamChanged) return;
    const to = Object.values(WorkstreamState).find((s) => s === event.data['to']);
    if (to === undefined || !isTerminal(to)) return;
    const id = WorkstreamId.safeParse(event.entityId);
    if (!id.success) return;
    try {
      settleEndedSignInSetup(
        {
          state,
          inbox,
          recheck: (projectId) => {
            pictures.recheckSignIn(projectId);
          },
        },
        getWorkstreamRow(state.db, id.data).taskId,
        to,
      );
    } catch (error) {
      logger.warn({ err: error, workstreamId: id.data }, 'could not settle an ended sign-in setup');
    }
  });
  keepAwake.refresh();
  watcher?.sync();
  watcher
    ?.resolveSettledStrays()
    .then((closed) => {
      if (closed > 0) logger.info({ closed }, 'closed stray-write cards with nothing left');
    })
    .catch((error: unknown) => {
      logger.warn({ err: error }, 'could not close the settled stray-write cards');
    });

  const token = opts.uiToken ?? randomBytes(32).toString('base64url');
  // The 10db-task skill's own token, made fresh at each start: a call with it is an agent's, never the builder's.
  const agentSkillToken = randomBytes(32).toString('base64url');
  const areaNamer = createAreaNamer({ adapter, launcher, db: state.db, scratchRoot: tmpdir() });
  // Reads each project's repository for its hazards: when it is added, when a commit changes a
  // manifest, lockfile, makefile, compose file or AGENTS.md, and when Settings asks. The model gets text
  // and no tool, like the area namer, and when it is unavailable or slow nothing changes.
  const hazardAssessor = createHazardAssessor({ state, git, asker: areaNamer, logger, clock });
  // Reads a project's docs for its Linear status convention when Linear is turned on and when Settings asks; the
  // builder confirms what it read before the reporter uses it.
  const conventionReader = createConventionReader({
    state,
    git,
    asker: areaNamer,
    clock,
    logger: logger.child({ component: 'linear-convention' }),
  });
  const projectOfWorkstream = {
    projectOfWorkstream: (id: WorkstreamId): ProjectId | null => {
      try {
        return getWorkstreamRow(state.db, id).projectId;
      } catch {
        return null;
      }
    },
  };
  const unsubscribeHazards = subscribeHazardAssessment(bus, projectOfWorkstream, hazardAssessor);
  // Counts the files each watchpoint covers in a project's checkout, with no model: when the project is added and
  // when a commit is recorded, so Settings finds the counts kept. A count that lands is announced.
  const watchpointCoverage = createWatchpointCoverage({
    git,
    subjects: (projectId) => backgroundSubjects(state.db, projectId),
    landed: (projectId) => {
      announceCoverage(state, projectId);
    },
    logger,
  });
  const unsubscribeCoverage = subscribeWatchpointCoverage(
    bus,
    projectOfWorkstream,
    watchpointCoverage,
  );
  // Assesses each project's evals the same way: when it is added, when a commit changes an eval file, and
  // when the Evals page asks.
  const evalsAssessor = createEvalsAssessor({
    state,
    git,
    evals: evalsService,
    asker: areaNamer,
    logger: logger.child({ module: 'evals' }),
  });
  const evalSuggester = createEvalSuggester({
    db: state.db,
    git,
    asker: areaNamer,
    logger: logger.child({ module: 'evals' }),
  });
  const unsubscribeEvalAssessment = subscribeEvalAssessment(
    bus,
    {
      projectOfWorkstream: (id) => {
        try {
          return getWorkstreamRow(state.db, id).projectId;
        } catch {
          return null;
        }
      },
    },
    evalsAssessor,
  );
  const github = createGithubServices({
    clock,
    spawn: opts.githubLoginSpawn ?? spawnGhLogin({ git: gitBin }),
    resolveGh: () => {
      ghBin = resolveGh(opts.ghPath);
      return ghBin;
    },
    readLogin: () =>
      delivery.gh.authLogin({
        env: delivery.networkEnv(),
        timeoutMs: delivery.limits.networkTimeoutMs,
      }),
    env: () => delivery.networkEnv(),
    emit: (data) => {
      state.write((ctx) => {
        ctx.emit({
          type: EventType.GithubLoginEnded,
          entityType: 'github',
          entityId: 'login',
          data,
        });
      });
    },
  });
  const thread = createTaskThread({
    state,
    feedbackForMessage,
    dataDir: opts.dataDir,
    pages: {
      deliver: (taskId, messageId, how) => createdRunner.deliverMessage(taskId, messageId, how),
    },
  });
  const { appMcpPlan, signInPlans, projectMcpServers, connectorsOff, ...trust } =
    createTrustServices({
      state,
      precedents,
      builderHome,
      laneWritableRoots: [worktreeRoot, ...allSandboxRoots],
      worktreeBase: worktreeRoot,
      login: {
        configDir: () => launcher.loginConfigDir(),
        codexHome: () => launcher.loginCodexHome(),
      },
      laneSandbox,
      adapter,
      judge,
      log: logger.child({ component: 'trust' }),
      loginEnv: () => launcher.projectEnv(),
    });
  const mcpSignIns = createMcpSignIns({
    state,
    adapter,
    launcher,
    clock,
    plans: signInPlans,
    logger: logger.child({ component: 'mcp-sign-ins' }),
  });
  const linearSignIns = createLinearSignIns({
    state,
    plan: appMcpPlan,
    mcpSignIns,
    connectorNames: (account) => adapter.cachedConnectorNames?.(account),
    connectorsOff,
    keyed: (projectId) => linearReads.keyed(projectId),
  });
  const figmaSignIns = createFigmaSignIns({
    state,
    plan: appMcpPlan,
    mcpSignIns,
    connectorNames: (account) => adapter.cachedConnectorNames?.(account),
  });
  // The Linear reporter: one short session of its own per task with updates owed, on the explore engine.
  // The daily check of linked issues queues its rows for the reporter, which tells it what each one changed.
  const linearReconciler = createLinearReconciler({
    state,
    clock,
    log: logger.child({ component: 'linear-reconciler' }),
    inbox,
    poke: (taskId) => lateLinearReporter?.poke(taskId),
  });
  const linearReporter = createLinearReporter({
    onReconciled: (check) => {
      linearReconciler.settled(check);
    },
    send: outbound,
    state,
    clock,
    log: logger.child({ component: 'linear-reporter' }),
    engine: exploreEngine,
    conversations: reporterConversations(state),
    signIns: linearSignIns,
    inbox,
    picturesOutlook: (taskId) => pictures.outlook(taskId),
  });
  lateLinearReporter = linearReporter;
  /** Each service's own next step once it works for a project. Linear: the project reports to it. */
  const whenConnectedWorks: Record<ConnectableService, (projectId: ProjectId) => void> = {
    linear: (projectId) => {
      linearReporter.setSettings(projectId, { ...reporterSettings(db, projectId), on: true });
      conventionReader.schedule(projectId);
    },
    // Figma has no per-project switch: the builder starts every send from a mock-up.
    figma: () => undefined,
  };
  const connector = createServiceConnector({
    state,
    mcp: projectMcpServers,
    bus,
    whenWorks: (service, projectId) => {
      whenConnectedWorks[service](projectId);
    },
    approve: (input) => trust.approveYourMcpServer(input),
    mcpSignIns,
    agents: () => opts.agents ?? null,
    loginEnv: () => launcher.projectEnv(),
    builderHome,
  });
  // A Plan's reviewers that 10db starts as sessions of their own, where the account runs no subagents.
  exploreEngine.register(
    ConversationOwnerKind.Reviewer,
    reviewerHooks({
      state,
      log: logger.child({ component: 'shape-reviewer' }),
      mcp: {
        get url() {
          return mcpUrl;
        },
      },
      runs: shape.reviewerRuns,
      planFilesDir: (shapeId) => shape.planParts.filesDir(shapeId),
      launch: conversationLaunch,
      ...(conversationPrepare === undefined ? {} : { prepare: conversationPrepare }),
    }),
  );
  // Radar: a run is a session of its own on the explore engine that files one report.
  const radarRuns = createRadarRuns({
    state,
    clock,
    log: logger.child({ component: 'radar' }),
    engine: exploreEngine,
    inbox,
  });
  exploreEngine.register(
    ConversationOwnerKind.Radar,
    radarHooks({
      state,
      clock,
      judge,
      log: logger.child({ component: 'radar' }),
      git,
      mcp: {
        get url() {
          return mcpUrl;
        },
      },
      runs: radarRuns,
      launch: createRadarLaunch({
        db,
        launcher,
        access: (projectId) => ({
          checkout: getProject(db, projectId).repoPath,
          home: homedir(),
          protectedReads: guarded.map((p) => p.path),
          sandboxRoots: allSandboxRootsOf(sandboxRoots ?? namedSandboxRoots({}, homedir())),
        }),
      }),
      filesDir: (runId) => join(opts.dataDir, 'radar', runId),
      ...(conversationPrepare === undefined ? {} : { prepare: conversationPrepare }),
    }),
  );
  exploreEngine.register(
    ConversationOwnerKind.SecondOpinion,
    secondOpinionHooks({
      state,
      log: logger.child({ component: 'second-opinion' }),
      mcp: {
        get url() {
          return mcpUrl;
        },
      },
      runs: secondOpinionRuns,
      contextDir: (id) => contextDirOf(opts.dataDir, id),
      secretFiles: (root) => secretFilesIn(root),
      launch: createRadarLaunch({
        db,
        launcher,
        access: (projectId) => ({
          checkout: getProject(db, projectId).repoPath,
          home: homedir(),
          protectedReads: guarded.map((p) => p.path),
          sandboxRoots: allSandboxRootsOf(sandboxRoots ?? namedSandboxRoots({}, homedir())),
        }),
      }),
      ...(conversationPrepare === undefined ? {} : { prepare: conversationPrepare }),
    }),
  );
  exploreEngine.register(
    ConversationOwnerKind.Reporter,
    reporterHooks({
      state,
      log: logger.child({ component: 'linear-reporter' }),
      mcp: {
        get url() {
          return mcpUrl;
        },
      },
      runs: linearReporter,
      signIns: linearSignIns,
      launch: createReporterLaunch({ db, launcher }),
      prepare: createReporterPreparer({
        linearKeys: linearReads,
        state,
        inbox,
        git,
        logger: logger.child({ component: 'linear-reporter' }),
        laneSandbox,
        protectedPaths: guarded,
        projectEnv: () => launcher.projectEnv(),
        exportAwsCredentials,
        builderHome,
        laneWritableRoots: [worktreeRoot, ...allSandboxRoots],
        worktreeBase: worktreeRoot,
        codexLaneTempRoot: (sandboxRoots ?? namedSandboxRoots({}, homedir())).codexLanes,
      }),
    }),
  );
  // The reporter's owed updates, from the events of tasks linked to Linear issues.
  const unsubscribeLinearEvents = subscribeLinearEvents(bus, {
    state,
    clock,
    reporter: linearReporter,
    log: logger.child({ component: 'linear-reporter' }),
  });
  // A new task with no issue, in a project that works from Linear, is linked to the open issue it is for.
  const unsubscribeIssueMatches = subscribeIssueMatches(bus, {
    state,
    reporter: linearReporter,
    log: logger.child({ component: 'linear-issue-match' }),
  });
  const linearIssues = createLinearIssueImport({
    state,
    keys: linearReads,
    send: outbound,
    areasFor: createTaskAreaPicker({
      db: state.db,
      judge,
      log: logger.child({ component: 'linear-import' }),
    }),
    requestTick: () => {
      scheduler.requestTick();
    },
  });
  const linearImport = createLinearImport({
    state,
    chat,
    signIns: linearSignIns,
    keyed: (projectId) => linearReads.keyed(projectId),
    issues: linearIssues,
  });
  // The setup session of a failed proof: a hidden lane on the project's account, with no Docker.
  const onboardingRepair = createRepair({
    state,
    git,
    runner: { cancel: (id) => createdRunner.cancel(id) },
    accounts,
    toolReady: projectQuestions.toolReady,
    waitOf: (id) => queueWaits.get(id),
    onWorkQueued: () => {
      delivery.onWorkQueued();
    },
    worktreeRoot,
    clock,
    logger: logger.child({ component: 'onboarding-repair' }),
    waitsAtHold: (id) => {
      const kind = queueWaits.get(id)?.kind;
      return kind === QueueWaitKind.Machine || kind === QueueWaitKind.Update;
    },
  });
  const onboarding = createOnboarding({
    state,
    git,
    repair: onboardingRepair,
    clock,
    logger: logger.child({ component: 'onboarding' }),
    dataDir: opts.dataDir,
    runtime: copyAppRuntime,
    delivery: {
      gh: delivery.gh,
      folderHold,
      networkEnv: () => delivery.networkEnv(),
      limits: delivery.limits,
    },
    pullRequestClosed: (projectId, run) => {
      raiseOnboardingCard({ state, inbox }, run, getProject(db, projectId).name, {
        closedPullRequest: true,
      });
    },
    // The Inbox item follows the run's end: a proof or a failure raises it, anything else closes it.
    ended: (projectId, run) => {
      const cards = { state, inbox };
      if (run === null) {
        clearOnboardingCard(cards, projectId, 'The project was removed');
        return;
      }
      // A run the builder stopped leaves no card: it only closes an earlier outcome's.
      const stopped = run.failure?.stopReason === OnboardingStopReason.ByYou;
      if (
        run.state === OnboardingState.Proved ||
        (run.state === OnboardingState.Failed && !stopped)
      )
        raiseOnboardingCard(cards, run, getProject(db, projectId).name);
      else clearOnboardingCard(cards, projectId, 'A newer run has ended');
    },
    prover: createProver({
      runtime: copyAppRuntime,
      leftovers: (copy) => leftoversOf({ lsof: runLsof, engine: delivery.copyContainers }, copy),
      stacks: (roots) => watchStacks(delivery.copyContainers, roots),
      browserRefused: () => browserHost?.status().state === BrowserState.Refused,
      clock,
      runHosts: onboardingHosts,
      baseHas: (project) => baseHasFile(git, project),
      decideUnlisted: createUnlistedHostJudge({ judge }),
      removedHosts: (projectId) => removedNetworkHosts(state.db, projectId),
    }),
  });
  onboardingOfFiles = onboarding;
  // A project's run moving, or its file being read, lets each pass of it that waits on Work It Out pick its app up.
  const unsubscribePassPickups = bus.subscribe((event) => {
    if (event.type !== EventType.OnboardingChanged && event.type !== EventType.ProjectChanged)
      return;
    for (const pass of listLivePasses(state.db))
      if (
        pass.projectId === event.entityId &&
        pass.state === PassState.Open &&
        pass.copy.state === PassCopyState.Ready &&
        pass.copy.wait?.kind === PassCopyWaitKind.WorkItOut
      )
        passCopies.pickUp(pass.id);
  });
  // A run a dead daemon left picks up once the runtime has torn down the copies it journalled.
  void copiesSwept
    .catch((error: unknown) => {
      logger.warn({ err: error }, 'the copy sweep failed before onboarding recovered its runs');
    })
    .then(() => onboarding.recover())
    .catch((error: unknown) => {
      logger.warn({ err: error }, 'onboarding could not recover its runs');
    });
  const projectApp = createProjectApp({ db, runtime: copyAppRuntime });
  const pinCheckout = (repoPath: string): void => {
    // A checkout git can't read yet is recorded at the first git call that succeeds there.
    git.gitDirs(repoPath).catch(() => undefined);
  };
  const dataTransfer = createDataTransfer({
    db,
    state,
    dataDir: opts.dataDir,
    backupsDir,
    worktreeRoot,
    migrationsDir,
    ...(opts.sqliteBinding ? { nativeBinding: opts.sqliteBinding } : {}),
    clock,
    ...(opts.onRestartRequested ? { onRestartRequested: opts.onRestartRequested } : {}),
    pinCheckout,
    onRepoPointed: (projectId) => {
      remakeRestoredCopies({ ctx: delivery, starter, shipper }, projectId);
      createdScheduler.requestTick();
    },
  });
  const services = createServices({
    state,
    dataTransfer,
    onboarding,
    watchpointCoverage,
    slackConnections,
    landingProtections,
    github: {
      githubStatus: github.githubStatus,
      startGithubSignin: github.startGithubSignin,
      cancelGithubSignin: github.cancelGithubSignin,
    },
    clock,
    bus,
    liveFrames,
    runner: createdRunner,
    scheduler: createdScheduler,
    startFollowUps: () => {
      startFollowUps();
    },
    waits: queueWaits,
    moves,
    cancelSignInRepair: async (projectId, taskId) => {
      await signInRepairs?.cancel(projectId, taskId);
    },
    inbox,
    keepAwake,
    bandTrial,
    offsite,
    agentOs,
    agentSkill,
    admission,
    gateSlots,
    status,
    nightReport,
    updates,
    systemCheck: () =>
      opts.systemCheck
        ? opts.systemCheck({ git: gitBin, gh: ghBin }, () =>
            delivery.gh.authLogin({
              env: delivery.networkEnv(),
              timeoutMs: delivery.limits.networkTimeoutMs,
            }),
          )
        : noSystemCheck(),
    codexFeatures:
      opts.codexFeatures ??
      (() => Promise.resolve({ features: [], problem: 'This daemon runs no Codex.' })),
    agents: opts.agents ?? null,
    benchmarks,
    benchmarkApi: createBenchmarkServices({
      benchmarks,
      keychain: judgeKeychain,
      off: opts.benchmarksOff === true,
      openRouter: () =>
        openRouterSync?.status() ?? {
          ...noOpenRouterSync(),
          off: opts.judgeOff === true || opts.benchmarksOff === true,
        },
    }),
    catalogue,
    refreshModels,
    catalogueOn: modelRefreshOn,
    openRouterOff: opts.judgeOff === true || opts.benchmarksOff === true,
    // Without a live OpenRouter account the rows are Artificial Analysis's alone.
    openRouterOn: () => openRouterSync !== null && liveOpenRouterAccounts().length > 0,
    trust: { ...trust, ...createProjectTrustServices({ state, inbox, git }) },
    precedents,
    mcpSignIns,
    linearSignIns,
    linearReads,
    connector,
    figmaSignIns,
    judge: createJudgeServices({
      state,
      keychain: judgeKeychain,
      judge,
      models: decisionModels,
      off: opts.judgeOff === true,
      onAccountChanged: () => {
        void openRouterSync?.poke();
        void creditsWatch.poke();
      },
      credits: creditsWatch,
      clock,
    }),
    decisionReplay,
    stakeholders: createStakeholderApiServices({
      state,
      keychain: judgeKeychain,
      slack: slackClients,
      sends,
      connections: slackConnections,
      clock,
      fetch: outbound,
      watches: replyWatches,
      draftOpts,
      githubLogin: () => Promise.resolve(github.cachedLogin()),
      linear: linearImport,
      linearIssues,
      onSlackSharingSaved: () => {
        void picturePost?.retryTasks();
      },
      reporter: {
        settings: (projectId) => linearReporter.settings(projectId),
        match: (taskId, named) => linearReporter.match(taskId, named),
        // Turning updates off also drops a Connect still waiting on a sign-in, which would turn them back on.
        setSettings: (projectId, input) => {
          if (!input.on) connector.forget('linear', projectId);
          const wasOn = reporterSettings(db, projectId).on;
          linearReporter.setSettings(projectId, input);
          // Turning Linear on reads the docs for the project's status convention, for the builder to confirm.
          if (input.on && !wasOn) conventionReader.schedule(projectId);
        },
      },
      conventions: conventionReader,
    }),
    shape: createShapeServices({
      shape,
      state,
      clock,
      log: logger.child({ component: 'shape-services' }),
      // Reads `services` at call time, as the follow-up starter does.
      startTasks: async (projectId, title, taskIds) => {
        await services.settleSizing(taskIds);
        if (getProject(db, projectId).delivery === Delivery.PullRequest)
          services.startBatch(projectId, { title, taskIds: [...taskIds] });
        else for (const id of taskIds) services.startTask(id);
      },
    }),
    conversation: createConversationServices({
      state,
      engine: exploreEngine,
      chat,
      files: (id, q) => Promise.resolve(conversationFiles(id, q)),
      dataDir: opts.dataDir,
      laneLive,
      task: {
        post: (taskId, message, how) => thread.postTaskMessage(taskId, message, how),
      },
    }),
    chat: createChatApiServices({
      state,
      chat,
      secondOpinions,
      work: chatWork,
      takeover,
      folderHold,
      changes: createChatChanges({ state, git }),
      titleRow: createTitleRowGit({
        state,
        folderHold,
        work: chatWork,
        git,
        gh: delivery.gh,
        filesDir: (conversationId) => chatFolder(opts.dataDir, conversationId),
        secretFilesOf: secretFilesIn,
        net: () => ({
          env: delivery.networkEnv(),
          timeoutMs: delivery.limits.networkTimeoutMs,
        }),
      }),
      git: (repo, args) => runGit(repo, args, { bin: gitBin }),
      now: () => clock.now(),
      log: logger.child({ component: 'chat' }),
    }),
    planRecord: createPlanRecordServices({
      state,
      dataDir: opts.dataDir,
      worktreeRoot,
      sandboxRoots: allSandboxRoots,
    }),
    pictures,
    commandTests,
    appRuntime: copyAppRuntime,
    projectApp,
    appPreviewHealth: (projectId) => appPreviewHealth.read(projectId),
    dataDir: opts.dataDir,
    preview: previewNow,
    passApps,
    daemonPort: () => listenPort,
    thread,
    attachments: {
      addTaskAttachment: (taskId, name, body) =>
        addTaskAttachment({ state, dataDir: opts.dataDir }, taskId, name, body),
      listTaskAttachments: (taskId) => taskAttachments(db, taskId),
      removeTaskAttachment: (taskId, id) => {
        removeTaskAttachment({ state }, taskId, id);
      },
      taskAttachmentThumbnail: (taskId, id) => attachmentThumbnail(db, taskId, id),
      openTaskAttachment: (taskId, id) => openTaskAttachment(db, taskId, id),
      listTaskLinks: (taskId) => taskLinks(db, taskId),
      addTaskLink: (taskId, path) =>
        addTaskLink({ state, home: builderHome, dataDir: opts.dataDir }, taskId, path),
      removeTaskLink: (taskId, id) => {
        removeTaskLink({ state }, taskId, id);
      },
    },
    knowledge: createKnowledgeServices({
      state,
      searchAvailable: knowledgeIndex.failed.length === 0,
      git,
      // The mid-size model: on real records the small one filed a rule where no task would see it.
      suggestTags: createTagSuggester({
        question: (projectId) =>
          prepareProjectQuestion(projectQuestions, projectId, {
            tier: ModelTier.Balanced,
            effort: Effort.Low,
          }),
        log: logger.child({ component: 'tag-suggestions' }),
      }),
    }),
    starter,
    sizing,
    areaJudge: judge,
    log: logger.child({ component: 'task-areas' }),
    sizingWaitMs: opts.sizingWaitMs ?? JUDGE_TIMEOUT_MS,
    openPass: (input) => openPass(delivery, input, passOpenDeps),
    takeOut: (input) => takeOut(passTakeOuts, input),
    abandonPass: (passId) => startAbandon(passAbandons, passId),
    openPassInEditor: (passId, signal, target) =>
      openPassInEditor(
        passEditorOpens,
        passId,
        signal,
        target?.path === undefined
          ? undefined
          : { path: target.path, ...(target.line === undefined ? {} : { line: target.line }) },
      ),
    openTaskInEditor: (taskId, signal) =>
      openTaskFolderInEditor(passEditorOpens, copyOfTask(state.db, taskId)?.folder ?? null, signal),
    retryPassCopy: (passId, answer) => {
      retryPassCopy(delivery, passCopies, passId, answer);
    },
    joinPass: (passId, input) => joinPass(delivery, passId, input, passOpenDeps),
    discardKeptWork: (taskId) => discardKeptWork(passWork, taskId),
    discardKeptWorkWith: (taskId, inWrite) => discardKeptWorkWith(passWork, taskId, inWrite),
    passPullRequests,
    closes: passCloses,
    signOff: (passId, taskId) => askSignOff(passTakeOuts, passId, taskId),
    cancelSignOff: (passId, taskId) => {
      cancelSignOffWait(passTakeOuts, passId, taskId);
    },
    shipper,
    accounts: accountService,
    autoCeiling,
    worktreeRoot,
    git,
    branchOnOrigin: (repoPath, branch) =>
      git.branchOnOrigin(repoPath, branch, {
        env: delivery.networkEnv(),
        timeoutMs: delivery.limits.networkTimeoutMs,
      }),
    protectedRoots: [opts.dataDir, ...allSandboxRoots, worktreeRoot],
    areaNamer,
    projectIcons: createProjectIcons({ dataDir: opts.dataDir, state }),
    listeners: opts.listeners ?? systemListeners,
    probe: opts.probe ?? loopbackProbe(),
    hazards: hazardAssessor,
    evals: evalsService,
    evalsAssessor,
    evalSuggester,
    evalLive: evalLiveRuns,
    evalSweeps,
    evalCandidates,
    pinCheckout,
  });
  // A follow-up starts once its source lets it: looked at on every batch and run change, and now.
  const followUpDeps: SkipFollowUpDeps = {
    state,
    log: logger.child({ component: 'skip-follow-ups' }),
    alsoStart: () => {
      startPendingChangeTasks(followUpDeps);
    },
    starts: {
      join: (projectId, taskId, batchId) => {
        services.startBatch(projectId, {
          title: getBatch(db, batchId).title,
          taskIds: [taskId],
          batchId,
        });
      },
      base: (taskId) => {
        services.startTask(taskId);
      },
    },
  };
  startFollowUps = skipFollowUpStarter(followUpDeps);
  // An assumption whose card closed without settling it (answered before this ran, dismissed, withdrawn,
  // cancelled) is settled once, at start-up and after each inbox change.
  const settleAssumptions = (): void => {
    try {
      if (state.write((ctx) => settleClosedAssumptions(ctx))) startFollowUps();
    } catch (error) {
      logger.warn({ err: error }, 'could not settle assumptions');
    }
  };
  const unsubscribeFollowUps = bus.subscribe((event) => {
    if (event.type === EventType.BatchUpdated || event.type === EventType.WorkstreamChanged)
      startFollowUps();
    if (event.type === EventType.InboxChanged) settleAssumptions();
  });
  settleAssumptions();
  startFollowUps();
  /** Starts a task 10db made for its own reasons, as the Board's Start does; a refusal leaves it on the Board. */
  const startOnItsOwn = (
    taskId: TaskId,
    what: string,
    opts: { readonly selfStarted?: boolean } = {},
  ): void => {
    try {
      const task = getTask(db, taskId);
      if (getProject(db, task.projectId).delivery === Delivery.PullRequest)
        services.startBatch(task.projectId, { title: task.title, taskIds: [taskId] }, opts);
      else services.startTask(taskId, undefined, opts);
    } catch (error) {
      // The task stays on the board, where the builder can start it.
      logger.warn(
        { taskId, err: error instanceof Error ? error.message : String(error) },
        `could not start the ${what}`,
      );
    }
  };
  lanePull = createLanePull({
    state,
    clock,
    caps: laneCaps,
    waits: queueWaits,
    held: () => admission.held(),
    accounts,
    connecting: () => accountService.connecting(),
    ceiling: {
      reached: (projectId) => autoCeiling.reached(projectId),
      raise: (projectId, waiting) => {
        autoCeilingCards.raise(projectId, waiting);
      },
    },
    notices: createAutoStartNotices({ state }),
    joiningProblem: (taskId) => starter.joiningProblem(taskId),
    copyUnfit: (project, task) => starter.copyUnfit(project, task),
    linearGate: createLinearStartGate({
      state,
      clock,
      logger: logger.child({ component: 'linear-start' }),
      check: (taskId) => linearReporter.startCheck(taskId),
    }),
    // As the Board's Start does, so a refused start raises its card and a batch is joined as Start joins it.
    start: (task) => {
      const own = { selfStarted: true, pulled: true };
      if (getProject(db, task.projectId).delivery === Delivery.PullRequest)
        services.startBatch(task.projectId, { title: task.title, taskIds: [task.id] }, own);
      else services.startTask(task.id, undefined, own);
    },
    together: {
      judge,
      start: ([lead, partner]) =>
        services.startBatch(
          lead.projectId,
          {
            title: oneLine(`${lead.title}; ${partner.title}`, TITLE_MAX),
            taskIds: [lead.id, partner.id],
          },
          { selfStarted: true, pulled: true },
        ),
      wake: () => {
        createdScheduler.requestTick();
      },
    },
    logger: logger.child({ component: 'lane-pull' }),
  });
  startSignInSetup = (taskId) => {
    startOnItsOwn(taskId, 'sign-in setup task');
  };
  signInRepairs = createSignInRepairStarter({
    state,
    inbox,
    logger: logger.child({ component: 'sign-in-repair' }),
    appPreviewHealth: (projectId) => appPreviewHealth.read(projectId),
    // 10db started it by itself, so its run counts toward, and waits at, the daily ceiling.
    begin: (taskId) => {
      const task = getTask(db, taskId);
      const own = { selfStarted: true };
      if (getProject(db, task.projectId).delivery === Delivery.PullRequest)
        services.startBatch(task.projectId, { title: task.title, taskIds: [taskId] }, own);
      else services.startTask(taskId, undefined, own);
    },
    endRun: async (taskId) => {
      const run = latestWorkstreamOf(db, taskId);
      if (run !== undefined && !isTerminal(run.state)) await services.cancelWorkstream(run.id);
    },
  });
  // A repair a stopped daemon never started is started now, or its card says why it was not.
  signInRepairs.sweep();
  startAnsweredPrerequisite = (taskId) => {
    // The answer can name a task that is already running or landed.
    const task = getTask(db, taskId);
    if (task.status === TaskStatus.Open && task.workstreamId === null)
      startOnItsOwn(taskId, 'prerequisite of a waiting task');
  };
  startFlakyFix = (taskId) => {
    // 10db filed and started it by itself, so its run counts toward, and waits at, the daily ceiling.
    startOnItsOwn(taskId, 'fix for a flaky test file', { selfStarted: true });
  };
  startBaseFix = (taskId) => {
    startOnItsOwn(taskId, 'fix for a red base branch', { selfStarted: true });
  };
  // A prerequisite held on a card only the builder answers starts once it is answered; a card answered
  // while the daemon was down is found when it starts.
  const startAnsweredHolds = (): void => {
    if (!hasHolds(state.db)) return;
    for (const taskId of state.write((ctx) => releaseAnsweredHolds(ctx)))
      startOnItsOwn(taskId, 'prerequisite held on a card');
  };
  const unsubscribePrerequisiteHolds = bus.subscribe((event) => {
    if (event.type === EventType.InboxChanged) startAnsweredHolds();
  });
  startAnsweredHolds();
  const build = opts.build ?? null;
  let selfUpdate: SelfUpdate | null = null;
  // What an update waits for, as counts. A queued ship, checkout return or cleanup is a delivery job
  // before it is a row. A lane or gate parked by the drain has begun nothing: it is not cut off by
  // the quit (the stop leaves its saved action for recovery), and counting it would keep the drain
  // going for ever. A shaping conversation with a turn under way counts: it is no workstream, and
  // the quit would cut off the answer in front of the builder. The drain and the install's hold park
  // a turn that has not started (it waits in one of them, so `parked()` takes it off the count, and
  // the quit tells the builder it went unanswered); one running finishes. A lane waiting on a card counts until the drain begins and not after: it runs nothing, the quit ends
  // its session and recovery parks it on its card again, so it must not hold the install, and every
  // lane behind it, for as long as the builder leaves the card.
  // `shapes`, `batches` and `jobs` are the kinds of work among `working` that are no lane or gate, so
  // a drain only they hold can say where to look instead of naming a running step the Board lacks.
  // `steps` names the lanes and gates; one that waits at a hold runs nothing, so it is not named.
  const midSessionWaits = (): {
    working: number;
    steps: string[];
    waitingOnCard: number;
    batches: number;
    jobs: number;
    shapes: { id: ShapeId; title: string }[];
  } => {
    const waitingOnCard = countWaitingOnCard(state.db);
    const shapeTurns = shape.turnSnapshot();
    const working = Math.max(
      0,
      midSessionWork(
        state.db,
        deliveryJobs,
        { turnsInProgress: () => shapeTurns.inProgress },
        { waitingOnCard: false },
      ) -
        updateDrain.parked() -
        // A lane held for load before the drain began waits at the load guard, not the drain: it has
        // begun nothing either, and counting it would let one overloaded Mac freeze the whole update.
        (startHold.parked() - startHold.parkedAt(updateDrain)) -
        installHold.parked(),
    );
    return {
      working,
      steps: listLanesAtWork(state.db)
        .filter((lane) => {
          const kind = queueWaits.get(lane.id)?.kind;
          return kind !== QueueWaitKind.Update && kind !== QueueWaitKind.Machine;
        })
        .map((lane) => lane.title),
      waitingOnCard,
      batches: countBatchesInFlight(state.db),
      jobs: deliveryJobs.pending(),
      shapes: shapeTurns.running,
    };
  };
  const midSessionCount = (): number => {
    const { working, waitingOnCard } = midSessionWaits();
    // A pass in use waits as a lane on a card does: until the drain begins, never draining for it.
    return updateDrain.draining
      ? working
      : working + waitingOnCard + passesInUse(state.db, clock.now());
  };
  // Only a bundle in Applications that knows the repository it was built for follows it; a project,
  // its checkout and its origin have no say in where an update comes from.
  const updateRepository = build?.updatable === true ? build.repository : null;
  if (build !== null && updateRepository !== null) {
    const updateLogger = logger.child({ component: 'self-update' });
    const installer =
      opts.selfUpdate?.installer ??
      (ghBin === null && build.channel === UpdateChannel.Main
        ? null
        : createScriptInstaller({
            releaseDir: build.releaseDir,
            workDir: selfUpdateDir,
            dataDir: opts.dataDir,
            gh: ghBin,
            channel: build.channel,
            env: () => delivery.networkEnv(),
            logger: updateLogger,
          }));
    if (installer === null) {
      updateLogger.warn({}, 'gh is not installed, so the app cannot update itself');
    } else {
      const ghExec = createSystemGhExec(ghTools);
      const ghCall = () => ({
        env: delivery.networkEnv(),
        timeoutMs: delivery.limits.networkTimeoutMs,
      });
      const updateIntervalMs = opts.selfUpdate?.intervalMs ?? DEFAULTS.selfUpdateIntervalMs;
      const fromRelease = build.channel === UpdateChannel.Release;
      const github = fromRelease
        ? createPublishedRelease({ fetch: outbound, clock })
        : {
            headOf: githubBudget.paced(updateIntervalMs, githubHeadOfMain(ghExec, ghCall)),
            isAhead: githubMainIsAhead(ghExec, ghCall),
            commitSubjects: githubCommitSubjects(ghExec, ghCall),
          };
      selfUpdate = createSelfUpdate({
        state,
        inbox,
        status,
        clock,
        logger: updateLogger,
        runningCommit: build.commit,
        intervalMs: updateIntervalMs,
        repository: updateRepository,
        automatic: () => selfUpdateSetting(state.db).enabled,
        // A card only needs a project to sit under in the Inbox.
        cardProject: () => listActiveProjects(state.db)[0]?.id ?? null,
        headOf: opts.selfUpdate?.headOf ?? github.headOf,
        isAhead: opts.selfUpdate?.isAhead ?? github.isAhead,
        commitSubjects: opts.selfUpdate?.commitSubjects ?? github.commitSubjects,
        stage: (target, running, skip, keep) => installer.stage(target, running, skip, keep),
        // A release is fetched without the builder's account, so its rate limit has no say.
        mayStage: (lastAt) => fromRelease || githubBudget.mayRead(updateIntervalMs, lastAt),
        stopStage: () => installer.stop(),
        apply: async (staged) => {
          // The install quits the daemon, which stops each pass's app under the builder: each pass says so.
          passApps.announceUpdate();
          const result = await installer.apply(staged);
          if (result.ok)
            void result.ended.then(() => {
              passApps.withdrawUpdate();
            });
          else passApps.withdrawUpdate();
          return result;
        },
        outcome: installer.outcome,
        rollback: installer.rollback,
        midSession: midSessionCount,
        copiesOnTheirWay: () => passCopiesOnTheirWay(state.db),
        shapeTurns: () => shape.runningTurns(),
        gates: () =>
          listRunningGates(state.db).map((gate) => ({
            label: `${gate.kind} “${gate.title}”`,
          })),
        waitsOn: () => updateWaitsOn(midSessionWaits()),
        waitLimitMs: () => selfUpdateWaitMinutes(state.db) * 60_000,
        drain: {
          begin: (since) => {
            updateDrain.begin(since);
            // Queued work says at once that the update holds it.
            createdScheduler.requestTick();
          },
          end: () => {
            updateDrain.end();
            // A chat that waited for Your folder through the drain runs now.
            folderHold.serveWaiters();
            // Lanes start again, and a batch whose work finished while new ships were held ships.
            createdScheduler.requestTick();
            shipper.checkOpenBatches();
          },
        },
        // New work waits from here on, and the tick the scheduler is in has finished: it may be
        // reading branches and about to launch a lane.
        pause: async () => {
          installHold.begin(clock.now());
          createdScheduler.stop();
          stallSweep.stop();
          await createdScheduler.idle();
        },
        resume: () => {
          installHold.end();
          folderHold.serveWaiters();
          createdScheduler.start();
          stallSweep.start();
          createdScheduler.requestTick();
        },
      });
      answerSelfUpdateCard = createSelfUpdateCardAnswers(
        selfUpdate,
        () => selfUpdateSetting(state.db).enabled,
        updateLogger,
      );
    }
  }
  // What this install can never do, known now; a test's own installer needs no gh.
  const cannotUpdateAtAll = cannotUpdate(
    build,
    ghBin !== null || opts.selfUpdate?.installer != null,
  );
  // Newer Claude Code and Codex releases of the same major are adopted under the builder's switch,
  // once they pass the account check sessions make.
  if (opts.agents) {
    const trialAdapter = opts.agentTrialAdapter;
    const trialLogger = logger.child({ component: 'agent-updates' });
    opts.agents
      .connect({
        autoUpdate: () => agentUpdateSetting(state.db).enabled,
        trial: trialAdapter
          ? createAgentTrial({
              db: state.db,
              launcher,
              startGate,
              dataDir: opts.dataDir,
              adapterFor: (tool, path) => trialAdapter(tool, path, trialLogger),
            })
          : () => Promise.resolve({ ok: true }),
      })
      .catch((error: unknown) => {
        trialLogger.warn({ err: error }, 'could not check for newer agent releases');
      });
  }
  const selfUpdateServices: SelfUpdateServices = {
    selfUpdateStatus: () => {
      const progress = selfUpdate?.status();
      return {
        blocker: cannotUpdateAtAll ?? progress?.problem ?? null,
        ...selfUpdateSetting(state.db),
        runningCommit: build?.commit ?? null,
        availableCommit: progress?.availableCommit ?? null,
        readyCommit: progress?.readyCommit ?? null,
        installRequested: progress?.installRequested ?? false,
        updatedTo: progress?.updatedTo ?? null,
        notInstalling: progress?.notInstalling ?? null,
        waitMinutes: selfUpdateWaitMinutes(state.db),
        waitingSince: progress?.waitingSince?.toISOString() ?? null,
        draining: progress?.draining ?? false,
        drainingSince: progress?.drainingSince?.toISOString() ?? null,
        midSession: midSessionWaits(),
      };
    },
    setSelfUpdateWait: (minutes) => {
      setSelfUpdateWaitMinutes(state, minutes);
      return selfUpdateServices.selfUpdateStatus();
    },
    installNow: () => {
      selfUpdate?.installNow();
      return selfUpdateServices.selfUpdateStatus();
    },
    dismissUpdated: () => {
      selfUpdate?.dismissUpdated();
      return selfUpdateServices.selfUpdateStatus();
    },
    setSelfUpdate: (enabled) => {
      setSelfUpdateChoice(state, enabled);
      // A head of main whose update failed, or the build make rollback-app replaced, is tried again
      // once the builder touches the switch.
      selfUpdate?.retry();
      // Off, or back to the default: nothing installs until the builder asks.
      if (!selfUpdateSetting(state.db).enabled) selfUpdate?.stopAutomatic();
      return selfUpdateServices.selfUpdateStatus();
    },
  };
  const deviceSockets = createSocketRegistry();
  const sharingLog = logger.child({ component: 'sharing' });
  const tailscaleCli = () =>
    opts.tailscaleOff ? null : (opts.tailscaleCli ?? findTailscaleCli(existsSync));
  const sharing = createSharingService({
    state,
    clock,
    log: sharingLog,
    cli: tailscaleCli,
    run: createTailscaleRun,
    listen: (sharePort) =>
      startShareListener({
        fetch: (req, env) => app.fetch(req, env),
        keepAlive: (wss) => {
          keepSocketsAlive(
            wss,
            clock,
            logger.child({ component: 'events', listener: Listener.Share }),
          );
        },
        port: sharePort,
        sockets: deviceSockets,
        // An unreadable holder is logged and shown as "another process": the port is still held, so the share
        // stays blocked rather than turning into a retry or a non-refusal error.
        holderOf: (port) =>
          lsofHolderOf(port).catch((error: unknown) => {
            sharingLog.warn(
              { error: String(error) },
              'sharing: could not read the port holder from lsof',
            );
            return null;
          }),
      }),
    sockets: deviceSockets,
    mainPort: () => listenPort ?? opts.port,
  });
  const devices = createDeviceService({
    state,
    clock,
    codes: createPairingCodes({ clock }),
    sockets: deviceSockets,
    sharing: () => sharing.status(),
    tailnetName: async (ip) => {
      const cli = tailscaleCli();
      const name =
        cli === null
          ? null
          : await readTailnetName(createTailscaleRun(cli), ip, TAILNET_NAME_TIMEOUT_MS);
      if (name === null) sharingLog.debug({}, 'no tailnet name for the pairing device');
      return name;
    },
  });
  const streamTickets = createTickets({ clock });
  const vapidKeys = createVapidKeyStore(opts.keychain ?? unavailableKeychain);
  const pushService = createPushService({ state, keys: vapidKeys });
  const stopPushSender = startPushSender({
    bus,
    state,
    clock,
    keys: vapidKeys,
    log: logger.child({ component: 'push' }),
  });
  // A review link's app: the project's own, held by the app runtime in a copy at the review commit.
  const sharedApps = createSharedApps({
    state,
    runtime: copyAppRuntime,
    git,
    checkPage: browserHost
      ? createGuestPageCheck(browserHost, logger)
      : () => Promise.resolve('needs the picture browser. Enable pictures and try again'),
    ports: systemPortReaders(homedir(), process.env, laneProcesses.table, clock),
    doorFollows: () => reviewRoad?.tunnel.refresh() ?? Promise.resolve(),
    routerAddress: () => createRouterSettings(state).read()?.address ?? null,
    clock,
    logger: logger.child({ component: 'shared-apps' }),
  });
  const reviewRoad = opts.reviewRoad ? makeReviewRoad(opts.reviewRoad.doorDir) : null;
  function makeReviewRoad(doorDir: string) {
    const roadLog = logger.child({ component: 'review-road' });
    // The door runs under the gate's sandbox; a daemon with none (fake sessions) can't start it.
    const launch: DoorLaunch =
      opts.sandbox && sandboxRoots?.refusal === null && runtime
        ? gateDoorLaunch({
            home: homedir(),
            dataDir: opts.dataDir,
            loginConfigDir: launcher.loginConfigDir(),
            loginCodexHome: launcher.loginCodexHome(),
            ...sandboxDepsOf(sandboxRoots),
            log: roadLog,
            runtime,
          })
        : () =>
            Promise.reject(
              new Error('This daemon runs without the sandbox, so it starts no review door.'),
            );
    const keychain = opts.keychain ?? unavailableKeychain;
    const door = createDoorHost({
      dir: doorDir,
      launch,
      ledgerDir: opts.dataDir,
      logger: roadLog,
      pickerFile: servedPickerFile(),
    });
    // Made once: the tunnel ends what an earlier start left as it is made.
    const tunnel = createTunnel({ dataDir: opts.dataDir, keychain, door, logger: roadLog });
    const client = createControlClient({ keychain });
    // The router's notes are pulled at the door's hint, when the road comes up, and every 15 minutes.
    const crops = createReviewCrops({
      state,
      camera: pictureCamera,
      dataDir: opts.dataDir,
      clock,
      logger: roadLog,
      serving: sharedApps.serving,
      prepare: prepareBrowser,
    });
    const mailbox = createMailbox({ state, client, clock, logger: roadLog, crops });
    door.onMail(() => void mailbox.pull());
    tunnel.onRunning(() => void mailbox.pull());
    const links: { current: ReviewLinks | null } = { current: null };
    const connection = createRouterConnection({
      state,
      keychain,
      tunnel,
      doorSocket: door.socketPath,
      clock,
      logger: roadLog,
      client,
      pullMail: () => mailbox.pull(),
      endLinks: () => links.current?.endAll() ?? Promise.resolve(),
    });
    // A shared app runs under the gate's sandbox, as the door does, so a daemon with none makes no link.
    links.current = createReviewLinks({
      state,
      bus,
      work: passWork,
      apps: sharedApps,
      crops,
      tunnel,
      door,
      client,
      disconnecting: () => connection.disconnecting(),
      clock,
      logger: roadLog.child({ component: 'review-links' }),
      freeBytes: opts.disk ? (opts.disk.freeBytes ?? systemFreeBytes(worktreeRoot)) : () => null,
      sandboxRefusal: () =>
        opts.sandbox && sandboxRoots?.refusal === null && runtime
          ? null
          : "This daemon runs without the gate's sandbox, so it can't share an app.",
    });
    const setup = createRouterSetup({ connection, tunnel, clock, logger: roadLog });
    return { tunnel, connection, setup, mailbox, crops, links: links.current };
  }
  const slowWorkLog = logger.child({ component: 'slow-work' });
  const workMeter = createWorkMeter({
    now: () => performance.now(),
    queries: queryCount,
    report: (work) => {
      slowWorkLog.warn(work, 'slow work');
    },
  });
  const stopWorkMeter = installWorkMeter(workMeter);
  const lagLog = logger.child({ component: 'event-loop' });
  const stopLagMonitor = startLagMonitor({
    clock,
    report: (summary) => {
      lagLog.warn(summary, 'event loop lag');
    },
  });
  const radarTopics = createRadarTopics({
    state,
    clock,
    log: logger.child({ component: 'radar' }),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    runs: radarRuns,
    chat,
    ceiling: autoCeiling,
    inbox,
    releaseFeed: createReleaseFeed(),
  });
  const radarSchedule = createRadarSchedule({
    state,
    clock,
    log: logger.child({ component: 'radar' }),
    topics: radarTopics,
    subscribe: (listener) => bus.subscribe(listener),
  });
  // An upgrade Radar asked for that the project has since made is settled, so it stops being news.
  const doneFindings = createDoneFindings({
    state,
    clock,
    log: logger.child({ component: 'radar' }),
    git,
  });
  const radar = createRadar({
    state,
    runs: radarRuns,
    inbox,
    services,
    chat,
    topics: radarTopics,
    schedule: radarSchedule,
  });
  const app = createApp({
    requestMeter: {
      measure: (unit, run) => workMeter.measure(WorkKind.Http, unit, run),
    },
    commit: build?.commit ?? null,
    listenPort: () => listenPort,
    share: { allowlists: () => sharing.allowlists(), hostLogin: () => sharing.hostLogin() },
    remote: { sharing, devices },
    ...(reviewRoad
      ? {
          reviewRouter: reviewRoad.connection,
          routerSetup: reviewRoad.setup,
          reviewLinks: reviewRoad.links,
        }
      : {}),
    radar: radar.routes,
    appDir: opts.appDir ?? null,
    push: pushService,
    devices,
    tickets: streamTickets,
    sockets: deviceSockets,
    skillVersion: agentSkill.shippedVersion(),
    devUiOrigin: opts.devUiOrigin ?? null,
    devUiOrigins: () => devUiOrigins(db, opts.devUiOrigin ?? null),
    // Only when a dev UI is opted in; it reads and nothing else, and outlives a restart.
    devUi: opts.devUiOrigin ? { token: devUiToken(opts.dataDir), mayRead: devUiMayRead } : null,
    selfUpdate: selfUpdateServices,
    startedAt,
    allowedOrigins: [
      ...(opts.allowedOrigins ?? UI_ORIGINS),
      ...(opts.devUiOrigin ? [opts.devUiOrigin] : []),
    ],
    token,
    agentSkillToken,
    services,
    taskRemoval: services,
    builderMcp: createBuilderMcpHandler({ services, log: logger }),
    screens: {
      claim: (signal, ask) => screenBroker.claim(signal, ask),
      release: (id) => screenBroker.release(id),
      deliver: (id, image) => screenBroker.deliver(id, image),
      refuse: (id, reason) => screenBroker.refuse(id, reason),
      tokenValid: (token) => screenBroker.tokenValid(token),
      mayRead: renderMayRead,
      image: (shapeId, name) => screens.image(shapeId, name),
    },
    upgradeWebSocket,
    onUnexpectedError: (error) => {
      logger.error({ err: error }, 'unhandled API error');
    },
    mcp: createMcpHandler({
      protectedPaths: guarded,
      state,
      inbox,
      git,
      log: logger,
      judge,
      waitObserverFor: (id) => live.get(id)?.observer,
      sessionSignal: (id) => live.get(id)?.signal,
      dataDir: opts.dataDir,
      askedToHandOff: (id) => live.get(id)?.askedToHandOff(),
      askedToMerge: (id) => live.get(id)?.askedToMerge(),
      showImages: (id, images) => {
        const lane = live.get(id);
        if (lane !== undefined) {
          lane.showImages?.(images);
          return;
        }
        // A chat's or plan's session is no lane: it is found by its conversation.
        const conversationId = getSession(db, id).conversationId;
        if (conversationId !== null) chatLive.get(conversationId, id)?.showImages?.(images);
      },
      readRequestFor: (id) => {
        const lane = live.get(id);
        if (lane !== undefined) return lane.readRequest;
        const conversationId = getSession(db, id).conversationId;
        return conversationId === null
          ? undefined
          : (chatLive.get(conversationId, id)?.readRequest ?? undefined);
      },
      awayFor: (id) => live.get(id)?.away,
      handoffCauseOf: (id) => live.get(id)?.handoffCause() ?? null,
      checkpoint: (id, kind) => live.get(id)?.checkpoint(kind),
      handoffWritten: (id) => live.get(id)?.handoffWritten(),
      keepContext: (id, reason) => live.get(id)?.keepContext(reason) ?? null,
      claimWaits,
      handOverClaim: (handover) => handOverEdits({ state, git }, handover),
      ownsFolderWork: (id, claims) => ownsFolderWork({ state, git }, id, claims),
      askedToGiveWay: (id) => live.get(id)?.askedToGiveWay(),
      deliverMessage: (taskId, messageId) =>
        createdRunner.deliverMessage(taskId, messageId, { redo: false }),
      migrationsBase,
      baseUpdates,
      dependencyChanges,
      laneBaseMerges,
      startPrerequisite: (taskId) => {
        startOnItsOwn(taskId, 'prerequisite of a waiting task');
      },
      home: builderHome,
      shapeTools: shape.toolsFor,
      pictures: picturesNow,
      serveWorktree: (input) =>
        worktreePreviews.serve({ ...input, avoid: listenPort === null ? [] : [listenPort] }),
      copySetup,
      onboardingTools: (workstreamId) => onboardingTools({ db, onboarding }, workstreamId),
      signInSetup: {
        check: (projectId, command) => pictures.checkDevLogin(projectId, command),
        prove: (projectId, devLoginCommand, sha, forRun) =>
          commandTests.run(projectId, {
            sha,
            devLoginCommand,
            holdFor: HoldFor.Work,
            forRun,
          }),
        headOf: (folder) => git.head(folder),
        save: async (projectId, devLoginCommand) => {
          await services.patchProject(projectId, { devLoginCommand });
        },
        tried: (projectId, attempt) => {
          noteSignInSetupTry({ state, inbox }, projectId, attempt);
        },
        unproven: (projectId, why) => {
          unprovenSignInCard({ state, inbox }, projectId, why);
        },
        proven: (projectId) => {
          clearUnprovenSignInCard({ state, inbox }, projectId);
        },
        cannot: (projectId, words) => {
          cannotSignInCard({ state, inbox }, projectId, words);
        },
      },
      ...(laneBrowsers === null
        ? {}
        : { laneBrowser: { browsers: laneBrowsers, sessionOf: (id) => live.get(id)?.browser } }),
      reporter: linearReporter,
      radar: radar.tools,
      reviewer: shape.reviewerRuns,
      secondOpinion: secondOpinionRuns,
      chatTools: createChatTools({
        secondOpinions,
        state,
        bus,
        inbox,
        live: chatLive,
        clock,
        builder: createBuilderTools(services),
        getTask: (id) => services.getTask(id),
        gitTools: {
          git,
          folderHold,
          live: chatLive,
          gh: delivery.gh,
          filesDir: (conversationId) => chatFolder(opts.dataDir, conversationId),
          repoOf: (projectId) => getProject(state.db, projectId).repoPath,
          placeOf: (chatId) => {
            const row = getChat(state.db, chatId);
            return { place: row.workPlace, worktree: row.worktreePath };
          },
          secretFilesOf: secretFilesIn,
          net: () => ({
            env: delivery.networkEnv(),
            timeoutMs: delivery.limits.networkTimeoutMs,
          }),
          takeHere: (chatId) => {
            chatWork.takeHereForGitTool(chatId);
          },
          forgetPullRequest: (chatId, branch) => {
            chatWork.forgetPullRequest(chatId, branch);
          },
        },
      }),
    }),
  });
  // What a restart found of each explore conversation is settled before the API serves it.
  // A move the daemon lost keeps its session's starts held until `finishMoves` has made its worktree.
  chatWork.holdMoving();
  await exploreEngine.recover();
  // After recovery, which cools a reporter conversation a crash cut off: its rows are due, and run.
  linearReporter.start();
  linearReconciler.start();
  // A run the daemon lost mid-session never files: it fails with a reason.
  radarRuns.recover();
  await secondOpinionRuns.recover();
  // After recovery, so a topic missed while the daemon was down runs once; each next time moves on from now.
  radarSchedule.start();
  doneFindings.start();
  // A takeover the daemon lost while it was opening left files for a chat that is not in the terminal.
  takeover.recover();
  await finishSeals({
    state,
    engine: exploreEngine,
    chat,
    tasks: { start: (taskId) => services.startTask(taskId) },
    logger: logger.child({ component: 'do-it' }),
  });
  const wss = new WebSocketServer({ noServer: true });
  keepSocketsAlive(wss, clock, logger.child({ component: 'events', listener: Listener.Main }));
  const server = serve({
    // The env is marked in place: the server reads back what the upgrade helper writes on this very object.
    fetch: (req, env) => app.fetch(req, Object.assign(env, { listener: Listener.Main })),
    hostname: '127.0.0.1',
    port: opts.port,
    serverOptions: IDLE_SOCKETS_STAY_OPEN,
    // ws declares `options.noServer?: boolean`, which WebSocketServerLike rejects under
    // exactOptionalPropertyTypes; the runtime shape is what @hono/node-server expects.
    websocket: { server: wss as WebSocketServerLike },
  });
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  // A server listening on a TCP port reports an AddressInfo.
  const port = (server.address() as AddressInfo).port;
  listenPort = port;
  listening.resolve(port);
  resumeReadyPasses(state.db, passCopies);
  // A move the restart interrupted finishes now that the server answers; its starts were held meanwhile.
  void chatWork.finishMoves();
  const url = `http://127.0.0.1:${String(port)}`;
  mcpUrl = `${url}/mcp`;
  bootSteps.reached('Opening the API');
  // The skill's way in from a sandbox that blocks the port; the API is reached without it, so a failure only logs.
  let skillMailbox: SkillMailbox | null = null;
  try {
    skillMailbox = openSkillMailbox({
      tmpRoot: tmpdir(),
      token: agentSkillToken,
      handle: async (req) => app.fetch(req, { listener: Listener.Main }),
      logger: logger.child({ component: 'skill-mailbox' }),
    });
  } catch (error) {
    logger.warn({ err: error }, 'skill mailbox could not be opened');
  }
  writeRuntimeFiles(
    opts.dataDir,
    {
      pid: process.pid,
      port,
      protocolVersion: PROTOCOL_VERSION,
      startedAt: startedAt.toISOString(),
      mailbox: skillMailbox?.dir ?? null,
    },
    token,
    agentSkillToken,
  );
  // Once the daemon listens, off the event loop, which a lane can fill with names; `stop()` ends it.
  const systemTempAbort = new AbortController();
  const systemTempSwept = (
    sandboxRoots === null
      ? Promise.resolve()
      : sweepSystemTempDirs(sandboxRoots.systemTemps, systemTempAbort.signal).then((report) => {
          logSweep(report, "10db's temp dirs");
        })
  ).catch((error: unknown) => {
    logger.warn({ err: error }, "could not sweep 10db's temp dirs from the system temp dirs");
  });

  // Every project's folders are listed once in the background, at launch and when one is added, so a chat's
  // start checks timestamps instead of reading each tree. One project at a time, to keep the disk free.
  const openReadsAbort = new AbortController();
  let openReadsWarmed = Promise.resolve();
  const warmProjects = (repoPaths: () => readonly string[]): void => {
    openReadsWarmed = openReadsWarmed
      .then(() =>
        openReadsAbort.signal.aborted
          ? undefined
          : warmOpenReads(repoPaths(), directoryListings, openReadsAbort.signal),
      )
      .catch((error: unknown) => {
        logger.warn({ err: error }, 'could not list the projects ahead of a chat');
      });
  };
  const warmsOpenReads = opts.monitors === true && laneSandbox !== null;
  if (warmsOpenReads) warmProjects(() => listProjects(state.db).map((project) => project.repoPath));
  const unsubscribeOpenReads = bus.subscribe((event) => {
    if (warmsOpenReads && event.type === EventType.ProjectCreated)
      warmProjects(() => [getProject(state.db, event.entityId as ProjectId).repoPath]);
  });

  // Aborted first in `shutdown()`, so no batch starts once a stop has begun; the next night resumes.
  const sessionEventsPruneAbort = new AbortController();
  const pruneSessionEvents = async (): Promise<void> => {
    const cutoff = new Date(clock.now().getTime() - SESSION_EVENTS_RETENTION_MS).toISOString();
    const startedAt = performance.now();
    let total = 0;
    try {
      for (;;) {
        if (sessionEventsPruneAbort.signal.aborted) break;
        const deleted = state.write((ctx) =>
          deleteSessionEventsEndedBefore(ctx, cutoff, SESSION_EVENTS_PRUNE_BATCH),
        );
        total += deleted;
        if (deleted < SESSION_EVENTS_PRUNE_BATCH) break;
        await new Promise((resolve) => setImmediate(resolve));
      }
    } catch (error: unknown) {
      logger.warn({ err: error, deleted: total }, 'could not prune old session events');
      return;
    }
    logger.info(
      {
        deleted: total,
        elapsedMs: Math.round(performance.now() - startedAt),
        stopped: sessionEventsPruneAbort.signal.aborted,
      },
      'pruned old session events',
    );
  };

  const nightly = scheduleNightlyBackup(
    clock,
    async () => {
      const local = await backupDatabase(db, backupsDir, 'nightly', clock.now());
      pruneBackups(backupsDir, 'nightly', DEFAULTS.nightlyBackupsKept);
      // Only once tonight's backup holds what it removes: a backup that failed threw above.
      retireUntouchedFiled({ state, logger });
      // After the local copy, so a Drive that is offline or full costs nothing but its own copy; it never throws.
      await offsite.run(local);
      await pruneSessionEvents();
    },
    DEFAULTS.nightlyBackupHour,
    (error) => {
      logger.error({ err: error }, 'nightly backup failed');
    },
  );
  // Each morning's report for the night just ended, saved beside the others, and the default review rounds
  // the same runs support.
  const morningReport = scheduleNightlyBackup(
    clock,
    async () => {
      await nightReport.saveMorningReport();
      applyReviewRoundsSizing(state);
    },
    NIGHT_ENDS_HOUR,
    (error) => {
      logger.error({ err: error }, 'the morning night report failed');
    },
  );
  // The bundled daemon, which was down at 08:00, writes the report it missed; a test daemon computes nothing at start.
  if (opts.monitors === true)
    void nightReport
      .catchUp()
      .then(() => {
        applyReviewRoundsSizing(state);
      })
      .catch((error: unknown) => {
        logger.error({ err: error }, 'the missed night report failed');
      });
  // How an install that was under way ended is reported before the scheduler can start anything.
  selfUpdate?.settle();
  selfUpdate?.closeInstalled().catch((error: unknown) => {
    logger.error({ err: error }, 'could not close the failed-update cards of an update that took');
  });
  judgeLog.start();
  // The weights are worked out at start-up too, so a daemon restarted more often than weekly still learns.
  bandTrial.run();
  bandTrial.start();
  createdScheduler.start();
  stallSweep.start();
  statusSweep.start();
  stoppedRuns.start();
  gateCrashSweep.start();
  agentOs.start();
  createdScheduler.requestTick();
  // A guard never started holds nothing. A test that gives its own reads wants it sampling.
  if (opts.monitors === true || opts.load !== undefined) loadGuard.start();
  memoryHold.start();
  if (opts.monitors === true) fileChangeService.start();
  prWatch.start();
  // Each pull-request project's base is read once, so its settings show how it lands pull requests.
  void landingProtections.refreshProjects();
  // After recovery: each workspace's watch first looks for the posts its sends left mid-flight, then reads replies.
  replyWatches.start();
  timerWatch.start();
  // Tasks made while the daemon was down are sized now; the judge is asked about the last day's only.
  sizing.sweep();
  shortTitles?.start();
  if (selfUpdate) {
    selfUpdate.start();
    selfUpdate.tick().catch((error: unknown) => {
      logger.error({ err: error }, 'the first self-update check failed');
    });
  }
  // After the main listener is up and recovery has run. It never throws, and a slow Tailscale CLI must not hold startup.
  void sharing.start();
  // Each live link's app is started again in the background; the start waits for none of them.
  void reviewRoad?.links.start().catch((error: unknown) => {
    logger.error({ err: error }, 'the review links could not be started');
  });
  reviewRoad?.mailbox.start();
  // A note left Pending by an earlier daemon is cropped again.
  reviewRoad?.crops.wake();
  logger.info({ port, dataDir: opts.dataDir }, 'daemon started');

  async function shutdown(): Promise<void> {
    sessionEventsPruneAbort.abort();
    openReadsAbort.abort();
    unsubscribeOpenReads();
    judgeLog.stop();
    bandTrial.stop();
    try {
      // First, so a shutdown killed part-way has already unshared.
      await sharing.stop();
      await decisionReplay.stop();
      // Before the road it connects: a sign-in to Cloudflare is given up while calls can still be made.
      await reviewRoad?.setup.stop();
      reviewRoad?.mailbox.stop();
      await reviewRoad?.links.stop();
      await reviewRoad?.crops.stop();
      // No shared app is started or looked at from here. The runtime ends the apps, once the door has closed.
      await sharedApps.stop().catch((error: unknown) => {
        logger.warn({ err: error }, 'the shared apps did not stop cleanly');
      });
      // `cloudflared` first, then the door: nothing reaches the Mac from outside while the rest stops.
      await reviewRoad?.tunnel.stop().catch((error: unknown) => {
        logger.warn({ err: error }, 'the review road did not stop cleanly');
      });
      // First: a check that is holding the scheduler back would otherwise start it again while the
      // rest of this shutdown runs. Its flags are set at the call; what it settles on is a stage
      // under way, killed with the gh it started, which is awaited beside the delivery jobs.
      const selfUpdateStopped = (selfUpdate?.stop() ?? Promise.resolve()).catch(
        (error: unknown) => {
          logger.warn({ err: error }, 'could not stop the self-update’s stage');
        },
      );
      createdScheduler.stop();
      unsubscribeFollowUps();
      startFollowUps = () => undefined;
      await lanePull?.stop();
      // A step that settles during the rest of the stop must not start a new paid run: sweeps end first.
      await evalSweeps.stopAll();
      stallSweep.stop();
      statusSweep.stop();
      await stoppedRuns?.stop();
      gateCrashSweep.stop();
      unsubscribeAgentOs();
      agentOs.stop();
      precedents.stop();
      // A move under way leaves its worktree and its row for the next start to finish.
      chatMovesAbort.abort();
      // A sign-in's agent is a child of ours: it is told to end now, in step with the lanes, and awaited
      // before the database closes, so a slow stop does not eat the window the lanes need.
      github.stop();
      const loginStopped = accountService.stop().catch((error: unknown) => {
        logger.warn({ err: error }, 'could not stop the sign-in');
      });
      // An account probe under way gives up on its agent, so the waits on `preparer.idle()` below stay short.
      preparer.stop();
      unsubscribeShip();
      unsubscribeCopyQueue();
      unsubscribeMergeWaits();
      unsubscribeLinearEvents();
      unsubscribeIssueMatches();
      unsubscribePassSettles();
      sizing.stop();
      shortTitles?.stop();
      unsubscribeSignOffWaits();
      unsubscribePassPickups();
      unsubscribeMergedPasses();
      unsubscribeKeptWork();
      unsubscribeLaneSweep();
      unsubscribePrWatch();
      landingProtections.stop();
      await prWatch.stop();
      await Promise.all([replyWatches.stop(), timerWatch.stop()]);
      retiredLandingsAbort.abort();
      pageLabelsAbort.abort();
      await Promise.all([retiredLandings, pageLabels]);
      systemTempAbort.abort();
      await systemTempSwept;
      backupsAbort.abort();
      await rootsKeptOutOfBackups;
      // A pass's gate and review on its pushed tip run outside the delivery jobs, as its turn checks do.
      // A capture in flight is dropped; its browser closes with it.
      clearInterval(pictureRetries);
      copyRecheck.cancel();
      await projectFiles.stop();
      baseRedFetches.abort();
      orphanSweeps.abort();
      landingSweep.stop();
      await pictures?.stop();
      await appStart?.stop();
      // The dev server 10db started ends with it; a builder's own is never 10db's to stop.
      await preview?.stop();
      // The copy runs and the app starts are aborted before each app stops, so a start cut short by
      // shutdown reads as stopped, not failed, and goes on after the restart (spec §10).
      passCopies.stopAll();
      // Every app it holds, not only a live pass's: an abandoned or closed pass's app is still running.
      await passApps.stopAll();
      projectApp.close();
      await worktreePreviews.stop();
      // Each live eval run ends `interrupted` and its stop command runs, before the store closes. The
      // sweeps ended at the top of the stop, so none starts a step once its run is interrupted.
      await evalLiveRuns.stopAll();
      picturePruning.stop();
      await pictureCamera.close();
      await laneBrowsers?.close();
      unsubscribeTurnChecks();
      await Promise.all([passPullRequests.stop(), turnChecks.stopAll()]);
      // A gate that waits must not start because shutdown freed the slot of the one it killed.
      gateSlots.close();
      // A command test ends its commands; what it had not torn down is the next start's.
      await commandTests.stop();
      // A run reading a repository stops with the daemon; Task 2's recover() starts it again.
      await onboarding.stop();
      copyAppRuntime.stopAll();
      // Aborts a shipping gate and any git or gh child; the batch stays SHIPPING for recovery.
      // Before the delivery jobs: a takeover's open or opener ends, so nothing waits on the terminal.
      await takeover.stop();
      await Promise.all([deliveryJobs.stop(), selfUpdateStopped]);
      benchmarks.stop();
      creditsWatch.stop();
      await creditsWatch.idle();
      openRouterSync?.stop();
      await openRouterSync?.idle();
      catalogue.stop();
      await listRefresh.stop();
      accountPauses.stop();
      outageBreaker.stop();
      await mcpSignIns.stopAll().catch((error: unknown) => {
        logger.warn({ err: error }, 'could not stop the mcp sign-ins');
      });
      await adapter.stop?.().catch((error: unknown) => {
        logger.warn({ err: error }, 'could not stop the adapter');
      });
      moveBack.stop();
      nightly.cancel();
      morningReport.cancel();
      unsubscribeLanes();
      unsubscribeFolderHold();
      folderHold.close();
      unsubscribeYields();
      unsubscribeDeadlockPairs();
      unsubscribeEndedPrerequisites();
      unsubscribeEndedSignInSetups();
      unsubscribePrerequisiteHolds();
      unsubscribeHazards();
      hazardAssessor.stop();
      unsubscribeCoverage();
      watchpointCoverage.stop();
      unsubscribeEvalAssessment();
      evalsAssessor.stop();
      watcher?.stop();
      keepAwake.stop();
      // A probe in flight writes to the database; the runner can ask for another while it stops.
      await preparer.idle();
      await shape.close();
      // Its rows stay as they are; a run the engine's close cuts is picked up again at the next start.
      linearReconciler.stop();
      await linearReporter.stop();
      radarSchedule.stop();
      doneFindings.stop();
      radarRuns.stop();
      secondOpinionRuns.close();
      await exploreEngine.close();
      await createdRunner.stopAll('shutdown');
      await landingSweep.idle();
      // After the runner: a lane or gate held for load ends on its own stop, and nothing samples again.
      loadGuard.stop();
      memoryHold.stop();
      fileChangeService.stop();
      updateDrain.stop();
      installHold.stop();
      // After every source that holds or releases a line: a pending timer must not write to the closed database.
      status.stop();
      // After the runner too: what its sessions could not stop stays for the next start.
      ledgerSweep?.stop();
      await preparer.idle();
      await loginStopped;
      // A tick asked for before the stop may still be reading the branches; it launches nothing now,
      // but it reads and writes the database until it ends.
      await createdScheduler.idle();
      unsubscribeSettled();
      stopPushSender();
      stopLagMonitor();
      stopWorkMeter();
      unsubscribeSkipped();
      unsubscribeSends();
      await Promise.all([...skippedRaises, ...changedSends]);
      state.write((ctx) => {
        setAppSetting(ctx, CLEAN_SHUTDOWN_KEY, { at: ctx.now });
      });
      // Neither wss.close() nor server.close() ends sockets that are already open, so a connected
      // UI client would keep stop() waiting forever.
      for (const client of wss.clients) client.terminate();
      wss.close();
      // Only the HTTP/1 server can drop keep-alive sockets; serve() returns it here.
      if ('closeAllConnections' in server) server.closeAllConnections();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
      await skillMailbox?.close();
      removeRuntimeFiles(opts.dataDir);
      claimedRoots?.release();
      db.$client.close();
      lock.release();
    } finally {
      await closeLog();
    }
  }
  // SIGINT then SIGTERM both call stop(); a second shutdown would write to the closed database.
  let stopping: Promise<void> | null = null;

  return {
    url,
    port,
    mcpUrl,
    token,
    state,
    runner: createdRunner,
    scheduler: createdScheduler,
    benchmarks,
    refreshModels,
    judge,
    stop() {
      stopping ??= shutdown();
      return stopping;
    },
  };
}
