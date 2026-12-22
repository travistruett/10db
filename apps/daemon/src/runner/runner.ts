import { fileUnheldAnswers, markOverridesTold, pendingOverrideNotes } from '../assumptions';
import { z } from 'zod';
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { projectScopedHazards } from '../copy-setup';
import {
  TrustSurface,
  BuilderOwns,
  phasesOf,
  CardDecider,
  DecisionRule,
  ClaimKind,
  JudgeDecision,
  JudgeOutcome,
  Approval,
  McpToolName,
  McpToolInputs,
  McpToolOutputs,
  AcceptanceVerdict,
  Delivery,
  EvidenceKind,
  type AcceptanceDetail,
  type AcceptanceRead,
  type EvalCoverageDetail,
  type WatchpointDetail,
  type WatchpointReview,
  effectiveWatchpoints,
  type EvidenceDto,
  AssumptionOutcome,
  HoldCause,
  SkippedActionId,
  ConflictError,
  currentStep,
  EventType,
  type EvalDefinitionChangedData,
  type SessionActivityData,
  findingBody,
  blockingFindings,
  atRoundLimit,
  reviewRound,
  FixFresh,
  FixBy,
  FIX_ATTEMPT_LIMIT,
  MAX_STEP_FINDINGS,
  MAX_STEP_SUMMARY,
  InboxKind,
  CARD_OPENS,
  RoutedBy,
  isModelTier,
  kindsOfTask,
  ModelMarkBasis,
  parseFindings,
  PermissionChoice,
  REVIEW_CARD_DETAIL,
  RECOMMENDATION_REASON_DETAIL,
  RETRY_NOTE_DETAIL,
  SKIPPED_CALLS_DETAIL,
  SkipKind,
  SkipSource,
  retryTargetAfterRejection,
  REVIEW_ROLES,
  sendsBack,
  StepRole,
  StepStatus,
  ToolAccess,
  Verdict,
  WorkstreamFailure,
  WorkstreamState as S,
  AccountKind,
  AccountProblem,
  builderSkillName,
  type AccountId,
  type AccountModelDto,
  type AccountRefusal,
  type EvidenceId,
  type HandoffId,
  type InboxAnswer,
  type InboxItemDto,
  type InboxItemId,
  type InboxTarget,
  type NextAction,
  type ProjectDto,
  type ProjectId,
  type ReviewCardDetail,
  type StepResult,
  type SessionId,
  type BatchDto,
  type TaskMessageId,
  type WorkstreamId,
  type WorkstreamStep,
  InvalidError,
  MIGRATIONS_RENUMBERED_NOTICE_KEY,
  MIGRATIONS_UNCARRIED_NOTICE_KEY,
  PASS_RETRY_TURN_CHOICE,
  PassState,
  PassTurnEnding,
  PassTurnId,
  JudgeKind,
  Provider,
  parseClaudeHarnessSettings,
  WatchpointLoudness,
  PrincipleKind,
  ReviewerVerdict,
  WatchpointReadVerdict,
  TakeOutStep,
  DEFAULT_CAPACITY_SETTINGS,
  type CopyId,
  type PassId,
  type TaskId,
  WorkspaceMode,
  type TaskDto,
  Urgency,
  HandoffArm,
  HandoffCause,
  BAND_MIN_WINDOW_TOKENS,
  CheckpointKind,
  learnsBand,
  type KeepAnswer,
  projectHarness,
  requireProjectHarness,
  signInHarnessOf,
} from '@10db/contracts';
import {
  approvedLines,
  buildTrustPolicy,
  precedentLines,
  devStackElsewhere,
  sessionDevAccess,
  CROSSES_LIMIT_QUESTION,
  PRE_EXISTING_READ_MAX,
  callKey,
  callSummary,
  shellCommand,
  createSkipRecorder,
  deniedNoticeText,
  FloorReason,
  floorNoticeText,
  floorReason,
  goAheadText,
  judgeForCall,
  offersAllowThis,
  projectLiveSystems,
  SKIP_RESUMES_MAX,
  skipMessage,
  startingJudge,
  stoppedBySkip,
  projectGrantLines,
  type PrecedentEvents,
} from '../trust';
import {
  activeClaims,
  claimHolder,
  FOLDER_CLAIM,
  insertJudgeCall,
  clearLease,
  dependencyWaits,
  endSession,
  getAccountRow,
  getBatch,
  getCopyName,
  getEvidence,
  BUILDER_HANDLE,
  getInboxItem,
  HELD_BLOCKED_REASON,
  HELD_ONE_WAY_DOOR_REASON,
  settleAssumption,
  getPersona,
  getJudgeConfig,
  getProject,
  getSessionByProviderId,
  listProjects,
  copySetupPassOf,
  isSetupTask,
  onboardingProjectOf,
  getTask,
  passCopyFacts,
  getPassChoice,
  getPassTurn,
  getTaskMessageRow,
  getWorkstream,
  getWorkstreamRow,
  handoffForSession,
  handoffsOfStep,
  insertDeviation,
  insertEvidence,
  approveSkips,
  assumptionOfCard,
  insertPassTurn,
  insertSession,
  setKeepReason,
  setSessionLimitShare,
  insertSource,
  ensureTaskConversation,
  insertSystemNotice,
  listTaskThread,
  offerAllowThis,
  deleteSignOffWait,
  lastTakeOut,
  listAccountModels,
  findModelProfileOfModel,
  hasModelProfiles,
  latestHandoffForStep,
  latestPassTurn,
  latestToolOp,
  latestWorkstreamOf,
  listPermissionRules,
  listPersonas,
  listSessions,
  parkedOnPrerequisiteSince,
  PREREQUISITE_PARK_REASON,
  stepStartedAt,
  listEvidence,
  newestEvidenceOfKind,
  readProjectWatchpoints,
  readYourWatchpoints,
  listKinds,
  listTaskFileRows,
  listUndeliveredTaskMessages,
  markSessionStarted,
  markTaskFilesInline,
  markTaskMessagePushedUnder,
  answeredCardsForTask,
  deniedPermissionsForWorkstream,
  openItemsForWorkstream,
  openPassTurn,
  passAreasOf,
  passPageAreas,
  patchWorkstream,
  setHandingOff,
  questionRoutesForTask,
  recordJudgeOutcome,
  recordProfileOutcome,
  releaseClaim,
  releaseClaims,
  setTaskStatus,
  StaleFenceError,
  type AccountRow,
  type DbReader,
  transitionWorkstream,
  updateSessionUsage,
  priceSessionAtListing,
  type SessionRow,
  type WorkstreamRow,
  type WriteContext,
  approvedCallKeys,
  approvedSkipsForTask,
  listSkipsForWorkstream,
  listToolOps,
  getTaskStartDirt,
  setAsideTaskPaths,
  isRuleAsking,
  recordRuleMark,
  RuleMark,
  recordTaskStartDirt,
  taskHasRunASession,
  listToolOpResults,
  listSessionToolOpResults,
  latestEventSeq,
  listWorkstreamCommitPaths,
  listPrecedents,
  listPrinciples,
  crossedLines,
  getSession,
  recordCrossing,
  usageOfOtherSessions,
  listTaskAttachments,
} from '@10db/db';
import {
  BACKGROUND_DONE_NUDGE,
  BACKGROUND_DONE_NUDGE_READ_ONLY,
  BAND_KEPT_BEFORE,
  bandFirmNudge,
  bandKeptAnswer,
  bandSoftNudge,
  briefedFromHandoff,
  buildContextPack,
  buildSessionPrompt,
  type AttachmentsBrief,
  changeUnderReviewBrief,
  compactionReinjection,
  contextPackedEvent,
  denialsForLane,
  HANDOFF_FIRM_NUDGE,
  HANDOFF_FIRM_NUDGE_ACCOUNT,
  HANDOFF_NUDGE,
  HANDOFF_NUDGE_ACCOUNT,
  HANDOFF_NUDGE_ACCOUNT_READ_ONLY,
  HANDOFF_NUDGE_READ_ONLY,
  LaneBrief,
  PackReason,
  recordPlanPacked,
  RESULT_NUDGE,
  reviserNotes,
  type TakenWhileQueued,
} from '../briefing';
import { mostSpecific } from '../knowledge';
import {
  isLaneLinearRead,
  isLoopRun,
  laneLinearPrefixes,
  loopLinkHolderOf,
  snapshotSection,
  type LinearSnapshot,
} from '../linear';
import { linksForSession, placeAttachments } from '../attachments';
import {
  handoffStands,
  nextUnaskedRun,
  NoProgressMove,
  noProgressMove,
  handoffLoopMessage,
  workLeftIn,
  type UnaskedRun,
} from './handoff-rule';
import {
  BandAction,
  bandLine,
  bandForReading,
  BandState,
  bandStep,
  restoredBand,
  type BandLines,
  type BandStep,
} from './band';
import { cancelWorkstreamIn, withdrawWaitCards } from './cancel-write';
import { isReorientAct, linesNewlyCrossed } from './handoff-measures';
import {
  ceilingLimit,
  createPlanMeter,
  isChecked,
  limitShare,
  reconcileRefusedPairs,
  unready,
  weightedTokens,
  type AccountLimits,
  type AccountPreparer,
  type AccountRuntime,
  type AutoCeiling,
  type LimitShareState,
  type ModelListWait,
  type StartGate,
} from '../accounts';
import { cacheReadPriceOf, clearModelMark, markModelUnusable } from '../catalogue';
import { pause, type Clock, type Timer } from '../clock';
import type { GateCrashWait, GateFilesWait, GateFixWait } from '../scheduler';
import {
  afterTurnHeldAgain,
  afterTurnPassed,
  allCheckouts,
  baseVerdictOf,
  batchCardFields,
  loneRunCardFields,
  checkoutOf,
  GateFailureClass,
  gatedBaseOf,
  hasLocalBase,
  holdOnBase,
  judgeGateFailure,
  recordBaseVerdict,
  syncBaseRedCards,
  diffOfRanges,
  filesOfCommits,
  filesOfRanges,
  laneLandingDetail,
  newestOwnCommit,
  ownWork,
  recordLanding,
  runCommits,
  sharesBatchWorktree,
  fileFlakyTests,
  flakeNote,
  gateNote,
  laneBranchFor,
  laneBranchOf,
  landLaneWork,
  MIGRATIONS_HAZARD,
  projectAtCheckout,
  rerunFlaky,
  failedTestsOf,
  passesUnderQuarantine,
  quarantinedFiles,
  otherTasksRuns,
  copyIdForBatch,
  CopyJournalMissingError,
  qaAppCommandFor,
  finalCheck,
  stepCheck,
  uncarriedSaid,
  heldLandingOf,
  markResolveCarded,
  resolveAttempt,
  BatchCardChoice,
  fileUnownedFix,
  firstWorryingLine,
  gateBlame,
  gateTailLines,
  INFRA_RERUN_MS,
  readGateFailures,
  readStepLog,
  waitForUnownedFix,
  withLoggedCrash,
  heldFiles,
  type BaseHeld,
  type BaseUpdate,
  type BaseUpdates,
  type BatchStarter,
  type DeliveryJobs,
  type FlakyTest,
  type GateBlame,
  type MigrationsBase,
} from '../delivery';
import { createLiveFrames, type LiveFrames, type StateStore } from '../events';
import { guardrailHits } from '../guardrails';
import { readCommitted, readComposeServices } from '../folders';
import {
  AccountLaunchError,
  KeychainError,
  sessionConfigDir,
  type AwsCredentialsExporter,
  type Launcher,
  type SessionLaunch,
  projectAgentOf,
  HARNESS_TRAITS,
  usesClaudeAiConnectors,
} from '../environment';
import { createPassGitSession, type Git } from '../git';
import { unassumedQuestionOf } from '../assumptions';
import { HELD_SKIPS_DETAIL, holdOnBranch, raiseHeldCard, requeueHeld } from './branch-hold';
import { claimedChanges as claimedChangesOf, yieldClaimsWhileWaiting } from './claim-yield';
import {
  anotherWritersRound,
  fileFingerprint,
  FREE_UNPROVEN_ROUNDS,
  readStartDirt,
  withoutStartDirt,
} from './start-dirt';
import {
  createSessionWrites,
  isFinishedCommit,
  splitByWriter,
  takesPath,
  type SessionWrites,
} from './session-writes';
import {
  answerUnattended,
  areaMatches,
  editPathOf,
  isEditTool,
  judgePreToolUse,
  stringField,
  type GuardVerdict,
  type ProtectedPath,
} from '../guard';
import {
  CardTier,
  decidedByBuilder,
  createHookJudge,
  createLimitNotes,
  createPermissionBroker,
  createReadRequest,
  raiseGateHostCards,
  createProjectMcpReader,
  blockedBySetup,
  failureCauseLine,
  couldNotFinishWords,
  failedTitle,
  flagFailedRun,
  flagMcpFailure,
  baseWords,
  uncommittedWords,
  gateWords,
  handoffWords,
  isMechanicalGateFailure,
  ParkedNeed,
  type ParkedRun,
  reviewWords,
  whyTryAgain,
  failedYours,
  type FailureWords,
  postNotice,
  OutOfMovesChoice,
  OutOfMovesKind,
  outOfMovesFields,
  fitTitle,
  withdrawFailedCard,
  type GateCrashes,
  type InboxService,
  type WaitObserver,
  BY_ANSWER,
  WHOLE_BODY,
} from '../inbox';
import type { Judge } from '../judge';
import type { Logger } from '../log';
import {
  KEEP_NOT_OFFERED,
  mintSessionToken,
  parkedClaims,
  queuedBehind,
  takenFrom,
  TOOL_PICTURES_CAPTION,
  type ToolImages,
} from '../mcp';
import {
  closeHoldsOf,
  foldHandEdits,
  keepTurnWork,
  passFolderOn,
  reopenSignedOffPage,
  type PassWorkDeps,
} from '../pass';
import {
  allowedToolsFor,
  laneAutoMode,
  laneRefusedTools,
  matchesAllowedTool,
  storableRule,
  trustSwitchesFor,
  warnInvalidTrust,
} from '../permissions';
import {
  inlineBuilderSkill,
  kindSkillsLeftOut,
  leftOutNote,
  loadedLine,
  planSessionSetup,
  projectHooksForSession,
  projectInstructionsLoaded,
  yourMcpForSession,
} from '../session-setup';
import { takeFoundHostsReading } from '../registries';
import { YIELD_HANDOFF_MS, YIELD_STOP_NOTE } from './give-way';
import { clearRestart, postRestartNotice, recordRestart, STALL_STOP_DEADLINE_MS } from '../stalls';
import {
  escalateStep,
  planAddedStep,
  planSteps,
  resolveStep,
  resolveSteps,
  rowProcess,
  withPassChoice,
  type PlanInput,
} from '../routing';
import {
  fileAccessJudge,
  laneWritableRoots,
  copyAppPort,
  SandboxProfileError,
  SandboxTempDirError,
  withAppEnv,
  withCopyId,
  type GateSandbox,
  type LaneSandbox,
  type LaneSession,
  SYSTEM_TEMP_ROOTS,
  programRunnable,
  recordStacks,
} from '../sandbox';
import {
  builderAppFor,
  type BuilderApp,
  type LaneBrowserSession,
  type RuntimeApp,
} from '../lane-browser';
import {
  handoffLines,
  SETUP_LANE_LINES,
  SessionEndReason,
  skippedServersNote,
  splitProjectMcp,
  streamEventLogFields,
  toolCallActivity,
  type LanePermissionMode,
  type AgentAdapter,
  type SessionEvent,
  type SessionHandle,
  type ToolTarget,
  type TurnResult,
  type YourSessionServer,
} from '../sessions';
import {
  actionEntering,
  advanceSteps,
  builderNotesOf,
  countSendBack,
  failStep,
  isOursToFinish,
  lastFailedGate,
  gateFixStep,
  handOverStoppedRun,
  isStopDue,
  markStopDue,
  MOST_TRIES,
  outstandingRetryContext,
  readStoppedRun,
  recordParked,
  tryOf,
  moveAfter,
  nextStepIndex,
  playbookInputs,
  replanSteps,
  routingInputs,
  sendBackSteps,
  sendBackTarget,
  type StepEntry,
} from '../team';
import { addedStepWhy, noteStepsAdded } from './steps-added';
import { gateFacts } from './gate-facts';
import { unownedFixBlocked } from './gate-fix-blocked';
import { GATE_FILES_POLL_MS, waitForForeignFiles } from './gate-foreign-hold';
import { foreignOwner, type GateHoldOf } from './gate-foreign-owner';
import { gateReadGitState } from './gate-git-state';
import {
  fileTestValueFollowUps,
  judgeNewTests,
  testValueBrief,
  type TestValueFlag,
} from '../test-value';
import {
  BlockedRun,
  gateLogDir,
  gateTimeoutFor,
  heldGateLogPath,
  nextGateRun,
  type GateRequest,
  type GateResult,
  type GateRunner,
  type GateSlotFacts,
  type Hold,
  type HoldReason,
} from '../verify';
import { startHoldFor, waitOutHold } from './hold-wait';
import type { AppRuntime } from '../app-runtime';
import { holdQaApp, qaAsksRuntime, type QaAppHold } from './qa-app-hold';
import type { LiveSessions } from './live-sessions';
import { checkedCommits, raiseBuilderCheck, waitsForCheck } from './builder-check';
import { checkCoverage, coverageNote, type CheckCoverage } from './check-coverage';
import { planGate, planOf, raisePlanApproval, waitsForPlanApproval } from './plan-approval';
import { outstandingFixEvidence } from './fix-evidence';
import { builtNothing } from './built-nothing';
import {
  fileFindingFollowUps,
  FindingSortAnswer,
  findingSortRequest,
  sortableBlockers,
  type FindingSort,
} from './finding-sort';
import { nothingBuiltCard, nothingBuiltReason } from './nothing-built';
import { StepFailureAnswer, stepFailureRequest, type StepFailureSubject } from './step-failure';
import {
  ACCEPTANCE_DIFF_CAP,
  AcceptanceMove,
  acceptanceBrief,
  acceptanceMove,
  acceptedCriteria,
  ownedScopeOf,
  checkAcceptance,
  needsAcceptanceRead,
  noteDeferredCriteria,
  productCalls,
  raiseProductCallCard,
  runLanded,
  unreadProvable,
} from '../acceptance';
import {
  coverageLinesOf,
  matchedSuites,
  readEvalManifest,
  snapshotsOf,
  type EvalsService,
} from '../evals';
import {
  agentNotesOf,
  askWatchpointQuestions,
  newestWatchpointRow,
  announceWatchpointReading,
  loopReviewReason,
  quietForLoop,
  classifyHits,
  raiseWarnedLookCard,
  warningsIn,
  warningsOnHits,
  withWarningFindings,
  watchpointReviewReason,
  watchpointBuildBrief,
  WATCHPOINT_HIT_SOURCES,
  evalDefinitionSource,
  MAX_REVIEWER_PRINCIPLES,
  projectReadActs,
  readWatchpointHits,
  reviewBasis,
  reviewWatchpointHits,
  watchpointHitsAfter,
  watchpointPrinciples,
  touchedPrincipleWatchpoints,
  watchpointReviewBrief,
  watchpointsForAreas,
  type ReviewerAsk,
  type WatchpointChangeReader,
} from '../watchpoints';
import { FORCED_REVIEW_DIFF_BYTES, forcedReview } from './forced-review';
import { qaForcedBy, type QaRouting } from './forced-qa';
import {
  createLaneMessages,
  outgoingMessage,
  untakenMessages,
  type LaneMessages,
} from './lane-messages';
import { PASS_TURN_DETAIL } from './pass-check';
import {
  endTurnSteps,
  finishEndedTurn,
  passOfWorkstream,
  queueUntaken,
  startTurn,
} from './pass-turn';
import { filesTouched, turnFilesSoFar } from './turn-files';
import {
  keepingFeedback,
  keepingVerify,
  nextActionAfterCrash,
  nextActionOnAnotherAccount,
  resumedSessionOf,
  withUndelivered,
} from './next-action';
import { endedExit, neverStarted, START_WAITS_BEFORE_ASK, startWait } from './start-wait';
import { readBackThread, type ReadBack } from './read-back';
import {
  isUnshownFile,
  pageAreaRoutes,
  pictureCoverage,
  taskInPicturedCopy,
  type LaneCopySite,
} from '../pictures';
import { checkTaskAnchors, pinApprovedMockupImages, withPlacedPaths } from '../plan-record';
import {
  buildThreadDigest,
  createItemRecorder,
  createLiveRegistry,
  FRESH_SESSION_NOTICE,
  taskFilesDir,
  heldInlineBytes,
  pictureLimitsFor,
  type ItemRecorder,
  type LiveRegistry,
} from '../conversation';
import { loadableSkills, stepSkills } from './step-skills';
import { meteredItems, WorkKind } from '../slow-work';

/**
 * The session events whose handling awaits, so its time on the thread cannot be told from its wait and
 * the slow-work log leaves it out.
 */
const EVENTS_THAT_AWAIT: ReadonlySet<string> = new Set(['started', 'turn_complete']);

/** A hook call's input, as the agent sent it: read as a record where a skip keys it. */
const ToolInputRecord = z.record(z.string(), z.unknown());

/**
 * Why a lane is stopped; `closed` is the runner closing a pass task's session itself, and `stalled` the
 * stall restart stopping a silent run, whose own ending writes no state.
 */
export type StopReason = 'cancelled' | 'paused' | 'shutdown' | 'closed' | 'stalled';

/** How a stall's restart ended: see `Runner.restartStalled`. */
export type StallRestartResult = 'restarted' | 'stop_hung' | 'not_active';

/** How a re-read of a landed run's acceptance ended: see `Runner.rereadAcceptance`. */
export type RereadOutcome = 'read' | 'not_ready' | 'unreachable' | 'not_needed';

/** A stop whose lane ends without writing workstream state: the one that stopped it, or recovery, does. */
function leavesStateAlone(reason: StopReason | null): boolean {
  return reason === 'shutdown' || reason === 'stalled';
}

export interface RunnerLimits {
  readonly maxRecoveryAttempts: number;
  readonly maxFixAttempts: number;
  readonly gateTimeoutMs: number;
  /**
   * How long a session that ended its turn may leave a command running in the background before the
   * step fails naming the command (a hung test would otherwise hold the lane for ever).
   */
  readonly backgroundMs: number;
  /** Gates running at once across the whole daemon. */
  readonly gateSlots: number;
  /**
   * How long a pass task's session waits after a turn ends with nothing more from the agent before
   * it closes and frees its lane; the next message resumes it (Workbench spec §6.3, W14).
   */
  readonly warmIdleMs: number;
}

export const DEFAULT_RUNNER_LIMITS: RunnerLimits = {
  maxRecoveryAttempts: 3,
  maxFixAttempts: FIX_ATTEMPT_LIMIT,
  gateTimeoutMs: 30 * 60_000,
  backgroundMs: 15 * 60_000,
  // A ceiling, not a count: a second gate starts only when admission says it fits (`verify/gate-admission.ts`).
  gateSlots: DEFAULT_CAPACITY_SETTINGS.gateSlots,
  warmIdleMs: 10 * 60_000,
};

/** The model a logged auto mode denial names: Claude Code's own classifier, not one 10db asks. */
const AUTO_MODE_JUDGE_MODEL = 'claude-code-auto-mode';

export interface RunnerOptions {
  /** The daemon's resolved git and gh, which run a pass's commit, push or merge the builder allowed. */
  readonly gitTools: { readonly git: string; readonly gh: string | null };
  /** Paths no session tool or command may touch. */
  readonly protectedPaths: readonly ProtectedPath[];
  readonly state: StateStore;
  readonly adapter: AgentAdapter;
  readonly inbox: InboxService;
  /** Told when a step finds no model profile for its account, so the scheduler leaves that account's work alone. */
  readonly modelWait?: Pick<ModelListWait, 'hold'>;
  readonly git: Git;
  /** Carries a held run into a new batch when its own cannot take it back (`requeueHeld`). */
  readonly starter?: Pick<BatchStarter, 'refuseStart' | 'startTask'>;
  /** The daemon's delivery jobs, which a pass task's kept work is written beside. */
  readonly jobs: DeliveryJobs;
  readonly gate: GateRunner;
  /** Told when a run's gate keeps crashing the same way, so the project's gate-crash card counts it. */
  readonly crashes?: GateCrashes;
  /**
   * Told while a verifying run's gate waits for a gate slot or its batch's gate turn, and when that
   * wait is over: the run shows the wait, and the stall sweep does not count it as idle.
   */
  readonly gateWaits?: {
    gateSlot(id: WorkstreamId, ahead: number): void;
    gateTurn(id: WorkstreamId): void;
    gateFiles(id: WorkstreamId, input: GateFilesWait): void;
    gateFix(id: WorkstreamId, input: GateFixWait): void;
    gateCrash(id: WorkstreamId, input: GateCrashWait): void;
    gateUncommitted(id: WorkstreamId, paths: readonly string[]): void;
    endGate(id: WorkstreamId): void;
  };
  /** Brings a batch's base as origin has it now into its branch before each of its gates. */
  readonly baseUpdates: BaseUpdates;
  /**
   * A task's first launch waits here for its before picture (Workbench spec §10), for at most the
   * pictures' own bound; absent, a launch waits for none.
   */
  readonly awaitBeforePicture?: (task: TaskDto, signal: AbortSignal) => Promise<void>;
  /**
   * Starts the task of a test file that flaked again, as the Board's Start does; absent, it waits on
   * the Board.
   */
  readonly startFlakyFix?: (taskId: TaskId) => void;
  /**
   * Brings a task's base into its branch before a run that holds the migrations hazard from its
   * start; absent, it isn't.
   */
  readonly migrationsBase?: MigrationsBase;
  /**
   * Puts the run's task's saved work back in the checkout it runs in, once the run holds its lane and
   * claims and before its first session; a run with nothing saved writes nothing. A wait that
   * `signal` aborts leaves the work saved.
   */
  readonly putBackSaved: (id: WorkstreamId, signal: AbortSignal) => Promise<void>;
  /** Reads the project's eval results, to say what a covered suite last showed before a task; absent, the line says none. */
  readonly evals?: Pick<EvalsService, 'standing'>;
  readonly clock: Clock;
  /** 10db's judge: asked whether it is ready as each session starts, and for each call it judges. */
  readonly judge: Judge;
  /**
   * Starts a fresh reviewer on a project's own account for a hit of a watchpoint set to Review; absent, no reviewer
   * can answer and such a hit is asked of the builder as an Ask hit is.
   */
  readonly watchpointReviewer?: ReviewerAsk;
  /** Where a session reports standing approvals: a pause, changed text, a doubt skip; absent, none is raised. */
  readonly precedents?: PrecedentEvents;
  readonly logger: Logger;
  /** Gives a repo MCP server that names an AWS profile that profile's short-lived credentials. */
  readonly exportAwsCredentials: AwsCredentialsExporter;
  readonly dataDir: string;
  readonly live: LiveSessions;
  /** Where a task conversation's live frames go, on the event socket; absent, nobody hears them. */
  readonly frames?: LiveFrames;
  /** Serves what a task conversation's session streams now to `GET /conversations/:id/live`. */
  readonly laneLive?: LiveRegistry;
  readonly limits: RunnerLimits;
  mcpUrl(): string;
  /** A craft skill's text, for a session that has no plugin to load it from; null when there is none. */
  skillBody(name: string): string | null;
  /** Builds each session's launch, and the env the gate runs in. */
  readonly launcher: Pick<Launcher, 'projectEnv' | 'session' | 'probe' | 'read'>;
  /** Usage limits, refusals and the monthly cap, per account. */
  readonly accounts: Pick<
    AccountRuntime,
    'blocked' | 'rateLimited' | 'refused' | 'sessionEnded' | 'startFailed' | 'startedClean'
  > &
    Pick<AccountPreparer, 'prepare'> &
    Pick<AccountLimits, 'usageReported'>;
  /** One start at a time on a subscription account. */
  readonly startGate: StartGate;
  /**
   * The daily ceiling of 10db's own work. A checked run that reaches it between two sessions goes back
   * to the queue, where the scheduler holds it. Absent, nothing is held.
   */
  readonly ceiling?: Pick<AutoCeiling, 'reached'>;
  /** Asks the scheduler to look again: a lane or its claims came free, or the runner queued a run. */
  onLaneFreed(): void;
  /** Runs after every session ends (the watcher's step-end diff). Errors are logged, never thrown. */
  readonly afterSession?: (workstreamId: WorkstreamId) => Promise<void>;
  /** The OS start time of a pid, stored beside it so recovery can tell a reused PID apart. */
  identifyProcess?(pid: number): Promise<string | null>;
  /**
   * Reads a task's linked Linear issue for a lane's brief (see `LinearReporter.snapshot`): null for a task with
   * no link. Absent, a linked lane is told nothing of its issue.
   */
  readonly linearSnapshot?: (taskId: TaskId) => Promise<LinearSnapshot | null>;
  /** How each lane's brief and its re-injection after a compaction carry the Plan and knowledge; absent is full. */
  readonly laneBrief?: LaneBrief;
  /** Runs every lane session under the lane sandbox; null (fake sessions and tests) runs none. */
  readonly laneSandbox: LaneSandbox | null;
  /**
   * The gate's sandbox, where a pass's commit or merge the builder allowed runs so its hooks are
   * contained; absent or null, 10db runs no such commit or merge.
   */
  readonly gateSandbox?: GateSandbox | null;
  /**
   * Where a ChatGPT lane's temp dir is made (`codexLaneTempRoot` of the home, as the daemon made it
   * private), apart from Claude lanes' and outside `/private/tmp`, which Codex opens to every lane.
   */
  readonly codexLaneTempRoot: string;
  /** Where the daemon makes lane copies: no prompt repeats a denied read of it outside the lane's copy. */
  readonly worktreeRoot: string;
  /** The builder's home, whose instructions, skills and plugins come along into each session (Settings › Trust). */
  readonly builderHome: string;
  /** The roots lanes write outside their checkouts (their temp roots): no setup comes along from them. */
  readonly laneWritableRoots: readonly string[];
  /**
   * While this holds (the Mac is overloaded, or an update drains the factory) no session or task gate
   * starts: each waits here, before anything is built or launched and before a gate takes its batch's
   * turn or a slot, and a stop or cancel ends the wait. Nothing that runs is stopped.
   */
  readonly hold?: Hold;
  /**
   * The part of `hold` that holds a pass's pages and its copy's setup, which the builder watches: only the
   * update drain. Absent, they wait at `hold` like any lane.
   */
  readonly drainHold?: Hold;
  /**
   * Told which hold a lane waits at, and since when, while `hold` makes its next session or gate wait,
   * and when that wait is over: the run shows it, and the stall sweep does not count it as idle.
   */
  readonly holdWaits?: {
    held(id: WorkstreamId, hold: HoldReason): void;
    endHeld(id: WorkstreamId): void;
    /** The lane's first session waits for its before picture; `endPictureBefore` says it no longer does. */
    pictureBefore?(id: WorkstreamId): void;
    endPictureBefore?(id: WorkstreamId): void;
  };
  /**
   * Told each lane session's temp dir while it runs and when it is gone, so the load guard can name
   * the lane a busy process left in it belongs to.
   */
  readonly laneTempDirs?: {
    set(id: WorkstreamId, dir: string): void;
    delete(id: WorkstreamId): void;
  };
  /**
   * Closes the session's lane browser and its proxy. Run as the session ends, before its processes
   * are stopped; absent where lanes get no browser.
   */
  readonly endLaneBrowser?: (sessionId: SessionId) => Promise<void>;
  /**
   * The runtime that runs the app of a QA step's copy, read when the step starts; null while the daemon is
   * still starting, and absent where lanes get no browser.
   */
  readonly appRuntime?: () => AppRuntime | null;
}

/** Why 10db's own try stopped before its review (`stopUnanswered`). */
const UNANSWERED_REASON =
  'The last try changed no code, so there was nothing new to review and the last rejection stands';

/** What has to happen after the write that changed a workstream has committed. */
export type AfterCommit = () => void;

export interface Runner {
  launch(id: WorkstreamId, fence: number): void;
  stop(id: WorkstreamId, reason: StopReason): Promise<void>;
  cancel(id: WorkstreamId): Promise<void>;
  stopAccount(accountId: AccountId, reason: StopReason): Promise<void>;
  stopAll(reason: StopReason): Promise<void>;
  /**
   * Ends the wait of each of the project's runs whose gate is held off for a crash, so its gate runs again
   * now; answers how many it ended. A run being cancelled or stopped is not released: the stop wins.
   */
  releaseHeldGates(projectId: ProjectId): number;
  /** What the run's held gate waits on: null while its gate is not held. */
  readonly gateHoldOf: GateHoldOf;
  /**
   * The runs that held gates wait on: the owners that must settle files, and the queued run of a fix
   * task. The scheduler starts a queued one over the lane caps, since the held runs fill lanes until it
   * has run.
   */
  gateAwaited(): ReadonlySet<WorkstreamId>;
  /**
   * Whether this is one of `gateAwaited` while a gate-held run keeps Your Folder: waiting its turn there
   * would hold both for ever, so it works beside the held run without the folder claim.
   */
  joinsHeldFolder(id: WorkstreamId): boolean;
  isRunning(id: WorkstreamId): boolean;
  /**
   * Stops a stalled run's session and gate and queues it again from its latest handoff, claims kept and
   * one recovery attempt charged, with its record and notice in the same write. One call per run at a
   * time: a call while one is in flight answers that one's promise and stops nothing. `stop_hung`: the
   * stop outlasted `deadlineMs` (two minutes by default) and nothing was written; `not_active`: the run
   * is no longer starting, running or verifying, so nothing was written. `note` reaches the next brief.
   */
  restartStalled(
    id: WorkstreamId,
    opts?: { note?: string; deadlineMs?: number },
  ): Promise<StallRestartResult>;
  /** Whether a `restartStalled` call for the run has not returned. */
  isRestarting(id: WorkstreamId): boolean;
  /**
   * Records that 10db could not finish a stopped run, and raises the card its failing write held back.
   * A card that needs nothing for now is not in Open. A run 10db has already decided about, or
   * someone else took on, is left as it is.
   */
  parkStoppedRun(id: WorkstreamId, parked: ParkedRun): void;
  /**
   * Reads the acceptance of a loop run that landed with no usable read, from its own commits (the base to the
   * newest commit its evidence names, never the lane branch, which may be gone). `read`: a new Acceptance row was
   * recorded; `not_ready`: the judge is off, has no account, the read was cut short or left a provable criterion unread (nothing is recorded); `unreachable`: the
   * commits can't be found in the checkout; `not_needed`: the run is not a landed loop run, or its read is
   * usable. Never throws, and never changes the run's state.
   */
  rereadAcceptance(id: WorkstreamId, signal: AbortSignal): Promise<RereadOutcome>;
  /**
   * Whether the lane waits for the start hold (an overloaded Mac, the update drain) before its next
   * session or its gate: it keeps its claims and frees none until the hold clears.
   */
  isParked(id: WorkstreamId): boolean;
  /**
   * Asks the project's lanes whose session runs on the account to hand off; a lane already asked isn't
   * asked again. A lane between sessions, or waiting for its start slot, needs no nudge: its next
   * session runs where the project is now.
   */
  handOff(projectId: ProjectId, accountId: AccountId, reason: string): void;
  idle(): Promise<void>;
  deliverParkedAnswer(target: InboxTarget, item: InboxItemDto): void;
  /**
   * Parks every live session with a wait on the card, including the sessions whose identical asks
   * folded into it: a question routed to someone else is answered through its card, and the person's
   * words never reach a running `ask_human` call. A session with no wait on it is left alone.
   */
  parkFor(inboxId: InboxItemId): void;
  /**
   * The builder approved the work a gate-less task finished: it is done, with no session and no review
   * card. Runs inside the write that closes the card, and throws `ConflictError` for a workstream that
   * is not waiting for its check. The result runs once that write has committed.
   */
  approveCheck(ctx: WriteContext, id: WorkstreamId): AfterCommit;
  /**
   * The builder answered a held run's card: Run These Now approves the skipped calls its card lists and
   * queues it again to go on; a note sends it back to fix with the note as evidence, counted against the
   * fix attempts. Runs inside the answer's write (`requeueHeld`: in place or carried into a new batch,
   * refused with the start's refusal), and throws `ConflictError` for a run that is not held on a
   * `held` card. The result runs once that write has committed.
   */
  releaseHeld(
    ctx: WriteContext,
    id: WorkstreamId,
    how: { readonly kind: 'approved' } | { readonly kind: 'note'; readonly note: string },
  ): AfterCommit;
  /**
   * The builder sent the work back with a note: the step that did the work restarts to fix it, counted
   * against the fix attempts like a failed gate, and the workstream fails past them. Runs inside the
   * write that closes the card, and throws `ConflictError` for a workstream that is not waiting for its
   * check. The result runs once that write has committed.
   */
  sendBack(ctx: WriteContext, id: WorkstreamId, note: string): AfterCommit;
  /**
   * The builder approved the plan: Build starts, as it does after a plan the builder is not asked
   * about. Runs inside the write that closes the card, and throws `ConflictError` for a workstream that
   * is not waiting for its plan's approval. The result runs once that write has committed.
   */
  approvePlan(ctx: WriteContext, id: WorkstreamId): AfterCommit;
  /**
   * The builder sent the plan back with a note: the Plan step runs again with it, and Plan Review after
   * it when the row has one. Counted against the fix attempts like the check card's send-back, and the
   * workstream fails past them. Runs inside the write that closes the card, and throws `ConflictError`
   * for a workstream that is not waiting for its plan's approval. The result runs once that write has
   * committed.
   */
  sendBackPlan(ctx: WriteContext, id: WorkstreamId, note: string): AfterCommit;
  /**
   * Hands the builder's message to a page of a pass (Workbench spec §6.3). A live session gets it at
   * once, after the builder's hand edits are kept and named ahead of it, starting a turn unless one
   * is open; with no session the page is queued to start one with it. The message's row is written.
   */
  deliverMessage(
    taskId: TaskId,
    messageId: TaskMessageId,
    opts: { readonly redo: boolean },
  ): Promise<void>;
  /**
   * The builder chose Retry Turn on a pass task's failed turn: a new turn starts from the failed
   * one's message, in a fresh session. A flag that is not the page's failed turn is left alone.
   */
  retryTurn(item: InboxItemDto, answer: InboxAnswer): void;
  /**
   * Closes a pass task's warm session, freeing its lane, if the page is still Ready and no message
   * waits for a turn: decided in one write, so a message that arrives first keeps it open.
   */
  closeWarm(id: WorkstreamId): Promise<void>;
  /**
   * Ends a pass lane's session, if any (Workbench spec §5.4, §6.3): a working turn is stopped as a
   * stop does and closes as `stopped`, its work kept, with no Ready item and no notification; the
   * page goes back to the queue resuming that session, and runs nothing until the builder writes.
   * Resolves at once with no session.
   */
  stopPassLane(id: WorkstreamId): Promise<void>;
}

/** What the pass module is given to end a pass lane's session. */
export type StopPassLane = Runner['stopPassLane'];

type Outcome =
  | { readonly kind: 'handoff'; readonly handoffId: HandoffId }
  | {
      /** The project moved while the lane waited for its start slot. */
      readonly kind: 'moved';
    }
  | {
      readonly kind: 'step_done';
      readonly withoutHandoff: boolean;
      /** Set when a run of handoffs nobody asked for ended the step: how many it held. */
      readonly unaskedRun: number | null;
      /** How the session ended, in a plain clause: what a step that records no result is failed with. */
      readonly ending: string;
      /** What the session wrote as its last message in its longest turn; '' when it wrote nothing. */
      readonly wrote: string;
      /** The session that ended: an implement step keeps what it wrote as the step's report. */
      readonly sessionId: SessionId;
    }
  | {
      readonly kind: 'parked';
      readonly inboxId: InboxItemId;
      readonly providerSessionId: string | null;
    }
  | {
      /** The step reported it can't go on without the builder (a skipped call, a one-way-door question). */
      readonly kind: 'blocked';
      readonly reason: string;
      readonly providerSessionId: string | null;
    }
  | {
      readonly kind: 'paused';
      readonly until: Date | null;
      readonly providerSessionId: string | null;
    }
  | {
      /** The account can take no session now: it is paused or at its monthly cap. */
      readonly kind: 'held';
      readonly until: Date | null;
      /** Set when the account refused the session: it is paused with this reason. */
      readonly refusal: AccountRefusal | null;
      readonly providerSessionId: string | null;
    }
  | {
      /** The account can't start a session yet (no confirmed identity, no secret): it is prepared, not refused. */
      readonly kind: 'unready';
      readonly refusal: AccountRefusal;
      readonly providerSessionId: null;
    }
  | {
      /**
       * No model profile of the account's provider exists yet, before the first read of the catalogue. That is not
       * the account's fault: the step goes back to the queue and is tried again on a later tick.
       */
      readonly kind: 'awaiting_profiles';
      readonly providerSessionId: null;
    }
  | {
      readonly kind: 'crashed';
      readonly message: string;
      readonly providerSessionId: string | null;
      /** The adapter sent no prompt and the cause may pass: the run waits and tries again (`startWait`). */
      readonly beforeFirstTurn?: true;
      /** The adapter sent no prompt before the session ended, whatever the cause. */
      readonly noPrompt?: true;
    }
  | {
      /** A billing check refused the session; a retry would be refused the same way. */
      readonly kind: 'refused';
      readonly message: string;
      readonly providerSessionId: string | null;
      /** As `crashed`: a start that failed transiently, which `refused` carries when the adapter ended it so. */
      readonly beforeFirstTurn?: true;
      readonly noPrompt?: true;
      /** What the run fails as; a refusal that names none is a session that failed. */
      readonly failure?: WorkstreamFailure;
    }
  | {
      /** The account cannot run the model the session launched on; the lane starts over on another. */
      readonly kind: 'model_refused';
      readonly model: string;
      readonly message: string;
      /** What the refusal rests on: Claude Code's own `model_not_found`, or an error's wording alone. */
      readonly basis: ModelMarkBasis;
    }
  | {
      /** The session ended its turn with a command running in the background that never finished. */
      readonly kind: 'background_hung';
      readonly message: string;
      readonly providerSessionId: string | null;
    }
  | {
      readonly kind: 'stopped';
      readonly reason: StopReason;
      readonly providerSessionId: string | null;
    }
  | {
      /** A pass task's session ended between its turns: the page waits for the builder as it was. */
      readonly kind: 'closed';
      readonly providerSessionId: string | null;
    };

type Terminal = Exclude<
  Outcome,
  { kind: 'handoff' } | { kind: 'moved' } | { kind: 'step_done' } | { kind: 'model_refused' }
>;

const PERMISSION_ANSWER_TEXT: Readonly<Record<string, string>> = {
  [PermissionChoice.AllowOnce]:
    'allowed once. Retry the call now; 10db lets this exact call through once.',
  [PermissionChoice.AllowWorkstream]: 'allowed for the rest of this workstream. Retry the call.',
  [PermissionChoice.AllowProject]: 'always allowed in this project. Retry the call.',
  [PermissionChoice.AllowChat]: 'allowed in this turn. Retry the call.',
  [PermissionChoice.AllowMcpServer]:
    'allowed, with every tool the server listed, in this project. Retry the call.',
  [PermissionChoice.Deny]:
    'denied. The denial covers any equivalent: do not retry it, or a variant of it in another form; work without it, or ask with ask_human.',
};

/** An allow choice with no stored rule behind it (a one-time allow, or a call with no safe rule to store) lets the first identical call through. */
/** The implement step's report only when this attempt wrote it: an older attempt's claims are not about this diff. */
function thisAttemptsReport(step: WorkstreamStep | undefined): string | null {
  if (step?.report === undefined || step.startedAt === null) return null;
  return step.report.at >= step.startedAt ? step.report.summary : null;
}

/**
 * What the acceptance check read of the criteria the task still names. A criterion the builder accepted while the
 * calls ran counts as met.
 */
function readCriteria(
  tx: DbReader,
  id: WorkstreamId,
  task: { readonly acceptanceCriteria: readonly string[] },
  read: AcceptanceRead,
): AcceptanceRead['criteria'] {
  const named = new Set(task.acceptanceCriteria);
  const accepted = acceptedCriteria(tx, id);
  return read.criteria
    .filter((c) => named.has(c.criterion))
    .map((c) =>
      accepted.has(c.criterion)
        ? { ...c, verdict: AcceptanceVerdict.Met, note: 'accepted on its card' }
        : c,
    );
}

/** The one line an acceptance evidence row carries: how many criteria are not met, unclear or unread. */
function acceptanceSummary(criteria: AcceptanceRead['criteria']): string {
  const count = (v: AcceptanceVerdict): number => criteria.filter((c) => c.verdict === v).length;
  const counted = [
    `${String(count(AcceptanceVerdict.NotMet))} of ${String(criteria.length)} criteria not met`,
    ...(count(AcceptanceVerdict.Unclear) > 0
      ? [`${String(count(AcceptanceVerdict.Unclear))} unclear`]
      : []),
    ...(count(AcceptanceVerdict.Unread) > 0
      ? [`${String(count(AcceptanceVerdict.Unread))} unread`]
      : []),
  ];
  return `Acceptance: ${counted.join(', ')}`;
}

/**
 * Whether a question card, read afresh, goes to someone other than the builder. A card still waiting
 * for triage is the builder's until it is routed.
 */
function routedAwayFromBuilder(db: DbReader, item: InboxItemDto): boolean {
  let card = item;
  try {
    card = getInboxItem(db, item.id);
  } catch {
    // A card gone from the store is judged by the copy the ask returned.
  }
  return (
    card.kind === InboxKind.Question &&
    card.routedBy !== RoutedBy.TriagePending &&
    card.assignees.some((handle) => handle !== BUILDER_HANDLE)
  );
}

function needsOneTimeAllowance(choice: string, toolName: string, summary: string): boolean {
  if (choice === PermissionChoice.AllowOnce) return true;
  const stored =
    choice === PermissionChoice.AllowWorkstream || choice === PermissionChoice.AllowProject;
  return stored && storableRule(toolName, summary) === undefined;
}

/** A permission card answered while the workstream was parked, as prompt text plus any one-time allowance. */
function permissionAnswer(item: InboxItemDto): {
  prompt: { question: string; answer: string; note: string | null };
  allowOnce: { toolName: string; summary: string; cardId: InboxItemId } | null;
} | null {
  const toolName = item.detail?.['toolName'];
  const summary = item.detail?.['summary'];
  if (!item.answer || typeof toolName !== 'string' || typeof summary !== 'string') return null;
  return {
    prompt: {
      question: `${item.title} ${summary}`,
      answer: PERMISSION_ANSWER_TEXT[item.answer.choice] ?? item.answer.choice,
      note: item.answer.note ?? null,
    },
    allowOnce: needsOneTimeAllowance(item.answer.choice, toolName, summary)
      ? { toolName, summary, cardId: item.id }
      : null,
  };
}

/**
 * Starts watching what a lane session's commands start. A start time `ps` could not read is left to
 * the watch, which reads the process itself; while nothing watches the session it is logged, so
 * what its commands leave running is never stopped unexplained.
 */
function watchLaneProcesses(
  laneSession: LaneSession,
  pid: number | null,
  startedAt: string | null,
  log: Logger,
): void {
  if (pid === null) {
    log.warn({}, 'the lane session reported no process, so what its commands start is not watched');
    return;
  }
  void laneSession.trackProcesses({ pid, startedAt }).then((watched) => {
    if (!watched) {
      log.warn(
        { pid },
        'the lane session’s process could not be read, so what its commands start is watched only once a later reading finds it',
      );
    }
  });
}

/** Stops what a lane session's commands left running; a failure is logged, never thrown, so the session still ends. */
async function stopLaneProcesses(
  laneSession: LaneSession | null,
  workstreamId: WorkstreamId,
  logger: Logger,
): Promise<void> {
  if (laneSession === null) return;
  try {
    await laneSession.endProcesses();
  } catch (error) {
    logger.warn(
      { workstreamId, err: error instanceof Error ? error.message : String(error) },
      'the processes a lane session started could not be stopped',
    );
  }
}

/** The path as the kernel sees it; one that won't resolve is kept as written. */
function realPathOr(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** Closes the session's lane browser; a failure is logged, never thrown, so the session still ends. */
async function endLaneBrowser(
  end: ((sessionId: SessionId) => Promise<void>) | undefined,
  sessionId: SessionId,
  logger: Logger,
): Promise<void> {
  if (end === undefined) return;
  try {
    await end(sessionId);
  } catch (error) {
    logger.warn(
      { sessionId, err: error instanceof Error ? error.message : String(error) },
      "the lane session's browser could not be closed",
    );
  }
}

/** What the session's sandbox lends its browser. */
function laneBrowserSession(
  laneSession: LaneSession,
  sessionId: SessionId,
  project: ProjectDto,
  taskId: TaskId,
  workstreamId: WorkstreamId,
  projects: readonly ProjectDto[],
  builderApp: BuilderApp | null,
  runtimeApp: RuntimeApp | null,
  copySignIn: LaneCopySite | null,
): LaneBrowserSession {
  return {
    sessionId,
    projectId: project.id,
    taskId,
    workstreamId,
    copy: realPathOr(laneSession.spec.checkout),
    tempDir: realPathOr(laneSession.tmpDir),
    fileAccess: laneSession.fileAccess,
    registeredCheckouts: projects.map((other) => realPathOr(other.repoPath)),
    loopback: project.sandboxLoopback,
    docker: project.sandboxDocker,
    builderApp,
    runtimeApp,
    copySignIn,
    members: () => laneSession.processMembers(),
  };
}

/** A failure as the workstream records it: its kind, which the desktop words, and the detail. */
interface Failure {
  readonly kind: WorkstreamFailure;
  readonly reason: string;
  /** What the failed card says in plain words, where the call knows more than the reason does. */
  readonly words?: FailureWords;
  /** The run stopped with tries left because the judge chose to ask the builder; the card says so. */
  readonly askedByJudge?: true;
  /** The gate ran out of time with no check failing: nothing says the task's work caused it. */
  readonly timedOutOnly?: true;
  /** The checks a failed gate's output named, which the card's cause line repeats. */
  readonly failedChecks?: readonly string[];
  /** Another try can't help, or the builder chose the stop: 10db doesn't try the run again by itself. */
  readonly notOurs?: true;
  /** What the next session has to do, kept on the failed run for 10db's own try (`retryWorkstream`). */
  readonly next?: Extract<NextAction, { readonly kind: 'uncommitted' | 'merge' }>;
}

/** The first of `paths`, and how many more there are. */
function someOf(paths: readonly string[]): string {
  const more = paths.length - NOTICE_PATHS_LISTED;
  return `${paths.slice(0, NOTICE_PATHS_LISTED).join(', ')}${more > 0 ? ` and ${String(more)} more` : ''}`;
}

/** Opens the record of a gate failure 10db sends back once more by itself, past the step's limit. */
const OWN_TRY_NOTE =
  '10db: this failure needs nobody’s judgement, so it gets one more try past the limit. Fix only what failed.';

/** The steps once an implement step that passed has had its forced Review and QA decisions applied. */
interface SafetyNet {
  readonly steps: WorkstreamStep[];
  /** Why a Review was added, or null when none was. */
  readonly added: string | null;
  /** The QA step the change's frontend files added, or null. */
  readonly qaStep: WorkstreamStep | null;
  /** The drawer's words for why `qaStep` was added; empty when it was not. */
  readonly qaWhy: string;
  /** Whether a planned QA step was left out because the change is documentation only. */
  readonly qaDropped: boolean;
}

/** The causes 10db itself asks a session to hand off for. */
type AskCause =
  | typeof HandoffCause.Context
  | typeof HandoffCause.Band
  | typeof HandoffCause.Account;

/** What a session is told when asked to hand off, by why it is asked. */
const NUDGES: Readonly<
  Record<AskCause, { readonly edit: string; readonly readOnly: string; readonly firm: string }>
> = {
  context: { edit: HANDOFF_NUDGE, readOnly: HANDOFF_NUDGE_READ_ONLY, firm: HANDOFF_FIRM_NUDGE },
  band: { edit: HANDOFF_NUDGE, readOnly: HANDOFF_NUDGE_READ_ONLY, firm: HANDOFF_FIRM_NUDGE },
  account: {
    edit: HANDOFF_NUDGE_ACCOUNT,
    readOnly: HANDOFF_NUDGE_ACCOUNT_READ_ONLY,
    firm: HANDOFF_FIRM_NUDGE_ACCOUNT,
  },
};

/** Whether the evidence is the acceptance check's reading that sent the run back. */
const isAcceptanceSendBack = (evidence: EvidenceDto): boolean =>
  evidence.kind === EvidenceKind.Acceptance && evidence.detail?.sentBack === true;

/** What `acceptanceAfter` answers when a stop cut its calls short. */
const ACCEPTANCE_STOPPED = 'stopped';

/** Why a loop run in a project with no gate is done: its own steps were the check. */
const NO_GATE_VERIFIED_BY_STEPS = 'no gate: verified by its steps';

interface Control {
  readonly fence: number;
  readonly projectId: ProjectId;
  /** The account of the lane's current session, or of its next one: read from the project before each session, so a move applies at the lane's next session. */
  accountId: AccountId;
  /** The harness the project runs on `accountId`, read with it; null when no harness runs the account's kind. A session resumes only on this pair. */
  harness: Provider | null;
  /**
   * The note of the builder's hand edits a session's start folded, kept until a session carries it: a start
   * that restarts after the fold (the project moved) would otherwise find nothing left to fold.
   */
  foldedNote: string | null;
  stopReason: StopReason | null;
  handle: SessionHandle | null;
  /** Set while a session runs: asks it to hand off once. */
  requestHandoff: ((cause: AskCause, reason: string) => void) | null;
  /** Set while the gate runs; aborting it kills the gate's process group. */
  gateAbort: AbortController | null;
  /** Set while the run's gate is held off, not running: ends the hold so the gate runs again now. */
  releaseHold: (() => void) | null;
  /**
   * While the gate is held, the files it still waits for other tasks to settle: empty for a hold on a fix
   * task, a crash, or uncommitted files in the run's own claims. Null while it is not held. In memory: a
   * restart runs the gate again and reads afresh.
   */
  gateHold: readonly string[] | null;
  /** While the gate is held for the project's fix task, that task. In memory, like `gateHold`. */
  gateFix: TaskId | null;
  /**
   * The acceptance check's calls. A stop ends them, a pause excepted: the decisions account's judge is not the
   * build account whose limit paused the run.
   */
  acceptAbort: AbortController | null;
  /** Set while the lane waits for an overloaded Mac to calm down before it starts a session. */
  holdAbort: AbortController | null;
  /** True while the lane waits for the hold (a session's or the gate's) to clear: it has begun nothing. */
  parked: boolean;
  /** Set while a session runs; ends its inbox waits so later answers go to the card. */
  endWaits: (() => void) | null;
  /** Set while a session runs: parks it at once if it waits on this card. */
  parkOn: ((inboxId: InboxItemId) => void) | null;
  /**
   * The step's run of handoffs nobody asked for with no commit between them. Any other session ending
   * clears it; a move, which starts no session, and a refused model leave it, so the run only grows.
   */
  unaskedHandoffs: UnaskedRun | null;
  /**
   * True once the run's gate crashed and ran again for free; a second crash is then read by the
   * two-run rule. Cleared when the gate passes or fails any other way. In memory: a restart runs the
   * gate afresh and reads the crash as a first.
   */
  infraRerun: boolean;
  /** Set while a pass task's session runs: the builder messages it was handed. */
  messages: LaneMessages | null;
  /** The builder stopped the pass task's turn: it closes as stopped. */
  builderStop: boolean;
  /** Closes a pass task's session once it has been idle since its last turn ended. */
  idleTimer: Timer | null;
  /** How often each step's turn a skip stopped was resumed, by step index, across the run's sessions. */
  readonly skipResumes: Map<number, number>;
  /** Set when the step said it can't do its job without a skipped call: it fails when the turn ends. */
  blockedReason: string | null;
  /**
   * A claim the session asked for was refused because its branch conflicts with the base. Read when
   * the session ends, which sends the run to its merge step; cleared before each session.
   */
  mergeAsked: boolean;
  done: Promise<void>;
}

/** What a run's commits and its send-backs of uncommitted files have done, in memory. */
interface UncommittedAsks {
  /** The newest commit record read. */
  commitSeq: number;
  /** The files, or directories holding them, its commits took since its last send-back. */
  readonly taken: string[];
  /** Its send-backs that used no attempt because no path was known to be the run's. */
  unproven: number;
}

/** Frees one thing a session took. */
type Release = () => void | Promise<void>;

/** The band a session runs. `kept` is whether its conversation has kept its context once. */
interface SessionBand {
  readonly lines: BandLines;
  state: BandState;
  kept: boolean;
}

/** Per-session mutable state, kept in one object so callbacks and the event loop share it. */
interface SessionState {
  /** Chosen at the first context reading; null before it, and on the percent path. */
  band: SessionBand | null;
  providerSessionId: string | null;
  handoffRequested: boolean;
  /**
   * A tool's answer told the session to hand off if it can't finish (a claim held by a lane the update
   * drain parked). Unlike `handoffRequested`, it sends no nudge and leaves the lane running.
   */
  handoffAskedByTool: boolean;
  /** The conversation was compacted under the session, so a handoff it writes comes of that. */
  compacted: boolean;
  /** Why the session was asked to hand off, so a firm nudge uses the same words. */
  handoffCause: AskCause;
  /**
   * The first context reading of the conversation's briefing, which its handoff margin is measured
   * from: inherited by a resumed session, taken at the first reading of a briefed session that has
   * none, and null for a conversation that began bare.
   */
  briefingBaselinePct: number | null;
  /** A briefed conversation with no baseline yet: the session's first context reading becomes it. */
  awaitingBriefingBaseline: boolean;
  firmSent: boolean;
  /** A read-only step that ended its turn without a result is asked once. */
  resultNudged: boolean;
  /** How the session's last turn ended; null before any turn did. */
  lastTurn: TurnResult | null;
  /** A turn of the session ended well, so a mark from an error's wording on its model has been cleared. */
  modelProven: boolean;
  /**
   * The longest last message any turn of the session wrote ('' when none did). A review that ends
   * without recording a verdict has usually written its findings here, and the failure card shows them;
   * the longest, because the turn after a nudge only says "done".
   */
  wrote: string;
  /** The share of its context window the session last reported using. */
  contextPct: number | null;
  /** What the session has heard of each limit of its plan, which `sessions.limit_share` is read from. */
  limits: LimitShareState;
  /** The share last written to `sessions.limit_share`, so an unchanged one is not written again. */
  limitShareWritten: number | null;
  parkedFor: InboxItemId | null;
  /**
   * The cards the session is waiting on, oldest first, with how many waits each has: a folded card can
   * be asked twice. A card leaves the map when its last wait ends.
   */
  waitingOn: Map<InboxItemId, number>;
  waitTimer: Timer | null;
  /** Stops the session if it has not ended its turn in time after being told to give way in a claim deadlock. */
  giveWayTimer: Timer | null;
  /** The commands the session started in the background that still run, as the adapter last reported. */
  backgroundTasks: readonly { readonly id: string; readonly description: string }[];
  /**
   * Set when a turn ended with commands still running in the background: the step is held open, not
   * done. Cleared when the session works again, or when the commands finish and it is told so.
   */
  heldForBackground: boolean;
  /** Fails the step when the held session's commands have not finished in time. */
  backgroundTimer: Timer | null;
  /** Set by the `started` event; a session that never started has no conversation to resume. */
  started: boolean;
  /** Set when the session's handoff ended a run of handoffs nobody asked for: how many it held. */
  unaskedRunEnded: number | null;
  outcome: Outcome | null;
  /** The session's usage so far as the adapter last reported it; null before any report. */
  usage: SessionUsageEvent | null;
  /** The largest context, in tokens, the session has reported; null before any reading. */
  peakContextTokens: number | null;
  /** The crossing lines the workstream has passed, this session's and its earlier ones'. */
  crossed: Set<number>;
  /** The session continues a handoff in a fresh conversation, so it re-orients before it works. */
  continuation: boolean;
  /** The continuation's re-orientation calls are written. */
  reorientWritten: boolean;
  /** When the session started, in the clock's milliseconds, which its re-orientation time runs from. */
  startedMs: number;
  /** The session's own tool calls so far: Codex counts its turns as model calls, so this is its count. */
  toolCalls: number;
  /** The workstream's arm reads percent, which a window too small for a band is marked with. */
  armMarked: boolean;
}

type SessionUsageEvent = Extract<SessionEvent, { type: 'usage' }>;

/** A session's usage as its row holds it, for a reading that comes before the adapter reported any. */
function usageOfRow(
  row: Pick<
    SessionRow,
    'calls' | 'inputTokens' | 'cacheWriteTokens' | 'cachedTokens' | 'outputTokens'
  >,
): Omit<SessionUsageEvent, 'type'> {
  return {
    calls: row.calls,
    uncachedInputTokens: Math.max(0, row.inputTokens - row.cacheWriteTokens),
    cacheWriteTokens: row.cacheWriteTokens,
    cachedTokens: row.cachedTokens,
    outputTokens: row.outputTokens,
  };
}

/**
 * How a session ended, as one plain clause: its last turn (normal, at the turn limit, or an error) and
 * the share of its context it had used. A session that gave no verdict is failed with this, so the card
 * says whether a retry can help.
 */
function describeEnding(
  st: Pick<SessionState, 'lastTurn' | 'contextPct' | 'unaskedRunEnded'>,
): string {
  const how =
    st.unaskedRunEnded !== null
      ? `it handed off ${String(st.unaskedRunEnded)} times in a row with nobody asking and no commit between`
      : st.lastTurn === null
        ? 'its session closed before any turn finished'
        : st.lastTurn === 'max_turns'
          ? 'its last turn stopped at the turn limit'
          : st.lastTurn === 'error'
            ? 'its last turn ended with an error'
            : 'its last turn ended normally';
  const context =
    st.contextPct === null
      ? ''
      : `, with ${String(Math.round(st.contextPct))}% of its context used`;
  return `${how}${context}.`;
}

/** The project's harness settings for a session on `provider`, as its adapter reads them; null for none. */
function harnessSettingsOf(
  project: Pick<ProjectDto, 'claudeHarnessSettings' | 'codexHarnessSettings'>,
  provider: Provider,
): Readonly<Record<string, unknown>> | null {
  switch (provider) {
    case Provider.Claude:
      return project.claudeHarnessSettings === null
        ? null
        : parseClaudeHarnessSettings(project.claudeHarnessSettings);
    case Provider.Codex: {
      const settings = project.codexHarnessSettings;
      return settings === null || Object.keys(settings.features).length === 0 ? null : settings;
    }
  }
}

/**
 * A pass task's session that would start bare while a turn is open: it cannot resume the turn's
 * conversation, so it starts fresh from the thread's digest and the message the turn began with,
 * as Retry Turn does (Workbench spec §6.3).
 */
function turnMessageFirst(reader: DbReader, taskId: TaskId, action: NextAction): NextAction {
  if (action.kind !== 'start') return action;
  const messageId = openPassTurn(reader, taskId)?.messageId ?? null;
  return messageId === null ? action : { kind: 'feedback', messageId, providerSessionId: null };
}

/** A review that ends without a verdict is rerun once by itself; a second such ending fails the task. */
const NO_VERDICT_ENDINGS_ALLOWED = 2;

/** The most files of a fix's commits a later review round is told of. */
const MAX_FIX_FILES = 200;

/** The pair a lane's next session runs on: the project's account and the harness the project runs on it. */
function lanePairOf(
  db: DbReader,
  project: ProjectDto,
): { accountId: AccountId; harness: Provider | null } {
  return {
    accountId: project.accountId,
    harness: projectHarness(project, getAccountRow(db, project.accountId)),
  };
}

/** Reads the stop reason afresh: a stop can land at any await, which narrowing cannot see. */
function stopRequested(ctl: { readonly stopReason: StopReason | null }): StopReason | null {
  return ctl.stopReason;
}

/** A gate stopped before it started, while it waited for its batch's turn. */
function stoppedWaiting(logPath: string): GateResult {
  return {
    exitCode: 130,
    durationMs: 0,
    tail: '',
    logPath,
    timedOut: false,
    aborted: true,
    blockedHosts: [],
  };
}

/** The most of a gate's output its evidence keeps, a note on its base included. */
const GATE_SUMMARY_CHARS = 2000;

/** The most files a notice of another writer's files names one by one. */
const NOTICE_PATHS_LISTED = 20;

/**
 * A gate's evidence text: the note on why it ran without its base as origin has it, when there is
 * one, then as much of the end of its output as fits. A fix session reads both.
 */
function gateSummary(note: string | null, tail: string): string {
  if (note === null) return tail.slice(-GATE_SUMMARY_CHARS);
  const head = `${note}\n\n`;
  const room = GATE_SUMMARY_CHARS - head.length;
  return room > 0 ? `${head}${tail.slice(-room)}` : note.slice(0, GATE_SUMMARY_CHARS);
}

/** What a resumed send-back adds to its step's reason. */
const FIXING_IN_OWN_SESSION = 'fixing in its own session';

/**
 * What a lane run's gate is told of its lane: `TENDB_LANE_BRANCH`, the branch its commits are on until
 * it lands, and `TENDB_LANE_BASE`, the branch it lands on. Nothing for a run that commits on its base.
 */
function laneGateEnv(row: WorkstreamRow): Record<string, string> {
  const lane = laneBranchOf(row);
  return lane === null ? {} : { TENDB_LANE_BRANCH: lane.lane, TENDB_LANE_BASE: lane.base };
}

export function createRunner(opts: RunnerOptions): Runner {
  const frames = opts.frames ?? createLiveFrames();
  const laneLive = opts.laneLive ?? createLiveRegistry();
  const db = opts.state.db;
  const ownDeps = { db, git: opts.git };
  const projectMcpReader = createProjectMcpReader({
    state: opts.state,
    inbox: opts.inbox,
    logger: opts.logger,
    exportAwsCredentials: opts.exportAwsCredentials,
  });
  const active = new Map<WorkstreamId, Control>();
  /** When each run's latest session may have written a file, as this process saw it. Lost on a restart. */
  const sessionWrites = new Map<WorkstreamId, SessionWrites>();
  /** In memory like `sessionWrites`: a restart starts each run's again. */
  const uncommittedAsks = new Map<WorkstreamId, UncommittedAsks>();
  /** Shares each Claude plan's usage meter among the sessions running on it (the meter is one number per plan). */
  const planMeter = createPlanMeter<SessionId>();
  let idleWaiters: (() => void)[] = [];
  const identify = (pid: number | null): Promise<string | null> =>
    pid === null || !opts.identifyProcess ? Promise.resolve(null) : opts.identifyProcess(pid);

  /** What a pass task's turns keep their work and raise their items with. */
  const passWork: PassWorkDeps = {
    state: opts.state,
    git: opts.git,
    inbox: opts.inbox,
    jobs: opts.jobs,
    logger: opts.logger,
    clock: opts.clock,
  };

  /** Closes the pass task's session once it has been idle `warmIdleMs` since a turn ended. */
  function armIdleClose(id: WorkstreamId, ctl: Control): void {
    ctl.idleTimer?.cancel();
    ctl.idleTimer = opts.clock.setTimeout(() => {
      ctl.idleTimer = null;
      runner.closeWarm(id).catch((error: unknown) => {
        opts.logger.warn(
          { workstreamId: id, err: error instanceof Error ? error.message : String(error) },
          'a warm session did not close when idle',
        );
      });
    }, opts.limits.warmIdleMs);
  }

  function disarmIdleClose(ctl: Control): void {
    ctl.idleTimer?.cancel();
    ctl.idleTimer = null;
  }

  /**
   * Keeps what the builder changed by hand since the page's last turn with the page (Workbench spec
   * §6.4), before a turn opens, and answers what the agent's next message starts with. An edit that
   * cannot be kept now (Your folder off the pass's branch) is kept with the turn's work instead, and
   * the message goes without its note.
   */
  async function foldForTurn(id: WorkstreamId): Promise<string | null> {
    try {
      return (await foldHandEdits(passWork, { workstreamId: id })).agentNote;
    } catch (error) {
      opts.logger.warn(
        { workstreamId: id, err: error instanceof Error ? error.message : String(error) },
        "the builder's hand edits were not folded; the message goes without its note",
      );
      return null;
    }
  }

  /** The provider session the workstream's last session ran, or null when none started. */
  function lastProviderSession(id: WorkstreamId): string | null {
    return (
      [...listSessions(db, id)].reverse().find((s) => s.providerSessionId !== null)
        ?.providerSessionId ?? null
    );
  }

  /**
   * A held run whose release could not go on, still held: a new card says why, in the place of the one
   * the builder answered. Does nothing when the run is no longer held.
   */
  function raiseHeldAgain(id: WorkstreamId, error: unknown): void {
    opts.state.write((ctx) => {
      const row = getWorkstreamRow(ctx.tx, id);
      if (row.state === S.Held && row.nextAction.kind === 'plan_approval') {
        // A plan run stays held on a new plan card; the old one closed with the answer.
        const card = raisePlanApproval(ctx, {
          workstreamId: id,
          projectId: row.projectId,
          taskTitle: getTask(ctx.tx, row.taskId).title,
          plan: planOf(row),
          reason: `the last answer could not carry this task on (${error instanceof Error ? error.message : String(error)})`,
        });
        patchWorkstream(ctx, id, null, { nextAction: { kind: 'plan_approval', inboxId: card.id } });
        return;
      }
      if (row.state === S.Held && row.nextAction.kind === 'builder_review') {
        // A check run stays held on a new check card; the old one closed with the answer.
        const card = raiseBuilderCheck(ctx, {
          workstreamId: id,
          projectId: row.projectId,
          taskTitle: getTask(ctx.tx, row.taskId).title,
          baseHead: row.baseHead ?? 'unknown',
          head: 'unknown',
          commits: [],
          evalLines: coverageLinesOf(ctx.tx, id),
        });
        patchWorkstream(ctx, id, null, {
          nextAction: { kind: 'builder_review', inboxId: card.id },
        });
        return;
      }
      if (row.state !== S.Held || row.nextAction.kind !== 'held') return;
      const card = raiseHeldCard(
        ctx,
        row,
        `Your answer could not carry this task on: ${error instanceof Error ? error.message : String(error)}`,
        true,
      );
      patchWorkstream(ctx, id, null, {
        nextAction: { ...row.nextAction, cause: HoldCause.Blocked, inboxId: card.id },
      });
    });
  }

  const heldDeps = {
    starter: opts.starter,
    onLaneFreed: () => {
      opts.onLaneFreed();
    },
    onCarryFailed: (id: WorkstreamId, error: unknown): void => {
      opts.logger.warn(
        { workstreamId: id, err: error instanceof Error ? error.message : String(error) },
        'a held run could not be carried on',
      );
      raiseHeldAgain(id, error);
    },
  };

  function freshAction(reader: DbReader, id: WorkstreamId): NextAction {
    const latest = latestHandoffForStep(reader, getWorkstreamRow(reader, id));
    return latest ? { kind: 'continue_from_handoff', handoffId: latest.id } : { kind: 'start' };
  }

  /**
   * The oldest builder message a session of the workstream was handed and no turn took, or null.
   * The builder writes to the task's implementer, so only an implement step's sessions are handed
   * messages and held to them (Workbench spec §6.3).
   */
  function untakenMessage(reader: DbReader, id: WorkstreamId): TaskMessageId | null {
    const row = getWorkstreamRow(reader, id);
    // A pass task's message waits for a turn whether or not a session was ever handed it.
    if (passOfWorkstream(reader, id)) return untakenMessages(reader, row.taskId)[0] ?? null;
    if (currentStep(row).role !== StepRole.Implement) return null;
    return listUndeliveredTaskMessages(reader, row.taskId)[0]?.id ?? null;
  }

  /**
   * `next`, once a session of the workstream has ended: a builder message it was handed and no turn
   * took starts the next session as `feedback`, so it is not lost (Workbench spec §6.3).
   */
  function carryingUndelivered(reader: DbReader, id: WorkstreamId, next: NextAction): NextAction {
    return withUndelivered(next, untakenMessage(reader, id));
  }

  /** Whether the project's pair is no longer the one the lane read for its session. */
  function pairMoved(ctl: Control, projectId: ProjectId): boolean {
    const now = lanePairOf(db, getProject(db, projectId));
    return now.accountId !== ctl.accountId || now.harness !== ctl.harness;
  }

  /**
   * A conversation lives in the config directory of the account its session ran on, under the harness that
   * ran it, so once the project has moved to another account or harness the lane can't resume it: its next
   * action becomes a fresh start on the project's pair (accounts spec §6). The new action is saved with the
   * session row, so a lane that never launches there still resumes if the project moves back.
   */
  function actionOnAnotherAccount(
    id: WorkstreamId,
    ctl: Control,
    row: WorkstreamRow,
  ): NextAction | null {
    const action = row.nextAction;
    const resumeId = resumedSessionOf(action);
    if (resumeId === null) return null;
    const ran = getSessionByProviderId(db, id, resumeId);
    // A conversation is the harness's own, kept in the account's config directory: another pair can't resume it.
    if (ran === undefined || (ran.accountId === ctl.accountId && ran.provider === ctl.harness))
      return null;
    return nextActionOnAnotherAccount(
      action,
      latestHandoffForStep(db, row),
      outstandingFixEvidence(db, row),
    );
  }

  /**
   * A fix that would resume its step's session runs fresh when the account would launch the step on another
   * model than that session ran on: a resumed session never moves to another model.
   */
  function reviseAfterModelDrift(
    id: WorkstreamId,
    ctl: Control,
    row: WorkstreamRow,
  ): NextAction | null {
    const action = row.nextAction;
    if ((action.kind !== 'revise' && action.kind !== 'fix') || action.providerSessionId === null)
      return null;
    const ran = getSessionByProviderId(db, id, action.providerSessionId);
    if (ran === undefined) return null;
    const account = getAccountRow(db, ctl.accountId);
    const now = resolveOn(row, currentStep(row), account, listAccountModels(db, account.id));
    return now.model === ran.model ? null : { ...action, providerSessionId: null };
  }

  /**
   * A fix that starts a fresh session where it meant to resume one (the session crashed, ran on another
   * account or on a model the account no longer gives the step) still owes the step up a model rung,
   * once. The step is escalated, the fresh action is saved with it, and the row is read again.
   */
  function withFreshFixEscalated(id: WorkstreamId, ctl: Control): WorkstreamRow {
    const row = getWorkstreamRow(db, id);
    const moved = actionOnAnotherAccount(id, ctl, row);
    const drifted = moved === null ? reviseAfterModelDrift(id, ctl, row) : null;
    const action = moved ?? drifted ?? row.nextAction;
    const step = row.steps[row.stepIndex];
    // A gate failure's fix owes no step-up for a send-back that was fixed since: only a fix for the acceptance
    // check's send-back, or a revise, stands in for the resumed session it replaces.
    if (action.kind !== 'revise' && action.kind !== 'fix') return row;
    if (action.kind === 'fix' && !isAcceptanceSendBack(getEvidence(db, action.evidenceId)))
      return row;
    if (action.providerSessionId !== null || step?.fixFresh !== FixFresh.Pending) return row;
    const rejecter =
      action.kind === 'revise'
        ? (row.steps[action.reviewStep]?.role ?? StepRole.Review)
        : 'acceptance check';
    const cause =
      moved !== null
        ? 'it ran on another account or harness'
        : drifted !== null
          ? 'the account no longer offers the model it ran on'
          : 'it crashed';
    const up = escalated(
      row,
      step,
      `the ${rejecter}${action.kind === 'revise' ? ' step' : ''} rejected it, and the session that wrote it could not be resumed: ${cause}`,
      ctl.accountId,
    );
    opts.state.write((ctx) => {
      // Read again here: the steps read above may have been saved since.
      const current = getWorkstreamRow(ctx.tx, id);
      if (current.steps[current.stepIndex]?.fixFresh !== FixFresh.Pending) return;
      if (up.moved && step.profileId)
        recordProfileOutcome(ctx, step.profileId, { firstPass: false, escalated: true });
      patchWorkstream(ctx, id, ctl.fence, {
        steps: current.steps.map((s, i) =>
          i === current.stepIndex ? { ...up.step, fixFresh: FixFresh.Done } : s,
        ),
        model: up.step.model,
        effort: up.step.effort,
        nextAction: action,
      });
    });
    return getWorkstreamRow(db, id);
  }

  function cancelNow(id: WorkstreamId, fence: number | null): void {
    opts.state.write((ctx) => {
      cancelWorkstreamIn(ctx, id, fence, 'cancelled by the builder');
    });
    opts.inbox.cancelForWorkstream(id);
  }

  /**
   * Whether 10db finishes the failed run by itself (`delivery/stopped-runs.ts`): the stop is one another try can end
   * (`isOursToFinish`). An onboarding repair ends with its onboarding run, and a Workbench page is the builder's to
   * steer.
   */
  function finishesItself(reader: DbReader, row: WorkstreamRow, failure: Failure): boolean {
    return (
      isOursToFinish(failure, {
        redo: retryTargetAfterRejection(row.steps, row.stepIndex) !== null,
        builds: gateFixStep(row.steps, row.stepIndex) !== null,
      }) &&
      onboardingProjectOf(reader, row.taskId) === null &&
      !passOfWorkstream(reader, row.id)
    );
  }

  /** FAILED inside a write the caller owns; `patch` adds to what the failure records. */
  function failIn(
    ctx: WriteContext,
    id: WorkstreamId,
    fence: number | null,
    row: WorkstreamRow,
    failure: Failure,
    patch: {
      readonly nextAction?: NextAction;
      readonly stepIndex?: number;
      readonly steps?: WorkstreamStep[];
      readonly model?: WorkstreamStep['model'];
      readonly effort?: WorkstreamStep['effort'];
    } = {},
  ): void {
    const reason = failure.reason;
    // A workstream waiting for the builder, or held, reaches FAILED through VERIFYING, as it reaches DONE.
    if (row.state === S.WaitingHuman || row.state === S.Held)
      transitionWorkstream(ctx, id, { to: S.Verifying, fence, reason });
    transitionWorkstream(ctx, id, {
      to: S.Failed,
      fence,
      patch: {
        failureReason: reason,
        failureKind: failure.kind,
        currentSessionId: null,
        ...(row.steps.length > 0 ? { steps: failStep(row.steps, row.stepIndex) } : {}),
        ...(failure.next === undefined ? {} : { nextAction: failure.next }),
        ...patch,
      },
      reason,
    });
    if (finishesItself(ctx.tx, getWorkstreamRow(ctx.tx, id), failure)) markStopDue(ctx, id);
    // A run on a lane branch keeps its claims until its work is out of Your folder (the scheduler's
    // park), so no lane starts on its files meanwhile.
    if (laneBranchOf(row) === null) releaseClaims(ctx, id);
    clearLease(ctx, id);
    fileUnheldAnswers(ctx, id);
  }

  /**
   * The task's failed card; `review` is the reviewer's rejection that ended the workstream, when one did.
   * `outOfMoves` says the run used up its retries: the card asks the out-of-moves answers instead of the
   * batch's, and keeps the batch card's detail so the batch's own settling still finds it.
   */
  function flagFailed(
    row: WorkstreamRow,
    reason: string,
    review?: ReviewCardDetail,
    kind?: WorkstreamFailure,
    outOfMoves = false,
    told?: FailureWords,
    stopped: Pick<Failure, 'askedByJudge' | 'timedOutOnly' | 'failedChecks'> = {},
    parked?: ParkedRun,
  ): void {
    // A run 10db finishes by itself raises no card while it works out what to do: the card comes only once 10db
    // could not finish it (`parkStoppedRun`).
    if (parked === undefined && isStopDue(db, row.id)) {
      const title = getTask(db, row.taskId).title;
      opts.state.write((ctx) => {
        postNotice(ctx, {
          tier: CardTier.Notice,
          projectId: row.projectId,
          taskId: row.taskId,
          key: `stopped-run:${row.id}`,
          tone: 'info',
          line: `Working out why "${title}" stopped`,
          body: `${reason}\n\n10db finds out what stopped it and tries again by itself, at most ${String(MOST_TRIES)} times.`,
        });
      });
      return;
    }
    const askedByJudge = stopped.askedByJudge === true;
    const timedOutOnly = stopped.timedOutOnly === true;
    const step = currentStep(row);
    // A run out of moves with no kind of its own used up the fix limit on the builder's send-backs.
    const stoppedBy = kind ?? (outOfMoves ? WorkstreamFailure.RetryLimit : undefined);
    // A step that looped on its hand-offs is explained by what the last one said stood in its way.
    const handoff = kind === WorkstreamFailure.HandoffLoop ? latestHandoffForStep(db, row) : null;
    const words =
      handoff === null
        ? told
        : handoffWords({
            role: currentStep(row).role,
            blocker:
              handoff.content.continuity.blockers[0] ??
              handoff.content.validation.environmentProblems[0] ??
              null,
          });
    const blocked = kind === WorkstreamFailure.Blocked ? blockedEvidence(row.id) : null;
    const batch = batchCardFields(
      row,
      undefined,
      undefined,
      // A run that never sent a prompt has no work to ship, with or without it, and a run 10db's own
      // setup stopped has nothing to ship or send back either: only Retry and Later fit.
      neverStarted(db, row.id) || blocked?.setup === true,
    );
    const builtNothingKind = kind === WorkstreamFailure.NothingBuilt;
    const oom =
      outOfMoves || builtNothingKind
        ? outOfMovesFields({
            kind: builtNothingKind ? OutOfMovesKind.NothingBuilt : OutOfMovesKind.Run,
            more: opts.limits.maxFixAttempts,
            batchId: row.batchId,
            workstreamId: row.id,
          })
        : null;
    // The review's finding is on the card once, whole, in its body; the sentence only says there is one.
    const blocker =
      builtNothingKind && review?.findings[0]
        ? findingBody(review.findings[0]).replace(/\s+/g, ' ').trim() || null
        : null;
    // A run in no batch gets choices where there is a reason to try again.
    const lone =
      oom === null && batch === null && kind !== undefined && whyTryAgain(kind) !== null
        ? loneRunCardFields(row.id)
        : null;
    const tryAgain = oom === null ? BatchCardChoice.Retry : OutOfMovesChoice.More;
    // The answer 10db needs goes in the note of the try it is for.
    const answers = parked?.needs === ParkedNeed.Answer;
    const options = (oom?.options ?? batch?.options ?? lone?.options)?.map((option) =>
      answers && option.label === tryAgain ? { ...option, needsNote: true } : option,
    );
    const retries = options?.some((option) => option.label === tryAgain) === true;
    const nothingBuilt = nothingBuiltCard(blocker);
    const advice =
      nothingBuilt.noteAdvice !== null
        ? { choice: OutOfMovesChoice.Change, why: nothingBuilt.noteAdvice }
        : // A judge that chose to ask is no ground to recommend another try.
          retries && kind !== undefined && !askedByJudge
          ? { choice: tryAgain, why: whyTryAgain(kind, timedOutOnly) }
          : null;
    // What 10db tried without success it does not advise the builder to try as it stands.
    const advised =
      advice?.why == null || parked !== undefined
        ? null
        : { choice: advice.choice, why: advice.why };
    const gaveUp =
      parked === undefined
        ? null
        : couldNotFinishWords(parked, readStoppedRun(db, row.id)?.tries.length ?? 0);
    // Where a lane run's work went is added to the card by its take-out, once it has moved it: only
    // then is it known whether there is a lane branch to name.
    opts.state.write((ctx) => {
      if (parked !== undefined && gaveUp !== null) {
        recordParked(ctx, row.id, parked.why);
        if (parked.needs === ParkedNeed.Nothing)
          postNotice(ctx, {
            tier: CardTier.Notice,
            projectId: row.projectId,
            taskId: row.taskId,
            key: `stopped-run:${row.id}`,
            tone: 'info',
            line: `Couldn't finish "${getTask(ctx.tx, row.taskId).title}"`,
            body: `${parked.why}\n\n${gaveUp.yours}`,
          });
      }
      // A parked run's card opens with what stopped it, which its kind of failure alone can't say.
      const cause =
        timedOutOnly || parked !== undefined
          ? null
          : failureCauseLine(kind ?? null, blocked?.setup === true, stopped.failedChecks);
      const said = builtNothingKind
        ? nothingBuilt.body
        : cause === null
          ? reason
          : `${reason}\n\n${cause}`;
      // A conflict-resolving session's card says first which files it was to resolve and what it
      // tried, and is the one card of that failure.
      const attempt = row.batchId === null ? null : resolveAttempt(ctx.tx, row.batchId);
      // One parked quietly asks nothing, so the pull request it was for raises its own card.
      if (attempt !== null && row.batchId !== null && parked?.needs !== ParkedNeed.Nothing)
        markResolveCarded(ctx, row.batchId);
      flagFailedRun(ctx, row, {
        body: gaveUp?.question ?? (attempt === null ? said : `${attempt}\n\n${said}`),
        title:
          gaveUp?.title ??
          failedTitle({
            kind: stoppedBy,
            timedOutOnly,
            ask: builtNothingKind ? 'change' : oom !== null ? 'more' : retries ? 'retry' : null,
          }),
        ...(gaveUp !== null
          ? { happened: gaveUp.happened, ...(parked === undefined ? {} : { parked: parked.needs }) }
          : builtNothingKind
            ? { happened: nothingBuilt.happened }
            : words === undefined
              ? {}
              : { happened: words.happened }),
        ...(gaveUp !== null
          ? { yours: gaveUp.yours }
          : askedByJudge
            ? {
                yours:
                  'The judge read the failed check and chose to ask you before another try, so only you can say what happens next.',
              }
            : stoppedBy === undefined
              ? {}
              : {
                  yours: failedYours({
                    kind: stoppedBy,
                    role: step.role,
                    fixLimit: opts.limits.maxFixAttempts,
                    timedOutOnly,
                    // `reviewRound` is one past the earlier rejections, which counts the current one.
                    rejections: reviewRound(step),
                    noFixRound: step.sentBack === 0,
                  }),
                }),
        ...(advised === null ? {} : { recommendation: advised.choice }),
        ...(options ? { options } : {}),
        ...(batch || oom || lone || review || gaveUp?.question != null || blocked?.skipped.length
          ? {
              detail: {
                ...batch?.detail,
                ...lone?.detail,
                ...oom?.detail,
                ...(review ? { [REVIEW_CARD_DETAIL]: review } : {}),
                // The builder answers what they can read whole.
                ...(gaveUp?.question == null ? {} : { [WHOLE_BODY]: true }),
                ...(blocked?.skipped.length ? { [SKIPPED_CALLS_DETAIL]: blocked.skipped } : {}),
                ...(advised === null ? {} : { [RECOMMENDATION_REASON_DETAIL]: advised.why }),
                ...(retries && words !== undefined && !answers
                  ? { [RETRY_NOTE_DETAIL]: { choice: tryAgain, note: words.retryNote } }
                  : {}),
              },
            }
          : {}),
      });
    });
  }

  /** What a reviewer's rejection puts on the failed card and in the failure's words. */
  function rejectionOf(
    step: WorkstreamStep,
    result: NonNullable<WorkstreamStep['result']>,
  ): { review: ReviewCardDetail; words: FailureWords } {
    const blocking = blockingFindings(result);
    return {
      words: reviewWords({
        role: step.role,
        findings: blocking.map((f) => ({
          location: f.location,
          text: findingBody({ severity: 'BLOCKING', ...f }),
        })),
      }),
      review: {
        role: step.role,
        personaName: step.personaName,
        at: result.at,
        findings: blocking.map((f) => ({
          severity: 'BLOCKING',
          location: f.location,
          text: f.text,
        })),
        structured: blocking,
        summary: result.summary,
      },
    };
  }

  /**
   * What the next try of a run its checks or its files stopped is told, from the record: the write that failed it
   * raised no card to keep the words on.
   */
  function parkedWords(row: WorkstreamRow): FailureWords | undefined {
    if (row.failureKind === WorkstreamFailure.GateFailed) {
      const failed = lastFailedGate(db, row.id);
      return failed === null
        ? undefined
        : gateWords({
            exitCode: failed.exitCode,
            checks: [],
            line: firstWorryingLine(failed.summary),
            quote: gateTailLines(failed.summary),
          });
    }
    if (row.failureKind !== WorkstreamFailure.RetryLimit) return undefined;
    const left = row.nextAction;
    if (left.kind === 'merge')
      return baseWords({ base: left.base, paths: left.paths, reason: 'markers' });
    return left.kind === 'uncommitted' ? uncommittedWords(left.paths) : undefined;
  }

  function parkStoppedRun(id: WorkstreamId, parked: ParkedRun): void {
    const row = getWorkstreamRow(db, id);
    if (row.failureKind === null || !isStopDue(db, id)) return;
    const step = currentStep(row);
    // A verdict the step gave earlier says nothing of a run its checks, files or hand-offs stopped.
    const byReview =
      row.failureKind === WorkstreamFailure.RejectedAtLimit ||
      row.failureKind === WorkstreamFailure.NothingBuilt;
    const rejection = byReview && step.result ? rejectionOf(step, step.result) : undefined;
    flagFailed(
      row,
      row.failureReason ?? (byReview ? 'A reviewer rejected the work' : 'The run stopped'),
      rejection?.review,
      row.failureKind,
      false,
      rejection?.words ?? parkedWords(row),
      {},
      parked,
    );
  }

  /**
   * The rejection a build of 10db's own try was to fix and changed nothing for, or null: a review of the same code
   * rejects it again. A run that never committed gets one review a try, since its answer may be that nothing needs
   * building.
   */
  async function unansweredRejection(row: WorkstreamRow): Promise<StepResult | null> {
    const tried = tryOf(db, row.id);
    if (tried === null || currentStep(row).role !== StepRole.Implement || row.baseHead === null)
      return null;
    const rejection = row.steps
      .slice(row.stepIndex + 1)
      .flatMap((s) => (s.result && sendsBack(s.result) ? [s.result] : []))
      .reduce<StepResult | null>((a, b) => (a !== null && a.at > b.at ? a : b), null);
    if (rejection === null) return null;
    try {
      const newest = newestOwnCommit(
        await ownWork(ownDeps, row, checkoutOf(db, row), row.baseHead),
      );
      const same = newest === null ? rejection.at > tried.at : rejection.head === newest;
      return same ? rejection : null;
    } catch (err) {
      opts.logger.warn({ workstreamId: row.id, err }, "could not read the run's newest commit");
      return null;
    }
  }

  /**
   * Stops a run at the review whose rejection its build changed nothing for, in the write that would have started the
   * review: the step is not entered, so the rejection stays its latest result. Answers false when the steps as they
   * are planned now no longer hold it.
   */
  function stopUnanswered(
    ctx: WriteContext,
    id: WorkstreamId,
    fence: number | null,
    current: WorkstreamRow,
    steps: readonly WorkstreamStep[],
    rejection: StepResult,
  ): boolean {
    const at = steps.findIndex((s) => s.result?.at === rejection.at);
    const review = steps[at];
    if (review === undefined || at <= current.stepIndex) return false;
    failIn(
      ctx,
      id,
      fence,
      current,
      {
        kind:
          rejection.head === undefined
            ? WorkstreamFailure.NothingBuilt
            : WorkstreamFailure.RejectedAtLimit,
        reason: UNANSWERED_REASON,
      },
      {
        steps: failStep(advanceSteps(steps, current.stepIndex, -1, entryFor(ctx, id)), at),
        stepIndex: at,
        model: review.model,
        effort: review.effort,
      },
    );
    return true;
  }

  /** Says a run stopped by `stopUnanswered` is being looked at, once its write is done. */
  function tellUnanswered(id: WorkstreamId): void {
    const row = getWorkstreamRow(db, id);
    flagFailed(row, UNANSWERED_REASON, undefined, row.failureKind ?? undefined);
  }

  /**
   * What a blocked run's card needs: the calls 10db skipped in it, and whether its own setup stopped it
   * (a refused claim, a base conflict, a command that can't run in the lane) rather than its work.
   */
  function blockedEvidence(id: WorkstreamId): { setup: boolean; skipped: string[] } {
    const skips = listSkipsForWorkstream(db, id).filter((skip) => skip.kind !== SkipKind.Question);
    // The stored result is JSON read back from the database: a boundary, so parse it.
    const lastClaim = McpToolOutputs.request_claim.safeParse(
      listToolOps(db, id, McpToolName.RequestClaim).at(-1)?.result,
    ).data;
    return {
      setup: blockedBySetup({
        skips: skips.map((skip) => skip.kind),
        lastClaimRefused: lastClaim?.granted === false,
      }),
      skipped: skips.map((skip) => skip.summary),
    };
  }

  /**
   * DONE for a run on a lane branch, whose checks have passed: its work lands on the base first, and
   * a landing refused fails the run instead, with nothing on the base and the work on its branch.
   * Called with the workstream VERIFYING; the landing is idempotent, so a crash between it and the
   * write that marks the run done lands nothing twice.
   */
  async function landThenDone(id: WorkstreamId, fence: number | null, reason: string) {
    const landing = await landLaneWork({ db, git: opts.git }, getWorkstreamRow(db, id));
    if (landing.kind === 'refused') {
      fail(id, fence, { kind: WorkstreamFailure.LandingRefused, reason: landing.reason });
      return;
    }
    // The commit that landed, read outside the write: it is git's work.
    const landed =
      landing.kind === 'landed'
        ? await laneLandingDetail({ db, git: opts.git }, getWorkstreamRow(db, id), landing.sha)
        : null;
    opts.state.write((ctx) => {
      markDone(ctx, id, fence, getWorkstreamRow(ctx.tx, id), reason);
      if (landed !== null) recordLanding(ctx, [id], () => landed);
    });
  }

  function fail(
    id: WorkstreamId,
    fence: number | null,
    failure: Failure,
    review?: ReviewCardDetail,
    outOfMoves = false,
  ): void {
    const row = getWorkstreamRow(db, id);
    opts.state.write((ctx) => {
      failIn(ctx, id, fence, row, failure);
    });
    flagFailed(row, failure.reason, review, failure.kind, outOfMoves, failure.words, failure);
  }

  /** A step entered now; its floor is the sessions this workstream has run so far. */
  function entryFor(ctx: WriteContext, id: WorkstreamId): StepEntry {
    return { now: ctx.now, sessions: getWorkstream(ctx.tx, id).sessionCount };
  }

  /** Observed stats for the frontier: a finished step counts for its profile. */
  function countFinished(ctx: WriteContext, step: WorkstreamStep): void {
    if (step.profileId)
      recordProfileOutcome(ctx, step.profileId, {
        firstPass: step.attempts === 0,
        escalated: false,
      });
  }

  /** One profile up a retried step's own score. */
  function escalated(
    row: WorkstreamRow,
    step: WorkstreamStep,
    why: string,
    leased: AccountId,
  ): { step: WorkstreamStep; moved: boolean } {
    const project = getProject(db, row.projectId);
    // The account the lane ran on, as `resolveOn` reads it, which differs from the project's after a move.
    const inputs = routingInputs(db, {
      accountId: leased,
      harness: signInHarnessOf(getAccountRow(db, leased).kind),
    });
    const result = escalateStep(step, {
      budgetCeiling: project.budgetCeiling,
      profiles: inputs.profiles,
      ...(inputs.accountModels === undefined ? {} : { accountModels: inputs.accountModels }),
      why,
    });
    return { step: result.step, moved: result.escalated };
  }

  /**
   * DONE: the task is done and its claims and lease are released. No review card is raised: the only
   * answer one could offer is "looks good", which does nothing. The builder reviews the pull request,
   * and the Board's In review column shows the task until it merges.
   */
  function markDone(
    ctx: WriteContext,
    id: WorkstreamId,
    fence: number | null,
    row: WorkstreamRow,
    reason: string,
  ): void {
    transitionWorkstream(ctx, id, { to: S.Done, fence, reason });
    setTaskStatus(ctx, row.taskId, 'done');
    // The task's card for an earlier run's failure has nothing left to ask.
    withdrawFailedCard(ctx, row);
    releaseClaims(ctx, id);
    clearLease(ctx, id);
    fileUnheldAnswers(ctx, id);
  }

  /**
   * Whether the run's commits since the batch's base touch Markdown files and nothing else. A git failure
   * (checkout gone, index locked) answers false: QA stays in the plan rather than the error ending
   * the workstream.
   */
  async function changesOnlyMarkdown(row: WorkstreamRow, checkout: string): Promise<boolean> {
    const files = await changedFilesOf(row, checkout);
    return files !== null && files.length > 0 && files.every((f) => f.endsWith('.md'));
  }

  /**
   * The paths the run's commits since the batch's base touched, or null when the base is unknown or git
   * cannot be read (checkout gone, index locked): the QA decisions then leave the plan as it stands.
   */
  async function changedFilesOf(row: WorkstreamRow, checkout: string): Promise<string[] | null> {
    if (row.baseHead === null) return null;
    try {
      const { ranges } = await ownWork(ownDeps, row, checkout, row.baseHead);
      return await filesOfRanges(opts.git, checkout, ranges);
    } catch (err) {
      opts.logger.warn(
        { workstreamId: row.id, err: err instanceof Error ? err.message : String(err) },
        'the QA step is left as planned: the changed files could not be listed',
      );
      return null;
    }
  }

  /**
   * The workstream as the task's rigor and the playbook plan it now, read inside the write that ends a
   * step: the step at the row's index and every step before it, and every step that has run, stay, and the
   * steps still to come are planned again for the account the lane is leased on. Reading it there is what
   * lets a rigor changed while a session or the gate ran apply at the next step boundary, whatever the
   * runner read before.
   */
  function withCurrentPlan(tx: DbReader, id: WorkstreamId, leased: AccountId): WorkstreamRow {
    return currentPlan(tx, id, leased).row;
  }

  /**
   * `withCurrentPlan`, with the steps the re-plan added (a rigor raised mid-run adds its row's missing
   * steps, a Plan Review ahead of a running build included) and why each was added.
   */
  function currentPlan(
    tx: DbReader,
    id: WorkstreamId,
    leased: AccountId,
  ): {
    readonly row: WorkstreamRow;
    readonly added: readonly WorkstreamStep[];
    readonly why: (role: StepRole) => string;
  } {
    const row = getWorkstreamRow(tx, id);
    const none = { row, added: [], why: () => '' };
    if (row.steps.length === 0 || row.steps.some((s) => s.fixedPlan === true)) return none;
    const input = planInputOf(tx, row, leased);
    const byRigor = resolveSteps({
      rigor: input.rigor,
      taskKinds: [],
      kinds: [],
      playbook: input.playbook,
    }).map((s) => s.role);
    const why = addedStepWhy(input.rigor, byRigor);
    const replanned = replanSteps(row.steps, row.stepIndex, planSteps(input).steps, why);
    return {
      row: { ...row, steps: replanned.steps, stepIndex: replanned.stepIndex },
      added: replanned.added,
      why,
    };
  }

  /**
   * Inside a write that saves the re-planned steps: the drawer's notice of the steps the re-plan added, and
   * the QA step the change's files added (`net`), in one notice.
   */
  function noteAdded(
    ctx: WriteContext,
    plan: ReturnType<typeof currentPlan>,
    net?: SafetyNet,
  ): void {
    const qa = net?.qaStep ?? null;
    noteStepsAdded(ctx, plan.row, {
      title: getTask(ctx.tx, plan.row.taskId).title,
      steps: net?.steps ?? plan.row.steps,
      added: qa === null ? plan.added : [...plan.added, qa],
      why: (role) => (qa !== null && role === StepRole.Qa ? (net?.qaWhy ?? '') : plan.why(role)),
    });
  }

  /** What planning reads for a task: its rigor and kinds, the playbook, and what the leased account offers. */
  function planInputOf(tx: DbReader, row: WorkstreamRow, leased: AccountId): PlanInput {
    const task = getTask(tx, row.taskId);
    const project = getProject(tx, row.projectId);
    return {
      rigor: task.effectiveRigor,
      task,
      taskKinds: task.kinds,
      project,
      personas: listPersonas(tx),
      ...playbookInputs(tx, project.id),
      ...routingInputs(tx, {
        accountId: leased,
        harness: requireProjectHarness(project, getAccountRow(tx, leased)),
      }),
    };
  }

  /**
   * The steps of `row`, an implement step that has just passed, with the steps the change forced: a Review
   * (`forced`, why) when none follows, a QA step (`qa.reason`, why) when none follows, and
   * no QA step directly after a change that is only documentation. Each added step is planned for the task's
   * rigor like any added step. `added` is why the Review was added, null when it was not; `qaStep` is the QA
   * step added, if any, with `qaWhy` saying why; `qaDropped` is whether a planned QA step was left out.
   */
  function withSafetyNet(
    tx: DbReader,
    leased: AccountId,
    row: WorkstreamRow,
    forced: string | null,
    qa: QaRouting,
  ): SafetyNet {
    const at = row.stepIndex;
    const unchanged: SafetyNet = {
      steps: row.steps,
      added: null,
      qaStep: null,
      qaWhy: '',
      qaDropped: false,
    };
    if (row.steps[at]?.role !== StepRole.Implement || row.steps.some((s) => s.fixedPlan === true))
      return unchanged;
    const input = planInputOf(tx, row, leased);
    let steps = row.steps;
    let added: string | null = null;
    if (forced !== null && !steps.slice(at + 1).some((s) => s.role === StepRole.Review)) {
      const review = planAddedStep(input, StepRole.Review);
      if (review !== undefined) {
        // The step's own reason is what the task drawer shows, so it says why the step is there before how
        // its model was picked.
        const withReason = { ...review, reason: `review added: ${forced}; ${review.reason}` };
        steps = [...steps.slice(0, at + 1), withReason, ...steps.slice(at + 1)];
        added = forced;
      }
    }
    let qaStep: WorkstreamStep | null = null;
    const qaWhy = qa.reason ?? '';
    if (qa.reason !== null && !steps.slice(at + 1).some((s) => s.role === StepRole.Qa)) {
      const planned = planAddedStep(input, StepRole.Qa);
      if (planned !== undefined) {
        qaStep = { ...planned, reason: `QA added: ${qaWhy}; ${planned.reason}` };
        // QA runs after the last review, or straight after the build when none is planned.
        const lastReview = steps.reduce(
          (found, s, i) => (i > at && s.role === StepRole.Review ? i : found),
          at,
        );
        steps = [...steps.slice(0, lastReview + 1), qaStep, ...steps.slice(lastReview + 1)];
      }
    }
    // A QA step straight after a documentation-only build has no behavior to exercise. One after a Review
    // is dropped when that Review ends.
    const qaDropped = qa.docsOnly && steps[at + 1]?.role === StepRole.Qa;
    if (qaDropped) steps = [...steps.slice(0, at + 1), ...steps.slice(at + 2)];
    return { steps, added, qaStep, qaWhy: qaStep === null ? '' : `QA added: ${qaWhy}`, qaDropped };
  }

  /** The words a stage's transition reason adds for what the safety net did to the steps. */
  function safetyNetNotes(net: SafetyNet): string {
    return [
      net.added === null ? '' : `; review added: ${net.added}`,
      net.qaStep === null ? '' : `; ${net.qaWhy}`,
      net.qaDropped ? '; QA skipped: the change is documentation only' : '',
    ].join('');
  }

  /**
   * A frontend edit or a reported page with neither a before nor a story gets QA when none follows.
   * Documentation alone drops an immediate QA step. Nothing when the step is not the build, the
   * plan is fixed or the changed files cannot be read; a read failure is logged and never fails the step.
   */
  async function qaRoutingAfter(
    id: WorkstreamId,
    ctl: Control,
    row: WorkstreamRow,
    checkout: string,
  ): Promise<QaRouting> {
    const none: QaRouting = { reason: null, docsOnly: false };
    const now = withCurrentPlan(db, id, ctl.accountId);
    if (
      now.steps[now.stepIndex]?.role !== StepRole.Implement ||
      now.steps.some((s) => s.fixedPlan === true)
    )
      return none;
    const files = await changedFilesOf(row, checkout);
    if (files === null || files.length === 0) return none;
    if (files.every((f) => f.endsWith('.md'))) return { reason: null, docsOnly: true };
    const project = getProject(db, row.projectId);
    const file = qaForcedBy(files, project.areas);
    if (file !== null)
      return { reason: `the change edits the frontend file ${file}`, docsOnly: false };
    if (project.appUrl === null || files.every(isUnshownFile)) return none;
    const task = getTask(db, row.taskId);
    if (
      task.passId != null ||
      (task.workspaceMode !== WorkspaceMode.Shared && !taskInPicturedCopy(db, task.id))
    )
      return none;
    return pictureCoverage(db, project, task.id, id).needsStory.length > 0
      ? { reason: 'a reported page has no before picture or story', docsOnly: false }
      : none;
  }

  /**
   * Why a review must follow the implement step that just passed, when the plan as it stands has none after
   * it: a kind that is always reviewed, a change too large to judge at a glance, a file nobody weighs from a
   * diff. An unreadable change reviews too. Read before the write that moves the workstream on.
   */
  async function reviewForcedAfter(
    id: WorkstreamId,
    ctl: Control,
    row: WorkstreamRow,
    checkout: string,
  ): Promise<string | null> {
    const now = withCurrentPlan(db, id, ctl.accountId);
    // Whether a review is already planned is decided in the write, from the steps as they are then.
    if (
      now.steps[now.stepIndex]?.role !== StepRole.Implement ||
      now.steps.some((s) => s.fixedPlan === true)
    )
      return null;
    if (row.baseHead === null) return 'the changes could not be read';
    try {
      const { ranges } = await ownWork(ownDeps, row, checkout, row.baseHead);
      const changes = await diffOfRanges(opts.git, checkout, ranges, FORCED_REVIEW_DIFF_BYTES);
      return forcedReview(
        kindsOfTask(getTask(db, row.taskId).kinds, listKinds(db)),
        changes,
        getProject(db, row.projectId).hazards,
      );
    } catch (error) {
      opts.logger.warn(
        { workstreamId: id, err: error instanceof Error ? error.message : String(error) },
        'the changes could not be read, so a review is added',
      );
      return 'the changes could not be read';
    }
  }

  /**
   * What the test-value judge makes of the tests the run's commits added, other than keep. Nothing when the
   * decision is off, the base is unknown or git can't be read: it never fails or delays a step past the
   * judge's own timeouts.
   */
  async function testValueFlags(
    row: WorkstreamRow,
    checkout: string,
    signal?: AbortSignal,
  ): Promise<TestValueFlag[]> {
    if (row.baseHead === null) return [];
    try {
      const { head, commits } = await ownWork(ownDeps, row, checkout, row.baseHead);
      return await judgeNewTests(
        {
          git: opts.git,
          judge: opts.judge,
          floor: getJudgeConfig(db).decisions[JudgeDecision.TestValue].floor,
          logger: opts.logger,
        },
        {
          checkout,
          base: row.baseHead,
          head,
          commits: new Set(commits),
          taskId: row.taskId,
          ...(signal === undefined ? {} : { signal }),
        },
      );
    } catch (error) {
      opts.logger.warn(
        { workstreamId: row.id, err: error instanceof Error ? error.message : String(error) },
        'the test-value judge could not read the run',
      );
      return [];
    }
  }

  /**
   * The judge's flags to file as follow-up tasks after the implement step that just passed: only on a task
   * whose plan has no Review after this step and none forced, since a Review gets them in its brief instead.
   * Read before the write that moves the workstream on, like the safety net.
   */
  async function testValueFollowUpsAfter(
    id: WorkstreamId,
    ctl: Control,
    row: WorkstreamRow,
    checkout: string,
    forced: string | null,
  ): Promise<TestValueFlag[]> {
    if (forced !== null) return [];
    const now = withCurrentPlan(db, id, ctl.accountId);
    if (
      now.steps[now.stepIndex]?.role !== StepRole.Implement ||
      now.steps.some((s) => s.fixedPlan === true) ||
      reviewFollows(now.steps, now.stepIndex)
    )
      return [];
    return testValueFlags(row, checkout);
  }

  /**
   * What the acceptance check reads of the run after its final gate passed: each criterion of the task against the
   * change. Null unless the step is the last Implement step of a plan with no fixed plan, the task has criteria and
   * the first decision can be asked. Read before the write that moves the workstream on; a stop ends the calls.
   */
  async function acceptanceAfter(
    id: WorkstreamId,
    ctl: Control,
    row: WorkstreamRow,
    checkout: string,
    gate: { command: string; summary: string },
  ): Promise<AcceptanceRead | typeof ACCEPTANCE_STOPPED | null> {
    const now = withCurrentPlan(db, id, ctl.accountId);
    const task = getTask(db, row.taskId);
    if (
      now.steps[now.stepIndex]?.role !== StepRole.Implement ||
      now.steps.slice(now.stepIndex + 1).some((s) => s.role === StepRole.Implement) ||
      now.steps.some((s) => s.fixedPlan === true) ||
      task.acceptanceCriteria.length === 0 ||
      row.baseHead === null
    )
      return null;
    // With the decision off or no account to answer it, there is nothing to ask: no git work either.
    if (!(await opts.judge.ready(JudgeDecision.Acceptance, { projectId: task.projectId })))
      return null;
    const reading = new AbortController();
    ctl.acceptAbort = reading;
    if (ctl.stopReason !== null && ctl.stopReason !== 'paused') reading.abort();
    try {
      const { ranges } = await ownWork(ownDeps, row, checkout, row.baseHead);
      const diff = await diffOfRanges(opts.git, checkout, ranges, ACCEPTANCE_DIFF_CAP * 4);
      const decisions = getJudgeConfig(db).decisions;
      const read = await checkAcceptance(
        {
          judge: opts.judge,
          floors: {
            first: decisions[JudgeDecision.Acceptance].floor,
            second: decisions[JudgeDecision.AcceptanceSecond].floor,
          },
        },
        {
          task: { title: task.title, why: task.why, description: task.description },
          criteria: task.acceptanceCriteria,
          accepted: acceptedCriteria(db, id),
          diff,
          gate,
          report: thisAttemptsReport(now.steps[now.stepIndex]),
          ownedScope: ownedScopeOf(db, task.projectId),
          workstreamId: id,
          taskId: row.taskId,
        },
        reading.signal,
      );
      // A call a stop cut short read nothing: the run must not go on as if it had.
      return reading.signal.aborted ? ACCEPTANCE_STOPPED : read;
    } catch (error) {
      opts.logger.warn(
        { workstreamId: id, err: error instanceof Error ? error.message : String(error) },
        'the acceptance check could not read the run; it goes on',
      );
      return null;
    } finally {
      ctl.acceptAbort = null;
    }
  }

  /**
   * What the builder's watchpoints make of the run's change after its gate passed, to be recorded in the write that
   * moves the run on. The base is read again here: the gate's base update moves it, and a diff from the old one
   * would count the base's own files as the task's. Null when no watchpoint applies, or nothing hit and no earlier
   * reading did (a reading that hit nothing retires one that did, so the newest row is always the current one).
   * A change that can't be read is a reading with `skipped` set, and the run goes on.
   */
  async function watchpointReadingAfter(
    id: WorkstreamId,
    ctl: Control,
    row: WorkstreamRow,
    checkout: string,
  ): Promise<WatchpointDetail | null> {
    const watchpoints = effectiveWatchpoints(
      readYourWatchpoints(db),
      readProjectWatchpoints(db, row.projectId),
    );
    if (watchpoints.length === 0) return null;
    const earlier = newestWatchpointRow(listEvidence(db, id))?.detail;
    let detail: WatchpointDetail;
    try {
      const base = getWorkstreamRow(db, id).baseHead;
      if (base === null) throw new Error('the task has no base to read its changes from');
      const { head, ranges } = await ownWork(ownDeps, row, checkout, base);
      const read: WatchpointChangeReader = (only, maxBytes) =>
        diffOfRanges(opts.git, checkout, ranges, maxBytes, only === null ? undefined : { only });
      detail = await watchpointHitsAfter({
        watchpoints,
        head,
        sources: [WATCHPOINT_HIT_SOURCES, [evalDefinitionSource(evalDefinitionSuites(row))]].flat(),
        onLinesUnread: (keys) => {
          opts.logger.warn(
            { workstreamId: id, watchpoints: keys },
            'the line patterns of these watchpoints did not finish; no line was cleared',
          );
        },
        read,
        // In shadow: the answers are kept on the reading and logged, and nothing reads them to act.
        ask: (candidates) => {
          // The same head was answered already (a Review or QA step with no new commits): its answers stand.
          // An unanswered one (a timeout, an outage) is asked again.
          const kept =
            earlier?.head === head ? (earlier.shadow ?? []).filter((s) => s.yes !== null) : [];
          if (candidates.every((c) => kept.some((s) => s.key === c.key)))
            return Promise.resolve(kept.filter((s) => candidates.some((c) => c.key === s.key)));
          return askWatchpointQuestions({ judge: opts.judge, read }, candidates, {
            workstreamId: id,
            taskId: row.taskId,
          });
        },
      });
      // Each hit is classed risky or additive; a watchpoint that opted into "card only on risky changes" quiets its
      // additive hits to Show before they are read, so no judge is asked and no card is raised.
      detail = classifyHits(detail, watchpoints, (key, error) => {
        opts.logger.warn(
          {
            workstreamId: id,
            watchpoint: key,
            err: error instanceof Error ? error.message : String(error),
          },
          'a watchpoint hit could not be classed risky or additive; it keeps its loudness',
        );
      });
      // Each Ask hit is read and the read is kept on the reading. It acts (holds a pull request, or is a notice with no
      // card) only once the project's shadow week is over and no clean read was sent back; until then it is asked in
      // shadow. The same head was read already (a Review or QA step with no new commits): the answered reads stand,
      // as the project's read acts now, and the rest are asked again.
      const acts =
        detail.hits.some((h) => h.watchpoint.loudness === WatchpointLoudness.Ask) &&
        projectReadActs(db, row.projectId, opts.clock.now()).acts;
      const kept =
        earlier?.head === head
          ? (earlier.reads ?? [])
              .filter((r) => r.verdict === WatchpointReadVerdict.Hold || r.meets !== null)
              .map((r) => (r.verdict === WatchpointReadVerdict.Hold ? r : { ...r, acted: acts }))
          : [];
      const fresh = await readWatchpointHits(
        { judge: opts.judge, read, acts },
        detail.hits.filter((h) => !kept.some((r) => r.key === h.watchpoint.key)),
        { projectId: row.projectId, workstreamId: id },
      );
      const reads = detail.hits.flatMap((h) =>
        [...kept, ...fresh].filter((r) => r.key === h.watchpoint.key).slice(0, 1),
      );
      if (reads.length > 0) detail = { ...detail, reads };
      // Each Review hit is read by a fresh reviewer, kept on the reading. A restart before the reading is written runs
      // the step again and asks again; the same head (a Review or QA step with no new commits) keeps the answers.
      const reviewing = detail.hits.filter(
        (h) => h.watchpoint.loudness === WatchpointLoudness.Review,
      );
      if (reviewing.length > 0 && opts.watchpointReviewer !== undefined && !isLoopRun(db, row)) {
        const basisOf = (key: string): string | undefined => {
          const w = watchpoints.find((x) => x.key === key);
          return w === undefined ? undefined : reviewBasis(w);
        };
        // An answer is kept only for the same head and the same definition of the watch: an edited watch is asked again.
        const keptReviews =
          earlier?.head === head
            ? (earlier.reviews ?? []).filter(
                (r) =>
                  r.verdict !== ReviewerVerdict.Unavailable &&
                  r.basis !== undefined &&
                  r.basis === basisOf(r.key),
              )
            : [];
        const rules = mostSpecific(
          listPrinciples(db, { projectId: row.projectId }).filter(
            (p) => p.kind !== PrincipleKind.Belief,
          ),
          getTask(db, row.taskId).areas,
        ).slice(0, MAX_REVIEWER_PRINCIPLES);
        // A stop of the run ends the sessions at once; a cancel never waits on a reviewer.
        const stopping = new AbortController();
        ctl.acceptAbort = stopping;
        if (ctl.stopReason !== null && ctl.stopReason !== 'paused') stopping.abort();
        let freshReviews: WatchpointReview[];
        try {
          freshReviews = (
            await reviewWatchpointHits(
              { ask: opts.watchpointReviewer, read, principles: rules, signal: stopping.signal },
              reviewing.filter((h) => !keptReviews.some((r) => r.key === h.watchpoint.key)),
              row.projectId,
            )
          ).map((r) => {
            const basis = basisOf(r.key);
            return basis === undefined ? r : { ...r, basis };
          });
        } finally {
          ctl.acceptAbort = null;
        }
        const reviews = reviewing.flatMap((h) =>
          [...keptReviews, ...freshReviews].filter((r) => r.key === h.watchpoint.key).slice(0, 1),
        );
        if (reviews.length > 0) detail = { ...detail, reviews };
      }
    } catch (error) {
      opts.logger.warn(
        { workstreamId: id, err: error instanceof Error ? error.message : String(error) },
        'the changes could not be read for the watchpoints; the run goes on',
      );
      detail = { hits: [], head: '', skipped: 'the changes could not be read' };
    }
    // An empty reading is written only to retire an earlier one that showed something: hits, a skip or a
    // question's shadow answer. One with only shadow answers is written to keep them; it hits nothing.
    const holds = (d: WatchpointDetail): boolean =>
      d.hits.length > 0 || d.skipped !== null || (d.shadow?.length ?? 0) > 0;
    return !holds(detail) && (earlier === undefined || !holds(earlier)) ? null : detail;
  }

  /** The suite each definition path of the project's recorded evals belongs to (the first suite naming it). */
  function evalDefinitionSuites(row: WorkstreamRow): Map<string, string> {
    const out = new Map<string, string>();
    for (const suite of readEvalManifest(db, row.projectId)?.manifest.suites ?? []) {
      for (const path of suite.definitionPaths) if (!out.has(path)) out.set(path, suite.key);
    }
    return out;
  }

  /**
   * Why a watchpoint reading forces a Review: in a loop run an Ask or Hold hit does, since nothing holds its pull
   * request for the builder; elsewhere an Ask hit does.
   */
  function watchpointForcedReason(
    row: WorkstreamRow,
    detail: WatchpointDetail | null,
  ): string | null {
    return isLoopRun(db, row) ? loopReviewReason(detail) : watchpointReviewReason(detail);
  }

  /**
   * Records a watchpoint reading as the run's newest, in the write that moves the run on, and says for each
   * eval definition file whose classification the reading adds or changes that it changed. A loop run records it
   * quieted (`quietForLoop`): the builder is told in Activity, and no hit holds a pull request.
   */
  function recordWatchpointReading(
    ctx: WriteContext,
    row: WorkstreamRow,
    detail: WatchpointDetail | null,
  ): void {
    if (detail === null) return;
    const recorded = isLoopRun(ctx.tx, row) ? quietForLoop(detail) : detail;
    const id = row.id;
    const earlier = newestWatchpointRow(listEvidence(ctx.tx, id))?.detail;
    const told = new Set(
      (earlier?.hits ?? []).flatMap((h) =>
        h.files.map((f) => `${f.path}:${f.evalDefinition?.reason ?? ''}`),
      ),
    );
    const sent = new Set<string>();
    for (const file of detail.hits.flatMap((h) => h.files)) {
      const def = file.evalDefinition;
      if (def === undefined || sent.has(file.path) || told.has(`${file.path}:${def.reason}`)) {
        continue;
      }
      sent.add(file.path);
      const data: EvalDefinitionChangedData = {
        projectId: row.projectId,
        workstreamId: id,
        suiteKey: def.suiteKey,
        path: file.path,
        kinds: def.changes.map((c) => c.kind),
      };
      ctx.emit({
        type: EventType.EvalDefinitionChanged,
        entityType: 'workstream',
        entityId: id,
        data,
      });
    }
    const task = getTask(ctx.tx, getWorkstreamRow(ctx.tx, id).taskId);
    announceWatchpointReading(ctx, {
      workstreamId: id,
      projectId: task.projectId,
      taskId: task.id,
      taskTitle: task.title,
      detail: recorded,
      landing: heldLandingOf(ctx.tx, id),
    });
    const files = detail.hits.reduce((n, h) => n + h.files.length, 0);
    const asked = detail.shadow?.length ?? 0;
    // A reading with no hits says what it holds: the shadow questions, or nothing to show.
    const quiet =
      asked === 0
        ? 'No watchpoint file changed.'
        : `No watchpoint file changed; the judge was asked ${String(asked)} watchpoint question${asked === 1 ? '' : 's'}, in shadow.`;
    insertEvidence(ctx, {
      workstreamId: id,
      kind: EvidenceKind.Watchpoint,
      command: null,
      exitCode: null,
      summary:
        detail.skipped !== null
          ? "Couldn't read this run's changes for the watchpoints."
          : detail.hits.length === 0
            ? quiet
            : `${String(files)} file${files === 1 ? '' : 's'} under ${String(detail.hits.length)} watchpoint${detail.hits.length === 1 ? '' : 's'}.`,
      logPath: null,
      commitShas: [],
      detail: recorded,
    });
  }

  /**
   * The suites of the project's manifest as it stands as a run's first session starts, with the time of the
   * commit the run branched from: the globs a later edit of the manifest by the run cannot change. Null when
   * the run already holds one, or no suite names a covered path.
   */
  function evalSnapshotAt(row: WorkstreamRow): EvalCoverageDetail | null {
    if (newestEvidenceOfKind(db, row.id, EvidenceKind.EvalCoverage) !== null) return null;
    const suites = snapshotsOf(readEvalManifest(db, row.projectId)?.manifest.suites ?? []);
    if (suites.length === 0) return null;
    // The run's branch point is when it starts: a result the builder wrote since the base commit landed is
    // already before the task, whatever the base commit's own time.
    const baseAt = opts.clock.now().toISOString();
    return { suites, matched: null, baseAt, headAt: null, skipped: null };
  }

  /** Records a run's covered-suite snapshot in the write that starts its first session. */
  function recordEvalSnapshot(
    ctx: WriteContext,
    id: WorkstreamId,
    detail: EvalCoverageDetail | null,
  ): void {
    if (detail === null) return;
    insertEvidence(ctx, {
      workstreamId: id,
      kind: EvidenceKind.EvalCoverage,
      command: null,
      exitCode: null,
      summary: `${String(detail.suites.length)} eval suite${detail.suites.length === 1 ? '' : 's'} cover code.`,
      logPath: null,
      commitShas: [],
      detail,
    });
  }

  /**
   * What the run's change touched of the suites it was snapshotted with after its gate passed, to be recorded
   * in the write that moves the run on. Null when the run holds no snapshot, or it touched nothing and no
   * earlier reading did. A change that can't be read is a reading with `skipped` set; the run goes on.
   */
  async function evalCoverageAfter(
    id: WorkstreamId,
    row: WorkstreamRow,
    checkout: string,
  ): Promise<EvalCoverageDetail | null> {
    const held = newestEvidenceOfKind(db, id, EvidenceKind.EvalCoverage);
    if (held?.kind !== EvidenceKind.EvalCoverage || held.detail.suites.length === 0) return null;
    const snapshot = held.detail;
    const touchedBefore = (snapshot.matched?.length ?? 0) > 0;
    let detail: EvalCoverageDetail;
    try {
      const base = getWorkstreamRow(db, id).baseHead;
      if (base === null) throw new Error('the task has no base to read its changes from');
      const { head, ranges } = await ownWork(ownDeps, row, checkout, base);
      const files = await filesOfRanges(opts.git, checkout, ranges);
      const matched = matchedSuites(files, snapshot.suites);
      const headAt = await opts.git.commitTimeOf(checkout, head).catch(() => null);
      detail = { ...snapshot, matched, headAt, skipped: null };
    } catch (error) {
      opts.logger.warn(
        { workstreamId: id, err: error instanceof Error ? error.message : String(error) },
        'the changes could not be read for the eval suites; the run goes on',
      );
      // An earlier reading of the change stands: a failed read must not retire its marker.
      detail = {
        ...snapshot,
        matched: snapshot.matched ?? [],
        skipped: 'the changes could not be read',
      };
    }
    return (detail.matched ?? []).length === 0 && !touchedBefore ? null : detail;
  }

  /** Records an eval coverage reading as the run's newest, in the write that moves the run on. */
  function recordEvalCoverage(
    ctx: WriteContext,
    id: WorkstreamId,
    detail: EvalCoverageDetail | null,
  ): void {
    if (detail === null) return;
    const names = (detail.matched ?? []).map((m) => m.key);
    insertEvidence(ctx, {
      workstreamId: id,
      kind: EvidenceKind.EvalCoverage,
      command: null,
      exitCode: null,
      summary:
        detail.skipped !== null
          ? "Couldn't read this run's changes for the eval suites."
          : names.length === 0
            ? 'No eval suite covers this change.'
            : `Touches ${names.join(', ')}.`,
      logPath: null,
      commitShas: [],
      detail,
    });
  }

  /**
   * Adds what each touched suite last showed before the run, read from the checkout's results, so the card
   * and the drawer say the same. Failing to read results leaves the line saying none.
   */
  async function withLastBefore(
    row: WorkstreamRow,
    detail: EvalCoverageDetail | null,
  ): Promise<EvalCoverageDetail | null> {
    const matched = detail?.matched ?? [];
    if (detail === null || matched.length === 0 || opts.evals === undefined) return detail;
    try {
      const standing = await opts.evals.standing(
        getProject(db, row.projectId).repoPath,
        matched.map((m) => ({ key: m.key, baseAt: detail.baseAt, headAt: null })),
      );
      return {
        ...detail,
        matched: matched.map((m, i) => {
          const before = standing[i]?.before ?? null;
          return {
            ...m,
            lastBefore:
              before === null
                ? null
                : `${before.passed ? 'passed' : 'failed'} ${before.at.slice(0, 10)}`,
          };
        }),
      };
    } catch (error) {
      opts.logger.warn(
        { workstreamId: row.id, err: error instanceof Error ? error.message : String(error) },
        'the eval results could not be read for the run; the line says none',
      );
      return detail;
    }
  }

  function reviewFollows(steps: readonly WorkstreamStep[], at: number): boolean {
    return steps.slice(at + 1).some((s) => s.role === StepRole.Review);
  }

  /**
   * Whether an approving step has only Markdown to show for it, so that a QA step after it has no behavior to
   * exercise. Known only after implement, from the paths the commits touched, so it is read before the write
   * that ends the step, and only when the plan as it stands has a QA step next.
   */
  async function qaSkippedForDocs(
    id: WorkstreamId,
    ctl: Control,
    row: WorkstreamRow,
    step: WorkstreamStep,
  ): Promise<boolean> {
    if (step.role !== StepRole.Review || row.baseHead === null) return false;
    const now = withCurrentPlan(db, id, ctl.accountId);
    if (now.steps[now.stepIndex + 1]?.role !== StepRole.Qa) return false;
    return changesOnlyMarkdown(row, checkoutOf(db, row));
  }

  /** The steps once the current one is done and step `to` entered (-1: none). */
  function stepsAdvanced(ctx: WriteContext, row: WorkstreamRow, to: number): WorkstreamStep[] {
    return advanceSteps(row.steps, row.stepIndex, to, entryFor(ctx, row.id));
  }

  /**
   * Whether the builder approves the plan before step `to` of `row` starts: it is Build, the steps before
   * it include Plan, and the task's rigor row, read as it stands now, asks for the approval.
   */
  function approvesPlanBefore(tx: DbReader, row: WorkstreamRow, to: number): boolean {
    if (row.steps[to]?.role !== StepRole.Implement) return false;
    if (!row.steps.slice(0, to).some((s) => s.role === StepRole.Plan)) return false;
    const rigor = getTask(tx, row.taskId).effectiveRigor;
    return rowProcess(rigor, playbookInputs(tx, row.projectId).playbook).approvesPlan;
  }

  /**
   * Inside the write that ends the planning steps: one `plan` card with the plan, the run held on its branch
   * with no session and no lease (`holdOnBranch`: its lane frees at once, its claims yield after the commit).
   * Build starts from the builder's answer (`approvePlan`).
   */
  function holdForPlanApproval(
    ctx: WriteContext,
    id: WorkstreamId,
    fence: number | null,
    row: WorkstreamRow,
    steps: WorkstreamStep[],
    why: { readonly reason: string; readonly owns: BuilderOwns },
  ): AfterCommit {
    const card = raisePlanApproval(ctx, {
      workstreamId: id,
      projectId: row.projectId,
      taskTitle: getTask(ctx.tx, row.taskId).title,
      plan: planOf(row),
      reason: why.reason,
      owns: why.owns,
    });
    patchWorkstream(ctx, id, fence, { steps });
    return holdOnBranch({ state: opts.state, git: opts.git, logger: opts.logger }, ctx, id, fence, {
      next: { kind: 'plan_approval', inboxId: card.id },
      reason: 'waiting on its branch for the builder to approve the plan',
    });
  }

  /**
   * Inside the write that starts Build without the builder's approval: one Activity row saying the plan went
   * ahead, by which rule, with the plan, so the builder can read what is being built.
   */
  function postPlanAhead(ctx: WriteContext, row: WorkstreamRow, afterDoubt: boolean): void {
    const task = getTask(ctx.tx, row.taskId);
    postNotice(ctx, {
      tier: CardTier.Notice,
      projectId: row.projectId,
      taskId: row.taskId,
      key: `plan-ahead:${row.id}`,
      tone: 'info',
      line: `The plan for "${task.title}" went ahead after its review`,
      body: `${
        afterDoubt
          ? 'The plan still had doubt after being sent back to its planner within its rounds, and no call of yours was named, so the build started without a card.'
          : 'Its brief needs nothing from you, and its plan review found no call of yours it leaves out, so the build started without a card.'
      }\n\n${planOf(row)}`,
      decision: {
        by: CardDecider.Rule,
        rule: DecisionRule.PlanGoesAhead,
        confidence: null,
        undo: {
          state: 'final',
          reason: 'The build has started; send the task back from its drawer to plan it again.',
        },
      },
    });
  }

  /**
   * Inside the write that ends a loop run's planning: the plan goes back to its Plan step with the reason it was
   * doubted as the note, no card raised. The Plan step runs again in this lane, and each send-back counts as one of the
   * rigor's rounds through the step's attempts.
   */
  function sendPlanBack(
    ctx: WriteContext,
    id: WorkstreamId,
    ctl: Control,
    row: WorkstreamRow,
    planAt: number,
    planStep: WorkstreamStep,
    reason: string,
  ): void {
    const evidence = insertEvidence(ctx, {
      workstreamId: id,
      kind: EvidenceKind.Builder,
      command: null,
      exitCode: null,
      summary: `10db's plan check, not the builder, found this: ${reason}. Plan it again, and say in your result which calls are the builder's, or that there are none.`,
      logPath: null,
      commitShas: [],
    });
    patchWorkstream(ctx, id, ctl.fence, {
      steps: sendBackSteps(
        stepsAdvanced(ctx, row, -1),
        row.stepIndex,
        planAt,
        planStep,
        entryFor(ctx, id),
      ),
      stepIndex: planAt,
      nextAction: { kind: 'fix', evidenceId: evidence.id, providerSessionId: null },
      model: planStep.model,
      effort: planStep.effort,
    });
    ctx.emit({
      type: EventType.StepChanged,
      entityType: 'workstream',
      entityId: id,
      data: { stepIndex: planAt, role: planStep.role, sentBackBy: 'plan_check' },
    });
  }

  /**
   * The steps of `row` with a Plan Review added after its current Plan step when the planner asked for one
   * (`planReviewAsked`, set by a `plan_review` proposal) and none follows. The review is planned for the task's
   * rigor like any added step, and it is entered at once, so a later replan keeps it.
   */
  function withAskedPlanReview(tx: DbReader, leased: AccountId, row: WorkstreamRow): WorkstreamRow {
    const at = row.stepIndex;
    const step = row.steps[at];
    if (step?.role !== StepRole.Plan || step.planReviewAsked !== true) return row;
    if (row.steps.slice(at + 1).some((s) => s.role === StepRole.PlanReview)) return row;
    const review = planAddedStep(planInputOf(tx, row, leased), StepRole.PlanReview);
    if (review === undefined) return row;
    const added = {
      ...review,
      reason: `plan review added: the planner asked for one; ${review.reason}`,
    };
    return {
      ...row,
      steps: [...row.steps.slice(0, at + 1), added, ...row.steps.slice(at + 1)],
    };
  }

  /**
   * The approval of a parked plan: the steps are planned again on the project's account, as at every step
   * boundary, and the step after the plan starts.
   */
  function approvePlanAdvance(ctx: WriteContext, parked: WorkstreamRow): AfterCommit {
    const row = withCurrentPlan(ctx.tx, parked.id, getProject(ctx.tx, parked.projectId).accountId);
    const to = row.stepIndex + 1;
    const next = row.steps[to];
    if (!next) throw new ConflictError(`Workstream ${row.id} has no step to start after its plan`);
    // The plan send-backs were the builder's; Build starts with its whole gate budget.
    return requeueHeld(
      heldDeps,
      ctx,
      row.id,
      carryingUndelivered(ctx.tx, row.id, actionEntering(ctx, row, to)),
      'the builder approved the plan',
      0,
      {
        steps: advanceSteps(row.steps, row.stepIndex, to, entryFor(ctx, row.id)),
        stepIndex: to,
      },
    );
  }

  /**
   * A read-only step approved the work. The steps are planned
   * again inside the write, and only then is the move chosen from them: the next step runs, or the work is
   * done (DONE, or waiting for the builder's check when the project has no gate). `skipQa` drops a QA step
   * that follows when only docs changed.
   */
  async function finishApproved(
    id: WorkstreamId,
    ctl: Control,
    started: WorkstreamRow,
    step: WorkstreamStep,
    ending: {
      readonly reason: (qaSkipped: boolean) => string;
      readonly skipQa: boolean;
      /** Runs first inside the write that moves the run on, so what it records lands with the move. */
      readonly record?: (ctx: WriteContext) => void;
    },
  ): Promise<'next' | 'stop'> {
    const gateless = getProject(db, started.projectId).gateCommand === null;
    // Nothing checked a read-only approval either: the builder checks what the steps produced.
    // A loop run has no builder to check it: its own steps did, unless its change needs the builder's call.
    const loopLands =
      gateless &&
      isLoopRun(db, started) &&
      !(await loopHoldsCheck(started, checkoutOf(db, started)));
    const facts =
      gateless && !loopLands ? await checkFacts(started, checkoutOf(db, started)) : null;
    const doneReason = (qaSkipped: boolean) =>
      loopLands ? NO_GATE_VERIFIED_BY_STEPS : ending.reason(qaSkipped);
    if (stopRequested(ctl) === 'cancelled') {
      cancelNow(id, ctl.fence);
      return 'stop';
    }
    const holdAfter: { after: AfterCommit | null } = { after: null };
    const ended = opts.state.write((ctx) => {
      ending.record?.(ctx);
      countFinished(ctx, step);
      // A warning on a watched file reaches here only when no round was left to send the work back with it. A loop
      // run raises no card: it has no builder to ask.
      if (
        (step.role === StepRole.Review || step.role === StepRole.Qa) &&
        !isLoopRun(ctx.tx, started)
      ) {
        const task = getTask(ctx.tx, started.taskId);
        raiseWarnedLookCard(ctx, {
          workstreamId: id,
          projectId: task.projectId,
          taskTitle: task.title,
          landing: heldLandingOf(ctx.tx, id),
          warnings: warningsIn(step.result?.watchpointNotes ?? []),
        });
      }
      const plan = currentPlan(ctx.tx, id, ctl.accountId);
      const current = plan.row;
      const qaAt = current.stepIndex + 1;
      const qaSkipped = ending.skipQa && current.steps[qaAt]?.role === StepRole.Qa;
      // A QA step skipped for docs is not one the run gained.
      noteAdded(
        ctx,
        qaSkipped ? { ...plan, added: plan.added.filter((s) => s.role !== StepRole.Qa) } : plan,
      );
      const row = withAskedPlanReview(
        ctx.tx,
        ctl.accountId,
        qaSkipped ? { ...current, steps: current.steps.filter((_, i) => i !== qaAt) } : current,
      );
      const to = nextStepIndex(row.steps, row.stepIndex);
      const next = row.steps[to];
      if (next && approvesPlanBefore(ctx.tx, row, to)) {
        // A loop run has no builder to ask: doubt about a plan sends it back to its planner within the rigor's
        // rounds and then lets it go ahead; only a call the plan names is a card. No rule mark is kept for it.
        const loop = isLoopRun(ctx.tx, row);
        const asking = !loop && isRuleAsking(ctx.tx, row.projectId, DecisionRule.PlanGoesAhead);
        const planAt = row.steps.findLastIndex((s, i) => i < to && s.role === StepRole.Plan);
        const planStep = row.steps[planAt];
        const replansLeft =
          planStep !== undefined &&
          planStep.attempts <
            rowProcess(
              getTask(ctx.tx, row.taskId).effectiveRigor,
              playbookInputs(ctx.tx, row.projectId).playbook,
            ).reviewRounds;
        const gate = planGate(row.steps, to, asking, loop ? { replansLeft } : undefined);
        if (gate.kind === 'replan' && planStep !== undefined) {
          sendPlanBack(ctx, id, ctl, row, planAt, planStep, gate.reason);
          return { outcome: 'next' as const, qaSkipped };
        }
        if (gate.kind === 'card') {
          // A plan that would have gone ahead is a card only because the rule asks.
          if (asking && planGate(row.steps, to, false).kind === 'ahead')
            recordRuleMark(ctx, row.projectId, DecisionRule.PlanGoesAhead, RuleMark.SentUp);
          holdAfter.after = holdForPlanApproval(
            ctx,
            id,
            ctl.fence,
            row,
            stepsAdvanced(ctx, row, -1),
            gate,
          );
          return { outcome: 'stop' as const, qaSkipped };
        }
        postPlanAhead(ctx, row, loop && planGate(row.steps, to, false).kind !== 'ahead');
      }
      if (next) {
        patchWorkstream(ctx, id, ctl.fence, {
          steps: stepsAdvanced(ctx, row, to),
          stepIndex: to,
          nextAction: actionEntering(ctx, row, to),
          model: next.model,
          effort: next.effort,
        });
        ctx.emit({
          type: EventType.StepChanged,
          entityType: 'workstream',
          entityId: id,
          data: { stepIndex: to, role: next.role },
        });
        return { outcome: 'next' as const, qaSkipped };
      }
      patchWorkstream(ctx, id, ctl.fence, { steps: stepsAdvanced(ctx, row, -1) });
      if (facts) {
        holdAfter.after = waitForBuilder(ctx, id, ctl.fence, row, facts);
        return { outcome: 'stop' as const, qaSkipped };
      }
      // The workflow has no RUNNING -> DONE edge; a read-only step changed no code, so no second step check.
      transitionWorkstream(ctx, id, {
        to: S.Verifying,
        fence: ctl.fence,
        reason: 'steps complete',
      });
      // A Commit Directly task's full gate runs once, now that review and the acceptance check passed.
      if (fullGateDue(ctx.tx, row)) return { outcome: 'full_gate' as const, qaSkipped };
      // A lane branch lands before the run is done, outside the write: it is git's work.
      if (laneBranchOf(row) !== null) return { outcome: 'land' as const, qaSkipped };
      markDone(ctx, id, ctl.fence, row, doneReason(qaSkipped));
      return { outcome: 'stop' as const, qaSkipped };
    });
    holdAfter.after?.();
    if (ended.qaSkipped)
      opts.logger.info({ workstreamId: id }, 'skipping the QA step: only docs changed');
    if (ended.outcome === 'land') {
      await landThenDone(id, ctl.fence, doneReason(ended.qaSkipped));
      return 'stop';
    }
    if (ended.outcome === 'full_gate') {
      await verify(id, ctl, true);
      return 'stop';
    }
    return ended.outcome;
  }

  /**
   * Asks the judge whether every blocker of a Review or QA rejection can wait for a follow-up. The sort when they
   * can, null to send the work back, and 'stop' when a stop ended the run while it was being asked.
   */
  async function sortRejection(
    id: WorkstreamId,
    ctl: Control,
    row: WorkstreamRow,
    step: WorkstreamStep,
  ): Promise<FindingSort | null | 'stop'> {
    const blockers = sortableBlockers(step.role, step.result);
    if (opts.judge.off || blockers.length === 0) return null;
    // A loop issue is done only once its work reads verified, which a follow-up nobody starts never would.
    if (isLoopRun(db, row) || loopLinkHolderOf(db, row.taskId) !== null) return null;
    // A warning on a watched file is fixed in the lane, as an approval's is, so the builder is not asked about it.
    const warned = warningsOnHits(
      warningsIn(step.result?.watchpointNotes ?? []),
      newestWatchpointRow(listEvidence(db, id))?.detail ?? null,
    );
    if (warned.size > 0) return null;
    // A run with no commits has nothing to ship without its findings.
    if (builtNothing({ role: step.role, commits: await ownCommitCount(row) })) return null;
    const task = getTask(db, row.taskId);
    if (!(await opts.judge.ready(JudgeDecision.FindingSort, { projectId: task.projectId })))
      return null;
    const asking = new AbortController();
    ctl.acceptAbort = asking;
    if (ctl.stopReason !== null && ctl.stopReason !== 'paused') asking.abort();
    try {
      const request = findingSortRequest(
        {
          workstreamId: id,
          taskId: row.taskId,
          projectId: task.projectId,
          title: task.title,
          description: task.description,
          criteria: task.acceptanceCriteria,
          blockers,
        },
        asking.signal,
      );
      const answer = await opts.judge.assess(request);
      if (asking.signal.aborted) {
        if (answer.kind === 'answered')
          opts.state.write((ctx) => {
            recordJudgeOutcome(ctx, answer.callId, JudgeOutcome.Stopped);
          });
        if (stopRequested(ctl) === 'cancelled') {
          cancelNow(id, ctl.fence);
          return 'stop';
        }
        return leavesStateAlone(stopRequested(ctl)) ? 'stop' : null;
      }
      if (answer.kind !== 'answered') return null;
      const reading = request.read(answer.probabilities, answer.floor);
      return reading.answer === FindingSortAnswer.FollowUp
        ? { role: step.role, blockers, confidence: reading.confidence }
        : null;
    } finally {
      ctl.acceptAbort = null;
    }
  }

  /**
   * Asks the judge what a failed check with tries left does. Its answer when it reached the floor, null to keep
   * today's rule, and 'stop' when a stop ended the run while it was being asked.
   */
  async function judgeStepFailure(
    id: WorkstreamId,
    ctl: Control,
    subject: StepFailureSubject,
  ): Promise<StepFailureAnswer | null | 'stop'> {
    if (opts.judge.off) return null;
    const ready = await opts.judge.ready(JudgeDecision.StepFailure, {
      projectId: subject.projectId,
    });
    // A cancel that landed meanwhile must not be overwritten by a send-back.
    if (stopRequested(ctl) === 'cancelled') {
      cancelNow(id, ctl.fence);
      return 'stop';
    }
    if (!ready) return null;
    const asking = new AbortController();
    ctl.acceptAbort = asking;
    if (ctl.stopReason !== null && ctl.stopReason !== 'paused') asking.abort();
    try {
      const answer = await opts.judge.choose(stepFailureRequest(subject, asking.signal));
      if (asking.signal.aborted) {
        if (answer.kind === 'answered')
          opts.state.write((ctx) => {
            recordJudgeOutcome(ctx, answer.callId, JudgeOutcome.Stopped);
          });
        if (stopRequested(ctl) === 'cancelled') {
          cancelNow(id, ctl.fence);
          return 'stop';
        }
        return leavesStateAlone(stopRequested(ctl)) ? 'stop' : null;
      }
      if (answer.kind !== 'answered') return null;
      const floor = getJudgeConfig(db).decisions[JudgeDecision.StepFailure].floor;
      const choice = Object.values(StepFailureAnswer).find((a) => a === answer.choice);
      const acted = choice !== undefined && answer.confidence >= floor;
      opts.state.write((ctx) => {
        recordJudgeOutcome(
          ctx,
          answer.callId,
          acted ? JudgeOutcome.Acted : JudgeOutcome.BelowFloor,
        );
      });
      return acted ? choice : null;
    } finally {
      ctl.acceptAbort = null;
    }
  }

  /** After a read-only step's session: the next step in this lane, DONE, a rework, or a failure. */
  async function finishReadOnlyStep(
    id: WorkstreamId,
    ctl: Control,
    started: WorkstreamRow,
    ending: string,
    wrote: string,
  ): Promise<'next' | 'stop'> {
    const step = currentStep(started);
    const row = started;
    const docsOnly = await qaSkippedForDocs(id, ctl, row, step);
    // A sent-back step still holds its earlier result; only one a session of this step recorded counts.
    const floorSession = (sessionId: SessionId) =>
      (listSessions(db, id).find((x) => x.id === sessionId)?.sequence ?? 0) > step.sessionFloor;
    const recorded = step.result !== null && floorSession(step.result.sessionId);
    // The run's newest own commit the verdict judged, so a later round is shown what the fix changed.
    if (recorded && REVIEW_ROLES.includes(step.role) && step.result?.verdict != null) {
      let head: string | null = null;
      try {
        if (row.baseHead !== null)
          head = newestOwnCommit(await ownWork(ownDeps, row, checkoutOf(db, row), row.baseHead));
      } catch (err) {
        opts.logger.warn({ workstreamId: id, err }, "could not read the run's newest commit");
      }
      if (head !== null)
        opts.state.write((ctx) => {
          const current = getWorkstreamRow(ctx.tx, id);
          patchWorkstream(ctx, id, ctl.fence, {
            steps: current.steps.map((s, i) =>
              i === current.stepIndex && s.result ? { ...s, result: { ...s.result, head } } : s,
            ),
          });
        });
    }
    const earlierMove = recorded
      ? moveAfter(row.steps, row.stepIndex)
      : moveAfter(
          row.steps.map((s, i) => (i === row.stepIndex ? { ...s, result: null } : s)),
          row.stepIndex,
        );
    // A Review that approved while warning of a watched file sends the work back with the warning while its
    // rounds last: the file is what the builder would otherwise be asked about, and the lane can fix it first.
    // At the limit it approves as it said, and the card the work ships with leads with the warning.
    const warned =
      recorded && step.role === StepRole.Review && step.result?.verdict === Verdict.Approve
        ? warningsOnHits(
            warningsIn(step.result.watchpointNotes ?? []),
            newestWatchpointRow(listEvidence(db, id))?.detail ?? null,
          )
        : new Map<string, string>();
    const warnedBack =
      warned.size > 0 &&
      earlierMove.kind !== 'no_result' &&
      !atRoundLimit(
        step.sentBack,
        rowProcess(
          getTask(db, row.taskId).effectiveRigor,
          playbookInputs(db, row.projectId).playbook,
        ).reviewRounds,
      );
    const move: ReturnType<typeof moveAfter> = warnedBack
      ? { kind: 'send_back', to: sendBackTarget(row.steps, row.stepIndex) }
      : earlierMove;
    switch (move.kind) {
      case 'no_result': {
        // Sessions of this step since it started, or since the builder last retried it, that ended
        // their turn with no verdict: this one included.
        const floor = Math.max(step.sessionFloor, step.retryFloor ?? 0);
        const noVerdict = listSessions(db, id).filter(
          (s) => s.sequence > floor && s.exitReason === 'step_done',
        ).length;
        if (REVIEW_ROLES.includes(step.role) && noVerdict < NO_VERDICT_ENDINGS_ALLOWED) {
          // The first such ending is no judgment of the work: the review runs again, from its handoff when it wrote one.
          opts.logger.warn(
            { workstreamId: id, role: step.role, ending },
            'review ended without a verdict; running it once more',
          );
          opts.state.write((ctx) => {
            patchWorkstream(ctx, id, ctl.fence, { nextAction: freshAction(ctx.tx, id) });
          });
          return 'next';
        }
        // A review that wrote its findings but never recorded them: the card carries what it wrote, so
        // the builder can judge the work on it instead of rerunning the review.
        const gave = REVIEW_ROLES.includes(step.role) && wrote !== '';
        fail(
          id,
          ctl.fence,
          {
            kind: WorkstreamFailure.NoResult,
            reason: `The ${step.role} step ended without calling complete_step: ${ending}${gave ? ' What it wrote is on the card.' : ''}`,
          },
          gave
            ? {
                role: step.role,
                personaName: step.personaName,
                at: opts.clock.now().toISOString(),
                findings: parseFindings(wrote),
                structured: [],
                summary: wrote,
              }
            : undefined,
        );
        return 'stop';
      }
      case 'done':
      case 'advance':
        return finishApproved(id, ctl, row, step, {
          reason: (qaSkipped) =>
            `${step.role} approved${qaSkipped ? '; QA skipped: only docs changed' : ''}`,
          skipQa: docsOnly,
        });
      case 'send_back': {
        // A reviewer's rejections count against the rigor's rounds, read live; the gate's and the
        // builder's send-backs use `attempt`, which this never touches.
        const task = getTask(db, row.taskId);
        const { reviewRounds: rounds, fixBy } = rowProcess(
          task.effectiveRigor,
          playbookInputs(db, row.projectId).playbook,
        );
        if (atRoundLimit(step.sentBack, rounds)) {
          const result = step.result;
          const commits = await ownCommitCount(row);
          // An older row's rejection may carry no parsable finding; it still has the blocker the reviewer wrote.
          const blocking = result ? Math.max(1, blockingFindings(result).length) : 1;
          const rejection = result ? rejectionOf(step, result) : undefined;
          fail(
            id,
            ctl.fence,
            result && builtNothing({ role: step.role, commits })
              ? {
                  kind: WorkstreamFailure.NothingBuilt,
                  reason: nothingBuiltReason(result),
                }
              : {
                  kind: WorkstreamFailure.RejectedAtLimit,
                  // Counted by what was sent back, not by the rounds the rigor allows.
                  reason:
                    step.sentBack === 0
                      ? `The ${step.role} step rejected the work with ${String(blocking)} blocking finding${blocking === 1 ? '' : 's'}, and this task allows no fix round`
                      : `The ${step.role} step still reports ${String(blocking)} blocking finding${blocking === 1 ? '' : 's'}, after the work was sent back for changes ${String(step.sentBack)} time${step.sentBack === 1 ? '' : 's'} in this attempt`,
                  ...(rejection ? { words: rejection.words } : {}),
                },
            rejection?.review,
          );
          return 'stop';
        }
        // Blockers that can all wait are filed as tasks, and the work goes on as an approval's would.
        const sort = await sortRejection(id, ctl, row, step);
        if (sort === 'stop') return 'stop';
        if (sort !== null)
          return finishApproved(id, ctl, row, step, {
            reason: (qaSkipped) =>
              `${step.role} rejected; its blocking findings were filed as follow-ups${qaSkipped ? '; QA skipped: only docs changed' : ''}`,
            skipQa: docsOnly,
            record: (ctx) => {
              const followUps = fileFindingFollowUps(ctx, row.taskId, sort);
              const current = getWorkstreamRow(ctx.tx, id);
              patchWorkstream(ctx, id, ctl.fence, {
                steps: current.steps.map((s, i) =>
                  i === current.stepIndex && s.result
                    ? { ...s, result: { ...s.result, followUps } }
                    : s,
                ),
              });
            },
          });
        const target = row.steps[move.to];
        if (!target) return 'stop';
        // A row that fixes in the step's own session resumes it, on its own model and effort, so nothing
        // is escalated; `fixFresh` keeps what a fresh start at launch would still owe.
        const resumes = fixBy === FixBy.Resumed && target.providerSessionId !== undefined;
        const up = resumes
          ? {
              step: {
                ...target,
                reason: target.reason.includes(FIXING_IN_OWN_SESSION)
                  ? target.reason
                  : `${target.reason}; ${FIXING_IN_OWN_SESSION}`,
                fixFresh: FixFresh.Pending,
              },
              moved: false,
            }
          : withFixFresh(
              escalated(row, target, `the ${step.role} step rejected it`, ctl.accountId),
            );
        opts.state.write((ctx) => {
          if (up.moved && target.profileId)
            recordProfileOutcome(ctx, target.profileId, { firstPass: false, escalated: true });
          // The steps still to come are planned again for the rigor as it is now; the rejecting step and
          // every step before it stay, so the target and the pending fix's reviewer keep their places.
          const current = withCurrentPlan(ctx.tx, id, ctl.accountId);
          // The approval becomes the rejection it is: the warnings lead its notes, which the fix is briefed with.
          const rejecting = current.steps.map((s, i) =>
            warnedBack && i === current.stepIndex && s.result
              ? {
                  ...s,
                  result: {
                    ...s.result,
                    verdict: Verdict.Reject,
                    summary: withWarningFindings(s.result.summary, warned, MAX_STEP_SUMMARY),
                    // The same warnings as structured blockers, which are what the fix and the next round read.
                    findings: [
                      ...[...warned].map(([path, note]) => ({
                        blocking: true,
                        location: path.slice(0, 300),
                        text: `WARNING ${path}: ${note}`.slice(0, 600),
                        earlier: null,
                        fromFix: false,
                        newRisk: null,
                      })),
                      ...(s.result.findings ?? []),
                    ].slice(0, MAX_STEP_FINDINGS),
                  },
                }
              : s,
          );
          patchWorkstream(ctx, id, ctl.fence, {
            steps: countSendBack(
              sendBackSteps(rejecting, current.stepIndex, move.to, up.step, entryFor(ctx, id)),
              current.stepIndex,
              rounds,
            ),
            stepIndex: move.to,
            nextAction: {
              kind: 'revise',
              reviewStep: row.stepIndex,
              providerSessionId: resumes ? (target.providerSessionId ?? null) : null,
            },
            model: up.step.model,
            effort: up.step.effort,
          });
          ctx.emit({
            type: EventType.StepChanged,
            entityType: 'workstream',
            entityId: id,
            data: { stepIndex: move.to, role: target.role, sentBackBy: step.role },
          });
        });
        return 'next';
      }
    }
  }

  /**
   * Parks on `inboxId`, whatever state the workstream reached meanwhile. An answer that landed while
   * the session was stopping is already on the card, so the workstream re-queues with it right away.
   */
  function park(
    id: WorkstreamId,
    fence: number,
    inboxId: InboxItemId,
    providerSessionId: string | null,
  ): void {
    const nextAction: NextAction = { kind: 'answer', inboxId, providerSessionId };
    const answered = getInboxItem(db, inboxId).answer !== null;
    opts.state.write((ctx) => {
      const current = getWorkstreamRow(ctx.tx, id).state;
      if (current === S.Running)
        transitionWorkstream(ctx, id, {
          to: S.WaitingHuman,
          fence,
          reason: `parking on ${inboxId}`,
        });
      if (answered)
        transitionWorkstream(ctx, id, {
          to: S.Queued,
          fence,
          patch: { nextAction },
          reason: 'answered while parking',
        });
      else patchWorkstream(ctx, id, fence, { nextAction });
      clearLease(ctx, id);
    });
    if (!answered)
      void yieldClaimsWhileWaiting({ state: opts.state, git: opts.git }, id, inboxId).catch(
        (error: unknown) => {
          opts.logger.warn(
            { component: 'runner', workstreamId: id, err: String(error) },
            'could not let go of the claims of a task waiting on an answer',
          );
        },
      );
  }

  /**
   * A step that reported it can't go on ends its turn holding only its branch. An open one-way-door
   * question is the card it waits on; with none, a held card says why and lists the skipped calls. A
   * question already answered sends the run straight back with the answer, as `park` does. An onboarding
   * repair with no question raises no held card: its task is hidden, so it is left Verifying, as ended.
   */
  function holdBlocked(
    id: WorkstreamId,
    fence: number,
    outcome: Extract<Outcome, { kind: 'blocked' }>,
  ): void {
    const afterCommit = opts.state.write((ctx) => {
      const run = getWorkstreamRow(ctx.tx, id);
      // Asked by any session of the step, as `report_blocked` reads it.
      const question = unassumedQuestionOf(ctx.tx, id, stepStartedAt(ctx.tx, run) ?? '');
      const card = question === undefined ? undefined : getInboxItem(ctx.tx, question.inboxId);
      if (question !== undefined && card?.answer != null) {
        // The answer landed before the turn ended: it is delivered, not held.
        transitionWorkstream(ctx, id, {
          to: S.Queued,
          fence,
          patch: {
            nextAction: {
              kind: 'answer',
              inboxId: card.id,
              providerSessionId: outcome.providerSessionId,
            },
          },
          reason: 'answered while ending its turn',
        });
        clearLease(ctx, id);
        settleAssumption(ctx, question.id, {
          outcome: AssumptionOutcome.Delivered,
          answer: card.answer.choice,
          changeTaskId: null,
        });
        return null;
      }
      if (question === undefined && onboardingProjectOf(ctx.tx, run.taskId) !== null) {
        transitionWorkstream(ctx, id, {
          to: S.Verifying,
          fence,
          reason: 'the setup session reported it is blocked',
        });
        return null;
      }
      const next: NextAction =
        question === undefined
          ? {
              kind: 'held',
              cause: HoldCause.Blocked,
              inboxId: raiseHeldCard(ctx, run, outcome.reason).id,
              providerSessionId: outcome.providerSessionId,
            }
          : {
              kind: 'held',
              cause: HoldCause.OneWayDoor,
              inboxId: question.inboxId,
              providerSessionId: outcome.providerSessionId,
            };
      return holdOnBranch(
        { state: opts.state, git: opts.git, logger: opts.logger },
        ctx,
        id,
        fence,
        {
          next,
          reason: question === undefined ? HELD_BLOCKED_REASON : HELD_ONE_WAY_DOOR_REASON,
        },
      );
    });
    afterCommit?.();
  }

  /** Back to the queue with the next action as it was, and the lease released. */
  const taskTitleOf = (workstreamId: WorkstreamId): string =>
    getTask(db, getWorkstreamRow(db, workstreamId).taskId).title;

  /** The claims taken from `id` while it was queued, for its brief, each named by the taking task's title. */
  const takenForBrief = (id: WorkstreamId): TakenWhileQueued[] =>
    takenFrom(db, id).map((record) => ({ title: taskTitleOf(record.to), claims: record.claims }));

  function requeue(id: WorkstreamId, ctl: Control, pausedFor: string, queuedFor: string): void {
    opts.state.write((ctx) => {
      // Going back to the queue by way of PAUSED_LIMIT keeps the pause on the run's record.
      transitionWorkstream(ctx, id, { to: S.PausedLimit, fence: ctl.fence, reason: pausedFor });
      transitionWorkstream(ctx, id, { to: S.Queued, fence: ctl.fence, reason: queuedFor });
      clearLease(ctx, id);
    });
  }

  /** Whether the session's latest `wait_on_prerequisite` answer told it to wait. */
  function toldToWait(sessionId: SessionId): boolean {
    const latest = listSessionToolOpResults(db, sessionId, McpToolName.WaitOnPrerequisite).at(-1);
    // The stored result is JSON read back from the database: a boundary, so parse it.
    return McpToolOutputs.wait_on_prerequisite.safeParse(latest).data?.waiting === true;
  }

  /**
   * Whether the run's last session left it waiting on a prerequisite: it was told to wait, or the run
   * parked on one after it began. Read from what is recorded, so it still holds after a restart or a
   * Retry that has started no session since.
   */
  function waitedOnPrerequisite(id: WorkstreamId): boolean {
    const last = listSessions(db, id).at(-1);
    return (
      last !== undefined &&
      (toldToWait(last.id) || parkedOnPrerequisiteSince(db, id, last.startedAt))
    );
  }

  /**
   * Whether the session that just ended left its task waiting on a prerequisite (`wait_on_prerequisite`
   * adds a dependency mid-run; every dependency a run launched with was done). The run goes back to the
   * queue, which the scheduler holds on a dependency wait until the prerequisite lands, and its next
   * session continues from the last handoff. One told to wait parks even with nothing left to wait for:
   * its work has landed, and only the next launch brings it into the checkout. The step is not finished
   * and nothing is verified or checked against the acceptance criteria, which the run never attempted.
   */
  function parkedOnPrerequisite(id: WorkstreamId, ctl: Control): boolean {
    const row = getWorkstreamRow(db, id);
    const waits = dependencyWaits(db, row.taskId);
    const last = listSessions(db, id).at(-1);
    if (waits.length === 0 && (last === undefined || !toldToWait(last.id))) return false;
    const on = waits.length === 0 ? 'work that has landed' : waits.map((w) => w.title).join(', ');
    opts.state.write((ctx) => {
      transitionWorkstream(ctx, id, {
        to: S.PausedLimit,
        fence: ctl.fence,
        patch: { nextAction: carryingUndelivered(ctx.tx, id, freshAction(ctx.tx, id)) },
        reason: `${PREREQUISITE_PARK_REASON}: ${on}`,
      });
      transitionWorkstream(ctx, id, {
        to: S.Queued,
        fence: ctl.fence,
        reason: waits.length === 0 ? 'starts again on the base' : `waits for ${on}`,
      });
      // The prerequisite usually works in the same area, so a waiting run holds nothing or it could
      // never start; the launch takes the claims again. A lane run keeps them over its files until
      // the scheduler's park puts them out and releases.
      if (laneBranchOf(getWorkstreamRow(ctx.tx, id)) === null) releaseClaims(ctx, id);
      clearLease(ctx, id);
    });
    return true;
  }

  /**
   * Whether the session that just handed off was parked on a claim another run holds (request_claim
   * parks a wait that outlasts its slice). The run goes back to the queue and opens no session while it
   * waits; a lane run keeps its claims until the scheduler's park puts its files out and releases them,
   * so it cannot hold a claim the other run asks for. The scheduler launches it once the claim frees,
   * taking that claim with its task's areas.
   */
  function parkedOnClaim(id: WorkstreamId, ctl: Control): boolean {
    const parks = parkedClaims(db, id);
    if (parks.length === 0) return false;
    const on = parks.map((park) => `${park.kind} ${park.name}`).join(', ');
    opts.state.write((ctx) => {
      transitionWorkstream(ctx, id, {
        to: S.PausedLimit,
        fence: ctl.fence,
        patch: { nextAction: carryingUndelivered(ctx.tx, id, freshAction(ctx.tx, id)) },
        reason: `waiting on a claim: ${on}`,
      });
      transitionWorkstream(ctx, id, {
        to: S.Queued,
        fence: ctl.fence,
        reason: `waits for ${on}`,
      });
      if (laneBranchOf(getWorkstreamRow(ctx.tx, id)) === null) releaseClaims(ctx, id);
      clearLease(ctx, id);
    });
    return true;
  }

  function settle(id: WorkstreamId, ctl: Control, outcome: Terminal): void {
    const row = getWorkstreamRow(db, id);
    if (
      row.state === S.WaitingHuman &&
      outcome.kind !== 'parked' &&
      !(outcome.kind === 'stopped' && outcome.reason === 'cancelled')
    ) {
      // The acceptance and Look cards are the builder's to read; the run never waits on them.
      const open = openItemsForWorkstream(db, id).find(
        (i) => i.kind !== InboxKind.Acceptance && i.kind !== InboxKind.Watchpoint,
      );
      if (open) {
        park(id, ctl.fence, open.id, outcome.providerSessionId);
        return;
      }
    }
    switch (outcome.kind) {
      case 'stopped':
        if (outcome.reason === 'cancelled') cancelNow(id, ctl.fence);
        if (outcome.reason === 'paused')
          settle(id, ctl, {
            kind: 'paused',
            until: null,
            providerSessionId: outcome.providerSessionId,
          });
        return;
      case 'paused': {
        const nextAction = carryingUndelivered(
          db,
          id,
          keepingFeedback(
            row.nextAction,
            outcome.providerSessionId
              ? {
                  kind: 'resume',
                  providerSessionId: outcome.providerSessionId,
                  reason: 'the usage limit reset',
                }
              : freshAction(db, id),
          ),
        );
        opts.state.write((ctx) => {
          transitionWorkstream(ctx, id, {
            to: S.PausedLimit,
            fence: ctl.fence,
            patch: { nextAction, pausedUntil: outcome.until?.toISOString() ?? null },
            reason: 'usage limit',
          });
          clearLease(ctx, id);
        });
        return;
      }
      case 'held':
        opts.state.write((ctx) => {
          transitionWorkstream(ctx, id, {
            to: S.PausedLimit,
            fence: ctl.fence,
            // The next action is kept: the lane resumes exactly where it stopped once the account does.
            patch: {
              pausedUntil: outcome.until?.toISOString() ?? null,
              nextAction: carryingUndelivered(
                ctx.tx,
                id,
                keepingFeedback(
                  getWorkstreamRow(ctx.tx, id).nextAction,
                  outcome.providerSessionId
                    ? {
                        kind: 'resume',
                        providerSessionId: outcome.providerSessionId,
                        reason: 'the account resumed',
                      }
                    : getWorkstreamRow(ctx.tx, id).nextAction,
                ),
              ),
            },
            reason: outcome.refusal
              ? `account refused: ${outcome.refusal.problem}`
              : 'the account is paused',
          });
          clearLease(ctx, id);
        });
        if (outcome.refusal) {
          // The account the session ran on, which a move can make differ from the project's own.
          const lane = getProject(db, getWorkstreamRow(db, id).projectId);
          opts.accounts.refused(getAccountRow(db, ctl.accountId), lane.id, outcome.refusal);
        }
        return;
      case 'awaiting_profiles':
        requeue(id, ctl, 'the model catalogue has not been read yet', 'waiting for model profiles');
        // Without this the scheduler would claim the row again on every tick.
        opts.modelWait?.hold(getAccountRow(db, ctl.accountId));
        return;
      case 'unready': {
        requeue(
          id,
          ctl,
          `account not ready: ${outcome.refusal.problem}`,
          'waiting for the account to be ready',
        );
        // The scheduler holds it there until the preparer makes the account ready.
        const lane = getProject(db, row.projectId);
        opts.accounts.prepare(getAccountRow(db, ctl.accountId), lane.id);
        return;
      }
      case 'parked':
        park(id, ctl.fence, outcome.inboxId, outcome.providerSessionId);
        return;
      case 'blocked':
        holdBlocked(id, ctl.fence, outcome);
        return;
      case 'closed':
        // Only a pass task's session closes; one that is no longer a page's is retried as after a crash.
        settle(id, ctl, {
          kind: 'crashed',
          message: 'the session closed',
          providerSessionId: outcome.providerSessionId,
        });
        return;
      case 'refused':
      case 'background_hung':
        if (outcome.kind === 'refused' && outcome.beforeFirstTurn) {
          waitToStartAgain(id, ctl, outcome);
          return;
        }
        // A retry would hang the same way, and the work it left is for the builder to see.
        fail(id, ctl.fence, {
          kind:
            outcome.kind === 'refused'
              ? (outcome.failure ?? WorkstreamFailure.SessionFailed)
              : WorkstreamFailure.SessionFailed,
          reason: outcome.message,
        });
        return;
      case 'crashed': {
        if (outcome.beforeFirstTurn) {
          waitToStartAgain(id, ctl, outcome);
          return;
        }
        const attempts = row.recoveryAttempts + 1;
        if (attempts > opts.limits.maxRecoveryAttempts) {
          fail(id, ctl.fence, {
            kind: WorkstreamFailure.SessionFailed,
            reason: `The session failed ${String(attempts)} times; last error: ${outcome.message}`,
          });
          return;
        }
        const nextAction = carryingUndelivered(
          db,
          id,
          nextActionAfterCrash(
            row.nextAction,
            outcome.providerSessionId,
            latestHandoffForStep(db, row),
          ),
        );
        opts.state.write((ctx) => {
          transitionWorkstream(ctx, id, {
            to: S.Queued,
            fence: ctl.fence,
            patch: { nextAction, recoveryAttempts: attempts },
            reason: `retrying after a crash: ${outcome.message.slice(0, 200)}`,
          });
          clearLease(ctx, id);
        });
      }
    }
  }

  /**
   * A session ended before the adapter sent any prompt, on a cause that may pass: the run goes back to the
   * queue with its next action and its recovery attempts as they were, and the scheduler holds it for
   * `startWait`. The account's card says what is wrong; nothing ran, so the daily ceiling is not charged.
   */
  function waitToStartAgain(
    id: WorkstreamId,
    ctl: Control,
    outcome: Extract<Terminal, { kind: 'crashed' | 'refused' }>,
  ): void {
    const row = getWorkstreamRow(db, id);
    opts.state.write((ctx) => {
      transitionWorkstream(ctx, id, {
        to: S.Queued,
        fence: ctl.fence,
        reason: `waiting to start the session again: ${outcome.message.slice(0, 200)}`,
      });
      clearLease(ctx, id);
    });
    const account = getAccountRow(db, ctl.accountId);
    opts.accounts.startFailed(account, row.projectId, {
      cause: outcome.message,
      // The session just ended is recorded by `finishSession`, so it is already among the waits.
      asks: startWait(db, id).waits >= START_WAITS_BEFORE_ASK,
    });
  }

  /**
   * A pass task's session ended between turns (Workbench spec §6.3): a message no turn took queues the
   * page to start a turn with it, resuming the session that ended, and withdraws its item; otherwise
   * the page waits for the builder as it was, its lane freed.
   */
  function closeBetweenTurns(
    id: WorkstreamId,
    ctl: Control,
    providerSessionId: string | null,
  ): void {
    opts.state.write((ctx) => {
      queueUntaken(ctx, id, ctl.fence, providerSessionId);
      clearLease(ctx, id);
    });
  }

  /**
   * Settles how a pass task's session ended, where that differs from any other lane's; false leaves
   * it to `settle`. A page between turns, Ready or on its failed turn's flag, keeps waiting for the
   * builder whatever ended its session, but a cancel.
   */
  async function settlePage(id: WorkstreamId, ctl: Control, outcome: Terminal): Promise<boolean> {
    if (!passOfWorkstream(db, id)) return false;
    if (outcome.kind === 'stopped' && outcome.reason === 'cancelled') return false;
    if (ctl.builderStop)
      await stopTurn(id, ctl.fence, outcome.providerSessionId ?? lastProviderSession(id));
    const row = getWorkstreamRow(db, id);
    if (ctl.builderStop && row.state === S.Queued) {
      opts.state.write((ctx) => {
        clearLease(ctx, id);
      });
      return true;
    }
    if (row.state === S.WaitingHuman && row.nextAction.kind === 'pass_review') {
      closeBetweenTurns(id, ctl, outcome.providerSessionId);
      return true;
    }
    const attempts = row.recoveryAttempts + 1;
    const failure =
      outcome.kind === 'refused' || outcome.kind === 'background_hung'
        ? outcome.message
        : outcome.kind === 'crashed' && attempts > opts.limits.maxRecoveryAttempts
          ? `The session failed ${String(attempts)} times; last error: ${outcome.message}`
          : null;
    if (failure !== null) {
      await failTurn(id, ctl, failure, outcome.providerSessionId);
      return true;
    }
    // A session the runner closed with its turn still open goes on from that turn.
    if (outcome.kind === 'stopped' && outcome.reason === 'closed')
      settle(id, ctl, {
        kind: 'crashed',
        message: 'the session was closed during its turn',
        providerSessionId: outcome.providerSessionId,
      });
    else return false;
    return true;
  }

  /** Closes the page's open turn as stopped, if one is open: its work kept, and nothing Ready. */
  async function stopTurn(
    id: WorkstreamId,
    fence: number | null,
    providerSessionId: string | null,
  ): Promise<void> {
    await endTurnSteps(passWork, {
      workstreamId: id,
      ending: PassTurnEnding.Stopped,
      reply: null,
      fence,
      providerSessionId,
      reason: '',
    });
  }

  /**
   * A pass task's turn that cannot go on (Workbench spec §6.2): it closes as failed, its work kept
   * and its page still claimed, and the page waits on a flag whose Retry Turn sends the builder's
   * message again. A pass lane never fails.
   */
  async function failTurn(
    id: WorkstreamId,
    ctl: Control,
    reason: string,
    providerSessionId: string | null,
  ): Promise<void> {
    await endTurnSteps(passWork, {
      workstreamId: id,
      ending: PassTurnEnding.Failed,
      reply: null,
      fence: ctl.fence,
      providerSessionId,
      reason,
    });
  }

  /** Settles the lane's ending: a pass task's own way first, else as any lane's. */
  async function settleLane(id: WorkstreamId, ctl: Control, outcome: Terminal): Promise<void> {
    if (await settlePage(id, ctl, outcome)) return;
    const pausing =
      outcome.kind === 'paused' ||
      outcome.kind === 'held' ||
      (outcome.kind === 'stopped' && outcome.reason === 'paused');
    // A pass turn holds no shared area across a usage pause: what it changed is kept on the chain
    // and the area released, and the resumed turn asks for it again.
    if (pausing && passOfWorkstream(db, id))
      await closeHoldsOf(passWork, id).catch((error: unknown) => {
        opts.logger.warn(
          { workstreamId: id, err: error instanceof Error ? error.message : String(error) },
          'the paused turn’s shared changes were not kept; start-up keeps them',
        );
      });
    settle(id, ctl, outcome);
  }

  /**
   * The step as it launches on `account`: the planned model if the account still offers it, else the step's
   * setting applied to what the account offers now. A changed step is saved with the workstream's model and
   * effort, so the plan shows what ran.
   */
  function resolvedStep(
    id: WorkstreamId,
    ctl: Control,
    row: WorkstreamRow,
    step: WorkstreamStep,
    account: AccountRow,
    accountModels: readonly AccountModelDto[],
  ): WorkstreamStep {
    const resolved = resolveOn(row, step, account, accountModels);
    // With nothing to run the step keeps what was planned, so a later resolve can say why it changed.
    if (resolved === step || isModelTier(resolved.model)) return resolved;
    opts.state.write((ctx) => {
      patchWorkstream(ctx, id, ctl.fence, {
        model: resolved.model,
        effort: resolved.effort,
        ...(row.steps.length > 0
          ? { steps: row.steps.map((s, i) => (i === row.stepIndex ? resolved : s)) }
          : {}),
      });
    });
    return resolved;
  }

  /** An escalated step, marked as having stepped up for the send-back that made it. */
  function withFixFresh(up: { step: WorkstreamStep; moved: boolean }): {
    step: WorkstreamStep;
    moved: boolean;
  } {
    return { ...up, step: { ...up.step, fixFresh: FixFresh.Done } };
  }

  /**
   * Records the provider session that ran step `stepIndex`, so a send-back can resume it. It re-reads the
   * workstream's steps inside the write and changes only that field: the steps the launch read earlier
   * may since have been saved with another model.
   */
  function rememberStepSession(
    ctx: WriteContext,
    id: WorkstreamId,
    stepIndex: number,
    providerSessionId: string,
    fence: number | null,
  ): void {
    const current = getWorkstreamRow(ctx.tx, id);
    if (current.stepIndex !== stepIndex || current.steps[stepIndex] === undefined) return;
    patchWorkstream(ctx, id, fence, {
      steps: current.steps.map((s, i) => (i === stepIndex ? { ...s, providerSessionId } : s)),
    });
  }

  /** The step as it would launch on `account` with the models it lists now, saving nothing. */
  function resolveOn(
    row: WorkstreamRow,
    step: WorkstreamStep,
    account: AccountRow,
    accountModels: readonly AccountModelDto[],
  ): WorkstreamStep {
    const project = getProject(db, row.projectId);
    const inputs = routingInputs(db, {
      accountId: account.id,
      harness: requireProjectHarness(project, account),
    });
    // A step whose model the account refused starts over in that model's tier.
    const plannedTier = findModelProfileOfModel(db, step.model)?.tier ?? undefined;
    const own = getTask(db, row.taskId);
    // A pass's page runs on what the builder picked for the pass, whatever its task asks for.
    const pass = passOfWorkstream(db, row.id);
    const task = pass ? withPassChoice(own, getPassChoice(db, pass.id), inputs.profiles) : own;
    // The effort and fallback rung the playbook gives this role now; the step keeps what it was planned with.
    const resolved = resolveSteps({
      rigor: task.effectiveRigor,
      taskKinds: task.kinds,
      ...playbookInputs(db, project.id),
    }).find((s) => s.role === step.role);
    return resolveStep(step, account, inputs.profiles, accountModels, {
      plannedTier,
      task,
      project,
      effort: resolved?.effort ?? null,
      fallback: resolved?.fallback ?? null,
      tierOverrides: inputs.tierOverrides,
    });
  }

  /**
   * A session ended because its account cannot run the model. The model is marked unusable on the account
   * until the account's list changes (a mark from an error's wording alone ends sooner: see `ModelMarkBasis`),
   * and a card says so; the lane then starts over, and the step takes the
   * tier's next model. An account with no row for the model (it lists none) records nothing, so the lane
   * would ask for the same model again: it fails instead.
   */
  function refuseModel(
    id: WorkstreamId,
    ctl: Control,
    outcome: Extract<Outcome, { kind: 'model_refused' }>,
  ): 'retry' | 'stop' {
    const row = getWorkstreamRow(db, id);
    const account = getAccountRow(db, ctl.accountId);
    const mark = markModelUnusable(opts, account.id, outcome.model, outcome.basis);
    const marked = mark !== null;
    // Another lane may have marked the model already: this one retries whenever choosing again, with the
    // model now unusable, gives another model, and stops only when it would be asked for the same one.
    const again = resolveOn(row, currentStep(row), account, listAccountModels(db, account.id));
    const retry = again.model !== outcome.model;
    const marking = `10db marked ${outcome.model} unusable on ${account.label}`;
    const lead =
      mark === null
        ? `${account.label} no longer lists ${outcome.model}, so 10db could not mark it unusable`
        : mark.endsAt !== null
          ? // The words alone cannot tell a refusal from a config error, so one later session settles the mark.
            `${marking} until ${mark.endsAt}, because the error’s wording named it; after that one session tries it again, and if it is refused the same way it stays unusable until the account's model list changes`
          : outcome.basis === ModelMarkBasis.Wording
            ? `${account.label} refused ${outcome.model} the same way again, so ${marking} until the account's model list changes`
            : `${marking} until the account's model list changes`;
    // A tier name is no model: the account has none left that 10db may run, and its next session holds it.
    const nothingLeft = isModelTier(again.model);
    const title = `${account.label} cannot run ${outcome.model}`;
    const foldKey = `model-refused:${account.id}:${outcome.model}`;
    if (retry && !nothingLeft) {
      // 10db is already running the step on another model: nothing is asked, so it is a notice on the task.
      opts.inbox.notice({
        tier: CardTier.Notice,
        projectId: row.projectId,
        taskId: row.taskId,
        key: foldKey,
        tone: 'warning',
        line: title,
        body: `${outcome.message}. ${lead}, and is running the step on ${again.model}.`,
      });
    } else {
      opts.inbox.flag({
        projectId: row.projectId,
        workstreamId: id,
        tier: CardTier.Ask,
        urgency: Urgency.High,
        // The account's models are in Settings; answering the card closes it.
        closesWhen: BY_ANSWER,
        decision: decidedByBuilder(BuilderOwns.OutOfMoves),
        detail: {
          [CARD_OPENS]: { to: 'settings', section: 'accounts', label: 'Open Account Settings' },
        },
        title: fitTitle("A task needs a model its account can't run"),
        brief: {
          happened: 'The account refused the model, and none it lists is left for this step.',
          yours:
            'The models an account may run are set in Settings › Accounts, so only you can free this step.',
          did: marked ? ['Marked the model unusable on the account.'] : [],
          ifLeft: 'The task stays stopped until the account has a model it can run.',
        },
        body: !retry
          ? `${outcome.message}. ${marked ? `10db marked ${outcome.model} unusable on ${account.label}, but` : `${account.label} lists no models, so 10db cannot mark ${outcome.model} unusable, and`} it would still choose ${outcome.model} for the step, so it stopped the task instead of asking for it again. Name a model for each tier in the account's settings.`
          : `${outcome.message}. ${lead}, and ${account.label} has nothing left to run the step on.`,
        foldKey,
      });
    }
    if (retry) return 'retry';
    // A pass task's turn fails in its own way, and the lane never does.
    if (passOfWorkstream(db, id)) return 'stop';
    opts.state.write((ctx) => {
      failIn(ctx, id, ctl.fence, row, {
        kind: WorkstreamFailure.SessionFailed,
        reason: outcome.message,
      });
    });
    return 'stop';
  }

  /**
   * A session takes things before its event loop's `finally` stands to free them: a QA step's lease on
   * its copy's app, the account's start, the lane's temp dir, the agent's process. Each is added to
   * `held` as it is taken, and a throw frees them newest first, so the process is gone before its temp
   * dir is. Each release is safe to run twice and never rejects. A `return` before the loop releases
   * for itself.
   */
  async function runSession(id: WorkstreamId, ctl: Control): Promise<Outcome> {
    const held: Release[] = [];
    try {
      return await runSessionBody(id, ctl, held);
    } catch (error) {
      for (const release of held.reverse()) await release();
      throw error;
    }
  }

  async function runSessionBody(id: WorkstreamId, ctl: Control, held: Release[]): Promise<Outcome> {
    const row = withFreshFixEscalated(id, ctl);
    // An onboarding repair's session reaches no Docker: its sandbox and its judge are told the project has none on,
    // so a `docker` call is refused. It proves only through `prove_app`, which runs in a copy of the runtime's.
    const repairs = onboardingProjectOf(db, row.taskId) !== null;
    const recorded = getProject(db, row.projectId);
    const project = repairs ? { ...recorded, sandboxDocker: false } : recorded;
    const checkout = checkoutOf(db, row);
    const task = getTask(db, row.taskId);
    // A page of a pass (Workbench spec §6.2): its session runs turn after turn, each from a builder message.
    const pass = passOfWorkstream(db, id) ?? null;
    // A copy's setup session is a short errand in a throwaway copy, not an implementer's task: it runs the
    // app's commands on the port 10db picked for the pass and is briefed with no craft skills or role text.
    const setupPass = copySetupPassOf(db, task.id);
    // The same errand rules hold for an onboarding repair: a short session with no craft skills, persona text or
    // watchpoints, on the guard's project-scoped hazards, handing off at the high ceiling.
    const setupLane = setupPass !== null || repairs;
    // What the builder watches in a pass (its pages and its copy's setup) starts on an overloaded Mac, as
    // the scheduler lets it: only an update's drain holds such a lane.
    const startHold = startHoldFor(opts, { watched: pass !== null || setupLane });
    // What a shared checkout held uncommitted before the task first ran is someone else's work. Once
    // any session has run for the task (a pass page's, or one from before the record existed), what
    // the checkout holds may be the task's own, and a checkout that can't be read is not known to
    // hold anyone else's: either way nothing is recorded as theirs, so every change stays the task's.
    if (pass === null && getTaskStartDirt(db, task.id) === null) {
      const entries = taskHasRunASession(db, task.id)
        ? []
        : await readStartDirt(opts.git, checkout).catch((error: unknown) => {
            opts.logger.warn(
              { workstreamId: id, err: error instanceof Error ? error.message : String(error) },
              "the checkout's uncommitted paths could not be read when the task first launched",
            );
            return [];
          });
      opts.state.write((ctx) => {
        recordTaskStartDirt(ctx, task.id, entries);
      });
    }
    const fresh = actionOnAnotherAccount(id, ctl, row) ?? reviseAfterModelDrift(id, ctl, row);
    // A Codex thread the lane resumes with a builder message pushed to it and never seen taken is read
    // back first (Workbench spec §12): what it took is delivered, never sent again, and a thread that
    // can't be read gives way to a fresh session, which is sent the message again. A stop ends the read.
    let readBack: ReadBack | null = null;
    if (fresh === null) {
      // The read runs in the pair the thread's own session ran on; a thread with no session row is read
      // on the pair the lane resumes on.
      const thread = resumedSessionOf(row.nextAction);
      const ran = thread === null ? undefined : getSessionByProviderId(db, id, thread);
      const readAccount = getAccountRow(db, ran?.accountId ?? ctl.accountId);
      const reading = new AbortController();
      ctl.holdAbort = reading;
      try {
        readBack = await readBackThread(
          { state: opts.state, adapter: opts.adapter, launcher: opts.launcher },
          {
            workstreamId: id,
            fence: ctl.fence,
            taskId: task.id,
            account: readAccount,
            harness: ran?.provider ?? requireProjectHarness(project, readAccount),
            cwd: checkout,
            action: row.nextAction,
            onUnread: nextActionOnAnotherAccount(
              row.nextAction,
              latestHandoffForStep(db, row),
              outstandingFixEvidence(db, row),
            ),
            signal: reading.signal,
          },
        );
      } finally {
        ctl.holdAbort = null;
      }
      const stoppedReading = stopRequested(ctl);
      if (stoppedReading || readBack.kind === 'stopped')
        return {
          kind: 'stopped',
          reason: stoppedReading ?? 'closed',
          providerSessionId: resumedSessionOf(row.nextAction),
        };
    }
    const planned = fresh ?? (readBack?.kind === 'read' ? readBack.action : row.nextAction);
    // A pass task's session starts from the oldest message no turn has taken, whatever it was queued for.
    const action = pass
      ? turnMessageFirst(
          db,
          task.id,
          withUndelivered(planned, untakenMessages(db, task.id)[0] ?? null),
        )
      : planned;
    const step = currentStep(row);
    const persona = step.personaId ? getPersona(db, step.personaId) : null;
    const priorResults = row.steps.flatMap((s, i) =>
      i !== row.stepIndex && s.result
        ? [{ role: s.role, personaName: s.personaName, result: s.result }]
        : [],
    );
    const reviser = action.kind === 'revise' ? row.steps[action.reviewStep] : undefined;
    const readOnly = step.tools === ToolAccess.ReadOnly;
    // Work with no batch commits on one branch for its whole life: the one HEAD names as its first
    // session starts. A lane that switches branches later can't move its commits elsewhere. A run
    // that commits on a lane branch of its own until it lands has it pinned here too.
    if (row.batchId === null && row.branch === null) {
      const branch = await opts.git.currentBranch(checkout);
      if (branch !== null)
        opts.state.write((ctx) => {
          const laneBranch = laneBranchFor(ctx.tx, row);
          patchWorkstream(ctx, id, ctl.fence, {
            branch,
            ...(laneBranch === null ? {} : { laneBranch }),
          });
        });
    }
    const baseHead = row.baseHead ?? (await opts.git.head(checkout));
    const evalSnapshot = evalSnapshotAt(row);
    // The task's cited plan anchors are checked against this base before the pack reads them; a
    // failure leaves them "not checked yet" in the brief and never stops the session.
    await checkTaskAnchors(
      { git: opts.git, state: opts.state },
      { workstreamId: id, taskId: task.id, repo: checkout, rev: baseHead },
    ).catch((error: unknown) => {
      opts.logger.warn({ workstreamId: id, err: error }, 'the plan anchor check failed');
    });
    // A stop that landed while the head was read finds no handle to stop, so it is honoured here.
    // A stop before any session launched leaves the saved action as it is, so the provider session it
    // names stays the one the lane resumes.
    const savedResumeId = resumedSessionOf(row.nextAction);
    if (ctl.stopReason)
      return { kind: 'stopped', reason: ctl.stopReason, providerSessionId: savedResumeId };
    // So does a move: the account the lane read before the await may not be the project's now.
    if (pairMoved(ctl, row.projectId)) return { kind: 'moved' };
    // An overloaded Mac starts no session: wait for it, unless a stop ends the wait first.
    if (startHold) {
      const holding = new AbortController();
      ctl.holdAbort = holding;
      ctl.parked = true;
      try {
        await waitOutHold(
          { ...opts, hold: startHold },
          { id, signal: holding.signal, what: 'session' },
        );
      } finally {
        ctl.holdAbort = null;
        ctl.parked = false;
      }
      const stoppedWhileHeld = stopRequested(ctl);
      if (stoppedWhileHeld)
        return { kind: 'stopped', reason: stoppedWhileHeld, providerSessionId: savedResumeId };
      if (pairMoved(ctl, row.projectId)) return { kind: 'moved' };
    }
    // The page's before picture is taken before the session can edit it, unless a stop ends the wait.
    if (opts.awaitBeforePicture) {
      const waiting = new AbortController();
      ctl.holdAbort = waiting;
      opts.holdWaits?.pictureBefore?.(id);
      try {
        await opts.awaitBeforePicture(task, waiting.signal);
      } finally {
        ctl.holdAbort = null;
        opts.holdWaits?.endPictureBefore?.(id);
      }
      const stoppedWhileWaiting = stopRequested(ctl);
      if (stoppedWhileWaiting)
        return { kind: 'stopped', reason: stoppedWhileWaiting, providerSessionId: savedResumeId };
      if (pairMoved(ctl, row.projectId)) return { kind: 'moved' };
    }
    // Each fresh build attempt reads its Linear issue again, since comments and blockers move between attempts.
    // It is read before the start gate, so the wait holds no slot, and a stop ends it at once.
    let linearIssue: LinearSnapshot | null = null;
    if (opts.linearSnapshot !== undefined && action.kind === 'start' && !readOnly) {
      const reading = new AbortController();
      ctl.holdAbort = reading;
      try {
        linearIssue = await Promise.race([
          opts.linearSnapshot(row.taskId),
          new Promise<null>((resolve) => {
            reading.signal.addEventListener('abort', () => {
              resolve(null);
            });
          }),
        ]);
      } finally {
        ctl.holdAbort = null;
      }
      const stoppedWhileReading = stopRequested(ctl);
      if (stoppedWhileReading)
        return { kind: 'stopped', reason: stoppedWhileReading, providerSessionId: savedResumeId };
      if (pairMoved(ctl, row.projectId)) return { kind: 'moved' };
    }
    const answeredItem = action.kind === 'answer' ? getInboxItem(db, action.inboxId) : null;
    const resumeId = resumedSessionOf(action);
    const claims = () => activeClaims(db, id).map((c) => ({ kind: c.kind, name: c.name }));
    const permission =
      answeredItem?.kind === InboxKind.Permission ? permissionAnswer(answeredItem) : null;
    // An approved mock-up picture is one of the task's files before the brief names where the lane reads it.
    pinApprovedMockupImages(opts, task.id, (err) => {
      opts.logger.warn(
        { workstreamId: id, err },
        "could not keep one of the task's approved mock-up pictures",
      );
    });
    const contextPack = buildContextPack(db, getWorkstream(db, id), undefined, {
      base: baseHead,
    });
    // A fresh session that takes the builder's answer to a fix still needs the failure it was fixing.
    const evidenceId =
      action.kind === 'fix'
        ? action.evidenceId
        : action.kind === 'answer' && action.providerSessionId === null
          ? outstandingFixEvidence(db, row)
          : null;
    const evidence = evidenceId ? getEvidence(db, evidenceId) : null;
    const denialsToTell = () =>
      denialsForLane(deniedPermissionsForWorkstream(db, id), {
        checkout,
        worktreeRoot: opts.worktreeRoot,
      });
    // A review step is told what the run skipped and what its check left out, so it can tell
    // "could not" from "did not". The coverage note is recomputed from the gate's command, never read
    // back out of the gate's output, which the lane writes.
    const gateRun = REVIEW_ROLES.includes(step.role)
      ? listEvidence(db, id)
          .filter((e) => e.kind === 'gate')
          .at(-1)
      : undefined;
    const reviewFacts = !REVIEW_ROLES.includes(step.role)
      ? undefined
      : {
          skipped: listSkipsForWorkstream(db, id).map((k) => ({
            tool: k.toolName,
            what: `${k.kind}, by ${k.source}`,
            kind: k.kind,
            limit: k.limit,
            judged:
              k.kind === SkipKind.Classifier ||
              k.kind === SkipKind.SafetyCheck ||
              k.source === SkipSource.AutoMode ||
              k.source === SkipSource.SafetyCheck ||
              k.source === SkipSource.HostJudge ||
              k.source === SkipSource.TendbJudge,
            reason: k.reason,
            command: k.summary,
          })),
          checkNote:
            gateRun?.command == null
              ? null
              : coverageNote(await coverageOf(row, checkout, null, gateRun.command)),
        };
    const batchNotices = row.batchId === null ? [] : getBatch(db, row.batchId).notices;
    const noticeBody = (key: string): string | null =>
      batchNotices.find((n) => n.key === key)?.body ?? null;
    const uncarried = batchNotices.find((n) => n.key === MIGRATIONS_UNCARRIED_NOTICE_KEY);
    // Read before the briefing: the briefing follows the account this session runs on, which can
    // differ from the last session's when the project moved. Reading has no side effects.
    const account = getAccountRow(db, ctl.accountId);
    const agent = projectAgentOf(project, account);
    const provider = agent.harness;
    // The project's harness settings for this session's agent, recorded on its row: Claude's settings
    // JSON, or the Codex features it switched.
    const harnessSettings = harnessSettingsOf(project, provider);
    // The persona's craft skills, then the skills of the task's kinds, so every step of such a task loads them.
    const plansFirst = step.plansFirst === true;
    const skills = !setupLane
      ? stepSkills(persona, kindsOfTask(task.kinds, listKinds(db)), { plansFirst })
      : [];
    // A builder message to act on (Workbench spec §6.3): a resumed session is handed it, and a fresh
    // one starts from the handoff, then the thread's digest, then the message. Its pictures go as
    // blocks while they fit the account's limits and what the thread's budget has left.
    // A Codex lane can open no stored picture by its path (its guard refuses `view_image`, its
    // sandbox the data directory), so Codex is sent every picture as its file, every time.
    const readsPictureFiles = HARNESS_TRAITS[provider].picturesAsFiles;
    const feedback = action.kind === 'feedback' ? getTaskMessageRow(db, action.messageId) : null;
    // The builder writes to the task's implementer: only an implement step's sessions are handed what
    // an earlier session was handed and no turn took (§12).
    // A pass task's are read once its session is there to take them (below).
    const untaken =
      step.role === StepRole.Implement && !pass
        ? listUndeliveredTaskMessages(db, task.id).filter((m) => m.id !== feedback?.id)
        : [];
    const { token, hash } = mintSessionToken();
    const notReady = unready(account);
    if (notReady) return { kind: 'unready', refusal: notReady, providerSessionId: null };
    // The model this session runs on, worked out again on this account: the project may have moved since the
    // step was planned or last ran, or the account may have stopped offering the planned model.
    const accountModels = listAccountModels(db, account.id);
    const launchStep = resolvedStep(id, ctl, row, step, account, accountModels);
    const limits = pictureLimitsFor(account.kind, {
      accountId: account.id,
      launchId:
        accountModels.find((m) => m.model === launchStep.model)?.launchId ?? launchStep.model,
    });
    if (isModelTier(launchStep.model)) {
      // Before the catalogue is first read no profile of this provider exists, which says nothing about the account.
      if (!hasModelProfiles(db, provider))
        return { kind: 'awaiting_profiles', providerSessionId: null };
      return {
        kind: 'held',
        until: null,
        refusal: {
          problem: AccountProblem.NoUsableModel,
          message:
            launchStep.chosenByBuilder && task.modelSetting?.kind === 'model'
              ? `${task.modelSetting.model} was chosen for this task and ${account.label} cannot run it. Choose another model, or leave routing to decide.`
              : `${account.label} offers no model 10db may run for the ${launchStep.model} tier`,
          seenIdentity: null,
        },
        providerSessionId: null,
      };
    }
    // Built first, so a missing or changed secret refuses the session before any session row exists.
    let launch: SessionLaunch;
    try {
      launch = opts.launcher.session(account, provider, launchStep.model, accountModels);
    } catch (error) {
      if (!(error instanceof AccountLaunchError || error instanceof KeychainError)) throw error;
      // A locked or unreachable Keychain is the account's problem, not the lane's: it pauses the account
      // like a refusal, and the card's Resume tries again.
      const problem =
        error instanceof KeychainError ? AccountProblem.KeychainUnavailable : error.problem;
      return {
        kind: 'held',
        until: null,
        refusal: { problem, message: error.message, seenIdentity: null },
        providerSessionId: null,
      };
    }
    // The repo's MCP servers expand from the project env: an account's credential never reaches them.
    // A file 10db can't parse fails here too.
    const projectMcp = await projectMcpReader.read({
      project,
      checkout,
      workstreamId: id,
      env: opts.launcher.projectEnv(),
    });
    const mcpServers = splitProjectMcp(projectMcp.servers);
    // A resumed session continues its conversation, so it keeps whether that conversation began from
    // a briefing and the briefing's baseline. A fresh session is briefed only when its prompt carries
    // the handoff.
    const resumed = resumeId ? getSessionByProviderId(db, id, resumeId) : undefined;
    const briefed = resumeId
      ? (resumed?.briefed ?? false)
      : briefedFromHandoff(action, contextPack.handoff, evidence);
    const inheritedBaselinePct = resumed?.briefingBaselinePct ?? null;
    // Read when each session starts: a switch flipped or a skill added meanwhile applies from the next one.
    // Read before the start slot is taken, so nothing it throws can hold the slot.
    const switches = trustSwitchesFor(db, project.id, warnInvalidTrust(opts.logger));
    // The calls the builder approved by Run these now: a lane nobody watches runs them.
    const approvedKeys = pass === null ? approvedCallKeys(db, task.id) : [];
    const approvedSkips = pass === null ? approvedSkipsForTask(db, task.id) : [];
    const approved = approvedSkips.map((skip) => ({
      summary: skip.summary,
      // The store answers an approval of none for a summary the builder never saw whole.
      cut: skip.approval === Approval.None,
      reason: skip.reason,
      limit: skip.limit,
      kind: skip.kind,
    }));
    // The roots the launch judges a builder's file and server against, so the readers of the builder's config do too.
    const writableRoots = laneWritableRoots({
      checkouts: allCheckouts(db),
      worktreeBase: opts.worktreeRoot,
      sandboxTempRoots: opts.laneWritableRoots,
      systemTempRoots: SYSTEM_TEMP_ROOTS,
    }).map((root) => root.path);
    // A path-scoped rule loads when it names the task's areas; a task with no known area gets every rule.
    const scopeGlobs = project.areas
      .filter((area) => task.areas.includes(area.name))
      .flatMap((area) => area.globs);
    const setupPlan = planSessionSetup({
      home: opts.builderHome,
      checkout,
      switches,
      laneWritable: writableRoots,
      scope: scopeGlobs.length === 0 ? null : scopeGlobs,
    });
    // The builder's own MCP servers, planned from their files, switches and approvals as the session starts.
    const yours = yourMcpForSession({
      db,
      home: opts.builderHome,
      projectId: project.id,
      projectServerNames: [
        ...Object.keys(projectMcp.servers),
        ...projectMcp.pending.map((review) => review.name),
        ...projectMcp.denied,
        ...projectMcp.failures.map((failure) => failure.name),
      ],
      loginEnv: opts.launcher.projectEnv(),
      laneWritable: writableRoots,
      localBinding: listProjects(db).some((other) => other.sandboxLoopback),
      plugins: setupPlan.input.plugins.map((p) => ({ id: p.id, installPath: p.path })),
      onInvalid: (stored) => {
        opts.logger.warn(
          { stored },
          'a stored MCP approvals or switch value is not a shape 10db reads',
        );
      },
    });
    // A QA step in a copy gets the copy's app from the runtime, a pass's the app its pass runs. It is asked
    // before the start gate so a start of minutes never holds other sessions' starts, and its lease lasts until
    // the session ends or never starts.
    let qaApp: QaAppHold | null = null;
    const qaRuntime = opts.appRuntime?.() ?? null;
    if (
      qaRuntime !== null &&
      step.role === StepRole.Qa &&
      !setupLane &&
      opts.laneSandbox &&
      opts.endLaneBrowser !== undefined &&
      qaAsksRuntime(db, {
        projectId: row.projectId,
        batchId: row.batchId,
        passId: pass?.id ?? null,
      })
    ) {
      const holding = new AbortController();
      ctl.holdAbort = holding;
      try {
        qaApp = await holdQaApp(qaRuntime, task.id, id, holding.signal);
      } catch (error) {
        // A stop that aborts the wait is answered below, not warned about.
        if (!holding.signal.aborted) {
          opts.logger.warn(
            { workstreamId: id, err: error },
            "the runtime could not hold the QA step's app",
          );
        }
        qaApp = { kind: 'failed', problem: 'The app could not be started.' };
      } finally {
        ctl.holdAbort = null;
      }
    }
    const releaseQaApp = (): void => {
      if (qaApp?.kind === 'held') qaApp.lease.release();
    };
    held.push(releaseQaApp);
    const stoppedInHold = stopRequested(ctl);
    if (stoppedInHold) {
      releaseQaApp();
      return { kind: 'stopped', reason: stoppedInHold, providerSessionId: savedResumeId };
    }
    if (pairMoved(ctl, row.projectId)) {
      releaseQaApp();
      return { kind: 'moved' };
    }
    // A subscription's sessions start one at a time until the OAuth refresh race is ruled out.
    const releaseStart =
      account.kind === AccountKind.ClaudeSubscription
        ? await opts.startGate.acquire(account.id)
        : () => undefined;
    held.push(releaseStart);
    // Where Claude Code keeps this account's sessions, and with them each one's saved tool results.
    const configDir = sessionConfigDir(agent.harness, launch.env, homedir());
    let laneSession: LaneSession | null = null;
    let sessionCopyId: CopyId | null;
    try {
      sessionCopyId = copyIdForBatch(db, row.batchId);
    } catch (error) {
      releaseStart();
      releaseQaApp();
      if (!(error instanceof CopyJournalMissingError)) throw error;
      return { kind: 'refused', message: error.message, providerSessionId: savedResumeId };
    }
    const nameOfCopy = (copyId: CopyId) => getCopyName(db, copyId);
    const sessionCopyName = sessionCopyId === null ? null : nameOfCopy(sessionCopyId);
    // A QA step is read-only but drives the app in its browser, which reaches only servers the lane
    // started: where its copy starts an app it may run the project's copy app command, exactly.
    // Elsewhere the brief and the guard both go without it and QA checks by reading.
    const qaAppCommand = qaAppCommandFor(db, {
      role: step.role,
      projectId: row.projectId,
      batchId: row.batchId,
      runtimeHolds: qaApp !== null,
    });
    // The copy app command reads its port and address. A pass's setup session, and a pass's QA step that
    // starts the app itself, get the port 10db picked for the pass's app, never another: a command run on a
    // second port would start the pass's stack again there and end the preview the builder watches. A QA step
    // in a local or pull-request copy gets the one its copy's pictures use, so the app it starts is the one
    // they find. A step whose app the runtime holds has no command, so no port.
    const sessionAppPort =
      setupPass !== null
        ? passCopyFacts(db, setupPass).appPort
        : qaAppCommand === null || sessionCopyId === null
          ? null
          : pass !== null
            ? passCopyFacts(db, pass.id).appPort
            : copyAppPort(sessionCopyId);
    // A QA step in the builder's own folder drives their running app instead, which the lane browser
    // reaches too and is signed in to. Read once: the app is fixed for the session.
    const stored = getProject(db, row.projectId);
    const qaBuilderApp = builderAppFor({
      role: step.role,
      checkout,
      repoPath: stored.repoPath,
      copyId: sessionCopyId,
      inPass: pass !== null,
      appUrl: stored.appUrl,
    });
    // The task's linked files and folders as they are now: the ones still there open in the sandbox
    // through the read list a stored Read rule uses, for Claude and Codex alike.
    const linked = linksForSession({ home: opts.builderHome, dataDir: opts.dataDir }, db, task.id);
    if (opts.laneSandbox) {
      try {
        laneSession = await opts.laneSandbox.forSession({
          copyId: sessionCopyId,
          appPort: sessionAppPort,
          setup: setupPlan.input,
          project: projectAtCheckout(project, checkout),
          env: launch.env,
          rules: [...listPermissionRules(db, project.id, id), ...linked.rules],
          resumeProviderSessionId: resumeId,
          configDir,
          checkouts: allCheckouts(db),
          mcpServers: mcpServers.stdio,
          yourMcpServers: yours.stdio,
          provider,
          taskFiles: taskFilesDir(opts.dataDir, task.id),
          // The builder is in a pass: a Read of the checkout's `.env` asks them instead of failing.
          attended: pass !== null,
          // The compose projects it starts are removed when its task lands or is retired.
          onComposeStacks: (stacks) => {
            opts.state.write((ctx) => {
              recordStacks(ctx, id, stacks);
            });
          },
          ...(HARNESS_TRAITS[agent.harness].ownTempRoot
            ? { tempRoot: opts.codexLaneTempRoot }
            : {}),
        });
      } catch (error) {
        releaseStart();
        releaseQaApp();
        // A profile or temp dir the sandbox refuses would be refused the same way on a retry.
        if (error instanceof SandboxProfileError || error instanceof SandboxTempDirError) {
          return {
            kind: 'refused',
            message: `The lane sandbox could not start: ${error.message}`,
            providerSessionId: savedResumeId,
          };
        }
        throw error;
      }
    }
    if (laneSession) opts.laneTempDirs?.set(id, laneSession.tmpDir);
    /** Never rejects: a temp dir that stays is logged, and the next start's sweep takes it. */
    const dispose = async (): Promise<void> => {
      opts.laneTempDirs?.delete(id);
      releaseQaApp();
      try {
        await laneSession?.dispose();
      } catch (error) {
        opts.logger.warn(
          { workstreamId: id, err: error instanceof Error ? error.message : String(error) },
          'the lane temp directory could not be removed',
        );
      }
    };
    held.push(dispose);
    // A stdio server runs only under the lane sandbox; with none, or with a sandbox it can't have,
    // it is left out and named.
    const sandboxFailures = laneSession?.mcpFailures ?? [];
    for (const failure of sandboxFailures)
      flagMcpFailure(opts.inbox, project.id, id, failure, project.repoPath);
    const mcpNote = skippedServersNote(
      { ...projectMcp, failures: [...projectMcp.failures, ...sandboxFailures] },
      opts.laneSandbox ? [] : Object.keys(mcpServers.stdio),
    );
    // Without a lane sandbox the builder's stdio servers are left out, as the project's are; remote ones still go.
    const yourServers: Record<string, YourSessionServer> = {
      ...Object.fromEntries(
        Object.entries(laneSession?.yourMcpServers ?? {}).flatMap(([name, connect]) => {
          const planned = yours.stdio[name];
          return planned === undefined
            ? []
            : [[name, { connect, claudeName: null, claudeOAuth: null, codex: planned.codex }]];
        }),
      ),
      ...Object.fromEntries(
        Object.entries(yours.remote).map(([name, remote]) => [
          name,
          {
            connect: { type: remote.type, url: remote.url, headers: remote.headers },
            claudeName: remote.claudeName,
            claudeOAuth: remote.oauth,
            codex: remote.codex,
          },
        ]),
      ),
    };
    const yourLeftOut = [
      ...yours.leftOut,
      ...(laneSession?.yourMcpLeftOut ?? []),
      ...(opts.laneSandbox
        ? []
        : Object.keys(yours.stdio).map((name) => ({
            what: `your MCP server ${name}`,
            why: 'it runs only beside the lane sandbox, which is off',
          }))),
    ];
    // A builder's skill a kind names is named only where this session loaded it, and said where not.
    const sessionSkills = loadableSkills(skills, laneSession?.setup.loaded.skills ?? []);
    // The repo's hooks a sandboxed lane runs: the approved ones, from its own worktree. The rest wait on the
    // project's hook card, which the lane never waits on. An unsandboxed lane loads the settings file itself.
    const repoHooks =
      laneSession === null
        ? null
        : projectHooksForSession({
            db,
            inbox: opts.inbox,
            projectId: project.id,
            checkout,
            harness: provider,
            onInvalid: (stored) => {
              opts.logger.warn(
                { stored },
                'a stored hook approvals or acknowledgements value is not a shape 10db reads',
              );
            },
          });
    const setupLeftOut = [
      ...setupPlan.leftOut,
      ...(laneSession?.setup.leftOut ?? []),
      ...kindSkillsLeftOut(sessionSkills.missing, switches),
      ...yourLeftOut,
      ...(repoHooks?.leftOut ?? []),
    ];
    if (setupLeftOut.length > 0)
      opts.logger.info({ workstreamId: id, leftOut: setupLeftOut }, 'session setup left out');
    const setupNote = leftOutNote(setupLeftOut);
    // Only a sandboxed lane runs in auto mode, read from the app-wide setting as each session starts.
    const lanePermissionMode: LanePermissionMode | null =
      laneSession === null
        ? null
        : laneAutoMode(db, (stored) => {
              opts.logger.warn(
                { stored },
                'the lane auto mode setting is not a boolean; using default mode',
              );
            })
          ? 'auto'
          : 'default';
    // A plan account takes the builder's claude.ai connectors under the same switch as the servers.
    const claudeConnectors = yours.connectorsOn && usesClaudeAiConnectors(provider, account.kind);
    // The tool prefixes of the builder's own Linear in this session, whose reads the guard settles. A
    // prefix one of the session's other servers holds is not Linear's, so those are named too.
    const linearPrefixes = laneLinearPrefixes({
      remote: yours.remote,
      connectors: claudeConnectors,
      harness: provider,
      otherServers: [
        ...Object.keys(mcpServers.remote),
        ...Object.keys(mcpServers.stdio),
        ...Object.keys(yours.stdio),
      ],
    });
    // A step that only reads has the engine's socket in its sandbox, but the guard refuses every docker
    // command in it, so Docker is closed to it too.
    const open = sessionDevAccess(project, { sandboxed: true, writes: !readOnly });
    const devAccess = {
      ...open,
      compose: open.docker ? await readComposeServices(opts.git, project) : null,
    };
    // Read as each session starts: a Retry or Send back note reaches every judge of the next session's calls.
    const builderNotes = builderNotesOf(db, id);
    const policy = buildTrustPolicy({
      surface: pass === null ? TrustSurface.Lane : TrustSurface.Pass,
      projectName: project.name,
      checkout,
      gateCommand: project.gateCommand,
      liveSystems: projectLiveSystems(db, project.id, (stored) => {
        opts.logger.warn(
          { stored },
          'the stored live systems are not a list 10db reads, so it reads none',
        );
      }),
      switches,
      approved,
      grants: projectGrantLines(db, project.id),
      builderNotes,
      yourMcpServers: Object.keys(yourServers),
      claudeConnectors,
      devAccess,
      copyId: sessionCopyId,
      copyName: sessionCopyName,
      precedents: precedentLines(listPrecedents(db, project.id), sessionCopyId !== null),
      builderFolder: project.repoPath,
    });
    // Only a sandboxed lane that asks for auto mode starts on its agent's judge; every other session
    // starts on 10db's rules.
    const capability = opts.adapter.capabilities(launch.expect, launch.model);
    // Read as each session starts: without a key or with a switch off, a tendb session starts on the rules.
    const tendbReady = await opts.judge.ready(JudgeDecision.CrossesLimit);
    const sessionJudge = startingJudge(capability.judge, lanePermissionMode === 'auto', tendbReady);
    const judged = sessionJudge !== JudgeKind.Rules;
    // On 10db's judge Claude Code runs in default mode: the hook settles every call it allows, so auto
    // mode's classifier would only add its cost.
    const sessionPermissionMode: LanePermissionMode | null =
      lanePermissionMode !== null && sessionJudge === JudgeKind.Tendb
        ? 'default'
        : lanePermissionMode;
    // The task's attached files go into the copy before anything reads what it holds, so the judge counts them
    // as there before the session. A failure is said in the brief, and the session still starts.
    const attachmentRows = listTaskAttachments(db, task.id);
    let attachments: AttachmentsBrief | undefined;
    if (attachmentRows.length > 0) {
      // A restore brings a file's row but not the file, so what is gone is named and the rest is placed.
      const held = attachmentRows.filter((row) => existsSync(row.storedPath));
      const missing = attachmentRows.filter((row) => !held.includes(row)).map((row) => row.name);
      try {
        attachments = {
          placed: await placeAttachments(checkout, held),
          failed: null,
          missing,
          links: linked.links,
        };
      } catch (err) {
        opts.logger.warn({ workstreamId: id, err }, "could not place the task's attached files");
        attachments = {
          placed: [],
          failed: {
            count: held.length,
            reason: err instanceof Error ? err.message : String(err),
          },
          missing,
          links: linked.links,
        };
      }
    } else if (linked.links.length > 0) {
      attachments = { placed: [], failed: null, links: linked.links };
    }
    // What the checkout held before this session, so 10db's judge tells it from what the session makes.
    const preExistingRead =
      laneSession === null || !tendbReady
        ? []
        : await opts.git
            .untrackedAndIgnored(checkout, PRE_EXISTING_READ_MAX)
            .catch((error: unknown) => {
              opts.logger.warn(
                { workstreamId: id, err: error instanceof Error ? error.message : String(error) },
                "the checkout's untracked files could not be read; 10db's judge is told so",
              );
              return null;
            });
    const preExisting = preExistingRead ?? [];
    const startFloor =
      laneSession === null
        ? null
        : floorReason({
            judge: capability.judge,
            autoMode: lanePermissionMode === 'auto',
            tendbReady,
          });
    // The allow list the session runs with, which the guard also reads: an allow rule settles a call
    // before a judge sees it.
    const allowedTools = allowedToolsFor(
      project,
      step.tools,
      laneSession ? { sandboxed: { checkout } } : {},
    );
    const disallowedTools = laneRefusedTools({
      readOnly: step.tools === ToolAccess.ReadOnly,
      webOn: switches.web,
      attended: policy.attended,
      approvedTools: approvedSkips.map((skip) => skip.toolName),
    });
    opts.logger.info(
      {
        workstreamId: id,
        surface: policy.surface,
        judge: sessionJudge,
        environment: policy.environment,
      },
      'trust policy',
    );
    /** Says a notice in the task's thread, unless the thread already says it. */
    const sayOnce = (ctx: WriteContext, text: string): void => {
      if (listTaskThread(ctx.tx, task.id).some((message) => message.body === text)) return;
      insertSystemNotice(ctx, task.id, text);
    };
    /** Says in the task's thread that the session is on the rules floor. */
    const sayFloor = (ctx: WriteContext, reason: FloorReason, detail?: string): void => {
      sayOnce(
        ctx,
        floorNoticeText(reason, {
          attended: pass !== null,
          ...(detail === undefined ? {} : { detail }),
        }),
      );
    };
    let saidLeftAutoMode = false;
    const stopping = stopRequested(ctl);
    if (stopping) {
      await dispose();
      releaseStart();
      return { kind: 'stopped', reason: stopping, providerSessionId: savedResumeId };
    }
    // The project moved while this lane waited for its start: give the slot back and start over there.
    // So does a hold that came on meanwhile: starting over is what waits for it, with the slot free.
    if (pairMoved(ctl, row.projectId) || startHold?.holding()) {
      await dispose();
      releaseStart();
      return { kind: 'moved' };
    }
    // A turn this session opens folds the builder's hand edits first, as a message into a warm
    // session does; a turn already open folds nothing, since an edit then is kept with the turn.
    // A restart after the fold (the project moved) finds nothing left to fold, so the note is kept
    // on the lane until a session carries it.
    const folded = pass && !openPassTurn(db, task.id) ? await foldForTurn(id) : null;
    const handNote =
      ctl.foldedNote === null || folded === null
        ? (folded ?? ctl.foldedNote)
        : `${ctl.foldedNote}\n\n${folded}`;
    ctl.foldedNote = handNote;
    const stoppedFolding = stopRequested(ctl);
    if (stoppedFolding) {
      await dispose();
      releaseStart();
      return { kind: 'stopped', reason: stoppedFolding, providerSessionId: savedResumeId };
    }
    const fed =
      feedback === null
        ? null
        : resumeId === null
          ? // A fresh session holds no picture: its start clears every mark an earlier one left.
            outgoingMessage(
              {
                ...feedback,
                files: feedback.files.map((file) => ({ ...file, inlineSent: false })),
              },
              0,
              limits,
              readsPictureFiles,
            )
          : outgoingMessage(
              feedback,
              heldInlineBytes(listTaskFileRows(db, task.id), limits),
              limits,
              readsPictureFiles,
            );
    const digest =
      feedback === null || resumeId !== null
        ? null
        : buildThreadDigest(db, task, {
            after:
              contextPack.handoff && briefedFromHandoff(action, contextPack.handoff, evidence)
                ? contextPack.handoff.createdAt
                : null,
            before: feedback.id,
          });
    // A review's first round is told what the test-value judge made of the new tests, as input to its own read.
    const testValue =
      step.role === StepRole.Review &&
      action.kind === 'start' &&
      !step.earlier.some((r) => r.verdict === Verdict.Reject)
        ? testValueBrief(await testValueFlags(row, checkout))
        : null;
    const implementStartedAt =
      row.steps.slice(0, row.stepIndex).findLast((s) => s.role === StepRole.Implement)?.startedAt ??
      null;
    const acceptance =
      step.role === StepRole.Review &&
      action.kind === 'start' &&
      !step.earlier.some((r) => r.verdict === Verdict.Reject)
        ? acceptanceBrief(
            // Only this implement step's pass counts: an earlier pass's unclear criteria were since changed. The
            // pass that sent the work back shares the step's start time, so it is left out by its flag.
            listEvidence(db, id)
              .filter(
                (e): e is Extract<EvidenceDto, { kind: typeof EvidenceKind.Acceptance }> =>
                  e.kind === EvidenceKind.Acceptance &&
                  e.detail?.sentBack !== true &&
                  (implementStartedAt === null || e.createdAt >= implementStartedAt),
              )
              .at(-1)?.detail ?? null,
          )
        : null;
    // A build step is told which watchpoints its task's areas touch; a Review or QA step's every round, what the
    // newest reading found and what the agent said of each file.
    const watchpoints = effectiveWatchpoints(
      readYourWatchpoints(db),
      readProjectWatchpoints(db, row.projectId),
    );
    // The principles each watchpoint's Knowledge topics resolve to, read once for the step.
    const principles = watchpointPrinciples(
      watchpoints,
      watchpoints.some((w) => w.knowledge.length > 0)
        ? listPrinciples(db, { projectId: row.projectId })
        : [],
      task.areas,
    );
    const watchpointBuild =
      step.role === StepRole.Implement
        ? watchpointBuildBrief(
            watchpointsForAreas(watchpoints, task.areas, project.areas),
            principles,
          )
        : null;
    const reading = newestWatchpointRow(listEvidence(db, id));
    const reviewing = step.role === StepRole.Review || step.role === StepRole.Qa;
    // A watchpoint that only asks a question makes no hit, so what its principles hold a change to is given when the
    // change touches its paths.
    const touchedPrinciples =
      reviewing && principles.size > 0
        ? touchedPrincipleWatchpoints(
            watchpoints,
            principles,
            await ownChangedFiles(row, checkout),
            areaMatches,
          )
        : [];
    const watchpointReview = reviewing
      ? watchpointReviewBrief(
          reading?.detail ?? null,
          agentNotesOf(db, id),
          principles,
          touchedPrinciples,
        )
      : null;
    // A Review or QA step in a copy its batch's other runs commit on is shown only this run's commits.
    let changeUnderReview: string | null = null;
    if (
      (step.role === StepRole.Review || step.role === StepRole.Qa) &&
      sharesBatchWorktree(db, row, checkout)
    ) {
      try {
        changeUnderReview = changeUnderReviewBrief(await ownWork(ownDeps, row, checkout, baseHead));
      } catch (err) {
        opts.logger.warn(
          { workstreamId: id, err },
          "could not read the run's commits for its review brief",
        );
        changeUnderReview = changeUnderReviewBrief(null);
      }
    }
    // A later review round is shown the run's own commits since the round before it judged, and the files
    // each changed. Per-commit diffs, never a range, so a merge of the base is not taken for the fix.
    let fix: { readonly commits: readonly string[]; readonly files: readonly string[] } | null =
      null;
    const judgedHead = step.earlier.filter((r) => r.verdict === Verdict.Reject).at(-1)?.head;
    if (REVIEW_ROLES.includes(step.role) && judgedHead !== undefined) {
      try {
        const own = (await ownWork(ownDeps, row, checkout, baseHead)).commits;
        const commits = own.slice(own.indexOf(judgedHead) + 1);
        if (commits.length > 0 && own.includes(judgedHead))
          fix = {
            commits,
            files: await filesOfCommits(ownDeps, row, checkout, commits, MAX_FIX_FILES),
          };
      } catch (err) {
        opts.logger.warn({ workstreamId: id, err }, "could not read the fix's own commits");
      }
    }
    const pictureRoutes =
      project.appUrl !== null &&
      (step.role === StepRole.Implement || step.role === StepRole.Qa) &&
      (pass !== null ||
        task.workspaceMode === WorkspaceMode.Shared ||
        taskInPicturedCopy(db, task.id))
        ? pageAreaRoutes(project.areas)
        : [];
    const prompt = buildSessionPrompt({
      provider,
      linearIssue: linearIssue === null ? null : snapshotSection(linearIssue),
      ...(attachments === undefined ? {} : { attachments }),
      brief: opts.laneBrief ?? LaneBrief.Full,
      inPass: pass !== null,
      attended: policy.attended,
      ...(pictureRoutes.length === 0
        ? {}
        : {
            pictures: {
              routes: pictureRoutes,
              ...(pass === null ? pictureCoverage(db, project, task.id, id) : {}),
            },
          }),
      browser: laneSession !== null && opts.endLaneBrowser !== undefined,
      ...(qaAppCommand === null ? {} : { qaAppCommand }),
      ...(qaApp === null
        ? {}
        : {
            qaRuntimeApp:
              qaApp.kind === 'held'
                ? { appUrl: qaApp.lease.appUrl, pass: pass !== null }
                : { problem: qaApp.problem },
          }),
      ...(qaBuilderApp === null
        ? {}
        : {
            qaBuilderApp: {
              appUrl: qaBuilderApp.appUrl,
              devLogin: stored.devLoginCommand !== null,
            },
          }),
      generators: devStackElsewhere({ checkout, builderFolder: project.repoPath, devAccess }),
      sandboxed: Boolean(opts.laneSandbox),
      ...(laneSession?.coreBudget === undefined ? {} : { coreBudget: laneSession.coreBudget }),
      instructionsLoaded: projectInstructionsLoaded(setupPlan.instructions),
      judged,
      judge: sessionJudge,
      webJudged: judged && switches.web,
      setupLine:
        laneSession === null
          ? null
          : loadedLine({
              provider,
              skills: laneSession.setup.loaded.skills,
              plugins: laneSession.setup.loaded.plugins,
              projectFiles: setupPlan.input.projectFiles,
              leftOut: setupLeftOut,
            }),
      denials: denialsToTell(),
      answeredCards: answeredCardsForTask(db, row.taskId),
      retryContext: outstandingRetryContext(db, row),
      renumbered: noticeBody(MIGRATIONS_RENUMBERED_NOTICE_KEY),
      uncarried: uncarried === undefined ? null : uncarriedSaid(uncarried),
      task,
      claims: claims(),
      taken: takenForBrief(id),
      action,
      handoff: contextPack.handoff,
      answer: permission?.prompt ?? contextPack.pendingAnswer,
      // The lane's own paths for the pictures, as placing the task's files left them.
      contextPack: {
        ...contextPack,
        mockups: withPlacedPaths(contextPack.mockups, attachmentRows, attachments?.placed ?? []),
      },
      questionRoutes: questionRoutesForTask(db, row.taskId),
      step: {
        index: row.stepIndex,
        count: Math.max(row.steps.length, 1),
        role: step.role,
        personaName: step.personaName,
        instructions: !setupLane ? (persona?.instructions ?? null) : null,
        skills: sessionSkills.named,
        // A session with no plugin to load a skill from is handed the skill bodies.
        ...(HARNESS_TRAITS[provider].skills === 'inline'
          ? {
              skillBodies: sessionSkills.named.flatMap((name) => {
                const yours = setupPlan.input.skills.find((s) => builderSkillName(s.name) === name);
                const body = yours === undefined ? opts.skillBody(name) : inlineBuilderSkill(yours);
                if (body === null) {
                  opts.logger.warn(
                    { workstreamId: id, skill: name },
                    'a skill has no text to brief a Codex session with',
                  );
                  return [];
                }
                return [body];
              }),
            }
          : {}),
        tools: step.tools,
        ...(plansFirst ? { plansFirst } : {}),
      },
      priorResults,
      // A build step that plans first has only its plan as a result, which a fix session builds on.
      previousResult: readOnly || plansFirst ? step.result : null,
      earlierResults: step.earlier,
      testValue,
      acceptance,
      watchpoints: !setupLane ? watchpointBuild : null,
      // Only an implement step is told: a reviewer cannot redo the work.
      overrides: step.role === StepRole.Implement ? pendingOverrideNotes(db, task.id) : [],
      watchpointReview,
      changeUnderReview,
      fix,
      revisedBy: reviser
        ? {
            role: reviser.role,
            personaName: reviser.personaName,
            ...(reviser.result ? { notes: reviserNotes(reviser.result) } : {}),
          }
        : null,
      evidence,
      ...(reviewFacts ? { reviewFacts } : {}),
      ownedScope: ownedScopeOf(db, row.projectId),
      recovery:
        action.kind === 'resume'
          ? { reason: action.reason, lastOp: latestToolOp(db, id)?.opId ?? null }
          : null,
      ...(fed === null
        ? {}
        : {
            feedback: {
              message: handNote === null ? fed.text : `${handNote}\n\n${fed.text}`,
              digest,
            },
          }),
    });
    // Folding, the picture waits and the review's preparation all awaited since the last check: a move made
    // meanwhile starts the lane over on the new pair, and the fold's note goes with the session that follows.
    if (pairMoved(ctl, row.projectId)) {
      await dispose();
      releaseStart();
      return { kind: 'moved' };
    }
    let session: ReturnType<typeof insertSession>;
    try {
      session = opts.state.write((ctx) => {
        const s = insertSession(ctx, {
          workstreamId: id,
          provider: agent.harness,
          model: launchStep.model,
          effort: launchStep.effort,
          mode: 'managed',
          accountId: ctl.accountId,
          mcpTokenHash: hash,
          briefed,
          briefingBaselinePct: inheritedBaselinePct,
          selfStarted: isChecked(ctx.tx, row),
          harnessSettings: harnessSettings === null ? null : JSON.stringify(harnessSettings),
        });
        patchWorkstream(ctx, id, ctl.fence, {
          currentSessionId: s.id,
          baseHead,
          ...(action !== row.nextAction ? { nextAction: action } : {}),
        });
        recordEvalSnapshot(ctx, id, evalSnapshot);
        // A resumed conversation that kept its context once is not offered the choice again.
        if (typeof resumed?.keepReason === 'string') setKeepReason(ctx, s.id, resumed.keepReason);
        // The message the session starts from starts the page's turn, unless one is open.
        if (pass)
          startTurn(ctx, {
            workstreamId: id,
            sessionId: s.id,
            messageId: feedback?.id ?? null,
            fence: ctl.fence,
          });
        // A fresh session holds no picture an earlier one was sent.
        if (resumeId === null) markTaskFilesInline(ctx, task.id, [], true);
        // Every session's prompt carries the pack (spec §9); a resumed conversation gets it again.
        recordPlanPacked(ctx, task.id, id, contextPack);
        ctx.emit(
          contextPackedEvent(
            s.id,
            id,
            contextPack,
            resumeId ? PackReason.Resume : PackReason.Start,
          ),
        );
        return s;
      });
      ctl.foldedNote = null;
      if (fresh) {
        opts.logger.info(
          { workstreamId: id, to: ctl.accountId },
          'the project moved to another account or harness; the lane starts a fresh session',
        );
      }
    } catch (error) {
      await dispose();
      releaseStart();
      throw error;
    }
    const writes = createSessionWrites(
      session.id,
      checkout,
      Date.now,
      sessionWrites.get(id)?.runEdits,
    );
    sessionWrites.set(id, writes);
    // A commit whose finish an earlier session never reported came before every edit of this one.
    takeCommits(id, writes);

    const abort = new AbortController();
    const st: SessionState = {
      band: null,
      providerSessionId: resumeId,
      handoffRequested: false,
      handoffAskedByTool: false,
      compacted: false,
      handoffCause: HandoffCause.Context,
      briefingBaselinePct: inheritedBaselinePct,
      awaitingBriefingBaseline: briefed && inheritedBaselinePct === null,
      firmSent: false,
      resultNudged: false,
      lastTurn: null,
      modelProven: false,
      wrote: '',
      contextPct: null,
      limits: new Map(),
      limitShareWritten: null,
      parkedFor: null,
      waitingOn: new Map(),
      waitTimer: null,
      giveWayTimer: null,
      backgroundTasks: [],
      heldForBackground: false,
      backgroundTimer: null,
      started: false,
      unaskedRunEnded: null,
      outcome: null,
      usage: null,
      peakContextTokens: null,
      crossed: new Set(crossedLines(db, id)),
      continuation: briefed && resumeId === null,
      reorientWritten: false,
      startedMs: opts.clock.now().getTime(),
      toolCalls: 0,
      armMarked: getWorkstreamRow(db, id).handoffArm === HandoffArm.Percent,
    };
    const log = opts.logger.child({ workstreamId: id, sessionId: session.id });
    /** Folds a usage report into the session's limits and writes the rise of the ceiling limit when it moved. */
    const recordLimitShare = (report: {
      readonly limitType: string | null;
      readonly utilization: number | null;
    }): void => {
      st.limits = limitShare(st.limits, report);
      const heard = ceilingLimit([...st.limits.keys()]);
      const rise = heard === null ? null : (st.limits.get(heard)?.rise ?? null);
      if (rise === st.limitShareWritten) return;
      st.limitShareWritten = rise;
      opts.state.write((ctx) => {
        setSessionLimitShare(ctx, session.id, rise);
      });
    };
    /** The step's hand-offs so far, oldest first, read from the table. */
    const stepHandoffs = () => handoffsOfStep(db, getWorkstreamRow(db, id));
    /** What the step's hand-offs call for. */
    const noProgress = ({ before, inStep } = stepHandoffs()) => noProgressMove(inStep, before);
    /** Set at the first reading: the session is the one a step that made no progress is given room in. */
    let relaxed = false;
    /**
     * Picks, at the session's first reading, whether it runs its workstream's band. True when the arm
     * names a band this session can't run, so the workstream is marked percent.
     */
    const chooseBand = (maxTokens: number): boolean => {
      const arm = getWorkstreamRow(db, id).handoffArm;
      const lines = bandForReading(arm, {
        learns: learnsBand(project),
        maxTokens,
        pass: pass !== null || setupLane,
        baselinePct: st.briefingBaselinePct,
      });
      if (lines === null || lines === 'percent') return lines === 'percent';
      st.band = {
        lines,
        state: BandState.Below,
        kept: getSession(db, session.id).keepReason !== null,
      };
      return false;
    };
    /**
     * Records what a context reading measures, apart from the handoff it may ask for: the session's
     * peak, the percent arm for a workstream whose session runs no band, and each line the workstream
     * first crosses with what it had spent by then. Written only when one of them changed.
     */
    const recordContextMeasures = (
      reading: { readonly totalTokens: number; readonly maxTokens: number },
      leftBand: boolean,
    ): void => {
      const peakRose = st.peakContextTokens === null || reading.totalTokens > st.peakContextTokens;
      const smallWindow = reading.maxTokens > 0 && reading.maxTokens < BAND_MIN_WINDOW_TOKENS;
      const markArm = !st.armMarked && (leftBand || smallWindow);
      const lines = linesNewlyCrossed(reading.totalTokens, st.crossed);
      if (!peakRose && !markArm && lines.length === 0) return;
      const peak = peakRose ? reading.totalTokens : st.peakContextTokens;
      opts.state.write((ctx) => {
        if (peakRose) updateSessionUsage(ctx, session.id, { peakContextTokens: peak });
        if (markArm) patchWorkstream(ctx, id, ctl.fence, { handoffArm: HandoffArm.Percent });
        if (lines.length === 0) return;
        const earlier = usageOfOtherSessions(ctx.tx, id, session.id);
        const own = st.usage ?? usageOfRow(getSession(ctx.tx, session.id));
        for (const line of lines)
          recordCrossing(ctx, {
            workstreamId: id,
            line,
            sessionId: session.id,
            calls: earlier.calls + own.calls,
            uncachedInputTokens: earlier.uncachedInputTokens + own.uncachedInputTokens,
            cacheWriteTokens: earlier.cacheWriteTokens + own.cacheWriteTokens,
            cacheReadTokens: earlier.cacheReadTokens + own.cachedTokens,
            outputTokens: earlier.outputTokens + own.outputTokens,
          });
      });
      st.peakContextTokens = peak;
      if (markArm) st.armMarked = true;
      for (const line of lines) st.crossed.add(line);
    };
    let handle: SessionHandle | null = null;
    let sawEnded = false;
    /** The oldest card still open: a stop or the wait timer parks on it, never on one already answered. */
    const firstOpen = (): InboxItemId | null => [...st.waitingOn.keys()][0] ?? null;
    const openWaits = (): number => [...st.waitingOn.values()].reduce((sum, n) => sum + n, 0);
    // Aborting the waits before the process stops means an answer that lands while a slow session
    // exits goes through onParkedAnswer and the card, never to a waiter that is about to disappear.
    // A session that was waiting parks on its card.
    const endWaits = (): void => {
      st.parkedFor ??= firstOpen();
      st.waitTimer?.cancel();
      st.waitTimer = null;
      abort.abort();
    };
    ctl.endWaits = endWaits;
    /** Parks the session on its oldest open card now: the waits end, then the process stops. */
    const parkNow = (fallback: InboxItemId): void => {
      st.parkedFor = firstOpen() ?? fallback;
      st.waitTimer?.cancel();
      st.waitTimer = null;
      // Abort the waits first: an answer that arrives while the session is still stopping then goes
      // through onParkedAnswer and the card, instead of to a waiter that is about to disappear.
      abort.abort();
      void handle?.stop();
    };
    ctl.parkOn = (inboxId) => {
      if (st.waitingOn.has(inboxId)) parkNow(inboxId);
    };
    const stopWaitingOnBackground = (): void => {
      st.heldForBackground = false;
      st.backgroundTimer?.cancel();
      st.backgroundTimer = null;
    };

    const observer: WaitObserver = {
      onWaitStart(item) {
        st.waitingOn.set(item.id, (st.waitingOn.get(item.id) ?? 0) + 1);
        // Triage or Ask Someone may have routed the card since the ask: read it again.
        const routedAway = routedAwayFromBuilder(db, item);
        if (openWaits() > 1) {
          // A second wait on a card for someone else parks the session now; one for the builder
          // keeps the timer the first wait armed.
          if (routedAway) parkNow(item.id);
          return;
        }
        opts.state.write((ctx) => {
          // A session can ask before its `started` event is processed; STARTING has no edge to WAITING_HUMAN.
          if (getWorkstreamRow(ctx.tx, id).state === S.Starting)
            transitionWorkstream(ctx, id, { to: S.Running, fence: ctl.fence });
          transitionWorkstream(ctx, id, {
            to: S.WaitingHuman,
            fence: ctl.fence,
            reason: `waiting on ${item.id}`,
          });
        });
        // A question for someone else is never held live: their words must not reach a running call.
        if (routedAway) {
          parkNow(item.id);
          return;
        }
        st.waitTimer = opts.clock.setTimeout(() => {
          parkNow(item.id);
        }, project.humanWaitMinutes * 60_000);
      },
      onWaitEnd(item) {
        const left = (st.waitingOn.get(item.id) ?? 0) - 1;
        if (left > 0) st.waitingOn.set(item.id, left);
        else st.waitingOn.delete(item.id);
        // WAITING_HUMAN holds until every wait has ended, including a second wait on the same folded card.
        if (st.waitingOn.size > 0) return;
        st.waitTimer?.cancel();
        st.waitTimer = null;
        opts.state.write((ctx) => {
          transitionWorkstream(ctx, id, {
            to: S.Running,
            fence: ctl.fence,
            patch: { handingOff: st.handoffRequested },
            reason: 'answered',
          });
        });
      },
    };

    // A lane nobody watches never waits on a card (trust line §5): what would raise one is skipped,
    // recorded here, and listed for the builder; the calls they approved by Run these now go on.
    const unattended = policy.attended
      ? null
      : {
          skips: createSkipRecorder(
            {
              state: opts.state,
              log: opts.logger,
              ...(opts.precedents === undefined
                ? {}
                : {
                    onDoubtSkip: () => {
                      opts.precedents?.doubtSkip(project.id);
                    },
                  }),
              ...(laneSession === null
                ? {}
                : {
                    runnable: (command: string) =>
                      programRunnable(
                        command,
                        laneSession.spec.shellEnv['PATH'] ??
                          laneSession.commandEnv['PATH'] ??
                          launch.env['PATH'] ??
                          '',
                        laneSession.spec.settings.filesystem.allowRead,
                        laneSession.spec.checkout,
                      ),
                  }),
            },
            { workstreamId: id, sessionId: session.id },
          ),
          approvedKeys,
          taskId: task.id,
          projectId: project.id,
          block: (reason: string) => {
            ctl.blockedReason = reason;
          },
        };
    opts.live.register(session.id, {
      signal: abort.signal,
      observer,
      askedToHandOff: () => {
        st.handoffAskedByTool = true;
      },
      askedToMerge: () => {
        ctl.mergeAsked = true;
      },
      askedToGiveWay: () => {
        if (st.giveWayTimer !== null || queuedBehind(db, id) === null) return;
        st.giveWayTimer = opts.clock.setTimeout(() => {
          st.giveWayTimer = null;
          // A run whose turn is over, or that no longer waits behind another, has nothing to give way for.
          if (queuedBehind(db, id) === null || !active.has(id)) return;
          runner.restartStalled(id, { note: YIELD_STOP_NOTE }).catch((error: unknown) => {
            log.warn({ err: error }, 'a session that did not hand off was not stopped');
          });
        }, YIELD_HANDOFF_MS);
      },
      handoffCause: () => {
        if (st.handoffRequested) return st.handoffCause;
        if (ctl.mergeAsked) return HandoffCause.Conflict;
        if (st.handoffAskedByTool) return HandoffCause.Park;
        if (st.compacted) return HandoffCause.Compaction;
        // A session that kept its context and hands off early is still handing off for its context.
        if (st.band?.kept === true) return HandoffCause.Context;
        return HandoffCause.Unasked;
      },
      checkpoint: (kind) => {
        // A session with no band has no checkpoint.
        if (!rulingBand()) return;
        void reachCheckpoint(kind).catch((error: unknown) => {
          log.warn({ err: error }, 'a checkpoint could not be read');
        });
      },
      handoffWritten: () => {
        // A session whose handoff is recorded is asked nothing more by its band.
        const band = rulingBand();
        if (band)
          takeBandStep(band, bandStep(band.state, { kind: 'write_handoff' }), 'wrote its handoff');
      },
      keepContext: (reason) => keepContext(reason),
      // Codex's code mode answers a script text only, so the pictures a tool returned reach its model as a
      // message steered into the turn instead. The message carries 10db's own caption, never the tool's text:
      // that text can hold what a page or file says, and it already reaches the model as the tool's result.
      ...(HARNESS_TRAITS[provider].steersToolImages
        ? {
            showImages: (shown: ToolImages) => {
              if (shown.images.length > 0)
                handle?.send(TOOL_PICTURES_CAPTION, shown.images, undefined, { steerOnly: true });
            },
          }
        : {}),
      ...(unattended === null ? {} : { away: unattended }),
      ...(laneSession === null
        ? {}
        : {
            browser: laneBrowserSession(
              laneSession,
              session.id,
              project,
              task.id,
              id,
              listProjects(db),
              qaBuilderApp,
              qaApp?.kind === 'held' ? qaApp.app : null,
              // Only a copy outside a pass signs its QA browser in; a pass's copy is shared by its pages.
              qaApp?.kind === 'held' && pass === null
                ? { taskId: task.id, appUrl: qaApp.lease.appUrl, copy: qaApp.lease.copy }
                : null,
            ),
            readRequest: createReadRequest(
              { state: opts.state, inbox: opts.inbox },
              {
                projectId: project.id,
                workstreamId: id,
                sessionId: session.id,
                fileAccess: laneSession.fileAccess,
                signal: abort.signal,
                agent: provider,
              },
            ),
          }),
    });
    const fileAccess = laneSession ? fileAccessJudge(laneSession.fileAccess) : null;
    /** The guard's answer for a lane's call under `judge`, with the unattended answer and skip in a lane. */
    const laneVerdict = (
      req: {
        readonly toolName: string;
        readonly input: unknown;
        readonly cwd?: string | undefined;
        readonly toolUseId?: string | null | undefined;
      },
      judge: JudgeKind,
    ): GuardVerdict => {
      // The hook's input is the model's own JSON: read as a record here, where it is keyed.
      const record = ToolInputRecord.safeParse(req.input).data;
      const input = record ?? {};
      // An input that isn't a record is keyed on itself, so two such calls never share an approval, and a
      // missing one as null, which JSON keeps where it drops undefined, so it never keys as an empty record.
      // No SDK path sends one today; the key stays exact if one ever does.
      const key = callKey(req.toolName, record ?? { '\0raw': req.input ?? null }, checkout);
      // Areas and hazards as they are now: an area narrowed or split while the session runs is judged as
      // it is, so a claim taken later never covers the files the area held at the session's start.
      const live = getProject(db, row.projectId);
      const verdict = judgePreToolUse({
        attended: unattended === null,
        dockerOn: project.sandboxDocker,
        deployApproved: unattended?.approvedKeys.includes(key) === true,
        toolName: req.toolName,
        toolInput: req.input,
        repoPath: checkout,
        ...(req.cwd === undefined ? {} : { cwd: req.cwd }),
        areas: pass ? passAreasOf(db, pass.id) : live.areas,
        ...(repairs ? { editsUnowned: true } : {}),
        // The setup session works in a copy that is restored and never committed, so a hazard scoped to
        // the copy protects nothing and only makes it wait. Project-scoped ones (a shared dev database's
        // migrations) stay: its app command may touch what other lanes share.
        hazards: !setupLane ? live.hazards : projectScopedHazards(live.hazards),
        claims: claims(),
        readOnly,
        ...(qaAppCommand === null ? {} : { appCommand: qaAppCommand }),
        delivery: project.delivery,
        protectedPaths: opts.protectedPaths,
        // Every page of the pass is a page here: another task's is never written.
        ...(pass
          ? { inPass: { pages: passPageAreas(db, pass.id), baseBranch: project.baseBranch } }
          : {}),
        ownSession: {
          configDir,
          providerSessionId: st.providerSessionId ?? resumeId,
          filesDir: taskFilesDir(opts.dataDir, task.id),
        },
        ...(fileAccess ? { fileAccess } : {}),
        judge,
        coveredByAllowRule: matchesAllowedTool(req.toolName, req.input, allowedTools, checkout),
        webOn: switches.web,
        linearRead: isLaneLinearRead(linearPrefixes, req.toolName, req.input),
      });
      if (unattended === null) return verdict;
      const answer = answerUnattended({
        verdict,
        judge,
        callKey: key,
        approvedKeys: unattended.approvedKeys,
        path: isEditTool(req.toolName)
          ? editPathOf(req.toolName, input)
          : stringField(input, 'file_path'),
        toolName: req.toolName,
      });
      if (answer.skip !== null)
        unattended.skips.record({
          toolName: req.toolName,
          toolUseId: req.toolUseId ?? null,
          callKey: key,
          summary: callSummary(req.toolName, input).text,
          command: shellCommand(req.toolName, input),
          kind: answer.skip.kind,
          limit: answer.skip.limit,
          reason: answer.skip.reason,
          source: SkipSource.Guard,
        });
      return answer.verdict;
    };
    const limitNotes = createLimitNotes();
    // The entries of the session's allow list the builder added: never the step's own reads, so `Bash(cat:*)`
    // can't settle `cat .env` before 10db's judge reads it.
    const builderRules = allowedTools.filter((tool) =>
      project.allowedCommands.some((command) => tool === `Bash(${command}:*)`),
    );
    let saidUnavailable = false;
    // 10db's judge, for the calls the guard leaves open: on a tendb session, and on a native one for a call
    // outside auto mode. A session on the rules has none.
    const judgeCall =
      laneSession === null || sessionJudge === JudgeKind.Rules
        ? null
        : createHookJudge(
            { judge: opts.judge, state: opts.state, logger: opts.logger },
            {
              projectId: project.id,
              workstreamId: id,
              taskId: task.id,
              fastPath: {
                checkout,
                tmpDir: laneSession.tmpDir,
                secretFiles: laneSession.fileAccess.secretFiles ?? [],
                preExisting,
                ...(preExistingRead === null ? { preExistingUnknown: true } : {}),
                setupReads: laneSession.fileAccess.setupReads ?? [],
              },
              policy,
              allowLines: () => [
                ...new Set([
                  ...approvedLines(approved),
                  ...projectGrantLines(opts.state.db, project.id),
                ]),
              ],
              builderNotes,
              judgeNow: (req) => judgeForCall(sessionJudge, req.reportedMode ?? null, tendbReady),
              coveredByBuilderRule: (req) =>
                matchesAllowedTool(req.toolName, req.input, builderRules, checkout),
              floorVerdict: (req) => laneVerdict(req, JudgeKind.Rules),
              readCommitted: readCommitted(opts.git, project, checkout),
              skips: unattended?.skips ?? null,
              limits: limitNotes,
              // Read on every call, so a Remove or a pause takes effect at once.
              precedents: () => listPrecedents(opts.state.db, project.id),
              inCopy: sessionCopyId !== null,
              onPrecedentPaused: (precedentId) => {
                opts.logger.info({ workstreamId: id, precedentId }, 'a precedent was paused');
                opts.precedents?.paused(project.id, precedentId);
              },
              onPrecedentChanged: (precedentId, hash) => {
                opts.logger.info(
                  { workstreamId: id, precedentId, hash },
                  'what a precedent runs has changed',
                );
                opts.precedents?.changed(project.id, precedentId, hash);
              },
              onFloor: (detail) => {
                if (saidUnavailable) return;
                saidUnavailable = true;
                opts.state.write((ctx) => {
                  sayFloor(ctx, FloorReason.JudgeUnavailable, detail);
                });
              },
              clock: opts.clock,
            },
          );
    try {
      handle = opts.adapter.open({
        sessionId: session.id,
        conversationId: session.conversationId,
        policy,
        cwd: checkout,
        prompt: [prompt, mcpNote, setupNote].filter(Boolean).join('\n\n'),
        ...(fed === null ? {} : { promptUuid: fed.uuid, images: fed.images }),
        model: launch.model,
        effort: launchStep.effort,
        resumeProviderSessionId: resumeId,
        // An ambient copy id or name never reaches a session, and a copy's own are never missing from it.
        env:
          sessionAppPort === null
            ? withCopyId(launch.env, sessionCopyId, nameOfCopy)
            : withAppEnv(withCopyId(launch.env, sessionCopyId, nameOfCopy), {
                port: sessionAppPort,
              }),
        account: launch.expect,
        projectMcpServers: { ...mcpServers.remote, ...laneSession?.mcpServers },
        projectHooks: repoHooks?.hooks ?? null,
        yourMcpServers: yourServers,
        claudeConnectors,
        claudeConnectorsOff: yours.connectorsOff,
        // Codex searches the web live, as Claude Code does, while the Web switch is on.
        webSearch: switches.web ? 'live' : 'disabled',
        sandbox: laneSession?.spec ?? null,
        harnessSettings,
        instructions: setupPlan.instructions.text,
        ...(laneSession
          ? {
              setup: {
                plugins: laneSession.setup.pluginDirs,
                skillRoots: laneSession.setup.skillRoots,
                skillOverrides: laneSession.setup.skillOverrides,
              },
            }
          : {}),
        profile: {
          kind: 'lane',
          workstreamId: id,
          sequence: session.sequence,
          allowedTools,
          disallowedTools,
          ...(sessionPermissionMode === null ? {} : { lanePermissionMode: sessionPermissionMode }),
        },
        mcp: { url: opts.mcpUrl(), token, toolTimeoutMs: (project.humanWaitMinutes + 5) * 60_000 },
        preToolUse: (req) => {
          const judge = judgeForCall(sessionJudge, req.reportedMode ?? null, tendbReady);
          if (judged && judge === JudgeKind.Rules && !saidLeftAutoMode) {
            saidLeftAutoMode = true;
            opts.state.write((ctx) => {
              sayFloor(ctx, FloorReason.LeftAutoMode);
            });
          }
          unattended?.skips.seen(req.toolUseId ?? null);
          return laneVerdict(req, judge);
        },
        ...(judgeCall === null ? {} : { judgeCall }),
        canUseTool: createPermissionBroker(
          { state: opts.state, inbox: opts.inbox, git: opts.git, logger: opts.logger },
          {
            projectId: project.id,
            workstreamId: id,
            sessionId: session.id,
            observer,
            signal: abort.signal,
            allowOnce: permission?.allowOnce ?? null,
            mcpApproved: projectMcp.configHashes,
            limits: limitNotes,
            ...(unattended === null
              ? {}
              : { unattended: { judge: sessionJudge, checkout, ...unattended } }),
            ...(laneSession
              ? {
                  sandbox: {
                    fileAccess: laneSession.fileAccess,
                    hazards: !setupLane ? project.hazards : projectScopedHazards(project.hazards),
                    ...(laneSession.secretReadsDir === null
                      ? {}
                      : { secretReadsDir: laneSession.secretReadsDir }),
                  },
                }
              : {}),
            ...(pass
              ? {
                  passGit: {
                    baseBranch: project.baseBranch,
                    // One per session: a call that moved HEAD holds the next until it is back.
                    run: createPassGitSession(() => {
                      // The project env: the login shell's, never the account's credentials.
                      const env = opts.launcher.projectEnv();
                      const gate = opts.gateSandbox ?? null;
                      return {
                        checkout,
                        baseBranch: project.baseBranch,
                        env,
                        signal: abort.signal,
                        bins: opts.gitTools,
                        sandbox:
                          gate === null
                            ? null
                            : {
                                gate,
                                input: {
                                  project: projectAtCheckout(project, checkout),
                                  env,
                                  rules: listPermissionRules(db, project.id, id),
                                  checkouts: allCheckouts(db),
                                },
                                home: opts.builderHome,
                              },
                      };
                    }),
                  },
                }
              : {}),
          },
        ),
      });
    } catch (error) {
      await dispose();
      releaseStart();
      throw error;
    }
    ctl.handle = handle;
    held.push(async () => {
      ctl.handle = null;
      ctl.requestHandoff = null;
      ctl.messages = null;
      await handle.stop().catch(() => undefined);
      await stopLaneProcesses(laneSession, id, opts.logger);
    });
    // A page's session streams into its task's conversation (sessions spec §6.1): its replies, its
    // thinking and its calls are the conversation's items, stored by the library as they finish.
    let items: { readonly recorder: ItemRecorder; readonly unserve: () => void } | null = null;
    // A copy's setup session streams into its task's conversation too: the calls it ran are read back from it.
    // Any other lane records none: its task's conversation, where it has one, holds messages but not what
    // the lane's sessions said or ran.
    if (pass || setupLane) {
      const conversationId = opts.state.write((ctx) => ensureTaskConversation(ctx, task.id).id);
      const recorder = createItemRecorder({
        state: opts.state,
        clock: opts.clock,
        log,
        dataDir: opts.dataDir,
        frames,
        conversationId,
        turnId: () => openPassTurn(db, task.id)?.id ?? null,
      });
      items = { recorder, unserve: laneLive.serve(conversationId, recorder.buffers) };
    }
    const messages = createLaneMessages({
      state: opts.state,
      taskId: task.id,
      handle,
      limits,
      readsPictureFiles,
      ...(feedback !== null && fed !== null
        ? { prompt: { uuid: fed.uuid, messageId: feedback.id } }
        : {}),
    });
    if (feedback !== null && fed !== null)
      opts.state.write((ctx) => {
        markTaskMessagePushedUnder(ctx, feedback.id, fed.uuid);
        markTaskFilesInline(ctx, task.id, fed.blocks, false);
      });
    // A message an earlier session was handed and no turn took goes to this one too (§12). A pass
    // task's session takes every message no turn has taken, read now: from here on one the builder
    // writes is handed to it at once.
    for (const message of untaken) messages.push(message);
    if (pass) {
      messages.pushUntaken(fed === null ? handNote : null);
      ctl.messages = messages;
    }
    /**
     * A pass task's turn end with a handoff (Workbench spec §6.2): one that stands continues the same
     * turn in a fresh session. A run of handoffs nobody asked for is keyed by the task's kept work,
     * since a pass turn never moves the branch, so a long turn that keeps work between them goes on.
     * One asked for and not written gets the firm nudge. True when the turn goes on.
     */
    const passHandoff = async (): Promise<boolean> => {
      const turn = openPassTurn(db, task.id);
      const recorded = handoffForSession(db, session.id);
      const asked = st.handoffRequested || st.handoffAskedByTool;
      if (recorded && turn && recorded.createdAt >= turn.startedAt) {
        const stands = handoffStands({
          asked,
          readOnly: false,
          resultRecorded: false,
          leftNamed: workLeftIn(recorded).length > 0,
          uncommitted: false,
        });
        if (!stands) return false;
        if (!asked) {
          const kept = await keepTurnWork(passWork, { workstreamId: id, turnId: null });
          const unasked = nextUnaskedRun(ctl.unaskedHandoffs, kept.keptSha ?? kept.keptBaseSha);
          if (unasked.atLimit) {
            log.warn({ handoffs: unasked.run.count }, 'turn ended after handoffs nobody asked for');
            return false;
          }
          ctl.unaskedHandoffs = unasked.run;
        }
        st.outcome = { kind: 'handoff', handoffId: recorded.id };
        await handle.stop();
        return true;
      }
      if (st.handoffRequested && !st.firmSent && turn) {
        st.firmSent = true;
        handle.send(NUDGES[st.handoffCause].firm);
        return true;
      }
      return false;
    };
    /**
     * A pass task's turn ended (Workbench spec §6.2). A builder message no turn took means it is
     * not over: the agent is about to see it, and the next completion decides. Otherwise the turn
     * ends Ready, and the session stays open for the builder's next message.
     */
    const passTurnComplete = async (
      text: string | null,
      replyItemId: TaskMessageId | null,
    ): Promise<void> => {
      armIdleClose(id, ctl);
      try {
        const ended = await endTurnSteps(passWork, {
          workstreamId: id,
          ending: PassTurnEnding.Ready,
          reply: text,
          replyItemId,
          fence: ctl.fence,
          providerSessionId: st.providerSessionId,
          reason: '',
        });
        // A handoff asked of the turn ends with it: the next ask, for the session between turns
        // or for a later turn, is a new one.
        if (ended) {
          st.handoffRequested = false;
          st.firmSent = false;
        }
      } catch (error) {
        if (error instanceof StaleFenceError) throw error;
        const message = error instanceof Error ? error.message : String(error);
        log.warn({ err: message }, "the turn's work could not be kept");
        st.outcome = {
          kind: 'crashed',
          message: `The turn's work could not be kept: ${message}`,
          providerSessionId: st.providerSessionId,
        };
        await handle.stop();
      }
    };
    /** Whether the thread has been told this fresh session began. */
    let noticed = false;
    /** Marks the session asked to hand off, and its workstream as handing off. */
    const markAsked = (cause: AskCause, reason: string): void => {
      st.handoffRequested = true;
      st.handoffCause = cause;
      opts.state.write((ctx) => {
        setHandingOff(ctx, id, ctl.fence, true, reason);
      });
    };
    /**
     * Asks the session to hand off, once: its context filled, or its account neared its usage limit.
     * `editNudge` is what a session that edits is told.
     */
    const requestHandoff = (
      cause: AskCause,
      reason: string,
      editNudge: string = NUDGES[cause].edit,
    ): void => {
      if (st.outcome) return;
      // From an account's ask on, the percent rule's words tell the handoff and the band says no more,
      // even when the band asked first: its keep would leave the session on the limited account.
      if (cause === HandoffCause.Account && st.band) {
        st.band.state = bandStep(st.band.state, { kind: 'account' }).next;
        if (st.handoffRequested) st.handoffCause = HandoffCause.Account;
      }
      if (st.handoffRequested) return;
      // A pass task's session between turns is closed, not nudged: a nudge would be a turn nobody
      // wrote. Its next message starts a session where the project is then (Workbench spec §6.2).
      if (pass && !openPassTurn(db, task.id)) {
        if (ctl.stopReason !== null) return;
        ctl.stopReason = 'closed';
        log.info({ reason }, 'warm session closed for a handoff');
        void handle.stop();
        return;
      }
      markAsked(cause, reason);
      handle.send(readOnly ? NUDGES[cause].readOnly : editNudge);
    };
    ctl.requestHandoff = requestHandoff;

    /** The band while it decides the session's handoff: an account's handoff runs without it. */
    const rulingBand = (): SessionBand | null =>
      st.handoffCause === HandoffCause.Account ? null : st.band;
    /** Asks for the handoff now, whether or not the session was asked before, in `nudge`'s words. */
    const askNow = (reason: string, nudge: string): void => {
      if (!st.handoffRequested) markAsked(HandoffCause.Band, reason);
      st.firmSent = true;
      handle.send(nudge);
    };
    /**
     * Moves the band to the step's state and does what the step asks. `why` is the reason of the
     * handoff asked for, or the session's own for keeping its context.
     */
    const takeBandStep = (band: SessionBand, step: BandStep, why: string): void => {
      if (st.outcome) return;
      band.state = step.next;
      switch (step.action) {
        case BandAction.SoftNudge:
          requestHandoff(HandoffCause.Band, why, bandSoftNudge(band.lines));
          return;
        case BandAction.FirmNudge:
          askNow(why, bandFirmNudge(band.lines));
          return;
        case BandAction.StopNudge:
          askNow(why, HANDOFF_FIRM_NUDGE);
          return;
        case BandAction.Keep:
          opts.state.write((ctx) => {
            setKeepReason(ctx, session.id, why);
            setHandingOff(ctx, id, ctl.fence, false, 'kept its context');
          });
          st.handoffRequested = false;
          st.firmSent = false;
          band.kept = true;
          return;
        case BandAction.RefuseKeep:
        case BandAction.None:
          return;
      }
    };
    /**
     * A commit is a checkpoint only when it left nothing of the session's uncommitted. Reading that
     * takes a while, so the session is looked at again as it is once git answers.
     */
    const reachCheckpoint = async (kind: CheckpointKind): Promise<void> => {
      if (
        kind === CheckpointKind.Commit &&
        (await claimedChanges(getWorkstreamRow(db, id))).length > 0
      )
        return;
      const band = rulingBand();
      if (!band || !opts.live.get(session.id)) return;
      takeBandStep(band, bandStep(band.state, { kind: 'checkpoint' }), `${kind} checkpoint`);
    };
    const keepContext = (reason: string): KeepAnswer => {
      const band = rulingBand();
      if (!band || st.outcome) return KEEP_NOT_OFFERED;
      const keptBefore = getSession(db, session.id).keepReason !== null;
      const step = bandStep(band.state, { kind: 'keep', keptBefore });
      if (step.action !== BandAction.Keep) return keptBefore ? BAND_KEPT_BEFORE : KEEP_NOT_OFFERED;
      takeBandStep(band, step, reason);
      return bandKeptAnswer(band.lines);
    };
    /**
     * The firm nudge owed to a turn that ended with its handoff unwritten, or null when none is. A
     * band owes one only where its own rule says so.
     */
    const turnEndNudge = (): (() => void) | null => {
      if (!st.handoffRequested || st.firmSent) return null;
      const band = rulingBand();
      if (!band)
        return () => {
          st.firmSent = true;
          handle.send(NUDGES[st.handoffCause].firm);
        };
      const step = bandStep(band.state, { kind: 'turn_end' });
      if (step.action !== BandAction.FirmNudge) return null;
      return () => {
        takeBandStep(band, step, 'turn ended with no handoff');
      };
    };

    /** Ids of the tool calls the live line has named, so each is named once; the newest are kept. */
    const seenCalls = new Set<string>();
    const SEEN_CALLS_KEPT = 1_024;
    /** The session is working: the live line names what it does, and a page's turn its files so far. */
    const noteActivity = (
      kind: 'text' | 'tool',
      summary: string,
      tool: ToolTarget | null,
    ): void => {
      // The session is working again (Claude Code woke it, or an answer did): it is not idle.
      stopWaitingOnBackground();
      disarmIdleClose(ctl);
      opts.state.write((ctx) => {
        patchWorkstream(ctx, id, ctl.fence, { lastActivityAt: ctx.now });
        // A page's working turn carries the files it has written so far (Workbench spec §4.3).
        const turn = pass ? openPassTurn(ctx.tx, task.id) : undefined;
        const data: SessionActivityData = {
          workstreamId: id,
          kind,
          summary: summary.slice(0, 500),
          tool: tool === null ? null : { name: tool.name, target: tool.target },
          turn:
            turn === undefined
              ? null
              : {
                  id: turn.id,
                  filesTouched: filesTouched(
                    turnFilesSoFar(ctx.tx, turn),
                    tool?.written ?? [],
                    checkout,
                  ),
                },
        };
        ctx.emit({
          type: EventType.SessionActivity,
          entityType: 'session',
          entityId: session.id,
          data,
        });
      });
    };
    let outcome: Outcome;
    /** Whether the session has shown the account takes prompts: its card about failed starts is closed. */
    let tookPrompt = false;
    // A Claude plan's meter is shared by every session on the plan; the others have no such meter to read.
    const onPlanMeter = account.kind === AccountKind.ClaudeSubscription;
    if (onPlanMeter) planMeter.join(ctl.accountId, session.id);
    try {
      for await (const event of meteredItems(WorkKind.SessionEvent, handle.events, (item) =>
        EVENTS_THAT_AWAIT.has(item.type) ? null : `session event ${item.type}`,
      )) {
        if (
          !tookPrompt &&
          (event.type === 'message' ||
            event.type === 'text_delta' ||
            event.type === 'tool_call' ||
            (event.type === 'turn_complete' && event.result !== 'error'))
        ) {
          tookPrompt = true;
          opts.accounts.startedClean(getAccountRow(db, ctl.accountId));
        }
        switch (event.type) {
          case 'started': {
            st.providerSessionId = event.providerSessionId;
            laneSession?.setProviderSession(event.providerSessionId);
            st.started = true;
            releaseStart();
            const pidStart = await identify(event.pid);
            // From here on, what the session's commands start is watched, so it can be stopped when
            // the session ends, or after a daemon that died: see `LaneSession.trackProcesses`.
            if (laneSession !== null) watchLaneProcesses(laneSession, event.pid, pidStart, log);
            opts.state.write((ctx) => {
              markSessionStarted(ctx, session.id, event.providerSessionId, event.pid, pidStart);
              rememberStepSession(ctx, id, row.stepIndex, event.providerSessionId, ctl.fence);
              // The thread says a fresh session began for the builder's message, once it has.
              if (feedback !== null && resumeId === null && !noticed) {
                noticed = true;
                insertSystemNotice(ctx, task.id, FRESH_SESSION_NOTICE);
              }
              if (startFloor !== null) sayFloor(ctx, startFloor);
              // The session has the answer now. Kept as `answer`, a restart would send it again and
              // re-grant a one-time permission; a fresh action resumes this session after a crash.
              if (action.kind === 'answer')
                patchWorkstream(ctx, id, ctl.fence, { nextAction: freshAction(ctx.tx, id) });
              const current = getWorkstreamRow(ctx.tx, id).state;
              if (current === S.Starting) {
                // Asked to hand off before it reported starting: the board shows it handing off, not running.
                transitionWorkstream(ctx, id, {
                  to: S.Running,
                  fence: ctl.fence,
                  patch: { handingOff: st.handoffRequested },
                });
              } else if (!st.handoffRequested) {
                setHandingOff(ctx, id, ctl.fence, false, 'no longer handing off');
              }
            });
            break;
          }
          case 'judge_denied': {
            const denied = event.call;
            // Auto mode's denials join 10db's judge's in the judge log.
            opts.state.write((ctx) =>
              insertJudgeCall(ctx, {
                decision: JudgeDecision.CrossesLimit,
                model: AUTO_MODE_JUDGE_MODEL,
                state: `${denied.toolName}: ${denied.summary}`,
                question: CROSSES_LIMIT_QUESTION,
                answer: denied.limit ?? 'limit',
                confidence: null,
                outcome: JudgeOutcome.Acted,
                latencyMs: null,
                costUsd: null,
                workstreamId: id,
                taskId: task.id,
              }),
            );
            // A lane has no thread to show it on: the denial is a skip, listed for the builder.
            if (!pass) {
              const classifier = denied.by === 'classifier';
              unattended?.skips.record({
                toolName: denied.toolName,
                toolUseId: denied.toolUseId,
                callKey: null,
                summary: denied.summary,
                kind: classifier ? SkipKind.Classifier : SkipKind.SafetyCheck,
                limit: denied.limit,
                reason: denied.reason,
                source: classifier ? SkipSource.AutoMode : SkipSource.SafetyCheck,
              });
              break;
            }
            // The notice and its offer are one write, so a notice never shows a button with no offer.
            const offers = offersAllowThis(denied);
            opts.state.write((ctx) => {
              const notice = insertSystemNotice(ctx, task.id, deniedNoticeText(denied, offers));
              if (offers) offerAllowThis(ctx, notice.id, goAheadText(denied));
            });
            break;
          }
          case 'background_tasks': {
            writes.background(event.tasks.length > 0);
            if (pass) {
              // A command a turn left running never holds the page or wakes the session: its
              // finishing is a notice on the thread, read once the builder looks.
              const finished = st.backgroundTasks.filter(
                (t) => !event.tasks.some((n) => n.id === t.id),
              );
              st.backgroundTasks = event.tasks;
              if (finished.length > 0 && !openPassTurn(db, task.id))
                opts.state.write((ctx) => {
                  insertSystemNotice(
                    ctx,
                    task.id,
                    `A command the agent left running finished: ${finished.map((t) => `"${t.description}"`).join(', ')}`,
                  );
                });
              break;
            }
            st.backgroundTasks = event.tasks;
            if (event.tasks.length > 0 || !st.heldForBackground) break;
            // The commands the turn ended on have finished. A session that ended its turn is not woken
            // by that on its own, so it is told, and goes on to commit (or, read-only, to record its result).
            stopWaitingOnBackground();
            handle.send(readOnly ? BACKGROUND_DONE_NUDGE_READ_ONLY : BACKGROUND_DONE_NUDGE);
            break;
          }
          case 'activity':
            noteActivity('text', event.summary, null);
            break;
          case 'tool_call': {
            log.debug(streamEventLogFields(event), 'session stream event');
            items?.recorder.record(event);
            writes.call(event.call);
            // Here, in the stream's order, so an edit after the commit shows its file is the run's again.
            if (isFinishedCommit(event.call)) takeCommits(id, writes);
            // A call shown while its input streamed is not yet the call: its use is the first sighting.
            if (event.provisional === true) break;
            // A call is the live line's once, when first seen: a Codex command reports each piece of output.
            if (seenCalls.has(event.call.id)) break;
            seenCalls.add(event.call.id);
            if (seenCalls.size > SEEN_CALLS_KEPT) {
              const oldest = seenCalls.values().next();
              if (oldest.done !== true) seenCalls.delete(oldest.value);
            }
            // A continuation's calls before its first edit, commit or recorded step re-oriented it; the
            // call that made this one is not counted.
            if (st.continuation && !st.reorientWritten) {
              if (isReorientAct(event.call, capability)) {
                st.reorientWritten = true;
                const reorientCalls = HARNESS_TRAITS[provider].usageReportsCalls
                  ? Math.max(0, (st.usage?.calls ?? 1) - 1)
                  : st.toolCalls;
                const reorientMs = Math.max(0, opts.clock.now().getTime() - st.startedMs);
                opts.state.write((ctx) => {
                  updateSessionUsage(ctx, session.id, { reorientCalls, reorientMs });
                });
              } else if (event.call.parentId === null || !capability.subagents) {
                st.toolCalls += 1;
              }
            }
            const { summary, tool } = toolCallActivity(event.call);
            noteActivity('tool', summary, tool);
            break;
          }
          case 'text_delta':
          case 'reasoning_delta':
          case 'message':
          case 'plan_update':
            log.debug(streamEventLogFields(event), 'session stream event');
            items?.recorder.record(event);
            break;
          case 'commands':
            log.debug(streamEventLogFields(event), 'session stream event');
            break;
          case 'context': {
            // A reading that repeats the last one changes nothing a reader shows, so it is neither
            // written nor announced; the thresholds below still look at every reading. The write
            // also checks the run's fence, so a repeat checks it with a read: a session a newer
            // lease fenced off is noticed on its next reading, changed or not.
            let changed = st.contextPct !== event.percentage;
            const first = st.contextPct === null;
            if (!changed && getWorkstreamRow(db, id).fence !== ctl.fence)
              throw new StaleFenceError(id);
            st.contextPct = event.percentage;
            if (st.awaitingBriefingBaseline) {
              st.awaitingBriefingBaseline = false;
              st.briefingBaselinePct = event.percentage;
              changed = true;
            }
            if (changed)
              opts.state.write((ctx) => {
                updateSessionUsage(ctx, session.id, {
                  contextPct: event.percentage,
                  briefingBaselinePct: st.briefingBaselinePct,
                });
                patchWorkstream(ctx, id, ctl.fence, { contextPct: event.percentage });
                ctx.emit({
                  type: EventType.SessionContext,
                  entityType: 'session',
                  entityId: session.id,
                  data: { workstreamId: id, percentage: event.percentage },
                });
              });
            // The first reading says how large the window is, so it settles how the session is told.
            // A step whose sessions keep handing off on their context with nothing changed is given room
            // once: the setup lines and no band. The hand-offs are read from the table, so a restart
            // keeps the relaxed line.
            if (first) relaxed = noProgress() !== NoProgressMove.GoOn;
            const leftBand = first && !relaxed && chooseBand(event.maxTokens);
            const band = relaxed ? null : rulingBand();
            if (band) {
              const line = bandLine(band.lines, event.totalTokens);
              takeBandStep(
                band,
                // A resumed session's first reading restores its band from where it stands.
                first
                  ? restoredBand(line, band.kept)
                  : bandStep(band.state, { kind: 'reading', line }),
                `context at ${String(event.percentage)}%`,
              );
            } else {
              // Only a briefing can start near the line, so only a conversation that began from one
              // has its working room measured from the baseline; a resumed session hands off where
              // the conversation it continues would.
              const { handoffAt, nudgeAt } =
                !setupLane && !relaxed
                  ? handoffLines(project, st.briefingBaselinePct)
                  : SETUP_LANE_LINES;
              if (!st.handoffRequested && event.percentage >= handoffAt) {
                requestHandoff('context', `context at ${String(event.percentage)}%`);
              } else if (st.handoffRequested && !st.firmSent && event.percentage >= nudgeAt) {
                st.firmSent = true;
                handle.send(NUDGES[st.handoffCause].firm);
              }
            }
            recordContextMeasures(event, leftBand);
            break;
          }
          case 'usage':
            st.usage = event;
            if (onPlanMeter) planMeter.tokens(session.id, weightedTokens(event));
            break;
          case 'plan_usage': {
            // Every reading goes to the meter, which shares its rise among the plan's running sessions;
            // the shares of the others change with this one's reading, so each is written by its own id.
            if (!onPlanMeter) break;
            const shares = event.windows.flatMap((window) =>
              planMeter.read(ctl.accountId, {
                limitType: window.limitType,
                utilization: window.utilization,
                resetsAt: window.resetsAt,
              }),
            );
            if (shares.length === 0) break;
            opts.state.write((ctx) => {
              for (const { sessionId, share } of shares)
                setSessionLimitShare(ctx, sessionId, share);
            });
            break;
          }
          case 'consumed': {
            const taken = messages.consumed(event.uuids);
            if (taken.length === 0) break;
            // The message this session was started for is taken: a crash from here resumes the
            // session without handing it the message again.
            opts.state.write((ctx) => {
              const next = getWorkstreamRow(ctx.tx, id).nextAction;
              if (next.kind === 'feedback' && taken.includes(next.messageId))
                patchWorkstream(ctx, id, ctl.fence, { nextAction: freshAction(ctx.tx, id) });
            });
            break;
          }
          // A board lane shows no retry or compaction status.
          case 'status':
            break;
          case 'compacted': {
            st.compacted = true;
            const pack = buildContextPack(db, getWorkstream(db, id));
            opts.state.write((ctx) => {
              const sourceId = insertSource(ctx, 'daemon', { sessionId: session.id });
              insertDeviation(ctx, {
                projectId: project.id,
                workstreamId: id,
                cause: `emergency compaction (${event.trigger})`,
                severity: 'warn',
                signedReason: 'Context ran out before a handoff (10db)',
                sourceId,
              });
              recordPlanPacked(ctx, row.taskId, id, pack);
              ctx.emit(contextPackedEvent(session.id, id, pack, PackReason.Compaction));
            });
            handle.send(
              compactionReinjection(
                pack,
                denialsToTell(),
                {
                  role: step.role,
                  answeredCards: answeredCardsForTask(db, row.taskId),
                },
                opts.laneBrief ?? LaneBrief.Full,
                takenForBrief(id),
              ),
            );
            break;
          }
          case 'rate_limit':
            // Logged without any identity: what a Max plan reports here is not yet verified.
            log.info(
              { status: event.status, utilization: event.utilization, limitType: event.limitType },
              'usage reported',
            );
            // The rise of the plan's limit while this session ran, for the daily ceiling of 10db's own work.
            // A Claude plan's share comes from its meter readings (`plan_usage`), which split the plan's
            // rise among the sessions running on it; these reports would each claim all of it.
            if (!onPlanMeter) recordLimitShare(event);
            // First, so a project that moves to its fallback is off the account before the pause raises cards.
            opts.accounts.usageReported(ctl.accountId, {
              status: event.status,
              utilization: event.utilization,
              limitType: event.limitType,
              resetsAt: event.resetsAt,
            });
            if (event.status === 'rejected' && !st.outcome) {
              st.outcome = {
                kind: 'paused',
                until: event.resetsAt,
                providerSessionId: st.providerSessionId,
              };
              opts.accounts.rateLimited(ctl.accountId, event.resetsAt, project.id);
            }
            break;
          case 'turn_complete': {
            // Before the turn's end is written, so a reply that streamed is the turn's reply.
            const replyItemId =
              items?.recorder.turnEnded({ cut: (event.result ?? 'success') !== 'success' }) ?? null;
            items?.recorder.newTurn();
            st.lastTurn = event.result ?? 'success';
            // What this turn skipped; the next turn's calls count afresh.
            const turnSkips = unattended?.skips.inTurn() ?? null;
            unattended?.skips.nextTurn();
            // The model ran a turn: a mark from an error's wording alone on it was wrong.
            if (st.lastTurn === 'success' && !st.modelProven) {
              st.modelProven = true;
              clearModelMark(opts, ctl.accountId, launchStep.model);
            }
            if (event.text && event.text.length > st.wrote.length) st.wrote = event.text;
            if (onPlanMeter)
              planMeter.tokens(
                session.id,
                weightedTokens({
                  uncachedInputTokens: Math.max(0, event.inputTokens - event.cacheWriteTokens),
                  cacheWriteTokens: event.cacheWriteTokens,
                  cachedTokens: event.cachedTokens,
                  outputTokens: event.outputTokens,
                }),
              );
            opts.state.write((ctx) => {
              updateSessionUsage(ctx, session.id, {
                inputTokens: event.inputTokens,
                outputTokens: event.outputTokens,
                cachedTokens: event.cachedTokens,
                cacheWriteTokens: event.cacheWriteTokens,
                calls: event.calls,
                costUsd: event.costUsd,
              });
              priceSessionAtListing(ctx, session.id, cacheReadPriceOf);
            });
            // A parked or limited session may still finish its interrupted turn before it exits.
            if (st.outcome || st.parkedFor) break;
            if (pass) {
              // A Codex turn that ended without taking a message it was handed dropped it: the
              // message goes back to 10db's queue and the turn fails, so Retry Turn or the builder's
              // next message sends it (Workbench spec §6.3).
              const handedBack = messages.handBack(event.dropped ?? []);
              if (handedBack.length > 0) {
                st.outcome = {
                  kind: 'refused',
                  message: `Codex ended the turn without taking ${handedBack.length === 1 ? "the builder's message" : `${String(handedBack.length)} of the builder's messages`}; Retry Turn sends ${handedBack.length === 1 ? 'it' : 'them'} again.`,
                  providerSessionId: st.providerSessionId,
                };
                await handle.stop();
                break;
              }
              if (await passHandoff()) break;
              await passTurnComplete(event.text ?? null, replyItemId);
              break;
            }
            const recorded = handoffForSession(db, session.id);
            const history = recorded === null ? null : stepHandoffs();
            // A task that now waits on a prerequisite parks on it at the session's end, whatever its hand-offs.
            if (
              history !== null &&
              noProgress(history) === NoProgressMove.Stop &&
              dependencyWaits(db, getWorkstreamRow(db, id).taskId).length === 0
            ) {
              st.outcome = {
                kind: 'refused',
                failure: WorkstreamFailure.HandoffLoop,
                message: handoffLoopMessage(currentStep(getWorkstreamRow(db, id)).role, history),
                providerSessionId: st.providerSessionId,
              };
              await handle.stop();
              break;
            }
            const resultRecorded = () =>
              currentStep(getWorkstreamRow(db, id)).result?.sessionId === session.id;
            // When a handoff starts a fresh session is `handoffStands`; the changes in the claims are
            // read only when they decide. A run of handoffs nobody asked for, with no commit between,
            // ends the step at its limit as ending the turn would: the gate and review judge the work.
            const asked = st.handoffRequested || st.handoffAskedByTool;
            const left = recorded ? workLeftIn(recorded) : [];
            const stands =
              recorded !== null &&
              handoffStands({
                asked,
                readOnly,
                resultRecorded: readOnly && resultRecorded(),
                leftNamed: left.length > 0,
                uncommitted:
                  !asked &&
                  !readOnly &&
                  left.length === 0 &&
                  (await claimedChanges(getWorkstreamRow(db, id))).length > 0,
              });
            const unasked =
              recorded && stands && !asked
                ? nextUnaskedRun(ctl.unaskedHandoffs, recorded.gitHead)
                : null;
            // Set at each turn end, so a later turn that reaches no limit clears it.
            st.unaskedRunEnded = unasked?.atLimit ? unasked.run.count : null;
            // A lane nobody watches whose turn ended on a skip, often because the judge said to stop, is
            // told to carry on, a bounded number of times per step. A handoff, a background
            // hold, a builder message or a stop has the turn end as it would.
            if (ctl.blockedReason !== null) {
              // The reason is the session's own: a skip let it report, but need not be its cause. The
              // run ends holding its branch, and the skipped calls go on its held card.
              st.outcome = {
                kind: 'blocked',
                reason: `The ${step.role} step stopped and reported it was blocked: ${ctl.blockedReason.replace(/[\s.]+$/, '')}.`,
                providerSessionId: st.providerSessionId,
              };
              await handle.stop();
              break;
            }
            const resumed = ctl.skipResumes.get(row.stepIndex) ?? 0;
            const owedNudge = turnEndNudge();
            if (
              turnSkips !== null &&
              turnSkips.last !== null &&
              stoppedBySkip(turnSkips) &&
              st.lastTurn === 'success' &&
              resumed < SKIP_RESUMES_MAX &&
              !(recorded && stands) &&
              !st.handoffRequested &&
              !st.heldForBackground &&
              stopRequested(ctl) === null &&
              untakenMessages(db, task.id).length === 0
            ) {
              ctl.skipResumes.set(row.stepIndex, resumed + 1);
              handle.send(skipMessage(turnSkips.last.limit, turnSkips.last.reason));
              break;
            }
            if (recorded && stands && !unasked?.atLimit) {
              ctl.unaskedHandoffs = unasked?.run ?? null;
              st.outcome = { kind: 'handoff', handoffId: recorded.id };
              await handle.stop();
            } else if (owedNudge) {
              owedNudge();
            } else if (
              st.backgroundTasks.length > 0 &&
              !(readOnly
                ? resultRecorded()
                : (await claimedChanges(getWorkstreamRow(db, id))).length === 0)
            ) {
              // Ending the turn is not finishing the step while a command it started still runs and the
              // step's work is still outstanding: the command's result is what the session meant to act
              // on. The session stays open and is told when the command finishes; one that never does
              // fails the step, naming the command. A step that has recorded its result, or has nothing
              // left uncommitted, is done whatever it left running (a dev server, a watcher).
              st.heldForBackground = true;
              st.backgroundTimer?.cancel();
              const commands = st.backgroundTasks.map((t) => t.description);
              log.info({ workstreamId: id, commands }, 'step held open for background commands');
              st.backgroundTimer = opts.clock.setTimeout(() => {
                st.backgroundTimer = null;
                if (st.outcome) return;
                st.outcome = {
                  kind: 'background_hung',
                  message: `The ${step.role} step ended its turn with a command it started in the background still running, and it was still running ${String(Math.round(opts.limits.backgroundMs / 60_000))} minutes later, so the step was stopped. A test or command that never finishes is the likely cause: ${commands.map((c) => `"${c}"`).join(', ')}`,
                  providerSessionId: st.providerSessionId,
                };
                void handle.stop();
              }, opts.limits.backgroundMs);
            } else if (readOnly && !resultRecorded() && !st.resultNudged) {
              st.resultNudged = true;
              handle.send(RESULT_NUDGE);
            } else {
              if (st.unaskedRunEnded !== null)
                log.warn(
                  { workstreamId: id, handoffs: st.unaskedRunEnded },
                  'step ended after a run of handoffs nobody asked for',
                );
              st.outcome = {
                kind: 'step_done',
                withoutHandoff: st.handoffRequested,
                unaskedRun: st.unaskedRunEnded,
                ending: describeEnding(st),
                wrote: st.wrote,
                sessionId: session.id,
              };
              await handle.stop();
            }
            break;
          }
          case 'ended': {
            sawEnded = true;
            releaseStart();
            const stoppedBy = stopRequested(ctl);
            if (st.outcome) break;
            if (stoppedBy)
              st.outcome = {
                kind: 'stopped',
                reason: stoppedBy,
                providerSessionId: st.providerSessionId,
              };
            else if (st.parkedFor)
              st.outcome = {
                kind: 'parked',
                inboxId: st.parkedFor,
                providerSessionId: st.providerSessionId,
              };
            else {
              switch (event.reason) {
                case SessionEndReason.RateLimited:
                  st.outcome = {
                    kind: 'paused',
                    until: null,
                    providerSessionId: st.providerSessionId,
                  };
                  opts.accounts.usageReported(ctl.accountId, {
                    status: 'rejected',
                    utilization: null,
                    limitType: null,
                    resetsAt: null,
                  });
                  opts.accounts.rateLimited(ctl.accountId, null, project.id);
                  break;
                case SessionEndReason.AccountRefused:
                  st.outcome = {
                    kind: 'held',
                    until: null,
                    refusal: event.refusal ?? {
                      problem: AccountProblem.WrongCredentials,
                      message: event.message ?? 'Claude Code refused the account',
                      seenIdentity: null,
                    },
                    // A session that never started has no conversation to resume; its next action stands.
                    providerSessionId: st.started ? st.providerSessionId : null,
                  };
                  break;
                case SessionEndReason.ModelRefused:
                  st.outcome = {
                    kind: 'model_refused',
                    model: launchStep.model,
                    message: event.message ?? `${account.label} cannot run ${launchStep.model}`,
                    basis: event.refusalBasis ?? ModelMarkBasis.Error,
                  };
                  break;
                case SessionEndReason.BillingRefused:
                  st.outcome = {
                    kind: 'refused',
                    message: event.message ?? 'a billing check refused the session',
                    providerSessionId: st.providerSessionId,
                    ...(event.noPrompt ? { noPrompt: true as const } : {}),
                  };
                  break;
                case SessionEndReason.SandboxRefused:
                  st.outcome = {
                    kind: 'refused',
                    message: event.message ?? 'The lane sandbox could not start',
                    providerSessionId: st.providerSessionId,
                    ...(event.beforeFirstTurn ? { beforeFirstTurn: true as const } : {}),
                    ...(event.noPrompt ? { noPrompt: true as const } : {}),
                  };
                  break;
                case SessionEndReason.Error:
                case SessionEndReason.Stopped:
                  st.outcome = {
                    kind: 'crashed',
                    message: event.message ?? 'the session stopped unexpectedly',
                    providerSessionId: st.providerSessionId,
                    ...(event.beforeFirstTurn ? { beforeFirstTurn: true as const } : {}),
                    ...(event.noPrompt ? { noPrompt: true as const } : {}),
                  };
                  break;
                case SessionEndReason.Completed:
                  st.outcome = {
                    kind: 'step_done',
                    withoutHandoff: st.handoffRequested,
                    unaskedRun: st.unaskedRunEnded,
                    ending: describeEnding(st),
                    wrote: st.wrote,
                    sessionId: session.id,
                  };
                  break;
              }
              // A pass task's session that ends between turns has closed; one that ends mid-turn
              // is resumed, whatever ended it.
              if (pass && (st.outcome.kind === 'step_done' || st.outcome.kind === 'crashed'))
                st.outcome = openPassTurn(db, task.id)
                  ? {
                      kind: 'crashed',
                      message:
                        st.outcome.kind === 'crashed'
                          ? st.outcome.message
                          : 'the session ended in the middle of a turn',
                      providerSessionId: st.providerSessionId,
                    }
                  : { kind: 'closed', providerSessionId: st.providerSessionId };
            }
            break;
          }
        }
      }
    } finally {
      if (onPlanMeter) planMeter.leave(ctl.accountId, session.id);
      // Ending the waits on every exit, before any stop, leaves no inbox waiter on a dead session.
      endWaits();
      stopWaitingOnBackground();
      releaseStart();
      // Leaving the loop without `ended` (a stale fence, a failed write) must not leave the process running.
      if (!sawEnded) await handle.stop().catch(() => undefined);
      // A turn that ended early keeps what it streamed, marked partial (sessions spec §6.3).
      if (items !== null) {
        try {
          items.recorder.storePartial();
        } catch (error) {
          log.warn({ err: error }, "the turn's partial items could not be kept");
        }
        items.unserve();
      }
      st.giveWayTimer?.cancel();
      st.giveWayTimer = null;
      opts.live.unregister(session.id);
      await endLaneBrowser(opts.endLaneBrowser, session.id, opts.logger);
      // However the session ended (finished, cancelled, handed off, the daemon stopping), nothing
      // its commands started keeps running: a background loop would otherwise outlive the session
      // and hold the Mac busy.
      await stopLaneProcesses(laneSession, id, opts.logger);
      // Only once the lane process is gone: a command still running could swap a part of the tree.
      await dispose();
      // All of it is freed: a throw from here on has nothing left to release.
      held.length = 0;
      writes.end();
      ctl.handle = null;
      ctl.requestHandoff = null;
      ctl.endWaits = null;
      ctl.parkOn = null;
      ctl.messages = null;
      disarmIdleClose(ctl);
      // Every exit ends the session row and frees the workstream's session slot, so a parked answer
      // is delivered, the lane is freed and the session's MCP token stops working.
      outcome = finishSession(id, ctl, session.id, st);
    }
    log.info({ outcome: outcome.kind }, 'session ended');
    opts.accounts.sessionEnded(getAccountRow(db, ctl.accountId), project.id);
    if (opts.afterSession) {
      try {
        await opts.afterSession(id);
      } catch (error) {
        log.warn({ err: String(error) }, 'after-session check failed');
      }
    }
    return outcome;
  }

  /** Works out how a session ended and records it; returns the outcome for the caller to settle. */
  function finishSession(
    id: WorkstreamId,
    ctl: Control,
    sessionId: SessionId,
    st: SessionState,
  ): Outcome {
    const reported: Outcome = st.outcome ?? {
      kind: 'crashed',
      message: 'the session ended without an outcome',
      providerSessionId: st.providerSessionId,
    };
    // A step that ends with a builder message no turn took has not done what the builder asked: it
    // runs again with the message, as after a crash, and counts toward the same limit (Workbench spec
    // §6.3), so a message that is never taken cannot keep a lane running sessions.
    const untaken = reported.kind === 'step_done' ? untakenMessage(db, id) : null;
    const ended: Outcome =
      untaken === null
        ? reported
        : {
            kind: 'crashed',
            message: `the session ended its step without taking the builder's message ${untaken}`,
            providerSessionId: st.providerSessionId,
          };
    // A session whose wait timer fired parks even if it was also limited or stopped meanwhile, so the
    // card (open or already answered) is never orphaned.
    const parkedAfterWait =
      st.parkedFor !== null &&
      (ended.kind === 'paused' ||
        ended.kind === 'held' ||
        ended.kind === 'crashed' ||
        ended.kind === 'refused' ||
        ended.kind === 'background_hung' ||
        (ended.kind === 'stopped' && ended.reason !== 'cancelled'));
    const outcome: Outcome =
      parkedAfterWait && st.parkedFor
        ? { kind: 'parked', inboxId: st.parkedFor, providerSessionId: st.providerSessionId }
        : ended;
    const progressed = outcome.kind === 'handoff' || outcome.kind === 'step_done';
    opts.state.write((ctx) => {
      endSession(
        ctx,
        sessionId,
        outcome.kind === 'stopped' && outcome.reason === 'shutdown'
          ? 'shutdown'
          : outcome.kind === 'crashed' || outcome.kind === 'refused'
            ? endedExit(outcome)
            : outcome.kind,
      );
      // An implement session has had the builder's overrides in its prompt: they stop repeating.
      const ran = getWorkstreamRow(ctx.tx, id);
      if (currentStep(ran).role === StepRole.Implement)
        markOverridesTold(ctx, ran.taskId, {
          startedAt: getSession(ctx.tx, sessionId).startedAt,
          progressed,
        });
      patchWorkstream(ctx, id, ctl.fence, {
        currentSessionId: null,
        // Progress resets the crash count, so the limit counts consecutive failures (spec §5.4).
        ...(progressed ? { recoveryAttempts: 0 } : {}),
        ...(outcome.kind === 'handoff'
          ? {
              nextAction: carryingUndelivered(ctx.tx, id, {
                kind: 'continue_from_handoff',
                handoffId: outcome.handoffId,
              }),
            }
          : {}),
      });
      // The step moved on, so a later stall of it is a new one, restarted once again.
      if (progressed) clearRestart(ctx, id);
    });
    return outcome;
  }

  const claimedChanges = (row: WorkstreamRow): Promise<string[]> =>
    claimedChangesOf(db, opts.git, row);

  /**
   * In the project's own folder, `paths` less those the run's last session could not have written:
   * each was last modified after the session started, at a moment none of its calls that may write was
   * running and no command it left running ran (`SessionWrites`), so another writer made it, and it
   * charges the run nothing. A file written between the session's last commit and its end is caught
   * so, though the session ran a command later. When this process did not see the session run (a
   * restart), only a file modified after the session ended is. They are set aside as the files stand
   * now (a further write is judged again) and one notice names them. A run with no ended session, or
   * in a separate checkout, keeps every path, and so does every run when `seenOnly` and this process
   * did not see its last session run.
   */
  function withoutOthersWrites(
    row: WorkstreamRow,
    paths: readonly string[],
    seenOnly = false,
  ): string[] {
    const last = listSessions(db, row.id).at(-1);
    const endedAt = last?.endedAt ?? null;
    const checkout = checkoutOf(db, row);
    if (last === undefined || endedAt === null) return [...paths];
    if (checkout !== getProject(db, row.projectId).repoPath) return [...paths];
    const seen = sessionWrites.get(row.id);
    const watched = seen?.sessionId === last.id ? seen : null;
    if (seenOnly && watched === null) return [...paths];
    const endedMs = Date.parse(endedAt);
    const { own, others } = splitByWriter(
      checkout,
      paths,
      watched?.mayHaveWritten ?? ((_path, writtenMs) => writtenMs <= endedMs),
    );
    if (others.length === 0) return own;
    const stood = others.map(({ path }) => ({
      path,
      fingerprint: fileFingerprint(checkout, path),
    }));
    const runs = otherTasksRuns(db, row).map((other) => {
      const task = getTask(db, getWorkstreamRow(db, other).taskId);
      return `${task.title} (${other})`;
    });
    opts.state.write((ctx) => {
      setAsideTaskPaths(ctx, row.taskId, stood);
    });
    opts.inbox.notice({
      tier: CardTier.Notice,
      projectId: row.projectId,
      taskId: row.taskId,
      key: `written-by-another:${row.id}`,
      tone: 'warning',
      line: 'Another writer changed files in the run’s claims',
      body: [
        watched === null
          ? `These files were written after the run’s session ended at ${endedAt}, so the session did not write them.`
          : `The run’s session could not have written these files: each was written while none of its calls that may write a file was running, or after it ended at ${endedAt}.`,
        'They are not the run’s work: they are left uncommitted and not charged to it.',
        ...others
          .slice(0, NOTICE_PATHS_LISTED)
          .map(({ path, writtenMs }) => `${path} (written ${new Date(writtenMs).toISOString()})`),
        ...(others.length > NOTICE_PATHS_LISTED
          ? [`and ${String(others.length - NOTICE_PATHS_LISTED)} more`]
          : []),
        runs.length > 0
          ? `Other runs in this folder: ${runs.join(', ')}`
          : 'No other run is in this folder.',
      ].join('\n'),
    });
    return own;
  }

  /**
   * Whether no path of `paths` is known to be the run's own work: the run is in the project's own
   * folder, where others write too, and no finished edit of its sessions named any of them. After a
   * restart nothing is known to be.
   */
  function noneKnownOwn(row: WorkstreamRow, paths: readonly string[]): boolean {
    if (checkoutOf(db, row) !== getProject(db, row.projectId).repoPath) return false;
    const edits = sessionWrites.get(row.id)?.runEdits;
    return !paths.some((path) => edits?.has(path) === true);
  }

  function asksOf(id: WorkstreamId): UncommittedAsks {
    const known = uncommittedAsks.get(id);
    if (known !== undefined) return known;
    // A commit recorded before this process watched the run took no edit it knows of.
    const asks: UncommittedAsks = { commitSeq: latestEventSeq(db), taken: [], unproven: 0 };
    uncommittedAsks.set(id, asks);
    return asks;
  }

  /** Takes the paths of the run's commits recorded since the last call of this. */
  function takeCommits(id: WorkstreamId, writes: SessionWrites): void {
    const asks = asksOf(id);
    for (const { seq, paths } of listWorkstreamCommitPaths(db, id, asks.commitSeq)) {
      asks.commitSeq = seq;
      const parsed = McpToolInputs.commit.shape.paths.safeParse(paths);
      if (parsed.success) asks.taken.push(...writes.committed(parsed.data));
    }
  }

  /**
   * A write step that ends with changes in its claims uncommitted goes back to the same step, which
   * commits them. The gate tests what is committed, so it does not run on this attempt. A send-back of
   * only another writer's new edits (`anotherWritersRound`) does not count toward the retry limit,
   * and neither does one where no path is known to be the run's own (`noneKnownOwn`), which never
   * fails the run. Such a round is sent while the last send-back left a path unasked about, in case a
   * command of the run's own wrote it, `FREE_UNPROVEN_ROUNDS` times a run at most. Answers false,
   * changing nothing, for one past that: the run waits instead (`holdUncommitted`).
   */
  function sendBackUncommitted(
    id: WorkstreamId,
    ctl: Control,
    row: WorkstreamRow,
    paths: readonly string[],
  ): boolean {
    const previous = row.nextAction.kind === 'verify' ? (row.nextAction.sentBack ?? null) : null;
    // Another writer's new edits in a shared checkout are no failed attempt of the step's.
    const free = anotherWritersRound({
      previous,
      paths,
      record: getTaskStartDirt(db, row.taskId),
      lastSession: listSessions(db, id).at(-1)?.id ?? null,
      leaves: listToolOpResults(db, id, McpToolName.ReportDeviation).filter(
        (result) =>
          (McpToolOutputs.report_deviation.safeParse(result).data?.leftUncommitted.length ?? 0) > 0,
      ).length,
    });
    const unproven = noneKnownOwn(row, paths);
    const asks = asksOf(id);
    // A path the last send-back named, and no commit has taken since, was already asked about.
    const allAsked =
      previous !== null &&
      paths.every((path) => previous.includes(path) && !takesPath(asks.taken, path));
    const unprovenRound = unproven && !free;
    if (unprovenRound && (allAsked || asks.unproven >= FREE_UNPROVEN_ROUNDS)) return false;
    const attempt = free || unproven ? row.attempt : row.attempt + 1;
    if (!unproven && attempt > opts.limits.maxFixAttempts) {
      fail(
        id,
        ctl.fence,
        {
          kind: WorkstreamFailure.RetryLimit,
          reason: `The ${currentStep(row).role} step ended with uncommitted changes in its claims after ${String(row.attempt)} fix attempts and merge sessions, and the retry limit (${String(opts.limits.maxFixAttempts)}) is used up: ${someOf(paths)}`,
          next: { kind: 'uncommitted', paths: [...paths] },
        },
        undefined,
        true,
      );
      return true;
    }
    opts.state.write((ctx) => {
      transitionWorkstream(ctx, id, {
        to: S.Queued,
        fence: ctl.fence,
        patch: { nextAction: { kind: 'uncommitted', paths: [...paths] }, attempt },
        reason: `uncommitted changes in ${String(paths.length)} file(s)`,
      });
      clearLease(ctx, id);
    });
    asks.taken.length = 0;
    if (unprovenRound) asks.unproven += 1;
    return true;
  }

  /**
   * Files uncommitted in the run's claims in the shared folder, none known to be its own, which its
   * session was already sent back for. Another send-back would only spend a session on files that
   * may not be its to commit, and a failure would charge it for another's work, so the run stays
   * Verifying with no attempt used, says why, and waits until each of `paths` is committed,
   * reverted or set aside as another writer's. Answers whether to verify again; false for a stop,
   * which has been dealt with (a cancel) or leaves the run Verifying for recovery to run again.
   */
  async function holdUncommitted(
    id: WorkstreamId,
    ctl: Control,
    row: WorkstreamRow,
    paths: readonly string[],
  ): Promise<boolean> {
    const abort = new AbortController();
    ctl.gateAbort = abort;
    if (ctl.stopReason === 'cancelled' || leavesStateAlone(ctl.stopReason)) abort.abort();
    // A held gate with no session settles nothing, so no other held gate may wait on this run.
    ctl.gateHold = [];
    try {
      opts.gateWaits?.gateUncommitted(id, paths);
      opts.inbox.notice({
        tier: CardTier.Notice,
        projectId: row.projectId,
        taskId: row.taskId,
        key: `uncommitted-held:${id}`,
        tone: 'warning',
        line: `${getTask(db, row.taskId).title} waits on uncommitted files in Your Folder`,
        body: [
          'These files in its claims are uncommitted, and 10db can’t tell that this task wrote them: none of its edits named them. Another task, you, or a run that has ended may have left them.',
          ...paths.slice(0, NOTICE_PATHS_LISTED),
          ...(paths.length > NOTICE_PATHS_LISTED
            ? [`and ${String(paths.length - NOTICE_PATHS_LISTED)} more`]
            : []),
          'The task loses no attempt for them. It goes on by itself once each is committed or reverted, or is written to again while the task waits, which shows it is another writer’s.',
        ].join('\n'),
      });
      let settled = false;
      while (!settled && (await pause(opts.clock, GATE_FILES_POLL_MS, abort.signal))) {
        // A folder git can't read settles nothing.
        const changed = await claimedChanges(row).catch(() => null);
        if (changed === null || abort.signal.aborted) continue;
        const left = new Set(withoutOthersWrites(row, changed));
        settled = !paths.some((path) => left.has(path));
      }
      if (stopRequested(ctl) === 'cancelled') {
        cancelNow(id, ctl.fence);
        return false;
      }
      return settled && !leavesStateAlone(stopRequested(ctl));
    } finally {
      ctl.gateAbort = null;
      ctl.gateHold = null;
      opts.gateWaits?.endGate(id);
    }
  }

  /**
   * The base was merged into the branch and git left conflict markers in `update.paths`: the same
   * step runs again as a session that resolves them, and the gate runs once they are gone. The
   * session asks the builder (ask_human) only for a resolution that would change what a side does,
   * so no card is raised here. A session that leaves them again counts against the retry limit.
   * A step that has used all its fix attempts still gets one session for a new base merge, since
   * the merge is 10db's doing and not a failed attempt of the step's: the limit for these sends is
   * one past the fix limit. Markers no session has seen yet get one send beyond that.
   */
  function sendToMerge(
    id: WorkstreamId,
    ctl: Control,
    row: WorkstreamRow,
    update: Extract<BaseUpdate, { readonly kind: 'conflicted' }>,
  ): void {
    const attempt = row.attempt + 1;
    const batch = row.batchId === null ? null : getBatch(db, row.batchId);
    const next = {
      kind: 'merge' as const,
      base:
        batch !== null && hasLocalBase(db, batch.id)
          ? batch.baseBranch
          : `origin/${batch?.baseBranch ?? 'main'}`,
      paths: [...update.paths],
    };
    if (attempt > opts.limits.maxFixAttempts + (update.fresh === true ? 2 : 1)) {
      const base = batch?.baseBranch ?? 'the base';
      const sessions = `${String(row.attempt)} fix and merge sessions of this step`;
      const limit = `its retry limit (${String(opts.limits.maxFixAttempts)}, and the room past it for merges) is used up`;
      fail(
        id,
        ctl.fence,
        {
          kind: WorkstreamFailure.RetryLimit,
          // A merge this gate made just now left markers no session has seen: they are not "still" there.
          reason:
            update.fresh === true
              ? `A new merge of ${base} left conflict markers in ${update.paths.join(', ')} that no session has seen yet, but the step has no session left to resolve them: it ran ${sessions}, and ${limit}`
              : `The conflict markers of the merge of ${base} are still in ${update.paths.join(', ')} after ${sessions}, and ${limit}`,
          words: baseWords({ base, paths: update.paths, reason: 'markers' }),
          next,
        },
        undefined,
        true,
      );
      return;
    }
    opts.state.write((ctx) => {
      transitionWorkstream(ctx, id, {
        to: S.Queued,
        fence: ctl.fence,
        patch: { nextAction: next, attempt },
        reason: `conflict markers in ${String(update.paths.length)} file(s) from the merge of the base`,
      });
      clearLease(ctx, id);
    });
  }

  /** A function, so a read of the flag after a session is not narrowed to the value set before it. */
  function clearMergeAsk(ctl: Control): void {
    ctl.mergeAsked = false;
  }

  /**
   * A claim the run needs was refused because its branch conflicts with the base: brings the base into
   * the copy as a verify gate does, in the batch's turn, and sends the run to its merge step with the
   * conflicting paths, with no gate run. A conflict git can't lay out as markers (a file one side deleted,
   * a binary, a lockfile) no step can settle, and the run's rounds would only repeat while the base stays
   * out: the run fails once, with a card naming the files and what the builder can do. True when the run
   * was sent or failed; false when it was not: it has no copy of its own, a read-only step, a stop, or a
   * base update that came to something else. Changes nothing else.
   */
  async function sendToMergeForClaim(id: WorkstreamId, ctl: Control): Promise<boolean> {
    const row = getWorkstreamRow(db, id);
    const batchId = row.batchId;
    if (batchId === null || currentStep(row).role !== StepRole.Implement) return false;
    // A setup lane's copy takes no base (see `baseFirst`).
    if (isSetupTask(db, row.taskId)) return false;
    if (stopRequested(ctl) !== null) return false;
    const abort = new AbortController();
    ctl.gateAbort = abort;
    let update: BaseUpdate | null;
    try {
      update = await opts.baseUpdates.gate(batchId, abort.signal, () =>
        opts.baseUpdates.beforeGate(batchId, abort.signal, { inSession: true }),
      );
    } finally {
      ctl.gateAbort = null;
    }
    if (stopRequested(ctl) !== null) return false;
    const stuck =
      update?.kind === 'not_merged' && update.held?.reason === 'conflict' ? update : null;
    if (update?.kind !== 'conflicted' && stuck === null) return false;
    // A session's ending leaves the run Running or Handing off, and a launch Starting: all three go on
    // to Verifying, the state the send to merge and a failure leave from.
    opts.state.write((ctx) => {
      if (getWorkstreamRow(ctx.tx, id).state !== S.Verifying)
        transitionWorkstream(ctx, id, {
          to: S.Verifying,
          fence: ctl.fence,
          reason: 'the base conflicts with the branch, and a claim waits on it',
        });
    });
    if (stuck?.held !== undefined) {
      failForUnmergedBase(id, ctl, stuck.held);
      return true;
    }
    if (update?.kind !== 'conflicted') return false;
    sendToMerge(id, ctl, getWorkstreamRow(db, id), update);
    return true;
  }

  /**
   * A claim the run needs waits on a base git can't merge into the batch's copy as markers, so no merge
   * step could settle it: fails the run once, naming the files and the builder's ways on. Retrying the
   * run once the files agree meets the base again.
   */
  function failForUnmergedBase(id: WorkstreamId, ctl: Control, held: BaseHeld): void {
    const row = getWorkstreamRow(db, id);
    const batch = row.batchId === null ? null : getBatch(db, row.batchId);
    const base = batch?.baseBranch ?? 'the base';
    opts.logger.warn(
      { workstreamId: id, batchId: row.batchId, base, files: held.paths.length },
      'run stopped: the base conflicts with the batch in files no merge step can lay out',
    );
    fail(
      id,
      ctl.fence,
      {
        kind: WorkstreamFailure.BaseNotMerged,
        words: baseWords({ base, paths: held.paths, reason: 'conflict' }),
        reason: `${base} conflicts with this batch's branch in ${heldFiles(held, 10)}. Git can't lay that out as conflict markers for a session to resolve, and a claim this run needs waits on it. A merge step could not settle it, so the run stopped here instead of repeating its rounds. To go on, bring ${base} and the batch's branch together yourself, in the batch's copy${batch?.worktreePath ? ` (${batch.worktreePath})` : ''} or in your own tools, then Retry this run; or change the batch's base to a branch that does not conflict.`,
      },
      undefined,
      false,
    );
  }

  /**
   * How many commits the run made itself, or null when git can't say: a lane branch that is gone reads as
   * unknown, not as no commits, so a run is never failed as "nothing built" on a missing ref.
   */
  async function ownCommitCount(row: WorkstreamRow): Promise<number | null> {
    if (row.baseHead === null) return null;
    try {
      const checkout = checkoutOf(db, row);
      const lane = laneBranchOf(row);
      if (lane !== null && (await opts.git.branchTip(checkout, lane.lane)) === null) return null;
      const { commits } = await ownWork(ownDeps, row, checkout, row.baseHead);
      return commits.length;
    } catch (err) {
      opts.logger.warn(
        { workstreamId: row.id, err: err instanceof Error ? err.message : String(err) },
        "the run's commits could not be counted; treating its work as built",
      );
      return null;
    }
  }

  /** The files the run's own work changed, or none when they can't be read. */
  async function ownChangedFiles(row: WorkstreamRow, checkout: string): Promise<string[]> {
    try {
      const head = await opts.git.head(checkout);
      const { ranges } = await ownWork(
        ownDeps,
        row,
        checkout,
        getWorkstreamRow(db, row.id).baseHead ?? head,
      );
      return await filesOfRanges(opts.git, checkout, ranges);
    } catch {
      return [];
    }
  }

  /**
   * What a passing check left out of the run's own changes. A worktree's own changes are those since
   * the base it holds (the base merge brought the rest in); a shared checkout's are the files of the
   * run's own commits, less what it held uncommitted when the task started. A command that claims no
   * folder reads no git.
   */
  async function coverageOf(
    row: WorkstreamRow,
    checkout: string,
    knownHead: string | null,
    command: string,
  ): Promise<CheckCoverage | null> {
    if (checkCoverage(command, [], checkout) === null) return null;
    try {
      const head = knownHead ?? (await opts.git.head(checkout));
      const inWorktree = checkout !== getProject(db, row.projectId).repoPath;
      // A worktree's base is read again: the gate's base update moves the task's base.
      const base = (inWorktree ? getWorkstreamRow(db, row.id).baseHead : row.baseHead) ?? head;
      const { ranges } = await ownWork(ownDeps, row, checkout, base);
      const files = await filesOfRanges(opts.git, checkout, ranges);
      const own = inWorktree
        ? files
        : withoutStartDirt(
            files,
            checkout,
            passOfWorkstream(db, row.id) ? null : getTaskStartDirt(db, row.taskId),
          );
      return checkCoverage(command, own, checkout);
    } catch {
      return null;
    }
  }

  /** The facts the builder checks: where the task began, where it is now, and what it committed. */
  async function checkFacts(row: WorkstreamRow, checkout: string) {
    const head = await opts.git.head(checkout);
    const baseHead = row.baseHead ?? head;
    const { commits } = await ownWork(ownDeps, row, checkout, baseHead);
    return { baseHead, head, commits: [...commits] };
  }

  /**
   * The last step of a task whose project has no gate is done, but nothing has checked it: the
   * workstream ends holding only its branch on a `check` card, with no session and no lease. Only the
   * builder's answer completes it. A run on a lane branch keeps its claims (its work is still on the lane);
   * any other run lets go of them once nothing uncommitted sits under them.
   */
  function waitForBuilder(
    ctx: WriteContext,
    id: WorkstreamId,
    fence: number,
    row: WorkstreamRow,
    facts: { baseHead: string; head: string; commits: readonly string[] },
  ): AfterCommit {
    const card = raiseBuilderCheck(ctx, {
      workstreamId: id,
      projectId: row.projectId,
      taskTitle: getTask(ctx.tx, row.taskId).title,
      ...facts,
      evalLines: coverageLinesOf(ctx.tx, id),
    });
    if (getWorkstreamRow(ctx.tx, id).state !== S.Verifying)
      transitionWorkstream(ctx, id, { to: S.Verifying, fence, reason: 'steps complete' });
    return holdOnBranch({ state: opts.state, git: opts.git, logger: opts.logger }, ctx, id, fence, {
      next: { kind: 'builder_review', inboxId: card.id },
      reason: 'no gate command: waiting on its branch for the builder to check the work',
    });
  }

  /**
   * Whether a loop run in a project with no gate still waits for the builder's check: its change touches a guardrail
   * file and lands outside a pull request, where the ship's guardrail hold, which reads only a pull request's change,
   * never sees it. A run that ships a pull request is left to that hold. A change git can't list keeps the check.
   */
  async function loopHoldsCheck(row: WorkstreamRow, checkout: string): Promise<boolean> {
    const shipsPullRequest =
      laneBranchOf(row) === null && getProject(db, row.projectId).delivery === Delivery.PullRequest;
    if (shipsPullRequest) return false;
    try {
      const head = await opts.git.head(checkout);
      const { ranges } = await ownWork(ownDeps, row, checkout, row.baseHead ?? head);
      const files = await filesOfRanges(opts.git, checkout, ranges);
      return guardrailHits(files, await opts.git.hooksFolders(checkout)).length > 0;
    } catch (err) {
      opts.logger.warn(
        { workstreamId: row.id, err: err instanceof Error ? err.message : String(err) },
        "the loop run's changed files could not be listed; it waits for the builder's check",
      );
      return true;
    }
  }

  /** The end of a step in a project with no gate command (spec §9.4). */
  async function finishWithoutGate(
    id: WorkstreamId,
    ctl: Control,
    row: WorkstreamRow,
    checkout: string,
  ): Promise<void> {
    const facts = await checkFacts(row, checkout);
    // A cancel that landed while git was read must not be overwritten by the verdict.
    if (stopRequested(ctl) === 'cancelled') {
      cancelNow(id, ctl.fence);
      return;
    }
    const step = currentStep(row);
    const loop = isLoopRun(db, row);
    const watchpoints = await watchpointReadingAfter(id, ctl, row, checkout);
    const evalCoverage = await withLastBefore(row, await evalCoverageAfter(id, row, checkout));
    const forced =
      (await reviewForcedAfter(id, ctl, row, checkout)) ?? watchpointForcedReason(row, watchpoints);
    const qa = await qaRoutingAfter(id, ctl, row, checkout);
    const testValue = await testValueFollowUpsAfter(id, ctl, row, checkout, forced);
    // A loop run has no builder to read the work, so its acceptance criteria are read as a gated run's are.
    const acceptance = loop
      ? await acceptanceAfter(id, ctl, row, checkout, {
          command: '',
          summary: 'This project has no gate.',
        })
      : null;
    const lands = loop && !(await loopHoldsCheck(row, checkout));
    const unanswered = await unansweredRejection(row);
    if (stopRequested(ctl) === 'cancelled') {
      cancelNow(id, ctl.fence);
      return;
    }
    // Shutdown stopped it during the reads (the safety net's included), or a stop cut the acceptance check
    // short: record nothing, and the step ends again.
    if (acceptance === ACCEPTANCE_STOPPED || leavesStateAlone(stopRequested(ctl))) return;
    const noGateHold: { after: AfterCommit | null } = { after: null };
    const landing = opts.state.write((ctx): 'land' | 'unanswered' | null => {
      recordEvalCoverage(ctx, id, evalCoverage);
      // Planned again first: a rigor changed while the session ran decides whether a step follows, and a
      // step it put ahead of this one runs next.
      const plan = currentPlan(ctx.tx, id, ctl.accountId);
      const current = plan.row;
      const net = withSafetyNet(ctx.tx, ctl.accountId, current, forced, qa);
      noteAdded(ctx, plan, net);
      if (
        acceptance !== null &&
        sendBackForAcceptance(ctx, id, ctl, row, current, net.steps, acceptance, facts.commits)
      )
        return null;
      recordWatchpointReading(ctx, row, watchpoints);
      countFinished(ctx, step);
      if (!reviewFollows(net.steps, current.stepIndex))
        fileTestValueFollowUps(ctx, row.taskId, testValue);
      const move = moveAfter(net.steps, current.stepIndex);
      const next = move.kind === 'advance' ? net.steps[move.to] : undefined;
      if (move.kind === 'advance' && next) {
        if (unanswered && stopUnanswered(ctx, id, ctl.fence, current, net.steps, unanswered))
          return 'unanswered';
        transitionWorkstream(ctx, id, {
          to: S.Queued,
          fence: ctl.fence,
          patch: {
            nextAction: { kind: 'start' },
            steps: advanceSteps(net.steps, current.stepIndex, move.to, entryFor(ctx, id)),
            stepIndex: move.to,
            model: next.model,
            effort: next.effort,
          },
          reason: `no gate command${safetyNetNotes(net)}; next: ${next.role}`,
        });
        clearLease(ctx, id);
        return null;
      }
      if (net.steps.length > 0)
        patchWorkstream(ctx, id, ctl.fence, {
          steps: advanceSteps(net.steps, current.stepIndex, -1, entryFor(ctx, id)),
        });
      if (!lands) {
        noGateHold.after = waitForBuilder(ctx, id, ctl.fence, current, facts);
        return null;
      }
      transitionWorkstream(ctx, id, {
        to: S.Verifying,
        fence: ctl.fence,
        reason: 'steps complete',
      });
      // A lane branch lands before the run is done, outside the write: it is git's work.
      if (laneBranchOf(current) !== null) return 'land';
      markDone(ctx, id, ctl.fence, current, NO_GATE_VERIFIED_BY_STEPS);
      return null;
    });
    noGateHold.after?.();
    if (landing === 'unanswered') tellUnanswered(id);
    if (landing === 'land') await landThenDone(id, ctl.fence, NO_GATE_VERIFIED_BY_STEPS);
  }

  /**
   * Records what the acceptance check read and decides the run's move, inside the write that ends the step. A
   * criterion not met sends the run back to the implement step that just ended while the rigor's rounds last
   * (true: the caller does no more); otherwise the run goes on (false), with a card only for a product call.
   * Verdicts of a criterion the task no longer names are dropped.
   */
  function sendBackForAcceptance(
    ctx: WriteContext,
    id: WorkstreamId,
    ctl: Control,
    row: WorkstreamRow,
    current: WorkstreamRow,
    plan: readonly WorkstreamStep[],
    read: AcceptanceRead,
    commitShas: readonly string[],
  ): boolean {
    const task = getTask(ctx.tx, row.taskId);
    const criteria = readCriteria(ctx.tx, id, task, read);
    const step = current.steps[current.stepIndex];
    if (!step) return false;
    const { reviewRounds, fixBy } = rowProcess(
      task.effectiveRigor,
      playbookInputs(ctx.tx, row.projectId).playbook,
    );
    const move = acceptanceMove({
      results: criteria,
      reviewFollows: reviewFollows(plan, current.stepIndex),
      atLimit: atRoundLimit(step.acceptanceSentBack ?? 0, reviewRounds),
    });
    const sentBack = move === AcceptanceMove.SendBack;
    const detail: AcceptanceDetail = {
      criteria,
      unasked: read.unasked,
      sentBack,
      reviewFollows: reviewFollows(plan, current.stepIndex),
      tryIt: false,
    };
    const record = insertEvidence(ctx, {
      workstreamId: id,
      kind: EvidenceKind.Acceptance,
      command: null,
      exitCode: null,
      summary: acceptanceSummary(criteria),
      logPath: null,
      commitShas: [...commitShas],
      detail,
    });
    noteDeferredCriteria(ctx, {
      projectId: row.projectId,
      taskId: row.taskId,
      taskTitle: task.title,
      results: criteria,
    });
    // No card for what stayed unproven: the landed sweep files it, and the acceptance row records it. Only a
    // product call is asked, at once, and the run goes on. A run with no commits asks none: nothing was built to
    // decide on, and its `nothing_built` card says why.
    const calls = productCalls(criteria);
    if (!sentBack && commitShas.length > 0 && calls.length > 0)
      raiseProductCallCard(ctx, {
        workstreamId: id,
        projectId: row.projectId,
        taskTitle: task.title,
        calls,
      });
    if (!sentBack) return false;
    // The fix resumes the step's own session when the rigor fixes in it; otherwise it runs fresh, a rung up.
    const resumes = fixBy === FixBy.Resumed && step.providerSessionId !== undefined;
    const up = resumes
      ? {
          step: {
            ...step,
            reason: step.reason.includes(FIXING_IN_OWN_SESSION)
              ? step.reason
              : `${step.reason}; ${FIXING_IN_OWN_SESSION}`,
            fixFresh: FixFresh.Pending,
          },
          moved: false,
        }
      : withFixFresh(
          escalated(row, step, 'the acceptance check read a criterion as not met', ctl.accountId),
        );
    if (up.moved && step.profileId)
      recordProfileOutcome(ctx, step.profileId, { firstPass: false, escalated: true });
    const target = { ...up.step, acceptanceSentBack: (step.acceptanceSentBack ?? 0) + 1 };
    transitionWorkstream(ctx, id, {
      to: S.Queued,
      fence: ctl.fence,
      patch: {
        nextAction: {
          kind: 'fix',
          evidenceId: record.id,
          providerSessionId: resumes ? (step.providerSessionId ?? null) : null,
        },
        steps: sendBackSteps(
          current.steps,
          current.stepIndex,
          current.stepIndex,
          target,
          entryFor(ctx, id),
        ),
        // A step the re-plan put ahead of this one moves it along.
        stepIndex: current.stepIndex,
        model: up.step.model,
        effort: up.step.effort,
      },
      reason: 'acceptance: a criterion is not met',
    });
    clearLease(ctx, id);
    ctx.emit({
      type: EventType.StepChanged,
      entityType: 'workstream',
      entityId: id,
      data: { stepIndex: current.stepIndex, role: step.role, sentBackBy: 'acceptance' },
    });
    return true;
  }

  /** The re-reads of landed runs in flight, so a stop of everything ends their calls. */
  const rereads = new Set<AbortController>();

  /**
   * Whether a landed loop run still lacks a usable acceptance read: it is a Done loop run whose change is out, and
   * its newest read is missing, sent the run back or leaves a lane-provable criterion unread.
   */
  function needsReread(tx: DbReader, row: WorkstreamRow): boolean {
    return (
      row.state === S.Done &&
      isLoopRun(tx, row) &&
      runLanded(tx, row.id) &&
      needsAcceptanceRead({
        criteria: getTask(tx, row.taskId).acceptanceCriteria,
        accepted: acceptedCriteria(tx, row.id),
        evidence: listEvidence(tx, row.id),
      })
    );
  }

  /**
   * The checkout that holds both commits: the run's own, else the project's, since a batch's worktree is gone once
   * its batch shipped. Null when neither does.
   */
  async function checkoutHolding(
    row: WorkstreamRow,
    shas: readonly string[],
    signal: AbortSignal,
  ): Promise<string | null> {
    const own = checkoutOf(db, row);
    const repo = getProject(db, row.projectId).repoPath;
    for (const checkout of own === repo ? [own] : [own, repo]) {
      if (signal.aborted) return null;
      // Drain both probes before leaving this checkout, even if one was interrupted.
      const held = await Promise.allSettled(shas.map((sha) => opts.git.hasCommit(checkout, sha)));
      if (held.every((probe) => probe.status === 'fulfilled' && probe.value)) return checkout;
    }
    return null;
  }

  /**
   * The run's own commits from `base` to `head` and what they changed, read where a checkout still holds both; null
   * when none does or git can't read them. Only the run's own ranges are diffed, never `base..head` whole: on a
   * base that moved that would count other work as the run's.
   */
  async function ownDiffAfterLanding(
    row: WorkstreamRow,
    base: string,
    head: string,
    signal: AbortSignal,
  ): Promise<{
    commits: readonly string[];
    diff: Awaited<ReturnType<typeof diffOfRanges>>;
  } | null> {
    try {
      const checkout = await checkoutHolding(row, [base, head], signal);
      if (checkout === null) return null;
      const own = await runCommits({ db, git: opts.git }, row, checkout, base, head);
      // A lane branch removed after landing leaves no commits to read; the head descends from the base, so it
      // holds the run's own.
      const ranges =
        own.ranges.length === 0 && laneBranchOf(row) !== null ? [{ base, head }] : own.ranges;
      if (ranges.length === 0) return null;
      return {
        commits: own.commits,
        diff: await diffOfRanges(opts.git, checkout, ranges, ACCEPTANCE_DIFF_CAP * 4),
      };
    } catch (error) {
      if (signal.aborted) return null;
      opts.logger.warn(
        { workstreamId: row.id, err: error instanceof Error ? error.message : String(error) },
        "a landed run's commits could not be read for its acceptance",
      );
      return null;
    }
  }

  /**
   * Reads a landed loop run's acceptance from its own commits, between its base and the newest commit its evidence
   * names: the lane branch it committed on may be gone after landing. Records the read as new evidence and
   * changes nothing of the run itself, which is Done.
   */
  async function rereadNow(id: WorkstreamId, signal: AbortSignal): Promise<RereadOutcome> {
    const row = getWorkstreamRow(db, id);
    if (!needsReread(db, row)) return 'not_needed';
    const reading = new AbortController();
    const stop = AbortSignal.any([signal, reading.signal]);
    const stopped = () => stop.aborted;
    rereads.add(reading);
    try {
      const task = getTask(db, row.taskId);
      const ready = await opts.judge.ready(
        JudgeDecision.Acceptance,
        { projectId: task.projectId },
        stop,
      );
      if (!ready || stopped()) return 'not_ready';
      const evidence = listEvidence(db, id);
      const built = evidence.findLast((e) => e.commitShas.length > 0);
      const base = row.baseHead;
      const head = built?.commitShas.at(-1);
      if (base === null || built === undefined || head === undefined) return 'unreachable';
      const work = await opts.git.operation(() => ownDiffAfterLanding(row, base, head, stop), stop);
      if (stopped()) return 'not_ready';
      if (work === null) return 'unreachable';
      const { commits, diff } = work;
      const decisions = getJudgeConfig(db).decisions;
      const gate = newestEvidenceOfKind(db, id, EvidenceKind.Gate);
      const read = await checkAcceptance(
        {
          judge: opts.judge,
          floors: {
            first: decisions[JudgeDecision.Acceptance].floor,
            second: decisions[JudgeDecision.AcceptanceSecond].floor,
          },
        },
        {
          task: { title: task.title, why: task.why, description: task.description },
          criteria: task.acceptanceCriteria,
          accepted: acceptedCriteria(db, id),
          diff,
          gate: { command: gate?.command ?? '', summary: gate?.summary ?? '' },
          report: thisAttemptsReport(row.steps.findLast((s) => s.role === StepRole.Implement)),
          ownedScope: ownedScopeOf(db, task.projectId),
          workstreamId: id,
          taskId: row.taskId,
        },
        stop,
      );
      if (read === null || stopped()) return 'not_ready';
      const commitShas = commits.length > 0 ? commits : built.commitShas;
      return opts.state.write((ctx): RereadOutcome => {
        // Another pass may have read the run since: its read stands.
        if (!needsReread(ctx.tx, getWorkstreamRow(ctx.tx, id))) return 'not_needed';
        const criteria = readCriteria(ctx.tx, id, task, read);
        // A criterion still unread is no read of it: the run is tried again later, not recorded as read.
        if (
          unreadProvable({
            criteria: task.acceptanceCriteria,
            accepted: acceptedCriteria(ctx.tx, id),
            results: criteria,
          }).length > 0
        )
          return 'not_ready';
        insertEvidence(ctx, {
          workstreamId: id,
          kind: EvidenceKind.Acceptance,
          command: null,
          exitCode: null,
          summary: acceptanceSummary(criteria),
          logPath: null,
          commitShas: [...commitShas],
          detail: {
            criteria,
            unasked: read.unasked,
            sentBack: false,
            reviewFollows: false,
            tryIt: false,
          },
        });
        noteDeferredCriteria(ctx, {
          projectId: row.projectId,
          taskId: row.taskId,
          taskTitle: task.title,
          results: criteria,
        });
        const calls = productCalls(criteria);
        if (commitShas.length > 0 && calls.length > 0)
          raiseProductCallCard(ctx, {
            workstreamId: id,
            projectId: row.projectId,
            taskTitle: task.title,
            calls,
          });
        return 'read';
      });
    } finally {
      rereads.delete(reading);
    }
  }

  /**
   * Whether a Commit Directly task runs its full gate before it is Done: work outside a batch whose step check is
   * not the full gate, with an Implement step at or before the current one (read-only steps alone built nothing).
   */
  function fullGateDue(tx: DbReader, row: WorkstreamRow): boolean {
    if (row.batchId !== null || finalCheck(getProject(tx, row.projectId)) === null) return false;
    return row.steps.slice(0, row.stepIndex + 1).some((s) => s.role === StepRole.Implement);
  }

  /**
   * Whether a Commit Directly task's full gate has failed in this run. Its step check then passes on work the full
   * gate refuses, so that pass keeps the count: without it the two could send the work round for ever.
   */
  function fullGateFailedBefore(tx: DbReader, row: WorkstreamRow): boolean {
    if (row.batchId !== null) return false;
    const full = finalCheck(getProject(tx, row.projectId));
    return (
      full !== null &&
      listEvidence(tx, row.id).some(
        (e) => e.kind === EvidenceKind.Gate && e.command === full.command && e.exitCode !== 0,
      )
    );
  }

  /**
   * Checks the work: the step check after an implement step, or with `asked` the full gate a Commit Directly
   * task runs once its steps are done. A run left Verifying with its last step done is that full gate's, so a
   * restart runs it again rather than the step check.
   */
  async function verify(id: WorkstreamId, ctl: Control, asked = false): Promise<void> {
    if (getWorkstreamRow(db, id).state !== S.Verifying) {
      opts.state.write((ctx) =>
        transitionWorkstream(ctx, id, {
          to: S.Verifying,
          fence: ctl.fence,
          // A turn granted while the base is red stays on the action across the move to Verifying.
          patch: { nextAction: keepingVerify(getWorkstreamRow(ctx.tx, id).nextAction) },
        }),
      );
    }
    const row = getWorkstreamRow(db, id);
    const project = getProject(db, row.projectId);
    const final =
      fullGateDue(db, row) && (asked || row.steps[row.stepIndex]?.status === StepStatus.Done);
    const checkout = checkoutOf(db, row);
    const changed = await claimedChanges(row);
    // A cancel that landed while git was read must not be overwritten by a send-back.
    if (stopRequested(ctl) === 'cancelled') {
      cancelNow(id, ctl.fence);
      return;
    }
    const uncommitted = withoutOthersWrites(row, changed);
    if (uncommitted.length > 0) {
      if (sendBackUncommitted(id, ctl, row, uncommitted)) return;
      if (await holdUncommitted(id, ctl, row, uncommitted)) await verify(id, ctl, asked);
      return;
    }
    // An onboarding repair has nothing to check: it proves only through `prove_app`, and its task is hidden,
    // so no gate runs and nobody is asked. It is left Verifying, which its watcher reads as ended.
    if (onboardingProjectOf(db, row.taskId) !== null) return;
    // A project with a pre-check (pull request delivery) has each step checked by it, and the ship
    // runs it in place of the gate. Otherwise a project with a changed-packages check has each step
    // checked by it, and the ship gate runs the full gate command before the push. Without a gate
    // command the builder checks, as ever.
    // `final`: the full gate a Commit Directly task runs once, after its review and acceptance check pass.
    const gateCommand =
      (final ? finalCheck(project) : null)?.command ?? stepCheck(project)?.command ?? null;
    if (gateCommand === null) {
      await finishWithoutGate(id, ctl, row, checkout);
      return;
    }
    const run = nextGateRun(
      gateLogDir(opts.dataDir),
      id,
      listEvidence(db, id).filter((e) => e.kind === 'gate').length,
    );
    const gateAbort = new AbortController();
    ctl.gateAbort = gateAbort;
    if (ctl.stopReason === 'cancelled' || leavesStateAlone(ctl.stopReason)) gateAbort.abort();
    // A batch's branch takes its base as origin has it now, so the gate tests what would merge
    // rather than the base it was cut from. It runs once the gate holds its slot, so no other gate's
    // merge changes the tree under a running gate. Work outside a batch has no base to take.
    const before: { update: BaseUpdate | null } = { update: null };
    const batchId = row.batchId;
    let copyId: CopyId | null;
    try {
      copyId = copyIdForBatch(db, batchId);
    } catch (error) {
      if (!(error instanceof CopyJournalMissingError)) throw error;
      fail(id, ctl.fence, { kind: WorkstreamFailure.SessionFailed, reason: error.message });
      return;
    }
    let recording: Promise<void> = Promise.resolve();
    // Set once the gate holds its slot and starts; only a started gate records gate.finished.
    let gateStarted = false;
    // How the gate's slot came, recorded with `gate.started` so a trial of more slots can be read.
    let slotFacts: GateSlotFacts | null = null;
    // How long the check waited for its turn, a slot and a hold before its process began; null when it
    // never began. The base line a lane's check stood on is read as the gate is about to start.
    const queueBegan = opts.clock.now().getTime();
    let queuedMs: number | null = null;
    const gateLane = laneBranchOf(row);
    let baseTipBefore: string | null = null;
    // Set when the hold came on while the gate waited for its batch's turn or a slot.
    let heldAgain = false;
    // A function, so the check after the gate is not narrowed to the value it had before it.
    const wasHeldAgain = (): boolean => heldAgain;
    const clearToStart = (): boolean => {
      heldAgain = opts.hold?.holding() ?? false;
      return !heldAgain;
    };
    const logPath = join(gateLogDir(opts.dataDir), `${id}-${String(run)}.log`);
    const heldNote = heldGateLogPath(gateLogDir(opts.dataDir), id, run);
    // The deadline the full command was last started with; the floor until it starts.
    let timeoutMs = opts.limits.gateTimeoutMs;
    // Set once a timed-out gate's record is written ahead of its slot being freed, so it is written once.
    let recordedEarly = false;
    const emitGateFinished = (ctx: WriteContext, ran: GateResult, aborted = ran.aborted): void => {
      ctx.emit({
        type: EventType.GateFinished,
        entityType: 'workstream',
        entityId: id,
        data: {
          run,
          projectId: project.id,
          command: gateCommand,
          exitCode: ran.exitCode,
          durationMs: ran.durationMs,
          aborted,
          timedOut: ran.timedOut,
          timeoutMs,
        },
      });
    };
    const request: GateRequest = {
      beforeStart: async () => {
        opts.gateWaits?.endGate(id);
        // The wait for the slot is over: the stall sweep's idle clock starts here, not at the session's end.
        opts.state.write((ctx) => {
          patchWorkstream(ctx, id, ctl.fence, { lastActivityAt: ctx.now });
        });
        if (!clearToStart()) return false;
        // Read once the gate holds its turn and slot: a base that moved while it waited is the one it stands on.
        baseTipBefore =
          gateLane === null ? null : await opts.git.branchTip(checkout, gateLane.base);
        // A setup lane's copy stays at the pass's start commit, which its teardown is pinned to.
        if (batchId === null || isSetupTask(db, row.taskId)) return true;
        // A task's gate has a session to send when the base's conflicts need one.
        const update = await opts.baseUpdates.beforeGate(batchId, gateAbort.signal, {
          inSession: true,
        });
        before.update = update;
        // Markers left in the branch fail any gate; a session resolves them first.
        // A broken install fails any gate before it starts: its tools are not there.
        // A lost migration fails none of its tools, so it stops the gate here.
        if (
          update.kind === 'aborted' ||
          update.kind === 'conflicted' ||
          update.kind === 'install_broken' ||
          update.kind === 'uncarried'
        )
          return false;
        return clearToStart();
      },
      project: projectAtCheckout(project, checkout),
      command: gateCommand,
      copyId,
      logPath,
      timeoutMs: () => {
        timeoutMs = gateTimeoutFor(db, project.id, gateCommand, opts.limits.gateTimeoutMs);
        return timeoutMs;
      },
      // The project env: the login shell without billing switches, and never the account's credentials.
      // A lane run's gate is also told its lane branch and base, so a project's check can scope itself
      // to the run's own commits in a folder other lanes share.
      env: { ...opts.launcher.projectEnv(), ...laneGateEnv(row) },
      // The hosts and read paths the lane's own sandbox opens.
      rules: listPermissionRules(db, project.id, id),
      checkouts: allCheckouts(db),
      signal: gateAbort.signal,
      onWaiting: (ahead) => {
        opts.gateWaits?.gateSlot(id, ahead);
        opts.logger.info(
          { workstreamId: id, ahead },
          'verify gate is waiting for another gate to finish',
        );
      },
      onSlot: (facts) => {
        slotFacts = facts;
      },
      onStarted: () => {
        gateStarted = true;
        // Clamped: a wall clock stepped back must not record a negative wait.
        queuedMs = Math.max(0, opts.clock.now().getTime() - queueBegan);
        opts.logger.info({ workstreamId: id, command: gateCommand, logPath }, 'gate started');
        opts.state.write((ctx) => {
          patchWorkstream(ctx, id, ctl.fence, { lastActivityAt: ctx.now });
          ctx.emit({
            type: EventType.GateStarted,
            entityType: 'workstream',
            entityId: id,
            data: { run, ...slotFacts },
          });
        });
      },
      // A gate that timed out is recorded before its slot is freed: the gate queued behind it reads the
      // raised deadline as it starts, which is before the record written after the run.
      onFinished: (ran) => {
        if (!gateStarted || !ran.timedOut || ran.aborted) return;
        opts.state.write((ctx) => {
          emitGateFinished(ctx, ran);
        });
        recordedEarly = true;
      },
      onSpawn: (pid) => {
        recording = identify(pid).then((gatePidStart) => {
          if (gatePidStart !== null)
            opts.state.write((ctx) => {
              patchWorkstream(ctx, id, ctl.fence, { gatePid: pid, gatePidStart });
            });
        });
      },
    };
    /**
     * Runs `gateRequest` in the batch's gate turn, if it has a batch, then in a gate slot, the run
     * showing each wait until its gate holds both or stops waiting.
     */
    const inTurn = async (gateRequest: GateRequest): Promise<GateResult | null> => {
      try {
        if (batchId === null) return await opts.gate.run(gateRequest);
        opts.gateWaits?.gateTurn(id);
        return await opts.baseUpdates.gate(batchId, gateAbort.signal, () => {
          opts.gateWaits?.endGate(id);
          return opts.gate.run(gateRequest);
        });
      } finally {
        opts.gateWaits?.endGate(id);
      }
    };
    let result: GateResult;
    do {
      heldAgain = false;
      // Before the batch's turn and a slot, and it comes back here if the hold returns before the
      // gate starts: a held gate keeps neither, since sibling gates, a running session's install or
      // migrations claim, and a ship all wait behind the turn, and an update waits for them.
      ctl.parked = opts.hold !== undefined;
      try {
        await waitOutHold(opts, {
          id,
          signal: gateAbort.signal,
          what: 'gate',
          notePath: heldNote,
        });
      } finally {
        ctl.parked = false;
      }
      // One gate of a batch at a time: its gates share the batch's checkout.
      result = (await inTurn(request)) ?? stoppedWaiting(logPath);
    } while (wasHeldAgain());
    // Read while the step logs are this run's: everything after reads a crash from the output.
    if (result.exitCode !== 0 && !result.timedOut && !result.aborted)
      result = { ...result, tail: await withLoggedCrash(checkout, result.tail) };
    // A check that failed only in tests is run once more, on just the failing files, before it counts
    // as a failure: a loaded Mac makes tests time out, and a fix session cannot repair that. A rerun
    // that passes lets the step go on with no attempt used; one that fails is the failure it was.
    let flaky: readonly FlakyTest[] = [];
    let quarantined: readonly string[] = [];
    // The full command's own run: a rerun of failing files passes in seconds and says nothing of
    // how long the command takes, so the event below records this one.
    const fullRun = result;
    if (result.exitCode !== 0 && !result.timedOut && !result.aborted && !gateAbort.signal.aborted) {
      // Under the project's flake policy, a check red only in set-aside test files passes with no rerun.
      const failing = await failedTestsOf(checkout, result.tail);
      let setAside: ReadonlySet<string> = new Set();
      if (failing !== null && project.flakeQuarantineAfter !== null) {
        // The files the run's own commits changed are never set aside; unreadable means all of them.
        const changed = await ownWork(
          ownDeps,
          row,
          checkout,
          row.baseHead ?? (await opts.git.head(checkout)),
        )
          .then((own) => filesOfCommits(ownDeps, row, checkout, own.commits, 5000))
          .catch(() => null);
        setAside = quarantinedFiles(opts.state.db, project, row, changed);
      }
      if (failing !== null && passesUnderQuarantine(failing, setAside)) {
        quarantined = [...new Set(failing.map((t) => t.file))];
        result = { ...result, exitCode: 0 };
      }
    }
    if (
      quarantined.length === 0 &&
      result.exitCode !== 0 &&
      !result.timedOut &&
      !result.aborted &&
      !gateAbort.signal.aborted
    ) {
      const outcome = await rerunFlaky({
        checkout,
        output: result.tail,
        run: async (command) => {
          // The first run's process has ended: a drain must not see a running gate while the
          // rerun waits behind it.
          await recording.catch(() => undefined);
          opts.state.write((ctx) => {
            patchWorkstream(ctx, id, ctl.fence, { gatePid: null, gatePidStart: null });
          });
          await waitOutHold(opts, {
            id,
            signal: gateAbort.signal,
            what: 'gate',
            notePath: heldNote,
          });
          const again: GateRequest = {
            ...request,
            command,
            // The first run's deadline, which stays the one recorded for the full command.
            timeoutMs,
            logPath: join(gateLogDir(opts.dataDir), `${id}-${String(run)}-rerun.log`),
            // The tree is the one the first run tested: no base update, no second gate-started event.
            beforeStart: () => {
              opts.gateWaits?.endGate(id);
              return Promise.resolve(!gateAbort.signal.aborted);
            },
            onStarted: () => undefined,
            // The rerun is not the full command: its timeout is not the command's to record.
            onFinished: () => undefined,
          };
          opts.logger.info(
            { workstreamId: id, command },
            'check failed only in tests; rerunning them',
          );
          return inTurn(again);
        },
      });
      if (outcome.kind === 'stopped') result = { ...result, aborted: true };
      else if (outcome.kind === 'flaky') {
        flaky = outcome.tests;
        result = outcome.rerun;
      }
    }
    ctl.gateAbort = null;
    opts.logger.info(
      {
        workstreamId: id,
        exitCode: result.exitCode,
        durationMs: result.durationMs,
        logPath: result.logPath,
        timedOut: result.timedOut,
        aborted: result.aborted,
        base: before.update?.kind ?? null,
      },
      'gate finished',
    );
    await recording.catch(() => undefined);
    opts.state.write((ctx) => {
      patchWorkstream(ctx, id, ctl.fence, {
        gatePid: null,
        gatePidStart: null,
        lastActivityAt: ctx.now,
      });
      if (gateStarted && !recordedEarly) emitGateFinished(ctx, fullRun, result.aborted);
    });
    if (ctl.stopReason === 'cancelled') {
      cancelNow(id, ctl.fence);
      return;
    }
    // The base merge left conflict markers: no gate ran, and a session resolves them.
    if (before.update?.kind === 'conflicted' && !leavesStateAlone(ctl.stopReason)) {
      sendToMerge(id, ctl, row, before.update);
      return;
    }
    // The copy's packages do not resolve what its lockfile names: no gate ran, and the task's code did
    // not fail. The task stops with a card that says the install is broken, and no attempt is counted
    // (a fix session could not repair it: 10db installs, and already did). With no trustworthy pnpm
    // no install ran and a Retry meets the same refusal, so that has its own kind for the failure line.
    if (before.update?.kind === 'install_broken' && !leavesStateAlone(ctl.stopReason)) {
      fail(id, ctl.fence, {
        kind:
          before.update.noPnpm === true
            ? WorkstreamFailure.NoPnpm
            : WorkstreamFailure.InstallBroken,
        reason: before.update.note,
      });
      return;
    }
    // A merge of the base lost a migration and the merge stands: no gate ran, and this counts as one
    // that failed, so a fix session re-creates it, told how by the note and the batch's notice. With a
    // notice whose list can't be read there is nothing to re-create, and the note says that instead.
    if (before.update?.kind === 'uncarried' && !leavesStateAlone(ctl.stopReason))
      result = { ...result, exitCode: 1, aborted: false };
    // Shutdown killed the gate: record nothing. The workstream stays VERIFYING and recovery re-runs it.
    if (result.aborted) return;
    // A host the sandbox blocked is the builder's to allow; the card names it and the gate's evidence says so.
    if (result.blockedHosts.length > 0) await takeFoundHostsReading(opts, project.id);
    raiseGateHostCards(opts, {
      projectId: project.id,
      run: BlockedRun.Gate,
      command: gateCommand,
      hosts: result.blockedHosts,
      taskId: row.taskId,
    });
    const head = await opts.git.head(checkout);
    const own = await ownWork(ownDeps, row, checkout, row.baseHead ?? head);
    const commitShas = [...own.commits];
    // A cancel that landed while git was read must not be overwritten by the verdict.
    if (stopRequested(ctl) === 'cancelled') {
      cancelNow(id, ctl.fence);
      return;
    }
    const output = gateSummary(
      before.update === null ? null : gateNote(before.update),
      result.tail,
    );
    const evidence = {
      workstreamId: id,
      kind: 'gate' as const,
      command: gateCommand,
      exitCode: result.exitCode,
      // The step's record names every test that failed once and passed on rerun, so the note on them
      // stays outside what a gate summary caps.
      summary:
        quarantined.length > 0
          ? `passed: only quarantined test files failed: ${quarantined.join(', ')}\n\n${output}`
          : flaky.length > 0
            ? `${flakeNote(flaky)}\n\n${output}`
            : output,
      logPath: result.logPath,
      commitShas,
      // What the full check judged: a lane's check reads the folder's files on top of the base, so it
      // names the lane's work tip and the base's tip and no tree; any other check names HEAD's tree.
      detail: {
        head: gateLane === null ? head : newestOwnCommit(own),
        baseTip: baseTipBefore,
        tree: gateLane === null ? await opts.git.treeOf(checkout, head).catch(() => null) : null,
        durationMs: fullRun.durationMs,
        queuedMs,
        timedOut: fullRun.timedOut,
        phases: phasesOf(fullRun.tail),
        flaky: [...new Set(flaky.map((t) => t.file))],
        quarantined: [...quarantined],
      },
    };
    // The base line the gate stood on, and the base-red card this run gates in the turn of, if any
    // (`delivery/base-red-hold.ts`). A gate that ran on a lost migration, or that the sandbox kept from a
    // host, said nothing of its base.
    const turnCard = row.nextAction.kind === 'verify' ? (row.nextAction.baseRed ?? null) : null;
    const gatedBase =
      before.update?.kind === 'uncarried' || result.blockedHosts.length > 0
        ? null
        : await gatedBaseOf(db, opts.git, row, project.repoPath, checkout, head).catch(() => null);
    // A failure that is not this run's costs no attempt: another task's files, files nobody owns and a
    // crashed gate each hold or rerun the gate instead (`gateBlame`). The run's own failure goes on.
    if (result.exitCode !== 0 && before.update?.kind !== 'uncarried') {
      const blame = await laneGateBlame(row, project.repoPath, checkout, {
        command: gateCommand,
        tail: result.tail,
        timedOut: result.timedOut,
        ownShas: commitShas,
        rerunUsed: ctl.infraRerun,
      }).catch((error: unknown) => {
        opts.logger.warn(
          { workstreamId: id, err: error instanceof Error ? error.message : String(error) },
          'gate failure not attributed; counting it as the run’s own',
        );
        return null;
      });
      if (blame === null || blame.kind === 'own' || blame.kind === 'base') ctl.infraRerun = false;
      if (blame !== null && blame.kind !== 'own' && blame.kind !== 'base') {
        // A crash or a timeout is kept before the gate runs again: another run's second one within the
        // hour reads it (the two-run rule), and Activity shows what was run again.
        if (blame.kind === 'infra')
          opts.state.write((ctx) => {
            insertEvidence(ctx, evidence);
          });
        if (!(await holdGate(id, ctl, row, checkout, blame, result.tail))) return;
        await verify(id, ctl, asked);
        return;
      }
    } else if (result.exitCode === 0) {
      ctl.infraRerun = false;
    }
    if (flaky.length > 0) {
      const again = opts.state.write((ctx) => fileFlakyTests(ctx, row.taskId, flaky));
      // After the write, so a refused start leaves the flake on record.
      for (const taskId of again) opts.startFlakyFix?.(taskId);
    }
    if (result.exitCode === 0) {
      // A pass says the base is green where its gate speaks for the base (§3 (i), (iv)), and a pass in a
      // card's turn sends every other run held on the card to gate.
      const green =
        gatedBase === null
          ? null
          : await baseVerdictOf({
              git: opts.git,
              checkout,
              projectId: project.id,
              gateCommand,
              base: gatedBase,
              turn: turnCard !== null,
              passed: true,
              redKeys: null,
            }).catch(() => null);
      const basePassed = (ctx: WriteContext, evidenceId: EvidenceId): void => {
        recordBaseVerdict(ctx, green, evidenceId);
        if (turnCard !== null && gatedBase !== null)
          afterTurnPassed(ctx, project.id, gatedBase.branch);
      };
      const step = currentStep(row);
      // A Commit Directly task has no ship: once its last implement step's own check passed, the full
      // gate runs before any review or Done, and the diff reads wait for that gate's pass.
      // The full gate of a Commit Directly task passed: its steps and checks were done before it ran.
      if (final) {
        if (stopRequested(ctl) === 'cancelled') {
          cancelNow(id, ctl.fence);
          return;
        }
        if (leavesStateAlone(stopRequested(ctl))) return;
        const landingFinal = opts.state.write((ctx): boolean => {
          basePassed(ctx, insertEvidence(ctx, evidence).id);
          const current = getWorkstreamRow(ctx.tx, id);
          // A lane branch lands before the run is done, outside the write: it is git's work.
          if (laneBranchOf(current) !== null) return true;
          markDone(ctx, id, ctl.fence, current, 'full gate passed');
          return false;
        });
        if (landingFinal) await landThenDone(id, ctl.fence, 'full gate passed');
        return;
      }
      // The diff is read before the write, which then adds the review it forces.
      // Read first: a watchpoint set to ask forces a review when nothing else does.
      const watchpoints = await watchpointReadingAfter(id, ctl, row, checkout);
      const evalCoverage = await withLastBefore(row, await evalCoverageAfter(id, row, checkout));
      const forced =
        (await reviewForcedAfter(id, ctl, row, checkout)) ??
        watchpointForcedReason(row, watchpoints);
      // With no Review after this step, the judge's flags on the new tests become follow-up tasks.
      const qa = await qaRoutingAfter(id, ctl, row, checkout);
      const testValue = await testValueFollowUpsAfter(id, ctl, row, checkout, forced);
      const acceptance = await acceptanceAfter(id, ctl, row, checkout, {
        command: gateCommand,
        summary: evidence.summary,
      });
      const unanswered = await unansweredRejection(row);
      const note = coverageNote(await coverageOf(row, checkout, head, gateCommand));
      if (note !== null) evidence.summary = `${note}\n\n${evidence.summary}`;
      // The read took time; a cancel that landed meanwhile must not be overwritten.
      if (stopRequested(ctl) === 'cancelled') {
        cancelNow(id, ctl.fence);
        return;
      }
      // Shutdown stopped it: record nothing, and recovery runs the gate again.
      // An acceptance check a stop cut short is the same: stay Verifying, and the gate and the check run again.
      if (leavesStateAlone(stopRequested(ctl)) || acceptance === ACCEPTANCE_STOPPED) return;
      const landing = opts.state.write((ctx): 'land' | 'full_gate' | 'unanswered' | null => {
        basePassed(ctx, insertEvidence(ctx, evidence).id);
        // Tries are for one failing check: a pass that leads to more work ends that count, so a later failure gets its
        // own. A run this pass finishes keeps the count: it says what the work took.
        const ownTries =
          row.attempt > 0 && !fullGateFailedBefore(ctx.tx, row) ? { attempt: 0 } : {};
        // Before the acceptance card, which names the suites the change touched.
        recordEvalCoverage(ctx, id, evalCoverage);
        // Planned again first, and the move chosen from those steps: a rigor changed while the gate ran
        // decides whether a Review follows or the work is done, and a step it put ahead of this one runs next.
        const plan = currentPlan(ctx.tx, id, ctl.accountId);
        const current = plan.row;
        const net = withSafetyNet(ctx.tx, ctl.accountId, current, forced, qa);
        noteAdded(ctx, plan, net);
        const steps = net.steps;
        if (
          acceptance !== null &&
          sendBackForAcceptance(
            ctx,
            id,
            ctl,
            row,
            current,
            net.steps,
            acceptance,
            evidence.commitShas,
          )
        ) {
          patchWorkstream(ctx, id, null, ownTries);
          return null;
        }
        recordWatchpointReading(ctx, row, watchpoints);
        const after = moveAfter(steps, current.stepIndex);
        countFinished(ctx, step);
        if (!reviewFollows(net.steps, current.stepIndex))
          fileTestValueFollowUps(ctx, row.taskId, testValue);
        const next = after.kind === 'advance' ? steps[after.to] : undefined;
        if (after.kind === 'advance' && next) {
          if (unanswered && stopUnanswered(ctx, id, ctl.fence, current, steps, unanswered))
            return 'unanswered';
          transitionWorkstream(ctx, id, {
            to: S.Queued,
            fence: ctl.fence,
            patch: {
              ...ownTries,
              nextAction: { kind: 'start' },
              steps: advanceSteps(steps, current.stepIndex, after.to, entryFor(ctx, id)),
              stepIndex: after.to,
              model: next.model,
              effort: next.effort,
            },
            reason: `gate passed${safetyNetNotes(net)}; next: ${next.role}`,
          });
          clearLease(ctx, id);
          return null;
        }
        if (steps.length > 0)
          patchWorkstream(ctx, id, ctl.fence, {
            steps: advanceSteps(steps, current.stepIndex, -1, entryFor(ctx, id)),
          });
        // The step check was not the full gate: it runs now, once, as the last thing before Done.
        if (fullGateDue(ctx.tx, current)) {
          patchWorkstream(ctx, id, ctl.fence, ownTries);
          return 'full_gate';
        }
        // A lane branch lands before the run is done, outside the write: it is git's work.
        if (laneBranchOf(current) !== null) return 'land';
        markDone(ctx, id, ctl.fence, current, 'gate passed');
        return null;
      });
      if (landing === 'unanswered') tellUnanswered(id);
      if (landing === 'full_gate') await verify(id, ctl, true);
      if (landing === 'land') await landThenDone(id, ctl.fence, 'gate passed');
      return;
    }
    // Sorted against the base's records before this gate writes one (§4): a failure the base already has
    // holds the run on the branch's card with no attempt counted, and the run lets go of its claims.
    const judged =
      gatedBase === null || result.timedOut
        ? null
        : await judgeGateFailure({
            db,
            git: opts.git,
            projectId: project.id,
            gateCommand,
            checkout,
            base: gatedBase,
            tail: result.tail,
            exitCode: result.exitCode,
            ownCommits: commitShas,
            changedFiles: await ownChangedFiles(row, checkout),
          }).catch((error: unknown) => {
            opts.logger.warn(
              { workstreamId: id, err: error instanceof Error ? error.message : String(error) },
              'gate failure not sorted against its base; counting it as the run’s own',
            );
            return null;
          });
    const hold = judged?.verdict.kind === GateFailureClass.Hold ? judged.verdict : null;
    const red =
      gatedBase === null || judged === null
        ? null
        : await baseVerdictOf({
            git: opts.git,
            checkout,
            projectId: project.id,
            gateCommand,
            base: gatedBase,
            turn: turnCard !== null,
            passed: false,
            // A shared folder records every key; a worktree's turn only what it was held on again.
            redKeys: gatedBase.shared ? judged.keys : hold === null ? null : hold.keys,
          }).catch(() => null);
    if (hold !== null && gatedBase !== null) {
      const inboxId = opts.state.write((ctx) => {
        recordBaseVerdict(ctx, red, insertEvidence(ctx, evidence).id);
        const card = holdOnBase(ctx, row, ctl.fence, {
          branch: gatedBase.branch,
          commit: gatedBase.tip,
          keys: hold.keys,
          logLink: null,
          reason: `gate exit ${String(result.exitCode)}: only ${gatedBase.branch}'s own failures`,
        });
        if (turnCard !== null)
          afterTurnHeldAgain(ctx, project.id, gatedBase.branch, gatedBase.tip, hold.keys);
        return card;
      });
      void yieldClaimsWhileWaiting({ state: opts.state, git: opts.git }, id, inboxId).catch(
        (error: unknown) => {
          opts.logger.warn(
            { component: 'runner', workstreamId: id, err: String(error) },
            'could not let go of the claims of a task held on a red base',
          );
        },
      );
      return;
    }
    // A turn that failed on its own, or said nothing, leaves the card; the timer sends the next due run.
    const leftTurn = (ctx: WriteContext): void => {
      if (turnCard !== null && gatedBase !== null)
        syncBaseRedCards(ctx, project.id, gatedBase.branch);
    };
    const attempt = row.attempt + 1;
    const spent = attempt > opts.limits.maxFixAttempts;
    // The failing checks word a card and tell the judge what failed; past the limit they also say whether
    // one more session is certain enough to be worth giving without asking.
    const checks = await Promise.all(
      (await readGateFailures(checkout, result.tail)).map(async (step) => ({
        name: step.name,
        command: step.command,
        tests: step.tests,
        log: await readStepLog(step),
      })),
    );
    const printed = checks[0]?.log ?? result.tail;
    // Once a run: the record of the failure that got the try says so, so a restart gives no second one.
    const ownTry =
      spent &&
      !result.timedOut &&
      isMechanicalGateFailure(checks) &&
      !listEvidence(db, id).some(
        (e) => e.kind === EvidenceKind.Gate && e.summary.startsWith(OWN_TRY_NOTE),
      );
    // A full gate that failed after the steps finished goes back to the last implement step, and the steps
    // after it (the review that passed included) run again on the fix.
    const fixAt =
      final && currentStep(row).role !== StepRole.Implement
        ? sendBackTarget(row.steps, row.stepIndex)
        : row.stepIndex;
    const failedStep = row.steps[fixAt] ?? currentStep(row);
    const climbed =
      row.steps.length > 0 ? escalated(row, failedStep, 'the gate failed', ctl.accountId) : null;
    // With tries left, the judge picks what the failure does. A lost migration is not asked about: no gate
    // ran, and the fix is known. It is asked before anything is written, so a shutdown leaves no half of it.
    const task = getTask(db, row.taskId);
    const verdict =
      spent || before.update?.kind === 'uncarried'
        ? null
        : await judgeStepFailure(id, ctl, {
            workstreamId: id,
            taskId: row.taskId,
            projectId: project.id,
            title: task.title,
            description: task.description,
            criteria: task.acceptanceCriteria,
            ran: row.steps.length > 0 ? `${failedStep.model}@${failedStep.effort}` : null,
            strongerModel: climbed?.moved === true,
            attempt,
            limit: opts.limits.maxFixAttempts,
            command: gateCommand,
            exitCode: result.exitCode,
            timedOut: result.timedOut,
            failing: checks.flatMap((c) => [
              c.name,
              ...c.tests.slice(0, 10).map((t) => `${t.file} > ${t.name ?? '(the file)'}`),
            ]),
            earlier: listEvidence(db, id)
              .filter((e) => e.kind === EvidenceKind.Gate && e.exitCode !== 0)
              .slice(-3)
              .flatMap((e) => firstWorryingLine(e.summary) ?? []),
            output: gateTailLines(printed),
          });
    if (verdict === 'stop') return;
    const evidenceId = opts.state.write((ctx) => {
      const stored = insertEvidence(
        ctx,
        ownTry ? { ...evidence, summary: `${OWN_TRY_NOTE}\n\n${evidence.summary}` } : evidence,
      ).id;
      recordBaseVerdict(ctx, red, stored);
      return stored;
    });
    const askBuilder = verdict === StepFailureAnswer.AskBuilder;
    if ((spent && !ownTry) || askBuilder) {
      // A gate that reads git meets a lane run's work as uncommitted: its commits are not on HEAD. Said only
      // when the gate's output points at git's state, since most failures are the code's, and only of a run
      // that has commits: one that committed nothing has no lane branch to name.
      const lane = laneBranchOf(row);
      const unlanded =
        lane === null || commitShas.length === 0 || !gateReadGitState(result.tail)
          ? ''
          : `. Its commits are on ${lane.lane}, not ${lane.base}, until it lands, so a gate that checks git's state saw them as uncommitted`;
      // Only the clock failed it: no check names anything the task's work did.
      const timedOutOnly = result.timedOut && checks.length === 0;
      // No count: neither the attempt number nor the recorded gate runs counts only this task's own failures.
      const ran = timedOutOnly
        ? 'The gate ran past its time limit and was stopped'
        : `The gate failed (exit ${String(result.exitCode)})`;
      const failed = askBuilder
        ? `${ran}, and the judge chose to ask you rather than try again`
        : ran;
      fail(
        id,
        ctl.fence,
        {
          kind: WorkstreamFailure.GateFailed,
          reason: `${failed}${unlanded}`,
          words: gateWords({
            exitCode: result.exitCode,
            checks,
            line: firstWorryingLine(printed),
            quote: gateTailLines(printed),
            timedOutOnly,
          }),
          ...(askBuilder ? { askedByJudge: true as const } : {}),
          ...(timedOutOnly ? { timedOutOnly: true as const } : {}),
          // No session can change the clock or where the commits are, and the judge's question is the builder's.
          ...(askBuilder || timedOutOnly || unlanded !== '' ? { notOurs: true as const } : {}),
          failedChecks: checks.map((c) => c.name),
        },
        undefined,
        true,
      );
      opts.state.write(leftTurn);
      return;
    }
    const up =
      verdict === StepFailureAnswer.Retry && climbed !== null
        ? {
            step: {
              ...failedStep,
              reason: `kept ${failedStep.model}@${failedStep.effort} after the gate failed: the judge chose a plain retry`,
            },
            moved: false,
          }
        : climbed;
    opts.state.write((ctx) => {
      if (up?.moved && failedStep.profileId)
        recordProfileOutcome(ctx, failedStep.profileId, { firstPass: false, escalated: true });
      const steps = (): WorkstreamStep[] =>
        final && up
          ? sendBackSteps(row.steps, row.stepIndex, fixAt, up.step, entryFor(ctx, id))
          : row.steps.map((s, i) =>
              i === row.stepIndex && up ? { ...up.step, attempts: s.attempts + 1 } : s,
            );
      transitionWorkstream(ctx, id, {
        to: S.Queued,
        fence: ctl.fence,
        patch: {
          nextAction: { kind: 'fix', evidenceId, providerSessionId: null },
          attempt,
          ...(up
            ? {
                steps: steps(),
                stepIndex: fixAt,
                model: up.step.model,
                effort: up.step.effort,
              }
            : {}),
        },
        reason: final
          ? `full gate exit ${String(result.exitCode)}`
          : `gate exit ${String(result.exitCode)}`,
      });
      clearLease(ctx, id);
      // No `sentBackBy`: the figures count that as a reviewer's send-back, and a gate is not one.
      if (fixAt !== row.stepIndex)
        ctx.emit({
          type: EventType.StepChanged,
          entityType: 'workstream',
          entityId: id,
          data: { stepIndex: fixAt, role: failedStep.role },
        });
      leftTurn(ctx);
    });
  }

  /**
   * Whom a failed lane gate is charged to (`gateBlame`): the facts are read from git and the database,
   * the table decides. In a copy only a crash or a timeout is anyone else's, since other tasks' files
   * reach a copy through its base, which its own gate already ran with.
   */
  async function laneGateBlame(
    row: WorkstreamRow,
    repoPath: string,
    checkout: string,
    gate: {
      readonly command: string;
      readonly tail: string;
      readonly timedOut: boolean;
      readonly ownShas: readonly string[];
      readonly rerunUsed: boolean;
    },
  ): Promise<GateBlame> {
    const steps = await readGateFailures(checkout, gate.tail);
    return gateBlame(
      await gateFacts(
        { db, git: opts.git, clock: opts.clock, holdOf: runner.gateHoldOf },
        {
          row,
          ownTaskIds: [row.taskId],
          checkout,
          scope: checkout === repoPath ? 'folder' : 'copy',
          startHead: row.baseHead,
          command: gate.command,
          tail: gate.tail,
          steps,
          timedOut: gate.timedOut,
          ownFiles: await ownChangedFiles(row, checkout),
          ownShas: gate.ownShas,
          baseChanged: [],
          rerunUsed: gate.rerunUsed,
          // The run keeps these while its gate is held.
          heldClaims: activeClaims(db, row.id),
        },
      ),
    );
  }

  /**
   * A gate failure that is not this run's. The run stays Verifying with no attempt used, says why in a
   * notice, and waits until the gate should run again: another task's files are settled or no run can
   * settle them, the project's fix task for files nobody owns has landed, or a crashed gate's timer has
   * run out. Answers whether the gate should run again; false for a stop, which has been dealt with (a
   * cancel) or leaves the run Verifying for recovery to run again.
   */
  async function holdGate(
    id: WorkstreamId,
    ctl: Control,
    row: WorkstreamRow,
    checkout: string,
    blame: Exclude<GateBlame, { readonly kind: 'own' | 'base' }>,
    tail: string,
  ): Promise<boolean> {
    const title = getTask(db, row.taskId).title;
    const lines = gateTailLines(tail);
    const abort = new AbortController();
    ctl.gateAbort = abort;
    if (ctl.stopReason === 'cancelled' || leavesStateAlone(ctl.stopReason)) abort.abort();
    const notice = (line: string, body: string): void => {
      opts.state.write((ctx) => {
        postNotice(ctx, {
          tier: CardTier.Notice,
          projectId: row.projectId,
          taskId: row.taskId,
          key: `gate-held:${id}`,
          tone: 'info',
          line,
          body,
        });
      });
    };
    // The builder's Run Gate Again ends a crash's wait like an abort that is not a stop: a stop still wins.
    const release = { requested: false };
    const fixBlocked = (paths: readonly string[], signature: string): boolean =>
      unownedFixBlocked(
        db,
        runner.gateHoldOf,
        { ...row, claims: activeClaims(db, id) },
        { signature, paths },
      );
    // Read and recorded with no await between: of two runs whose gates blame each other, the second sees
    // the first held and reads its own gate again instead of holding. A hold on files needs an owner for
    // every one still, as for the blame itself: one whose owner now waits on this run would hold both.
    const stale =
      (blame.kind === 'foreign' &&
        blame.paths.some((path) => foreignOwner(db, row, [path], runner.gateHoldOf) === null)) ||
      (blame.kind === 'unowned' && fixBlocked(blame.paths, blame.signature));
    ctl.gateHold = blame.kind === 'foreign' ? blame.paths : [];
    try {
      let outcome: 'settled' | 'stopped';
      switch (blame.kind) {
        case 'foreign': {
          if (stale) {
            outcome = 'settled';
            break;
          }
          const { owner } = blame;
          const files = blame.paths.join(', ');
          opts.gateWaits?.gateFiles(id, { title: owner.title, paths: blame.paths, on: owner });
          notice(
            `${title} waits for "${owner.title}" to settle files its gate read`,
            `The check failed only on files another task left in this folder: ${files}. They are "${owner.title}"'s, not this task's, so it is not sent back for them and loses no attempt. The check runs again once "${owner.title}" commits to them again or reverts them, or no task is left that can.`,
          );
          // The owner is told what failed in its files, on its own task, once per holder.
          opts.state.write((ctx) => {
            postNotice(ctx, {
              tier: CardTier.Notice,
              projectId: row.projectId,
              taskId: owner.taskId,
              key: `gate-foreign:${id}`,
              tone: 'warning',
              line: `"${title}" is held on files you wrote: ${files}`,
              body: `Its check failed on them:\n\n${lines}`,
            });
          });
          opts.logger.info(
            { workstreamId: id, paths: blame.paths, on: owner.workstreamId },
            'gate failed only on another task’s files; waiting for it to settle them',
          );
          outcome = await waitForForeignFiles(
            { db, git: opts.git, clock: opts.clock, holdOf: runner.gateHoldOf },
            {
              row,
              checkout,
              paths: blame.paths,
              signal: abort.signal,
              waitsOn: (unsettled) => {
                ctl.gateHold = unsettled;
              },
            },
          );
          break;
        }
        case 'unowned': {
          if (stale) {
            outcome = 'settled';
            break;
          }
          const fix = opts.state.write((ctx) =>
            fileUnownedFix(ctx, {
              projectId: row.projectId,
              batchId: row.batchId,
              signature: blame.signature,
              paths: blame.paths,
              lines,
              command: stepCheck(getProject(ctx.tx, row.projectId))?.command ?? 'the check',
            }),
          );
          // This run keeps its lane while it waits, so the scheduler is asked to look for the fix task,
          // which `gateAwaited` lets over the lane caps.
          ctl.gateFix = fix.taskId;
          opts.onLaneFreed();
          const fixTitle = getTask(db, fix.taskId).title;
          opts.gateWaits?.gateFix(id, { title: fixTitle, paths: blame.paths, taskId: fix.taskId });
          notice(
            `${title} waits for the fix task "${fixTitle}"`,
            `The check failed on files no running task owns: ${blame.paths.join(', ')}. This task did not change them, so it is not sent back for them and loses no attempt. One fix task for the project, "${fixTitle}", works on them, and the check runs again once it lands.`,
          );
          outcome = await waitForUnownedFix(
            { db, git: opts.git, clock: opts.clock },
            {
              taskId: fix.taskId,
              checkout,
              paths: blame.paths,
              signal: abort.signal,
              // A claim the task comes to need that this run or a held run keeps ends the wait.
              blocked: () => fixBlocked(blame.paths, blame.signature),
            },
          );
          break;
        }
        case 'infra': {
          if (blame.rerun === 'once') {
            // The first crash is free: the gate runs again at once, and only a second one is read.
            ctl.infraRerun = true;
            opts.logger.info(
              { workstreamId: id, line: blame.line.id },
              'gate machinery failed; running it again',
            );
            outcome = 'settled';
            break;
          }
          opts.gateWaits?.gateCrash(id, {
            label: blame.line.label,
            everyMinutes: INFRA_RERUN_MS / 60_000,
          });
          opts.crashes?.crashed({
            projectId: row.projectId,
            key: id,
            line: `"${title}": ${blame.line.label}`,
            label: blame.line.label,
            peers: blame.peers,
          });
          ctl.releaseHold = () => {
            release.requested = true;
            abort.abort();
          };
          notice(
            `${title}'s check keeps failing: ${blame.line.label}`,
            `Another task's check failed the same way within the hour, so this is the machinery, not the code: ${blame.line.label}. The task is not sent back and loses no attempt. The check runs again in ${String(INFRA_RERUN_MS / 60_000)} minutes.`,
          );
          outcome = (await pause(opts.clock, INFRA_RERUN_MS, abort.signal)) ? 'settled' : 'stopped';
          break;
        }
      }
      if (stopRequested(ctl) === 'cancelled') {
        cancelNow(id, ctl.fence);
        return false;
      }
      if (release.requested && ctl.stopReason === null) outcome = 'settled';
      return outcome === 'settled' && !leavesStateAlone(stopRequested(ctl));
    } finally {
      ctl.gateAbort = null;
      ctl.releaseHold = null;
      ctl.gateHold = null;
      ctl.gateFix = null;
      opts.gateWaits?.endGate(id);
    }
  }

  /**
   * A run that waited on a prerequisite and whose base 10db couldn't bring in: starting it would have
   * it work without what it waited for, so it fails once, saying why. A Retry starts no session before
   * this, so it merges the base or fails the same way.
   */
  function failForBaseNotBroughtIn(
    id: WorkstreamId,
    ctl: Control,
    batch: BatchDto,
    out: { readonly note: string; readonly held?: BaseHeld },
  ): void {
    const base = batch.baseBranch;
    const where = batch.worktreePath ?? `Your folder (${getProject(db, batch.projectId).repoPath})`;
    const { held } = out;
    let why: string;
    let next: string;
    if (held === undefined) {
      why = out.note;
      next = 'Once that is sorted out, Retry this run.';
    } else {
      const shown = held.paths.slice(0, 10).join(', ');
      const more = held.paths.length > 10 ? ` and ${String(held.paths.length - 10)} more` : '';
      const files = `${shown}${more}`;
      switch (held.reason) {
        case 'conflict':
          why = `${base} conflicts with the branch in ${files}.`;
          next = `Bring ${base} and the branch together in ${where}, then Retry this run.`;
          break;
        case 'uncommitted':
          why = `Uncommitted changes in ${files} are in the way.`;
          next = `Commit or move those changes in ${where}, then Retry this run.`;
          break;
        case 'untracked':
          why = `Files git doesn't track are in the way: ${files}.`;
          next = `Move those files out of ${where}, then Retry this run.`;
          break;
      }
    }
    fail(id, ctl.fence, {
      kind: WorkstreamFailure.BaseNotMerged,
      ...(held === undefined
        ? {}
        : { words: baseWords({ base, paths: held.paths, reason: held.reason }) }),
      reason: `This run waited on a prerequisite, and 10db couldn't bring ${base} into ${batch.branch ?? 'its branch'}, so no session started without that work. ${why} Your changes are as they were. ${next}`,
    });
  }

  /**
   * A lane's first launch brings its batch's copy up to the base as it is now, so the lane sees what
   * merged while its task waited in the queue (a copy cut at an older base would send it to redo
   * work that is already there). A copy with no work of its own is fast-forwarded and one with
   * commits takes the base by 10db's base merge. A lane that already ran a session keeps its copy:
   * its changes are in it. What kept the base out is a notice on the batch, never a stop to the lane.
   *
   * The exception is a run whose last session left it waiting on a prerequisite
   * (`waitedOnPrerequisite`): its checkout predates that work, so it takes the base again before its
   * next session, in Your folder too, and starts none without it. Stopped like a gate is.
   *
   * True when no session is to start now: the run was failed, or sent to resolve the base's conflicts.
   */
  async function baseFirst(id: WorkstreamId, ctl: Control): Promise<boolean> {
    const row = getWorkstreamRow(db, id);
    if (row.batchId === null) return false;
    // A setup session commits nothing and its copy stays at the pass's start commit, which the copy's
    // teardown is pinned to; merging the base in would move the copy off it.
    if (isSetupTask(db, row.taskId)) return false;
    const waited = waitedOnPrerequisite(id);
    if (row.baseHead !== null && !waited) return false;
    if (row.nextAction.kind === 'verify' || row.state === S.Verifying) return false;
    const batch = getBatch(db, row.batchId);
    const abort = new AbortController();
    ctl.gateAbort = abort;
    if (ctl.stopReason === 'cancelled' || leavesStateAlone(ctl.stopReason)) abort.abort();
    let update: BaseUpdate;
    try {
      update = await opts.baseUpdates.atLaunch(row.batchId, abort.signal, {
        afterPrerequisite: waited,
        // Only an implement step can resolve markers, and none are ever left in Your folder.
        inSession:
          waited && batch.worktreePath !== null && currentStep(row).role === StepRole.Implement,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      opts.logger.warn(
        { workstreamId: id, err: message },
        'base not brought into the copy at launch',
      );
      update = { kind: 'not_merged', note: `${message}.` };
    } finally {
      ctl.gateAbort = null;
    }
    if (stopRequested(ctl) !== null) return false;
    const toVerifying = (reason: string): void => {
      opts.state.write((ctx) => {
        transitionWorkstream(ctx, id, { to: S.Verifying, fence: ctl.fence, reason });
      });
    };
    if (update.kind === 'conflicted') {
      if (!waited || row.nextAction.kind === 'merge') return false;
      toVerifying('the base conflicts with the branch');
      sendToMerge(id, ctl, getWorkstreamRow(db, id), update);
      return true;
    }
    if (update.kind !== 'not_merged') return false;
    if (update.held?.reason === 'conflict' && resolveAttempt(db, row.batchId) !== null) {
      toVerifying('the conflict with the base cannot be laid out for a session');
      failForUnmergedBase(id, ctl, update.held);
      return true;
    }
    if (!waited) return false;
    toVerifying("the base this run waited for couldn't be brought in");
    failForBaseNotBroughtIn(id, ctl, batch, update);
    return true;
  }

  /**
   * Before a run launches again, and before 10db brings in its base or puts back its saved work, the
   * files in its claims its last session could not have written are another writer's, those written
   * since it ended included: they are set aside as they stand, so the next session is charged for them
   * only once it writes them. Only when this process saw that session run; a path it can't read stays
   * the run's.
   */
  async function setAsideWritesBetweenSessions(id: WorkstreamId): Promise<void> {
    const row = getWorkstreamRow(db, id);
    const last = sessionWrites.get(id);
    if (last === undefined || listSessions(db, id).at(-1)?.id !== last.sessionId) return;
    if (checkoutOf(db, row) !== getProject(db, row.projectId).repoPath) return;
    try {
      withoutOthersWrites(row, await claimedChanges(row), true);
    } catch (error) {
      opts.logger.warn(
        { workstreamId: id, err: error instanceof Error ? error.message : String(error) },
        'files written between sessions not read at launch',
      );
    }
  }

  /**
   * A retried or restarted run's saved work goes back in its checkout before its session begins, now
   * that the run holds its lane and claims: a run waiting in the queue never has files in a shared
   * folder. A put-back that fails is logged and the work stays saved. Stopped like a gate is.
   */
  async function putBackFirst(id: WorkstreamId, ctl: Control): Promise<void> {
    const row = getWorkstreamRow(db, id);
    if (row.nextAction.kind === 'verify' || row.state === S.Verifying) return;
    const abort = new AbortController();
    ctl.gateAbort = abort;
    if (ctl.stopReason === 'cancelled' || leavesStateAlone(ctl.stopReason)) abort.abort();
    try {
      await opts.putBackSaved(id, abort.signal);
    } catch (error) {
      opts.logger.warn(
        { workstreamId: id, err: error instanceof Error ? error.message : String(error) },
        'saved work not put back at start',
      );
    } finally {
      ctl.gateAbort = null;
    }
  }

  /**
   * A run that holds the migrations hazard from its start (the task names it among its areas) takes
   * its base first, as request_claim does, so a migration it generates is numbered after the base's
   * latest. A branch that can't take its base gives the hazard back: the session runs without it, and
   * asking for it again says why. A branch that conflicts with its base is sent to its merge step
   * instead, before any session starts, unless this launch is that step's own session: the markers
   * are there to be resolved, and the lane asks for the hazard again once they are. True when the run
   * was sent. Stopped like a gate is.
   */
  async function migrationsBaseFirst(id: WorkstreamId, ctl: Control): Promise<boolean> {
    if (!opts.migrationsBase) return false;
    const row = getWorkstreamRow(db, id);
    // A setup session commits nothing, so numbering its migrations after the base is moot; sending it to
    // merge or dropping its claim would only put back the refusal the claim is there to prevent.
    if (isSetupTask(db, row.taskId)) return false;
    if (row.nextAction.kind === 'verify' || row.state === S.Verifying) return false;
    const claim = activeClaims(db, id).find(
      (c) => c.kind === ClaimKind.Hazard && c.name === MIGRATIONS_HAZARD,
    );
    if (!claim) return false;
    const abort = new AbortController();
    ctl.gateAbort = abort;
    if (ctl.stopReason === 'cancelled' || leavesStateAlone(ctl.stopReason)) abort.abort();
    let conflict: boolean;
    try {
      const taken = await opts.migrationsBase.take(id, abort.signal);
      if (taken.kind !== 'held') return false;
      opts.state.write((ctx) => releaseClaim(ctx, claim.id));
      opts.logger.info(
        { workstreamId: id },
        "migrations hazard held back: the branch can't take its base",
      );
      conflict = taken.reason === 'conflict' && row.nextAction.kind !== 'merge';
    } finally {
      ctl.gateAbort = null;
    }
    return conflict && (await sendToMergeForClaim(id, ctl));
  }

  async function run(id: WorkstreamId, ctl: Control): Promise<void> {
    try {
      // A run that starts has every prerequisite it waited on done; the cards saying it waits close.
      opts.state.write((ctx) => {
        withdrawWaitCards(ctx, id);
      });
      const pass = passOfWorkstream(db, id);
      if (pass) {
        // A turn that ended and was not carried through (its work not kept, a restart between) is
        // finished first, and nothing is resumed (Workbench spec §12).
        const latest = latestPassTurn(db, getWorkstreamRow(db, id).taskId);
        if (latest && latest.endedAt !== null && latest.settledAt === null) {
          const providerSessionId = lastProviderSession(id);
          await finishEndedTurn(passWork, latest, {
            fence: ctl.fence,
            providerSessionId,
            reason: 'The turn ended while 10db was stopping, and its session is gone',
          });
          opts.state.write((ctx) => {
            queueUntaken(ctx, id, ctl.fence, providerSessionId);
            clearLease(ctx, id);
          });
          return;
        }
      } else {
        // A pass's branch takes no base and runs no migrations step: its work lands at its close.
        await setAsideWritesBetweenSessions(id);
        if (await baseFirst(id, ctl)) return;
        if (await migrationsBaseFirst(id, ctl)) return;
        // A run that waits its turn puts nothing back: its work stays saved, and the sweep owes it a yield.
        const first = getWorkstreamRow(db, id);
        const verifyFirst = first.nextAction.kind === 'verify' || first.state === S.Verifying;
        const turnBehind = verifyFirst ? null : queuedBehind(db, id);
        if (turnBehind !== null) {
          requeue(id, ctl, `queued behind ${taskTitleOf(turnBehind)}`, 'waits its turn');
          return;
        }
        await putBackFirst(id, ctl);
      }
      for (;;) {
        const row = getWorkstreamRow(db, id);
        const verifying = row.nextAction.kind === 'verify' || row.state === S.Verifying;
        // A pause only stops sessions; verification doesn't use the provider, so it carries on.
        if (ctl.stopReason && !(ctl.stopReason === 'paused' && verifying)) {
          await settleLane(id, ctl, {
            kind: 'stopped',
            reason: ctl.stopReason,
            providerSessionId: null,
          });
          return;
        }
        if (verifying) {
          await verify(id, ctl);
          return;
        }
        // A task queued behind another after a repeat deadlock starts no session until its turn; its
        // handoff stays the next action, and the scheduler launches it when the turn is over.
        const behind = queuedBehind(db, id);
        if (behind !== null) {
          requeue(id, ctl, `queued behind ${taskTitleOf(behind)}`, 'waits its turn');
          return;
        }
        const lane = getProject(db, getWorkstreamRow(db, id).projectId);
        // A run 10db filed and started itself stops at the project's daily ceiling, passed here mid-run: the
        // run goes back to the queue, which the scheduler holds. The scheduler never launches such a run at
        // the ceiling, so this is reached once; a run the builder or their agent started is never checked.
        if (
          opts.ceiling !== undefined &&
          isChecked(db, getWorkstreamRow(db, id)) &&
          opts.ceiling.reached(lane.id) !== null
        ) {
          requeue(id, ctl, '10db reached its daily limit in this project', 'waits for tomorrow');
          return;
        }
        // A running session finished on the account it started on; the next one runs where the project is now.
        Object.assign(ctl, lanePairOf(db, lane));
        // The scheduler checked before the launch; a lane checks again before each further session (accounts spec §6).
        const block = opts.accounts.blocked(getAccountRow(db, ctl.accountId), lane.id);
        if (block) {
          settle(id, ctl, {
            kind: 'held',
            until: block.until,
            refusal: null,
            providerSessionId: null,
          });
          return;
        }
        clearMergeAsk(ctl);
        const outcome = await runSession(id, ctl);
        // A move starts no session, and a refused model is retried at once: neither ends the run.
        if (
          outcome.kind !== 'handoff' &&
          outcome.kind !== 'moved' &&
          outcome.kind !== 'model_refused'
        )
          ctl.unaskedHandoffs = null;
        if (
          (outcome.kind === 'handoff' || outcome.kind === 'step_done') &&
          !pass &&
          parkedOnPrerequisite(id, ctl)
        )
          return;
        // A claim refused for the base's conflict ended this session: the run goes to its merge step
        // in its own copy, where the conflict can be resolved, not on to a gate or a fresh session.
        if (
          (outcome.kind === 'handoff' || outcome.kind === 'step_done') &&
          !pass &&
          ctl.mergeAsked &&
          (await sendToMergeForClaim(id, ctl))
        )
          return;
        if (outcome.kind === 'handoff' && !pass && parkedOnClaim(id, ctl)) return;
        if (outcome.kind === 'handoff' || outcome.kind === 'moved') continue;
        if (outcome.kind === 'model_refused') {
          if (refuseModel(id, ctl, outcome) === 'retry') continue;
          if (pass) await failTurn(id, ctl, outcome.message, null);
          return;
        }
        if (outcome.kind === 'step_done') {
          const finished = getWorkstreamRow(db, id);
          const readOnly = currentStep(finished).role !== StepRole.Implement;
          // A read-only step has no changes to make. One it leaves in its claims is flagged, and it still finishes.
          const changed = readOnly ? await claimedChanges(finished) : [];
          if (stopRequested(ctl) === 'cancelled') {
            settle(id, ctl, { kind: 'stopped', reason: 'cancelled', providerSessionId: null });
            return;
          }
          if (changed.length > 0) {
            const role = currentStep(finished).role;
            opts.inbox.notice({
              tier: CardTier.Notice,
              projectId: finished.projectId,
              taskId: finished.taskId,
              key: `left-changes:${id}:${role}`,
              tone: 'warning',
              line: `The ${role} step left changes in its claims`,
              body: changed.join('\n'),
            });
          }
          if (readOnly) {
            if (
              (await finishReadOnlyStep(id, ctl, finished, outcome.ending, outcome.wrote)) ===
              'next'
            )
              continue;
            return;
          }
          if (outcome.withoutHandoff) {
            const row = finished;
            opts.inbox.notice({
              tier: CardTier.Notice,
              projectId: row.projectId,
              taskId: row.taskId,
              key: `no-handoff:${id}:${currentStep(row).role}`,
              tone: 'warning',
              line: 'Session ended without the requested handoff',
              body: 'The agent ended its turn twice after being asked for a handoff; 10db is verifying the work as it stands.',
            });
          }
          opts.state.write((ctx) => {
            // The paths a sent-back session was asked to commit, so the send-back after it can tell new ones.
            const now = getWorkstreamRow(ctx.tx, id);
            const sent = now.nextAction;
            // An implement step ends by ending its turn, so what the session wrote last is its only account
            // of the work: a task that changes nothing has no diff to show instead.
            const report = outcome.wrote.trim();
            transitionWorkstream(ctx, id, {
              to: S.Verifying,
              fence: ctl.fence,
              patch: {
                ...(report === ''
                  ? {}
                  : {
                      steps: now.steps.map((s, i) =>
                        i === now.stepIndex
                          ? {
                              ...s,
                              ...(s.report === undefined
                                ? {}
                                : { earlierReports: [...(s.earlierReports ?? []), s.report] }),
                              report: {
                                summary: report.slice(0, MAX_STEP_SUMMARY),
                                sessionId: outcome.sessionId,
                                at: ctx.now,
                                attempt: s.attempts + 1,
                              },
                            }
                          : s,
                      ),
                    }),
                nextAction:
                  sent.kind === 'uncommitted'
                    ? { kind: 'verify', sentBack: [...sent.paths] }
                    : { kind: 'verify' },
              },
              reason: outcome.withoutHandoff
                ? 'turn ended without the requested handoff'
                : outcome.unaskedRun !== null
                  ? `step complete after ${String(outcome.unaskedRun)} handoffs in a row that nobody asked for`
                  : 'step complete',
            });
          });
          continue;
        }
        await settleLane(id, ctl, outcome);
        return;
      }
    } catch (error) {
      if (error instanceof StaleFenceError) {
        opts.logger.warn({ workstreamId: id }, 'runner fenced off by a newer lease; stopping');
        await ctl.handle?.stop();
        return;
      }
      opts.logger.error(
        { workstreamId: id, err: error instanceof Error ? error.message : String(error) },
        'runner failed',
      );
      try {
        await settleLane(id, ctl, {
          kind: 'crashed',
          message: error instanceof Error ? error.message : String(error),
          providerSessionId: null,
        });
      } catch (inner) {
        opts.logger.error(
          { workstreamId: id, err: String(inner) },
          'could not record the runner failure',
        );
      }
    }
  }

  /** The restarts of stalled runs that have not returned, by run: one stop at a time, whoever asks. */
  const restarting = new Map<WorkstreamId, Promise<StallRestartResult>>();

  /**
   * Ends the lane's session and gate for a stall, and answers `ended` when its ending came in time or
   * `hung` when `deadlineMs` passed first. The lane's own ending writes no state for a `stalled` stop.
   */
  async function stopForStall(ctl: Control, deadlineMs: number): Promise<'ended' | 'hung'> {
    // A stop already asked for (a cancel, a shutdown) keeps its own reason; this one only waits for it.
    ctl.stopReason ??= 'stalled';
    ctl.gateAbort?.abort();
    ctl.acceptAbort?.abort();
    ctl.holdAbort?.abort();
    ctl.endWaits?.();
    const ending = (async (): Promise<'ended' | 'hung'> => {
      try {
        await ctl.handle?.stop();
        await ctl.done;
        return 'ended';
      } catch (error) {
        opts.logger.warn(
          { err: error instanceof Error ? error.message : String(error) },
          'a stalled run did not stop cleanly',
        );
        return 'hung';
      }
    })();
    return new Promise((resolve) => {
      const timer = opts.clock.setTimeout(() => {
        resolve('hung');
      }, deadlineMs);
      void ending.then((result) => {
        timer.cancel();
        resolve(result);
      });
    });
  }

  /**
   * The one write that requeues a stalled run, as recovery does, charges an attempt, records the
   * restart and posts its notice. A run no longer active (it finished while it stopped) is left alone.
   */
  function requeueStalled(
    id: WorkstreamId,
    fence: number | null,
    stalled: WorkstreamRow,
    note: string | undefined,
  ): 'restarted' | 'not_active' {
    try {
      return opts.state.write((ctx) => {
        const row = getWorkstreamRow(ctx.tx, id);
        if (row.state !== S.Starting && row.state !== S.Running && row.state !== S.Verifying)
          return 'not_active';
        const text = note?.trim() ?? '';
        const evidence =
          text === ''
            ? null
            : insertEvidence(ctx, {
                workstreamId: id,
                kind: EvidenceKind.Builder,
                command: null,
                exitCode: null,
                summary: text,
                logPath: null,
                commitShas: [],
              });
        const verifying = row.state === S.Verifying || row.nextAction.kind === 'verify';
        const resumed = freshAction(ctx.tx, id);
        const nextAction: NextAction = evidence
          ? { kind: 'fix', evidenceId: evidence.id, providerSessionId: null }
          : verifying
            ? keepingVerify(row.nextAction)
            : carryingUndelivered(ctx.tx, id, resumed);
        for (const session of listSessions(ctx.tx, id))
          if (session.endedAt === null) endSession(ctx, session.id, 'stalled');
        transitionWorkstream(ctx, id, {
          to: S.Queued,
          fence,
          patch: {
            currentSessionId: null,
            gatePid: null,
            gatePidStart: null,
            nextAction,
            recoveryAttempts: row.recoveryAttempts + 1,
          },
          reason: 'restarted after it showed no activity',
        });
        clearLease(ctx, id);
        recordRestart(ctx, { id, state: stalled.state, at: ctx.now });
        postRestartNotice(ctx, {
          projectId: row.projectId,
          taskId: row.taskId,
          workstreamId: id,
          title: taskTitleOf(id),
          state: stalled.state,
          since: stalled.lastActivityAt ?? stalled.updatedAt,
          fromHandoff: resumed.kind === 'continue_from_handoff',
        });
        return 'restarted';
      });
    } catch (error) {
      // A newer lease took the run meanwhile: it is no longer this stall's to move.
      if (error instanceof StaleFenceError) return 'not_active';
      throw error;
    }
  }

  async function restartNow(
    id: WorkstreamId,
    opt: { note?: string; deadlineMs?: number },
  ): Promise<StallRestartResult> {
    const stalled = getWorkstreamRow(db, id);
    if (
      stalled.state !== S.Starting &&
      stalled.state !== S.Running &&
      stalled.state !== S.Verifying
    )
      return 'not_active';
    const ctl = active.get(id);
    if (ctl && (await stopForStall(ctl, opt.deadlineMs ?? STALL_STOP_DEADLINE_MS)) === 'hung')
      return 'stop_hung';
    return requeueStalled(id, ctl?.fence ?? null, stalled, opt.note);
  }

  const runner: Runner = {
    launch(id, fence) {
      if (active.has(id)) return;
      const workstream = getWorkstreamRow(db, id);
      // A stored harness choice a later release refuses runs on the account's default; the card says so.
      reconcileRefusedPairs(opts.state, getProject(db, workstream.projectId), opts.logger);
      const ctl: Control = {
        fence,
        projectId: workstream.projectId,
        ...lanePairOf(db, getProject(db, workstream.projectId)),
        foldedNote: null,
        stopReason: null,
        handle: null,
        requestHandoff: null,
        gateAbort: null,
        releaseHold: null,
        gateHold: null,
        gateFix: null,
        acceptAbort: null,
        holdAbort: null,
        parked: false,
        endWaits: null,
        parkOn: null,
        unaskedHandoffs: null,
        infraRerun: false,
        messages: null,
        builderStop: false,
        idleTimer: null,
        skipResumes: new Map(),
        blockedReason: null,
        mergeAsked: false,
        done: Promise.resolve(),
      };
      active.set(id, ctl);
      ctl.done = run(id, ctl).finally(() => {
        active.delete(id);
        opts.onLaneFreed();
        if (active.size === 0) {
          const waiters = idleWaiters;
          idleWaiters = [];
          for (const w of waiters) w();
        }
      });
    },
    async stop(id, reason) {
      const ctl = active.get(id);
      if (!ctl) return;
      if (ctl.stopReason !== 'cancelled') ctl.stopReason = reason;
      // A pause only stops sessions; a running gate doesn't use the provider, so let it finish.
      if (reason !== 'paused') {
        ctl.gateAbort?.abort();
        ctl.acceptAbort?.abort();
      }
      ctl.holdAbort?.abort();
      // Waits end before the process does, so an answer during a slow exit reaches the card.
      ctl.endWaits?.();
      await ctl.handle?.stop();
      await ctl.done;
    },
    async cancel(id) {
      if (active.has(id)) await runner.stop(id, 'cancelled');
      else cancelNow(id, null);
    },
    async stopAccount(accountId, reason) {
      const matching = [...active.entries()].filter(([, c]) => c.accountId === accountId);
      await Promise.all(matching.map(([id]) => runner.stop(id, reason)));
    },
    async stopAll(reason) {
      // A pause only stops sessions; a re-read of a landed run is not one.
      if (reason !== 'paused') for (const reading of rereads) reading.abort();
      await Promise.all([...active.keys()].map((id) => runner.stop(id, reason)));
    },
    releaseHeldGates(projectId) {
      let released = 0;
      for (const ctl of active.values()) {
        if (ctl.projectId !== projectId || ctl.releaseHold === null) continue;
        ctl.releaseHold();
        released += 1;
      }
      return released;
    },
    gateHoldOf: (id) => active.get(id)?.gateHold ?? null,
    gateAwaited() {
      const awaited = new Set<WorkstreamId>();
      for (const [id, ctl] of active) {
        // Read each time: a retried fix task has a new run, and one between steps is queued again.
        if (ctl.gateFix !== null) {
          const fixRun = latestWorkstreamOf(db, ctl.gateFix);
          if (fixRun?.state === S.Queued) awaited.add(fixRun.id);
        }
        if (ctl.gateHold === null || ctl.gateHold.length === 0) continue;
        const row = getWorkstreamRow(db, id);
        const owner = foreignOwner(db, row, ctl.gateHold, runner.gateHoldOf);
        if (owner !== null) awaited.add(owner.workstreamId);
      }
      return awaited;
    },
    joinsHeldFolder(id) {
      const { projectId } = getWorkstreamRow(db, id);
      const holder = claimHolder(db, { projectId, request: FOLDER_CLAIM });
      return holder !== null && runner.gateHoldOf(holder) !== null && runner.gateAwaited().has(id);
    },
    isRunning: (id) => active.has(id),
    restartStalled(id, restartOpts = {}) {
      const pending = restarting.get(id);
      if (pending) return pending;
      const call = restartNow(id, restartOpts).finally(() => {
        restarting.delete(id);
      });
      restarting.set(id, call);
      return call;
    },
    isRestarting: (id) => restarting.has(id),
    parkStoppedRun,
    async rereadAcceptance(id, signal) {
      try {
        return await rereadNow(id, signal);
      } catch (error) {
        opts.logger.warn(
          { workstreamId: id, err: error instanceof Error ? error.message : String(error) },
          "a landed run's acceptance could not be read again",
        );
        return 'not_ready';
      }
    },
    isParked: (id) => active.get(id)?.parked === true,
    handOff(projectId, accountId, reason) {
      for (const c of active.values())
        if (c.projectId === projectId && c.accountId === accountId)
          c.requestHandoff?.('account', reason);
    },
    idle: () => (active.size === 0 ? Promise.resolve() : new Promise((r) => idleWaiters.push(r))),
    parkFor(inboxId) {
      for (const ctl of active.values()) ctl.parkOn?.(inboxId);
    },
    deliverParkedAnswer(target, item) {
      const row = getWorkstreamRow(db, target.workstreamId);
      // A one-way-door question's answer releases the run held on it; any other held card has its own answers.
      if (row.state === S.Held) {
        if (
          row.nextAction.kind !== 'held' ||
          row.nextAction.cause !== HoldCause.OneWayDoor ||
          row.nextAction.inboxId !== item.id
        )
          return;
        const held = row.nextAction;
        const next: NextAction = {
          kind: 'answer',
          inboxId: item.id,
          providerSessionId: held.providerSessionId,
        };
        let after: AfterCommit;
        try {
          after = opts.state.write((ctx) => {
            const question = assumptionOfCard(ctx.tx, item.id);
            const released = requeueHeld(
              heldDeps,
              ctx,
              row.id,
              carryingUndelivered(ctx.tx, row.id, next),
              'answer arrived',
            );
            if (question !== undefined)
              settleAssumption(ctx, question.id, {
                outcome: AssumptionOutcome.Delivered,
                answer: item.answer?.choice ?? null,
                changeTaskId: null,
              });
            return released;
          });
        } catch (error) {
          // The answer is stored and its card closes, so only a refused carry raises a card saying why.
          if (!(error instanceof ConflictError || error instanceof InvalidError)) throw error;
          raiseHeldAgain(row.id, error);
          return;
        }
        after();
        return;
      }
      if (row.state !== S.WaitingHuman || row.currentSessionId !== null) return;
      // The workstream waits for the builder's check, not for this card; only that
      // card's own answer moves it. A Ready pass page waits for the builder's next message.
      if (row.nextAction.kind === 'base_red' || row.nextAction.kind === 'pass_review') return;
      const providerSessionId =
        row.nextAction.kind === 'answer' ? row.nextAction.providerSessionId : null;
      opts.state.write((ctx) =>
        transitionWorkstream(ctx, row.id, {
          to: S.Queued,
          fence: null,
          patch: { nextAction: { kind: 'answer', inboxId: item.id, providerSessionId } },
          reason: 'answer arrived',
        }),
      );
      opts.onLaneFreed();
    },
    async deliverMessage(taskId, messageId, { redo }) {
      const id = getTask(db, taskId).workstreamId;
      if (id === null) throw new ConflictError(`Task ${taskId} has no run to hand the message to`);
      /**
       * A page takes a message only while its pass holds it and is open and the page is not being
       * taken out, read again after each wait: one leaving meanwhile takes none, whatever was kept
       * for it, and the thread takes the message back.
       */
      const stillAPage = (): void => {
        const pass = passOfWorkstream(db, id);
        const title = getTask(db, taskId).title;
        if (!pass) throw new ConflictError(`${title} is no longer in a UI Workbench pass`);
        if (pass.state !== PassState.Open)
          throw new ConflictError(
            `UI Workbench pass "${pass.name}" is ${pass.state.toLowerCase()}; its pages take no message`,
          );
        const takeOut = lastTakeOut(db, taskId);
        if (takeOut?.passId === pass.id && takeOut.step < TakeOutStep.Done)
          throw new ConflictError(`${title} is being taken out of its pass`);
      };
      stillAPage();
      // A message to a page whose sign-off waits for another page's turn takes the sign-off back.
      opts.state.write((ctx) => {
        if (deleteSignOffWait(ctx, taskId))
          insertSystemNotice(ctx, taskId, 'Sign-off cancelled: the page took a message.');
      });
      // A signed-off page is reopened by its message: a new run of the task takes it.
      if (opts.state.write((ctx) => reopenSignedOffPage(ctx, taskId, messageId)) !== null) {
        opts.onLaneFreed();
        return;
      }
      const ctl = active.get(id);
      const lane = ctl?.messages ?? null;
      if (ctl && lane && ctl.stopReason === null) {
        disarmIdleClose(ctl);
        // A turn starts only while Your folder is on the pass's branch: off it, the page's warm
        // session closes and the message waits untaken, queued with the pass's folder card, so the
        // page goes on by itself once the folder is back (Workbench spec §5.1, §12).
        const pass = passOfWorkstream(db, id);
        // A folder that cannot be read is left to the turn's own keep, which refuses off the branch.
        const folderOn = (passId: PassId): Promise<boolean> =>
          passFolderOn(passWork, passId).catch((error: unknown) => {
            opts.logger.warn(
              { workstreamId: id, err: error instanceof Error ? error.message : String(error) },
              "Your folder's branch could not be read; the message goes on",
            );
            return true;
          });
        if (pass && !openPassTurn(db, taskId) && !(await folderOn(pass.id))) {
          // A stop that landed while the branch was read closes the session already.
          if (stopRequested(ctl) === null) {
            ctl.stopReason = 'closed';
            opts.logger.info(
              { workstreamId: id },
              'warm session closed: Your folder is off the pass',
            );
            await ctl.handle?.stop();
          }
          await ctl.done;
          stillAPage();
          return;
        }
        // Stop and Redo: the interrupted turn goes on with the message. Its end is not Ready, as
        // no turn's is while the message waits untaken.
        if (redo && openPassTurn(db, taskId)) await lane.interrupt();
        const note = await foldForTurn(id);
        stillAPage();
        // A stop that landed meanwhile (the builder's, a take-out's, an idle close) ends this
        // session: the message stays untaken for the next one.
        if (ctl.messages === lane && stopRequested(ctl) === null) {
          opts.state.write((ctx) => {
            // A Ready page's new turn resumes this session with the message if it ends untaken.
            if (getWorkstreamRow(ctx.tx, id).nextAction.kind === 'pass_review')
              patchWorkstream(ctx, id, ctl.fence, {
                nextAction: {
                  kind: 'feedback',
                  messageId,
                  providerSessionId: lastProviderSession(id),
                },
              });
            startTurn(ctx, {
              workstreamId: id,
              sessionId: getWorkstreamRow(ctx.tx, id).currentSessionId,
              messageId,
              fence: ctl.fence,
            });
          });
          // Every message no turn took goes with it, so none is left behind for the lane to wait on.
          lane.pushUntaken(note);
          return;
        }
      }
      // A lane starting its session hands it every message no turn has taken once it is there.
      if (active.has(id)) return;
      // A page with no session starts its next turn from the oldest message no turn took.
      opts.state.write((ctx) => queueUntaken(ctx, id, null, lastProviderSession(id)));
      opts.onLaneFreed();
    },
    async closeWarm(id) {
      const ctl = active.get(id);
      if (!ctl?.handle || ctl.stopReason !== null) return;
      const closes = opts.state.write((ctx) => {
        const row = getWorkstreamRow(ctx.tx, id);
        const still =
          row.state === S.WaitingHuman &&
          row.nextAction.kind === 'pass_review' &&
          untakenMessages(ctx.tx, row.taskId).length === 0 &&
          !openPassTurn(ctx.tx, row.taskId);
        if (still) ctl.stopReason = 'closed';
        return still;
      });
      if (!closes) return;
      opts.logger.info({ workstreamId: id }, 'warm session closed');
      await ctl.handle.stop();
      await ctl.done;
    },
    async stopPassLane(id) {
      const ctl = active.get(id);
      if (!ctl) {
        if (openPassTurn(db, getWorkstreamRow(db, id).taskId))
          await stopTurn(id, null, lastProviderSession(id));
        return;
      }
      ctl.builderStop = true;
      if (ctl.stopReason !== 'cancelled') ctl.stopReason = 'closed';
      ctl.holdAbort?.abort();
      ctl.endWaits?.();
      await ctl.handle?.stop();
      await ctl.done;
    },
    retryTurn(item, answer) {
      const turnId = PassTurnId.safeParse(item.detail?.[PASS_TURN_DETAIL]);
      const target = item.targets[0];
      // Another flag is another handler's.
      if (!turnId.success || !target) return;
      // A failed turn's flag is answered by Retry Turn alone; any other answer leaves it open.
      if (answer.choice !== PASS_RETRY_TURN_CHOICE)
        throw new InvalidError(`A failed turn is answered with ${PASS_RETRY_TURN_CHOICE}`);
      const id = target.workstreamId;
      const providerSessionId = lastProviderSession(id);
      opts.state.write((ctx) => {
        const pass = passOfWorkstream(ctx.tx, id);
        if (!pass)
          throw new ConflictError(
            'The task is no longer in a UI Workbench pass, so its turn is not retried',
          );
        // A turn opened now would leave with the task, and run in its next pass unasked.
        if (pass.state !== PassState.Open)
          throw new ConflictError(
            `UI Workbench pass "${pass.name}" is ${pass.state.toLowerCase()}; its turns are not retried`,
          );
        const row = getWorkstreamRow(ctx.tx, id);
        const takeOut = lastTakeOut(ctx.tx, row.taskId);
        if (takeOut?.passId === pass.id && takeOut.step < TakeOutStep.Done)
          throw new ConflictError(
            'The page is being taken out of its pass, so its turn is not retried',
          );
        if (
          row.state !== S.WaitingHuman ||
          row.nextAction.kind !== 'pass_review' ||
          row.nextAction.inboxId !== item.id
        )
          throw new ConflictError('The page is no longer waiting on this failed turn');
        const failed = getPassTurn(ctx.tx, turnId.data);
        insertPassTurn(ctx, {
          taskId: row.taskId,
          workstreamId: id,
          sessionId: null,
          messageId: failed.messageId,
        });
        // The message goes to the session the turn failed in when it can be resumed, else to a
        // fresh one that starts from the thread's digest.
        transitionWorkstream(ctx, id, {
          to: S.Queued,
          fence: null,
          patch: {
            nextAction:
              failed.messageId === null
                ? providerSessionId === null
                  ? { kind: 'start' }
                  : { kind: 'resume', providerSessionId, reason: 'the builder retried the turn' }
                : { kind: 'feedback', messageId: failed.messageId, providerSessionId },
            failureKind: null,
            failureReason: null,
          },
          reason: 'the builder retried the turn',
        });
      });
      opts.onLaneFreed();
    },
    approvePlan(ctx, id) {
      const row = getWorkstreamRow(ctx.tx, id);
      if (!waitsForPlanApproval(row))
        throw new ConflictError(
          `Workstream ${id} is not waiting for the builder to approve the plan`,
        );
      return approvePlanAdvance(ctx, row);
    },
    sendBackPlan(ctx, id, note) {
      const row = getWorkstreamRow(ctx.tx, id);
      if (!waitsForPlanApproval(row))
        throw new ConflictError(
          `Workstream ${id} is not waiting for the builder to approve the plan`,
        );
      handOverStoppedRun(ctx, id);
      const attempt = row.attempt + 1;
      const evidence = insertEvidence(ctx, {
        workstreamId: id,
        kind: 'builder',
        command: null,
        exitCode: null,
        summary: note,
        logPath: null,
        commitShas: [],
      });
      const targetIndex = row.steps.findLastIndex(
        (s, i) => i <= row.stepIndex && s.role === StepRole.Plan,
      );
      const target = row.steps[targetIndex];
      if (!target) throw new ConflictError(`Workstream ${id} has no plan step to run again`);
      if (attempt > opts.limits.maxFixAttempts) {
        const reason = `The builder sent the plan back, and the retry limit (${String(opts.limits.maxFixAttempts)}) is used up. The last note: ${note}`;
        failIn(
          ctx,
          id,
          null,
          row,
          { kind: WorkstreamFailure.RetryLimit, reason, notOurs: true },
          {
            nextAction: { kind: 'fix', evidenceId: evidence.id, providerSessionId: null },
            stepIndex: targetIndex,
            model: target.model,
            effort: target.effort,
            steps: row.steps.map((s, i) =>
              i === targetIndex
                ? { ...s, status: StepStatus.Failed }
                : i === row.stepIndex
                  ? { ...s, status: StepStatus.Pending }
                  : s,
            ),
          },
        );
        return () => {
          flagFailed(row, reason, undefined, undefined, true);
          opts.onLaneFreed();
        };
      }
      const up = escalated(
        row,
        target,
        'the builder sent the plan back',
        getProject(db, row.projectId).accountId,
      );
      if (up.moved && target.profileId)
        recordProfileOutcome(ctx, target.profileId, { firstPass: false, escalated: true });
      return requeueHeld(
        heldDeps,
        ctx,
        id,
        carryingUndelivered(ctx.tx, id, {
          kind: 'fix',
          evidenceId: evidence.id,
          providerSessionId: null,
        }),
        'the builder sent the plan back',
        attempt,
        {
          steps: sendBackSteps(row.steps, row.stepIndex, targetIndex, up.step, entryFor(ctx, id)),
          stepIndex: targetIndex,
        },
      );
    },
    approveCheck(ctx, id) {
      const row = getWorkstreamRow(ctx.tx, id);
      if (!waitsForCheck(row))
        throw new ConflictError(`Workstream ${id} is not waiting for the builder's check`);
      // The builder just reviewed the work, so there is no review card to raise. No session, no gate.
      transitionWorkstream(ctx, id, {
        to: S.Verifying,
        fence: null,
        reason: 'the builder approved the work',
      });
      // A run pinned to a lane branch lands before it is done, outside the write: a project whose
      // gate was removed mid-run reaches the builder's check with its work still on the lane.
      if (laneBranchOf(row) !== null)
        return () => {
          void landThenDone(id, null, 'the builder approved the work')
            .catch((error: unknown) => {
              opts.logger.error(
                { workstreamId: id, err: error instanceof Error ? error.message : String(error) },
                'an approved run on a lane branch did not land',
              );
            })
            .finally(() => {
              opts.onLaneFreed();
            });
        };
      markDone(ctx, id, null, row, 'the builder approved the work');
      return () => {
        opts.onLaneFreed();
      };
    },
    releaseHeld(ctx, id, how) {
      const row = getWorkstreamRow(ctx.tx, id);
      if (row.state !== S.Held || row.nextAction.kind !== 'held')
        throw new ConflictError(`Workstream ${id} is not held on a card`);
      const held = row.nextAction;
      if (how.kind === 'approved') {
        const listed = z
          .array(SkippedActionId)
          .catch([])
          .parse(getInboxItem(ctx.tx, held.inboxId).detail?.[HELD_SKIPS_DETAIL]);
        approveSkips(ctx, row.taskId, listed);
        const next: NextAction =
          held.providerSessionId === null
            ? freshAction(ctx.tx, id)
            : {
                kind: 'resume',
                providerSessionId: held.providerSessionId,
                reason: 'the builder approved the skipped calls',
              };
        return requeueHeld(
          heldDeps,
          ctx,
          id,
          carryingUndelivered(ctx.tx, id, next),
          'the builder approved the skipped calls',
        );
      }
      handOverStoppedRun(ctx, id);
      const attempt = row.attempt + 1;
      if (attempt > opts.limits.maxFixAttempts) {
        // The builder keeps sending the same run back with nothing changing: the failure card takes over.
        // `attempt` counts gate and merge send-backs too, so no count is put to the builder's name.
        const reason = `The builder sent the work back, and the retry limit (${String(opts.limits.maxFixAttempts)}) is used up. The last note: ${how.note}`;
        failIn(ctx, id, null, row, { kind: WorkstreamFailure.RetryLimit, reason, notOurs: true });
        return () => {
          flagFailed(row, reason, undefined, undefined, true);
          opts.onLaneFreed();
        };
      }
      const evidence = insertEvidence(ctx, {
        workstreamId: id,
        kind: 'builder',
        command: null,
        exitCode: null,
        summary: how.note,
        logPath: null,
        commitShas: checkedCommits(ctx.tx, id),
      });
      // Counted against the fix attempts like any send back, in place or in the carried run.
      return requeueHeld(
        heldDeps,
        ctx,
        id,
        carryingUndelivered(ctx.tx, id, {
          kind: 'fix',
          evidenceId: evidence.id,
          providerSessionId: held.providerSessionId,
        }),
        'the builder sent the work back',
        attempt,
      );
    },
    sendBack(ctx, id, note) {
      const row = getWorkstreamRow(ctx.tx, id);
      if (!waitsForCheck(row))
        throw new ConflictError(`Workstream ${id} is not waiting for the builder's check`);
      handOverStoppedRun(ctx, id);
      const attempt = row.attempt + 1;
      const evidence = insertEvidence(ctx, {
        workstreamId: id,
        kind: 'builder',
        command: null,
        exitCode: null,
        summary: note,
        logPath: null,
        commitShas: checkedCommits(ctx.tx, id),
      });
      // The step that did the work fixes it, as when a reviewer rejects: the check is raised from the
      // last step, which may be a read-only review.
      const targetIndex = row.steps.length > 0 ? sendBackTarget(row.steps, row.stepIndex) : null;
      if (attempt > opts.limits.maxFixAttempts) {
        const reason = `The builder sent the work back, and the retry limit (${String(opts.limits.maxFixAttempts)}) is used up. The last note: ${note}`;
        // The failure sits on the step the work was sent back to, so a retry restarts it with the note
        // on that step's own model and effort.
        const failedTarget = targetIndex === null ? undefined : row.steps[targetIndex];
        failIn(
          ctx,
          id,
          null,
          row,
          { kind: WorkstreamFailure.RetryLimit, reason, notOurs: true },
          {
            nextAction: { kind: 'fix', evidenceId: evidence.id, providerSessionId: null },
            ...(targetIndex === null || !failedTarget
              ? {}
              : {
                  stepIndex: targetIndex,
                  model: failedTarget.model,
                  effort: failedTarget.effort,
                  steps: row.steps.map((s, i) =>
                    i === targetIndex
                      ? { ...s, status: StepStatus.Failed }
                      : i === row.stepIndex
                        ? { ...s, status: StepStatus.Pending }
                        : s,
                  ),
                }),
          },
        );
        return () => {
          flagFailed(row, reason, undefined, undefined, true);
          opts.onLaneFreed();
        };
      }
      const target = targetIndex === null ? undefined : row.steps[targetIndex];
      const up = target
        ? escalated(
            row,
            target,
            'the builder sent the work back',
            getProject(db, row.projectId).accountId,
          )
        : null;
      if (up?.moved && target?.profileId)
        recordProfileOutcome(ctx, target.profileId, { firstPass: false, escalated: true });
      // The step that did the work takes the note, on its escalated profile; the move applies only when the
      // run moves, so a refused or lost carry leaves the held row as it was.
      return requeueHeld(
        heldDeps,
        ctx,
        id,
        carryingUndelivered(ctx.tx, id, {
          kind: 'fix',
          evidenceId: evidence.id,
          providerSessionId: null,
        }),
        'the builder sent the work back',
        attempt,
        up && target && targetIndex !== null
          ? {
              steps: sendBackSteps(
                row.steps,
                row.stepIndex,
                targetIndex,
                up.step,
                entryFor(ctx, id),
              ),
              stepIndex: targetIndex,
              sentBackBy: 'builder',
            }
          : undefined,
      );
    },
  };
  return runner;
}
