import type {
  AgentClient,
  OnboardingRunDto,
  OnboardingAllowHostsBody,
  OnboardingCommitBody,
  OnboardingStartBody,
  OnboardingFileDto,
  OnboardingLogDto,
  AppTarget,
  ProjectAppStatusDto,
  AdmissionDto,
  AppAnswer,
  AppResourcesDto,
  CopyId,
  ListReach,
  NightReportDto,
  NightReportQuery,
  UpdateFixDto,
  UpdateFixInput,
  UpdatesDto,
  UpdatesReadInput,
  StatusDto,
  AgentSkillInfo,
  AgentSkillStatus,
  CleanupReport,
  CapacitySettingsDto,
  CapacitySettingsInput,
  MachineFactsDto,
  ChatCreateInput,
  ChatDto,
  ChatWork,
  ArchivePreviewDto,
  ArchiveRequest,
  ChatCommitRequest,
  ChatSearchPage,
  ChatSearchQuery,
  ChatWorkChoice,
  ChatWorkStateDto,
  ChatId,
  ChatModelsDto,
  SecondOpinionBody,
  SecondOpinionId,
  SecondOpinionPatch,
  FullAccessPreviewDto,
  ChatPatchInput,
  ProjectFileMatchDto,
  SessionsSettingsDto,
  SessionsSettingsPatch,
  TakeoverCommandDto,
  TakeoverDto,
  TakeoverPreviewDto,
  ConversationDeltaFrame,
  ConversationDto,
  ConversationFullDto,
  ConversationId,
  ConversationItemDto,
  ConversationItemId,
  ConversationItemsPage,
  ConversationLiveDto,
  FolderDto,
  FolderWhileHeld,
  KindDto,
  KindId,
  KindInput,
  KindOrderInput,
  KindPatch,
  PlaybookDto,
  PlaybookInput,
  Rigor,
  PlanDocumentRevisionDto,
  PlanRecordDto,
  PlanRecordList,
  PlanRecordPage,
  PlanRecordQuery,
  TaskPlanContextDto,
  PlanExportInput,
  PlanExportResult,
  PlanImportInput,
  PlanImportIssue,
  PlanImportPreview,
  PlanImportResult,
  AccountConfig,
  AccountModelDto,
  AccountCreatedDto,
  AccountDto,
  AccountId,
  AccountConnectDto,
  AccountConnectingDto,
  AccountIdentityDto,
  AccountPatch,
  AccountPauseDto,
  AccountSecretInput,
  AccountUsageDto,
  AutoCeilingTodayDto,
  BatchDto,
  BatchId,
  BatchStartInput,
  BenchmarkKeyInput,
  BenchmarkStatusDto,
  BoardColumnDelete,
  CatalogueStatusDto,
  BoardColumnDto,
  BoardColumnId,
  BoardColumnInput,
  BoardColumnPatch,
  AreaProposalResult,
  DaemonEvent,
  FolderInspectResult,
  ProjectBranchesDto,
  FoundHostDto,
  EvalManifest,
  EvalLiveRunId,
  EvalSweepDto,
  EvalSweepId,
  StartEvalSweepBody,
  EvalLiveBillingDto,
  EvalLivePreviewDto,
  EvalLiveRunDto,
  EvalCandidateDto,
  EvalSuiteKey,
  NewEvalBody,
  EvalSwitchBody,
  EvalSuggestRequest,
  EvalSuggestResult,
  EvalManifestResult,
  EvalMarkersDto,
  EvalModelsDto,
  TaskEvalCoverageDto,
  EvalsDto,
  EvalSuiteDetailDto,
  HazardAssessmentDto,
  HazardLookAgainResult,
  GoalAdoptInput,
  GoalPatch,
  GoalAdoptIssue,
  GoalAdoptPreview,
  GoalDigestDto,
  GoalDto,
  GoalId,
  GoalListDto,
  QaChecklistItemDto,
  QaChecklistItemId,
  MetricsDto,
  MetricsPeriod,
  InboxAnswer,
  Answerer,
  StakeholderReplyInput,
  AskSomeoneInput,
  ComposePreviewDto,
  InboxItemDto,
  InboxItemId,
  InboxCardContextDto,
  InboxPageDto,
  ActivityAttentionDto,
  ActivityPageDto,
  ActivityPageQuery,
  InboxPageQuery,
  InboxState,
  DecisionModelListDto,
  DecisionStatsListDto,
  RuleStatsListDto,
  RuleStatsQuery,
  JudgeCallsPageDto,
  JudgeCallsPageQuery,
  JudgeConfigPatch,
  JudgeReplayPreviewDto,
  JudgeReplayPreviewQuery,
  JudgeReplayRequest,
  JudgeReplaysDto,
  JudgeStatusDto,
  JudgeTestResultDto,
  KeepAwakeMode,
  ProjectWatchpointsDto,
  ProjectWatchpoints,
  WatchpointHitsDto,
  WatchpointCoverageDto,
  WatchpointCostDto,
  YourWatchpoints,
  BandTrialView,
  KeepAwakeStatus,
  ExportResultDto,
  MissingRepoDto,
  RestoreInput,
  RestoreResultDto,
  OffsiteBackupStatus,
  LanePermissionsDto,
  InboxDelegationDto,
  InboxDelegationInput,
  LiveSystemsDto,
  TrustGrantDto,
  TrustGrantId,
  TrustPrecedentDto,
  TrustPrecedentId,
  PrecedentAnswer,
  PrecedentPatch,
  ProjectPrecedentsDto,
  ProjectTrustDto,
  HookHash,
  TrustOverrides,
  TrustSettingsDto,
  TrustSwitches,
  ApproveYourMcpServer,
  McpSignInsDto,
  StartMcpSignIn,
  McpServerStatusDto,
  RepoMcpServersDto,
  SetRepoMcpVerdict,
  LiveSystemProposalsDto,
  ModelMeasuresDto,
  ModelRowDto,
  RolePicksDto,
  NetworkHostDto,
  DecisionId,
  GoalPassPagesDto,
  WorkbenchSetupDto,
  AreaOverlapsDto,
  PassId,
  PassOpenedDto,
  PassAbandonedDto,
  PassCloseAnswerDto,
  PassCloseContinueDto,
  PassClosePreviewDto,
  PassCopyLogDto,
  PassCloseRequest,
  PassJoinRequest,
  PassOpenRequest,
  PassPullRequestDto,
  PassPullRequestRequest,
  PassPullRequestPreviewDto,
  PassStartDto,
  PassTurnId,
  PassTurnWithFilesDto,
  TurnActivityDto,
  PassViewDto,
  TakeOutPreviewDto,
  TakeOutRequest,
  TakeOutResultDto,
  PersonaDto,
  PersonDto,
  PersonInput,
  PickerProposalDto,
  ProjectCommandsDto,
  ProjectDto,
  ProjectId,
  ProjectInput,
  ProjectPartsDto,
  RepoPathsDto,
  RepoPathsQuery,
  AppliesDto,
  AppliesQuery,
  TagRecords,
  TagRecordsDryRunDto,
  TagRecordsDto,
  TagSuggestionAsk,
  TagSuggestionsDto,
  ProjectPatch,
  ProjectViewDto,
  RoutingRuleDto,
  RoutingRulesInput,
  SelfUpdateStatusDto,
  OneWayPathsDto,
  SmallProposalLimitDto,
  NotesFolderDto,
  FrictionLogDto,
  ShapeAttachmentId,
  ShapeConvertInput,
  ShapeConvertResult,
  ShapeDismissInput,
  ShapeDto,
  ShapeFileDto,
  ShapeFindingId,
  ShapeJevSettingDto,
  ShapeMeasuresDto,
  ShapeAcceptId,
  ShapeUndoAcceptResult,
  ShapeStartCountsDto,
  ShapeId,
  OpenCheckDto,
  ShipTogetherDto,
  ShapeOfDto,
  ShapeProposalId,
  ShapeApprovalInput,
  ShapeRehearseInput,
  ShapeRehearseResult,
  ShapeViewDto,
  StartShapeInput,
  StartTaskInput,
  SystemCheckDto,
  AgentCopy,
  CodexFeaturesDto,
  TaskDto,
  ClosedTaskDto,
  ReleaseDependentsInput,
  ConversationFileId,
  TaskId,
  ReviewNoteId,
  PersonId,
  QuestionRouteDto,
  SendInput,
  GithubSigninDto,
  GithubStatusDto,
  SlackStatusDto,
  SlackMemberDto,
  SlackTokenInput,
  ProjectIntegrationsDto,
  ProjectIntegrationsInput,
  ProjectSlackSharingDto,
  ProjectSlackSharingInput,
  SlackChannelsDto,
  FigmaPressInput,
  FigmaSignInsDto,
  LinearSignInsDto,
  LinearImportRequest,
  LinearImportResult,
  LinearImportUndoResult,
  LinearIssuesDto,
  LinearReadCheckDto,
  LinearReadsDto,
  LinearReadsInput,
  ConnectableService,
  ConnectServiceDto,
  TaskLinearDto,
  LinearReporterSettings,
  LinearLinkResult,
  StakeholderSendDto,
  StakeholderTimersDto,
  TaskMessageDto,
  TaskAttachmentDto,
  TaskAttachmentId,
  TaskLinkDto,
  TaskLinkId,
  TaskPictureKind,
  TaskScreenId,
  TaskScreensDto,
  TaskPictureSummary,
  TaskDesignCheckDto,
  DesignCheckId,
  PicturesStatusDto,
  SignInCheckDto,
  BrowserSignInDto,
  PreviewSignInDto,
  TaskPreviewDto,
  TaskPreviewOpenDto,
  ProjectAppDto,
  AppOpenHow,
  NewTaskInput,
  OpenTaskMove,
  PlacementMoveRequest,
  RunNextResult,
  TaskMove,
  TaskPatch,
  WorkstreamChangesDto,
  ChangesScope,
  DiscussionDto,
  TaskSessionDto,
  SkippedActionDto,
  WorkstreamDto,
  WorkstreamId,
  WorkstreamSummaryDto,
  DecisionEdit,
  DecisionItem,
  DecisionWrite,
  DictationTidyDto,
  DictationTidyInput,
  KnowledgeDryRunDto,
  KnowledgeListDto,
  KnowledgeReachDto,
  KnowledgeListQuery,
  KnowledgeReason,
  PrincipleEdit,
  PrincipleId,
  PrincipleItem,
  PrincipleWrite,
  ProposalDto,
  ProposalId,
  ProposalListQuery,
  ProposalVerdictAccept,
  ProposalVerdictReject,
  ProvenanceDto,
  PassOpenInEditorRequest,
  PassTurnFileDiffDto,
  InterviewCreate,
  InterviewDto,
  InterviewId,
  InterviewReply,
  InterviewSave,
  InterviewsDto,
} from '@10db/contracts';

/**
 * Who made a start, when it was not the builder: the team module's `RunOrigin`, spelled out because
 * the window's types read this file and an import would draw the daemon's modules into them.
 */
interface StartedBy {
  readonly selfStarted?: boolean;
  readonly pulled?: boolean;
  /** The caller gets a refusal of the start in its own answer, so a refusal needs no Inbox card. */
  readonly refusalAnswered?: boolean;
  /** An agent asked for it, which may start only a task that is Ready, held, or failed and started over. */
  readonly byAgent?: boolean;
  /** The start may wait for unfinished dependencies instead of being refused (`StartOptions`). */
  readonly afterDependencies?: boolean;
}

/** What starting a task made: its workstream in local delivery, the batch it runs in for pull requests. */
export type TaskStarted =
  | { readonly kind: 'workstream'; readonly workstream: WorkstreamDto }
  | { readonly kind: 'batch'; readonly batch: BatchDto };

/** What adopting a goal brief came to: the goal written, a dry run's preview, or every reason it was refused. */
export type GoalAdoptResult =
  | { readonly kind: 'adopted'; readonly goal: GoalDto }
  | { readonly kind: 'previewed'; readonly preview: GoalAdoptPreview }
  | { readonly kind: 'refused'; readonly errors: GoalAdoptIssue[] };

/** What Convert came to: what it created, or every reason it was refused (nothing written). */
export type ShapeConvertOutcome =
  | { readonly kind: 'converted'; readonly result: ShapeConvertResult }
  | { readonly kind: 'refused'; readonly errors: string[] };

/** What importing a planning effort came to: written, a dry run's preview, or every reason it was refused. */
export type PlanImportOutcome =
  | { readonly kind: 'imported'; readonly result: PlanImportResult }
  | { readonly kind: 'previewed'; readonly preview: PlanImportPreview }
  | { readonly kind: 'refused'; readonly errors: PlanImportIssue[] };

/** A Plan's record: importing a bundle into it (the route and the builder's `import_plan`). */
export interface PlanRecordServices {
  /** Reads, checks and imports a bundle into one Plan, all or nothing; a dry run writes nothing. */
  importPlan(projectId: ProjectId, input: PlanImportInput): Promise<PlanImportOutcome>;
  /** Writes the record as Markdown into a folder outside every checkout; refusals are InvalidErrors. */
  exportPlan(shapeId: ShapeId, input: PlanExportInput): Promise<PlanExportResult>;
  /** The record's documents with every revision, and how many rows each list holds. */
  getPlanRecord(shapeId: ShapeId): PlanRecordDto;
  /** One revision of a document, byte for byte; NotFoundError when there is none. */
  getPlanRevision(
    shapeId: ShapeId,
    documentId: ShapeAttachmentId,
    number: number,
  ): PlanDocumentRevisionDto;
  /** One page of a list, filtered and sorted here. */
  getPlanRecordPage(shapeId: ShapeId, list: PlanRecordList, query: PlanRecordQuery): PlanRecordPage;
  /** A task's pin, the Plan block its lane last got, and its newest anchor checks. */
  getTaskPlanContext(taskId: TaskId): TaskPlanContextDto;
}

/** The setting that lets 10db install main's build by itself. */
export interface SelfUpdateServices {
  /** The one app-wide setting (off until the builder turns it on) and the commits involved. */
  selfUpdateStatus(): SelfUpdateStatusDto;
  /** Turns it on or off for the whole app; null goes back to the default. */
  setSelfUpdate(enabled: boolean | null): SelfUpdateStatusDto;
  /** How many minutes a staged update waits before the factory drains for it; null is the default. */
  setSelfUpdateWait(minutes: number | null): SelfUpdateStatusDto;
  /** Update or Install Now: the builder asks for the staged update, and the factory drains for it. */
  installNow(): SelfUpdateStatusDto;
}

/** Removing a task that hasn't run. */
export interface TaskRemovalServices {
  /**
   * Cancels a task with no workstream, or whose only run is held, and drops it from its project's
   * list; a held run is cancelled with it, and its batch ends and takes its worktree and branch
   * with it once nothing in the batch is left. Answering a task already removed is a no-op. Throws
   * TaskStartedError for a task that has run and TaskHasDependentsError while an open task waits
   * on it, unless `releaseDependents` is set: then those tasks stop waiting on it and the answer
   * names them.
   */
  removeTask(taskId: TaskId, input?: ReleaseDependentsInput): ClosedTaskDto;
  /**
   * Removes a task that holds saved work, in one write: the work is discarded and the task removed
   * as `removeTask` removes it, so any refusal (a pass holding it, a batch being cut) keeps the work.
   * The kept ref is deleted once the write commits.
   */
  removeTaskDiscardingSavedWork(
    taskId: TaskId,
    input?: ReleaseDependentsInput,
  ): Promise<ClosedTaskDto>;
  /**
   * Closes a task whose latest run failed, as a remove does: it leaves the project's list, its
   * workstreams stay, and its branch and worktree are untouched. Answering a task already closed is
   * a no-op. Throws ConflictError for a task whose run didn't fail and TaskHasDependentsError while
   * an open task waits on it, unless `releaseDependents` is set: then those tasks stop waiting on
   * it, with its own waits, and the answer names them. `answerer` is who asked, as `retryWorkstream` takes it.
   */
  closeTask(taskId: TaskId, input?: ReleaseDependentsInput, answerer?: Answerer): ClosedTaskDto;
  /**
   * Marks an open task Done by the merged pull request that did it, and stops its run. Throws
   * InvalidError for an address that is no pull request of the project's repository, ConflictError for
   * one that hasn't merged where the task lands or a task that isn't open, and UpstreamError when
   * GitHub can't be read.
   */
  markTaskDone(taskId: TaskId, prUrl: string): Promise<TaskDto>;
  /**
   * Opens a finished task again after its pull request closed without merging, so it is planned
   * work once more. Throws ConflictError for any other task.
   */
  reopenTask(taskId: TaskId): TaskDto;
}

/** Reading one task, for the builder's tools that check its state before acting on it. */
export interface TaskLookupServices {
  /** Throws NotFoundError for an unknown task. */
  getTask(taskId: TaskId): TaskDto;
}

/** An agent that calls the API. */
export interface AgentCaller {
  /** The tool it says it runs in; null when it doesn't say. */
  readonly client: AgentClient | null;
}

/** A change an agent is about to make over the API. */
export interface AgentCall extends AgentCaller {
  /** The action's name, and what the agent did by it, as the table has them. */
  readonly action: string;
  readonly did: string;
  /** What the path holds, by the name of each parameter. */
  readonly params: Readonly<Record<string, string>>;
}

/** A builder's message to a conversation, as its routes read it. */
export interface BuilderMessage {
  readonly text: string;
  readonly mentions: readonly string[];
  readonly fileIds: readonly ConversationFileId[];
  readonly pictures: readonly { readonly name: string; readonly bytes: Uint8Array }[];
  /** A chat's choice when Your folder is held; absent takes it when free, and reads only otherwise. */
  readonly folder?: FolderWhileHeld;
}

/** The interview routes' side of the services. */
export interface InterviewServices {
  listInterviews(projectId: ProjectId): InterviewsDto;
  /** Starts reading the project for subjects and returns at once; one read runs at a time. */
  findInterviews(projectId: ProjectId): InterviewsDto;
  /** An agent's is marked as its own, and only one of a project's interviews may be waiting when it asks. */
  createInterview(projectId: ProjectId, body: InterviewCreate, by: Answerer): InterviewDto;
  /** Starts writing its questions and returns at once. */
  startInterview(id: InterviewId): InterviewDto;
  answerInterview(id: InterviewId, body: InterviewReply): InterviewDto;
  /** Turns the answers into drafts to check: at once for picked options, by a model for the builder's own words. */
  finishInterview(id: InterviewId): InterviewDto;
  /** Saves the drafts the builder kept, all or none, and ends the interview. */
  saveInterview(id: InterviewId, body: InterviewSave): InterviewDto;
  dismissInterview(id: InterviewId): InterviewDto;
}

/** What the HTTP layer needs from the daemon. Implemented in the daemon module. */
export interface ApiServices extends PlanRecordServices, InterviewServices {
  /** The judge's status, the account it runs on, and its call log. */
  judgeStatus(): Promise<JudgeStatusDto>;
  patchJudge(patch: JudgeConfigPatch): Promise<JudgeStatusDto>;
  /** One tiny decision call with that OpenRouter account's own key. */
  testAccount(id: AccountId): Promise<JudgeTestResultDto>;
  /** One page of the call log, newest first, filtered; `total` counts every call the filters match. */
  pageJudgeCalls(query: JudgeCallsPageQuery): JudgeCallsPageDto;
  /** What each decision's calls of the last 30 days came to. */
  judgeDecisionStats(): DecisionStatsListDto;
  /** OpenRouter's decision models; ConflictError with the judge off, UpstreamError when OpenRouter can't be read. */
  listDecisionModels(): Promise<DecisionModelListDto>;
  /** What a replay of one decision's logged calls would send, and to whom. */
  previewJudgeReplay(query: JudgeReplayPreviewQuery): Promise<JudgeReplayPreviewDto>;
  /** Starts a replay behind the call; ConflictError while one runs or when none can. */
  startJudgeReplay(request: JudgeReplayRequest): Promise<JudgeReplaysDto>;
  listJudgeReplays(): JudgeReplaysDto;
  listProjects(): ProjectViewDto[];
  /** Projects the builder archived, for Restore. */
  listArchivedProjects(): ProjectDto[];
  /** Hides the project and stops its activity; ConflictError while work runs in it. Nothing is deleted. */
  archiveProject(projectId: ProjectId): void;
  restoreProject(projectId: ProjectId): void;
  /** Keeps the bytes as the project's icon; InvalidError saying what is allowed when they are no PNG, JPEG or WebP within the cap. */
  setProjectIcon(projectId: ProjectId, bytes: Uint8Array): ProjectDto;
  /** Puts the project's initials back in place of its icon. */
  removeProjectIcon(projectId: ProjectId): ProjectDto;
  /**
   * Move Open Tasks: moves every open task that may move to the project's saved Where Tasks Work and
   * answers what moved and what stayed, with a reason for each. `dryRun` answers the same, says so and writes
   * nothing.
   */
  moveProjectTasks(projectId: ProjectId, input: PlacementMoveRequest): OpenTaskMove;
  /** The project's icon; NotFoundError when it has none. */
  projectIcon(projectId: ProjectId): {
    readonly bytes: Uint8Array<ArrayBuffer>;
    readonly mediaType: TaskPictureKind;
  };
  /** Registers the project and allows the registries its package files name. */
  createProject(input: ProjectInput, by: Answerer): Promise<ProjectDto>;
  /** Every task of the project, whole; the project's list route sends each as the row `toTaskRow` makes. */
  listTasks(projectId: ProjectId): TaskDto[];
  /**
   * The tasks the project's list route sends: every open task and the newest finished ones, plus what
   * `reach` names (a goal's tasks, tasks by ID, or all of history).
   */
  listTaskWindow(projectId: ProjectId, reach: ListReach): TaskDto[];
  /** One task, whole: its description, criteria and the reasons for its rigor. NotFoundError for an unknown task. */
  getTask(taskId: TaskId): TaskDto;
  /**
   * Throws InvalidError when the task's landing names a branch origin does not have, so the
   * answer may come after asking origin. A rigor or a kind in `input` is pinned as set by whoever `by` says asked.
   * Each method that takes `by` throws ForbiddenError when it is an agent's and sets what stays the builder's
   * (`api/actions/yours.ts`).
   */
  createTask(projectId: ProjectId, input: NewTaskInput, by: Answerer): TaskDto | Promise<TaskDto>;
  /**
   * Resolves when the sizing in flight for these tasks has ended, or after a short wait, whichever is
   * first; never rejects. A start from the Board, the API or a chat awaits it before it reads
   * anything, so the rules and the judge have sized the task it starts.
   */
  settleSizing(taskIds: readonly TaskId[]): Promise<void>;
  /**
   * Starts a task; a held one is queued again as the run it was, in any delivery mode. A task whose
   * latest run failed in an open or failed batch runs again in that batch, keeping its commits; with
   * `fresh` it starts over from the base branch instead, and the batch that held only its failed
   * attempt is abandoned. `selfStarted` marks a start 10db made by itself, so the new run counts
   * toward the project's daily ceiling, and `pulled` one Auto-start's lane pull made; a held or
   * retried run keeps its own marks.
   */
  startTask(taskId: TaskId, input?: StartTaskInput, opts?: StartedBy): TaskStarted;
  /**
   * Puts the started task's queued workstream first in line for the next free lane. Throws
   * ConflictError for a task whose latest workstream isn't waiting for one.
   */
  runNext(taskId: TaskId): RunNextResult;
  /**
   * Sets aside a started task that has not run: its queued run becomes held, so it takes no lane
   * and keeps its batch and worktree. A task that has begun running is refused (409). `byAgent` is
   * whether an agent asked, which the held task's Blocked line says.
   */
  holdTask(taskId: TaskId, byAgent: boolean): WorkstreamDto;
  /**
   * Starts the tasks and answers every batch the start made or joined: one in shared mode (new, or
   * the project's open or failed batch), one per dependency group in worktree mode. `opts` marks a
   * start 10db made by itself, as `startTask`'s does.
   */
  startBatch(projectId: ProjectId, input: BatchStartInput, opts?: StartedBy): BatchDto[];
  /**
   * The batches the project's list route sends, newest first: the unfinished ones and those the window's
   * tasks (`listTaskWindow`, same `reach`) ran in. A finished task's pull request can sit in an old
   * batch, which `reach` brings with its task.
   */
  listBatchWindow(projectId: ProjectId, reach: ListReach): BatchDto[];
  /**
   * Opens a Workbench pass on the project's folder and writes each page's first message: the one
   * given, else the task's description when it has one, under the mark when an agent opens it. Refused
   * (409) for whatever the open itself refuses. A pass runs on the project's own account, Claude or Codex.
   */
  openPass(projectId: ProjectId, input: PassOpenRequest, by: Answerer): Promise<PassOpenedDto>;
  /**
   * Takes a page out of its pass (spec §5.4): its agent stopped, its work kept with the task, its files
   * put back as they were without it, and the task back on the Board, its shared changes chosen Drop
   * put back too. Refused (409) while the pass is not open or does not hold the task, and for a Drop
   * of a change that is not the page's to drop or that the preview would not offer; answers
   * `tookOut: false` when the page's files kept changing.
   */
  takeOutPage(passId: PassId, taskId: TaskId, input: TakeOutRequest): Promise<TakeOutResultDto>;
  /**
   * What taking the page out would ask (spec §7.2): each of its shared changes that has not landed,
   * with why Drop is not offered for it, if it is not, and the pages that changed its files later.
   */
  takeOutPreview(passId: PassId, taskId: TaskId): Promise<TakeOutPreviewDto>;
  /**
   * Abandons the pass (spec §5.4, D23): every unsigned page taken out and put back, the pass and its
   * batch `ABANDONED`, and the folder returned when nothing landed. A closing pass is taken over,
   * its close stopped, until its close has moved the return branch. Refused (409) once the pass is
   * none of open, closing below that step, or already abandoning.
   */
  abandonPass(passId: PassId): Promise<PassAbandonedDto>;
  /**
   * Opens the pass's copy, or one file of it at a line, in the builder's editor; refused (409) while no copy
   * stands, 400 for a file outside the copy, 502 when the app fails.
   */
  openPassInEditor(
    passId: PassId,
    signal: AbortSignal,
    target?: PassOpenInEditorRequest,
  ): Promise<void>;
  /**
   * Try Again: makes the pass's copy again from the step that failed, answers the memory ask it shows, or checks
   * a ready copy's app again; refused (409) while a check runs or when the copy waits for nothing.
   */
  retryPassCopy(passId: PassId, answer?: AppAnswer): void;
  /** Every live pass as the Workbench reads it: open, closing, abandoning, or closed and not settled. */
  livePasses(): PassViewDto[];
  /** What Start Pass shows before a pass opens on the project; reads the folder with git. */
  passStart(projectId: ProjectId): Promise<PassStartDto>;
  /**
   * Add Page: a task for each page named and the open tasks named join the open pass, each sent the
   * first message only when there is one, under the mark when it is an agent's. Refused (409) while the pass is not open or full,
   * or for a task that can't join; (400) for a page it can't take.
   */
  addPassPages(passId: PassId, input: PassJoinRequest, by: Answerer): Promise<PassViewDto>;
  /** Discard Saved Work: forgets the task's saved Workbench work and deletes its kept ref; 409 in a pass. */
  discardKeptWork(taskId: TaskId): Promise<void>;
  /** The checks the task's merged change left open; empty until it is out. */
  openChecks(taskId: TaskId): OpenCheckDto[];
  /** The task the judge put in this one's pull request; null when it did not or one of them left. */
  shipTogether(taskId: TaskId): ShipTogetherDto | null;
  /**
   * Split: the task leaves the pull request the judge grouped it into and starts again in its own; 409
   * once its run committed or the batch is shipping.
   */
  splitPullRequest(taskId: TaskId): Promise<BatchDto[]>;
  /**
   * The Workbench setup: the project's areas rebuilt from its repository with a page per route, and
   * the settings it suggests and the branch's unpushed commits. Reads only; 404 for a project there is none of.
   */
  workbenchSetup(projectId: ProjectId, signal?: AbortSignal): Promise<WorkbenchSetupDto>;
  /** Which earlier area owns files each area also matches, read from the repository's tracked files. */
  areaOverlaps(projectId: ProjectId): Promise<AreaOverlapsDto>;
  /** The page areas the goal's tasks committed in, read from git, for Work on This. */
  goalPassPages(goalId: GoalId): Promise<GoalPassPagesDto>;
  /** The task's turns, each with the files it changed against the turn before; reads git. */
  taskTurns(taskId: TaskId): Promise<PassTurnWithFilesDto[]>;
  /** What one turn changed in one file; 400 for a path outside the project, 404 for another page's turn. */
  turnFileDiff(taskId: TaskId, turnId: PassTurnId, path: string): Promise<PassTurnFileDiffDto>;
  /** A turn's log, oldest first (Show Log). */
  turnActivity(turnId: PassTurnId): TurnActivityDto[];
  /**
   * The last lines its app command has printed, masked, while the pass's copy is starting or being set up;
   * empty at any other time.
   */
  passCopyLog(passId: PassId): Promise<PassCopyLogDto>;
  /** Notes the builder opened the Ready page of this turn, the first time only; 409 for another task's turn. */
  openedTurn(taskId: TaskId, turnId: PassTurnId): void;
  /**
   * Signs off a Ready page (spec §9.2) in the background: its session ends, then the shared changes
   * it needs and its own files land, one commit each. Answers whether it lands now or waits for
   * another page's turn that holds a shared change it needs. Refused (409) while the pass is not
   * open or the page is not Ready.
   */
  signOffPage(passId: PassId, taskId: TaskId): void;
  /** Cancels the page's sign-off that waits for another page's turn. Refused (409) when none waits. */
  cancelSignOff(passId: PassId, taskId: TaskId): void;
  /**
   * What Close Pass shows (spec §5.4, D25): the unfinished pages, the files no page owns, commits
   * 10db did not make, the summary, where the gate runs, and the lists' token. It stops nothing.
   */
  passClosePreview(passId: PassId): Promise<PassClosePreviewDto>;
  /**
   * Close Pass, confirmed: stops every agent of the pass, and closes in the background only when the
   * lists are still the ones the token names; otherwise answers them again with what changed.
   * Refused (409) while the pass is not open or Your folder is off its branch, and for choices the
   * lists do not allow. Throws ForbiddenError for an agent's that signs a page off, or that lands the
   * pass where the project holds its work for the builder to merge.
   */
  closePass(passId: PassId, input: PassCloseRequest, by: Answerer): Promise<PassCloseAnswerDto>;
  /**
   * Continue Close: the close of a closing pass whose job stopped goes on from its recorded step.
   * Refused (409) for a pass that is not closing, and to an agent where `closePass` is.
   */
  continueClose(passId: PassId, by: Answerer): Promise<PassCloseContinueDto>;
  /** Whether Open Pull Request is offered for the pass (spec §8.3), why not, and what it would do. */
  passPullRequest(passId: PassId): Promise<PassPullRequestPreviewDto>;
  /**
   * Pushes the pass's branch and opens its draft pull request in the background, then gates and
   * reviews what it pushed. Refused (409) when it is not offered: nothing signed off, no origin or gh,
   * or the pass not open.
   */
  openPassPullRequest(passId: PassId, input: PassPullRequestRequest): Promise<PassPullRequestDto>;
  /**
   * Send to Agent (D19): sends the text a notice offers as the builder's message to the task: a notice
   * on its thread, or one in the header of the pass holding it, by id. Refused (409) for a notice that
   * offers nothing to send, and as a message to the task is. A go-ahead for a call auto mode stopped is the
   * builder's approval, so an agent is refused it (403).
   */
  sendToAgent(taskId: TaskId, noticeId: string, by: Answerer): Promise<TaskMessageDto>;
  /**
   * The project's goals, each with its digest and count of new items since the builder last opened
   * it. Leaves every view mark as it was.
   */
  listGoals(projectId: ProjectId): GoalListDto;
  /**
   * A goal's QA checklist, or with no goal the project's steps in no goal: open steps first, then done
   * ones. Throws NotFoundError for an unknown project or goal.
   */
  listQaChecklist(projectId: ProjectId, goalId: GoalId | null): QaChecklistItemDto[];
  /** Ticks a QA checklist step, or opens it again. Throws NotFoundError for an unknown step. */
  setQaChecklistItemDone(id: QaChecklistItemId, done: boolean): QaChecklistItemDto;
  /**
   * The project's figures for the last `days` days beside the period before it, and what is behind each.
   * Throws NotFoundError for an unknown project.
   */
  metrics(projectId: ProjectId, days: MetricsPeriod): MetricsDto;
  /**
   * The goal's digest for the builder opening it: Δ rows run from the previous view, and the view
   * advances to now. Throws NotFoundError for an unknown goal.
   */
  openGoalDigest(goalId: GoalId): GoalDigestDto;
  /** The project's Shape conversations, the one touched last first. Throws NotFoundError for an unknown project. */
  listShapes(projectId: ProjectId): ShapeDto[];
  /** Everything the Shape screen renders for the conversation. Throws NotFoundError for an unknown one. */
  getShapeView(id: ShapeId): ShapeViewDto;
  /**
   * Converts the selected proposals into goals, tasks and decisions and starts nothing. A refusal
   * lists every error and writes nothing; a turn that runs goes on.
   */
  convertShape(id: ShapeId, input: ShapeConvertInput): Promise<ShapeConvertOutcome>;
  /**
   * Remove Draft Goal: removes a goal a conversation made while none of its tasks has started, and
   * makes its proposal pending again. Throws InvalidError for any other goal.
   */
  removeDraftGoal(goalId: GoalId): void;
  /** The conversation that made a goal or a task, for its drawer's Open conversation; none for work filed by hand. */
  getGoalShape(goalId: GoalId): ShapeOfDto;
  getTaskShape(taskId: TaskId): ShapeOfDto;
  /**
   * Undo Accept: takes back the plan's latest Accept. InvalidError (400) for one undone or not the latest;
   * ConflictError (409), in words, for a task that has a run or a dependent.
   */
  undoShapeAccept(shapeId: ShapeId, acceptId: ShapeAcceptId): ShapeUndoAcceptResult;
  /**
   * Split Back: takes a task Convert made from several apart again. InvalidError (400) for any other
   * task; ConflictError (409) once it has started.
   */
  splitShapeTask(shapeId: ShapeId, taskId: TaskId): void;
  /** What Accept and Start would do with these pending proposals, for the confirm; writes nothing. */
  shapeStartCounts(shapeId: ShapeId, proposalIds: readonly ShapeProposalId[]): ShapeStartCountsDto;
  /** Withdraw Decision: a decision the conversation wrote; throws ConflictError unless it is the head of its chain. */
  withdrawShapeDecision(shapeId: ShapeId, decisionId: DecisionId, reason: string): void;
  /** Withdraw Principle: a principle the conversation wrote; throws ConflictError once a later principle replaced it. */
  withdrawShapePrinciple(shapeId: ShapeId, principleId: PrincipleId, reason: string): void;
  /**
   * The builder's actions on a proposal row: edit sets fields and pins them, unpin lets a field (or the
   * whole row) go, restore brings a row back from Earlier pinned, drop tombstones its key. Throws
   * NotFoundError for a row of another conversation, ConflictError for a converted or dropped one and
   * InvalidError for an edit that does not fit.
   */
  editShapeProposal(
    shapeId: ShapeId,
    id: ShapeProposalId,
    fields: Readonly<Record<string, unknown>>,
  ): void;
  unpinShapeProposal(shapeId: ShapeId, id: ShapeProposalId, field?: string): void;
  restoreShapeProposal(shapeId: ShapeId, id: ShapeProposalId): void;
  dropShapeProposal(shapeId: ShapeId, id: ShapeProposalId): void;
  /** The builder's Planning switch for a chat: off stops the agent's drafting tools. */
  setPlanning(chatId: ChatId, on: boolean): void;
  /**
   * Keeps a file dropped into a chat, with no plan made; throws InvalidError naming the file and the
   * reason when it is refused.
   */
  addChatFile(
    chatId: ChatId,
    file: { readonly name: string; readonly bytes: Uint8Array },
  ): Promise<ShapeFileDto>;
  /** The files dropped into a chat, oldest first: those it was given and those copied from its parent. */
  chatFiles(chatId: ChatId): ShapeFileDto[];
  /** Removes a chat's dropped file; throws ConflictError when a message carries it. */
  removeChatFile(chatId: ChatId, fileId: ConversationFileId): void;
  /**
   * Keeps the builder's message, or an agent's under its mark, and its pasted pictures. Throws NotFoundError for an unknown task and
   * InvalidError, naming what is refused, for an empty message or a file that is no PNG, JPEG or
   * WebP by its bytes. A message to a page of a Workbench pass goes to its agent; `redo` stops the
   * page's running turn first. Refused (409) while the pass is not open or the page is being taken out.
   */
  postTaskMessage(
    taskId: TaskId,
    input: {
      readonly text: string;
      readonly pictures: readonly { readonly name: string; readonly bytes: Uint8Array }[];
      /** The files its `@` mentions name, kept on the message. */
      readonly mentions?: readonly string[];
    },
    by: Answerer,
    opts?: { readonly redo?: boolean; readonly reviewNoteIds?: readonly ReviewNoteId[] },
  ): Promise<TaskMessageDto>;
  /**
   * Attaches a file to a task, streamed from `body`, and answers its row: the one the task already holds
   * for the same bytes, or a new one. Throws NotFoundError for an unknown task and InvalidError, naming the
   * file and why, for one refused (a kind 10db can't check, a secret, over 100 MB); a refusal keeps nothing.
   */
  addTaskAttachment(
    taskId: TaskId,
    name: string,
    body: ReadableStream<Uint8Array>,
  ): Promise<TaskAttachmentDto>;
  /** A task's attached files, oldest first. */
  listTaskAttachments(taskId: TaskId): TaskAttachmentDto[];
  /**
   * Takes a file off a task, so later sessions no longer get it; a copy already placed in a lane stays.
   * NotFoundError when the task holds no such file.
   */
  removeTaskAttachment(taskId: TaskId, attachmentId: TaskAttachmentId): void;
  /**
   * A small PNG of an attached picture or of a PDF's first page. NotFoundError for a file of another kind
   * or one no thumbnail could be made of.
   */
  taskAttachmentThumbnail(
    taskId: TaskId,
    attachmentId: TaskAttachmentId,
  ): Promise<Uint8Array<ArrayBuffer>>;
  /** Opens an attached file on the Mac, in the app macOS picks for it. */
  openTaskAttachment(taskId: TaskId, attachmentId: TaskAttachmentId): Promise<void>;
  /** A task's linked files and folders, oldest first, each with what is at its path now. */
  listTaskLinks(taskId: TaskId): TaskLinkDto[];
  /**
   * Links a file or folder in the builder's home to a task, read in place and never copied. InvalidError,
   * saying why, for a path that can't be linked (outside the home, under Downloads, Desktop or Documents,
   * gone, or one no session may read).
   */
  addTaskLink(taskId: TaskId, path: string, by: Answerer): TaskLinkDto;
  /** Takes a link off a task. NotFoundError when the task holds no such link. */
  removeTaskLink(taskId: TaskId, linkId: TaskLinkId): void;
  /**
   * Stops the running turn of a page of an open Workbench pass, keeping its work and raising nothing;
   * a page with no running turn is left as it is. Refused (409) for a task no open pass holds.
   */
  stopPage(taskId: TaskId): Promise<void>;
  /** A task's Linear issue (its own, or its source's for a follow-up) and its own updates, newest first. */
  taskLinearPosts(taskId: TaskId): TaskLinearDto;
  /** A task's pictures of the builder's app (Workbench spec §10), oldest first. */
  taskScreens(taskId: TaskId): TaskScreensDto;
  /**
   * What a task's pictures and stored verdict come to, and its after's outlook now, as counts and categories
   * only; the 10db-task skill's `pictures`. Reads and nothing else; NotFoundError for an unknown task.
   */
  taskPictureSummary(taskId: TaskId): TaskPictureSummary;
  /** A picture's PNG; throws NotFoundError for a pruned or missing one. */
  screenPicture(screenId: TaskScreenId): Uint8Array<ArrayBuffer>;
  /** A task's newest design check, for its drawer. */
  taskDesignCheck(taskId: TaskId): TaskDesignCheckDto;
  /** A design check's mock-up picture, or one of its page shots by position; NotFoundError when none. */
  designCheckPicture(checkId: DesignCheckId, part: 'mockup' | number): Uint8Array<ArrayBuffer>;
  /** Settings › App Preview: the browser for pictures and the project's last sign-in. */
  picturesStatus(projectId: ProjectId): PicturesStatusDto;
  /** Settings › App Preview's Check Sign-in: runs the dev login and loads the app's first routed page. */
  checkSignIn(projectId: ProjectId): Promise<SignInCheckDto>;
  /** Settings › App Preview: each app command's last run, and the test under way. */
  projectCommands(projectId: ProjectId): Promise<ProjectCommandsDto>;
  /** The picture of the signed-in page the last sign-in took; NotFoundError when there is none. */
  projectCommandsShot(projectId: ProjectId): Uint8Array<ArrayBuffer>;
  /** The project's onboarding run; null when it has none. */
  onboardingRun(projectId: ProjectId): OnboardingRunDto | null;
  /** Work It Out: starts the run, or joins the one in flight. */
  startOnboarding(projectId: ProjectId, body: OnboardingStartBody): OnboardingRunDto;
  /** Keep Going in the Background. */
  backgroundOnboarding(projectId: ProjectId): void;
  /** Try Again: the next attempt of a run that failed; a run in flight is a conflict. */
  retryOnboarding(projectId: ProjectId): OnboardingRunDto;
  /** Open as a Task: a Board task of the failed run, with its brief and log in its description. */
  openOnboardingAsTask(projectId: ProjectId): TaskId;
  /** Commit 10db.json: a pull request, or a landing in the folder. A refusal is a conflict with its sentence. */
  commitOnboarding(
    projectId: ProjectId,
    signal: AbortSignal,
    body: OnboardingCommitBody,
  ): Promise<OnboardingRunDto>;
  /**
   * Allow and Set Up Again: stores the hosts a failed setup was refused as the builder's project rules and
   * starts the next attempt; a run in flight is a conflict.
   */
  allowOnboardingHosts(projectId: ProjectId, body: OnboardingAllowHostsBody): OnboardingRunDto;
  /** Keep on an unchanged run: the hosts the judge cleared become the project's rules. */
  keepOnboardingHosts(projectId: ProjectId): OnboardingRunDto;
  /** Not Now on the proof: closes the project's Inbox item; the start page keeps offering the review. */
  notNowOnboarding(projectId: ProjectId): void;
  /** Stop: ends the run in flight, its copy torn down. */
  stopOnboarding(projectId: ProjectId): Promise<OnboardingRunDto | null>;
  /** Stops another copy's app so a proof waiting for room goes on. */
  speedUpOnboarding(projectId: ProjectId, stops: AppTarget): Promise<void>;
  /** Starts the app of a proof that waits for room without it. */
  startOnboardingAnyway(projectId: ProjectId): void;
  /** The proof's picture; NotFoundError when there is none. */
  onboardingPicture(projectId: ProjectId): Uint8Array<ArrayBuffer>;
  /** The draft as a file, and its change to the base's; NotFoundError when there is no draft. */
  onboardingFile(projectId: ProjectId): Promise<OnboardingFileDto>;
  /** The masked last lines of the log of what runs now. */
  onboardingLog(projectId: ProjectId): OnboardingLogDto;
  /** Every live project's app status: whether a run is going, its state and the health line's. */
  appStatuses(): ProjectAppStatusDto[];
  /** Test in a Copy: starts the run and returns at once. */
  testProjectCommands(projectId: ProjectId, answer?: AppAnswer): void;
  /** Pick on Page spec §2: the project signed in for its Preview window; never a credential. */
  previewSignIn(projectId: ProjectId): Promise<PreviewSignInDto>;
  /** Open in Browser's one-use sign-in link for a page; holds a token, never logged. */
  browserSignIn(projectId: ProjectId, route: string): Promise<BrowserSignInDto>;
  /** Whether the task's own copy app runs, for Open Preview on its card and drawer; starts nothing. */
  taskPreview(taskId: TaskId): Promise<TaskPreviewDto>;
  /** Open Preview: the address that opens the task's own copy app, started first when it was not running. */
  openTaskPreview(
    taskId: TaskId,
    answer?: AppAnswer,
    how?: AppOpenHow,
  ): Promise<TaskPreviewOpenDto>;
  /**
   * Stops the task's app, or the start of it the builder no longer waits for; refused (409) in words while a run
   * or a review link uses it.
   */
  stopTaskPreview(taskId: TaskId): Promise<void>;
  /** Opens the task's own copy in the builder's editor; refused (409) while none stands, 502 when the app fails. */
  openTaskInEditor(taskId: TaskId, signal: AbortSignal): Promise<void>;
  /** The running copy apps, what they use and the budget they share. */
  appRuntimeResources(): AppResourcesDto;
  /** Stops a running app the builder chose; a refusal (a pass's app, one in use) is a `ConflictError` in words. */
  stopApp(target: AppTarget): Promise<AppResourcesDto>;
  /** Where the project's scratch app (Open the App) stands. */
  projectApp(projectId: ProjectId): ProjectAppDto;
  openProjectApp(
    projectId: ProjectId,
    answer?: AppAnswer,
    how?: AppOpenHow,
  ): Promise<TaskPreviewOpenDto>;
  /** The copies whose apps a Preview window shows now. */
  appRuntimeSeen(copyIds: readonly CopyId[]): void;
  /** Restart Preview: runs the project's preview command again, its restarts forgotten. */
  restartPreview(projectId: ProjectId): Promise<void>;
  /** `start_shape`: a conversation from a terminal session, listed at once; starts no turn. */
  startShape(input: StartShapeInput): ShapeDto;
  /** Settings › Decisions: the Sizing hit rate and each Shape decision's shadow agreement. */
  shapeMeasures(): ShapeMeasuresDto;
  /** A project's "Send brainstorm messages to fast models"; throws NotFoundError for an unknown project. */
  getShapeJev(projectId: ProjectId): ShapeJevSettingDto;
  setShapeJev(projectId: ProjectId, input: ShapeJevSettingDto): ShapeJevSettingDto;
  /** Settings › General: the paths a task in needs a spec (Shape §7); the 10db defaults until the builder sets them. */
  getOneWayPaths(projectId: ProjectId): OneWayPathsDto;
  setOneWayPaths(projectId: ProjectId, input: OneWayPathsDto): OneWayPathsDto;
  /**
   * Settings › General: how large a lane's proposal can be, in characters, for 10db to file it to the
   * Icebox without an Inbox card. Zero sends every proposal but a prerequisite to the Inbox.
   */
  getSmallProposalLimit(projectId: ProjectId): SmallProposalLimitDto;
  setSmallProposalLimit(projectId: ProjectId, input: SmallProposalLimitDto): SmallProposalLimitDto;
  /**
   * Settings › General: the folder a session without Full access may write its plans and notes in. A folder
   * that can't be one (`checkNotesFolder`) is refused with the reason.
   */
  getNotesFolder(projectId: ProjectId): NotesFolderDto;
  setNotesFolder(projectId: ProjectId, input: NotesFolderDto): NotesFolderDto;
  /** Settings › Planning: whether 10db logs the project's friction and reviews it each night. */
  getFrictionLog(projectId: ProjectId): FrictionLogDto;
  setFrictionLog(projectId: ProjectId, input: FrictionLogDto): FrictionLogDto;
  /** Rehearse, and opening the Convert modal with an unrehearsed task (spec §7). */
  rehearseShape(shapeId: ShapeId, input: ShapeRehearseInput, by: Answerer): ShapeRehearseResult;
  /** The picture of a mock-up image of the plan. */
  shapeMockupImage(
    shapeId: ShapeId,
    attachmentId: ShapeAttachmentId,
  ): { readonly bytes: Uint8Array<ArrayBuffer>; readonly mediaType: string };
  /** Approves a mock-up of the plan as the design target, or takes the approval back. */
  approveShapeAttachment(
    shapeId: ShapeId,
    attachmentId: ShapeAttachmentId,
    input: ShapeApprovalInput,
  ): void;
  /** Open in Figma or Bring Back from Figma on a mock-up: queues the ask for the plan's session. */
  figmaShapeAttachment(
    shapeId: ShapeId,
    attachmentId: ShapeAttachmentId,
    input: FigmaPressInput,
    by: Answerer,
  ): { status: 'started' | 'running' };
  /** Opens a mock-up's Figma frame in the builder's browser. */
  openFigmaFrame(shapeId: ShapeId, attachmentId: ShapeAttachmentId): Promise<void>;
  /** Plan review on the given rows (or all); `tasks` counts the goals and loose tasks it reads. */
  reviewShape(shapeId: ShapeId, input: ShapeRehearseInput, by: Answerer): ShapeRehearseResult;
  /** Design review on the given rows (or all): answers once the pictures are taken and the turn is queued. */
  designReviewShape(
    shapeId: ShapeId,
    input: ShapeRehearseInput,
    by: Answerer,
  ): Promise<ShapeRehearseResult>;
  /** The builder dismisses a finding or a rehearsal question. */
  dismissShapeFinding(shapeId: ShapeId, findingId: ShapeFindingId, input: ShapeDismissInput): void;
  /**
   * Ship anyway (from OPEN) or Retry (from FAILED). Throws ForbiddenError for an agent's in a local project that
   * holds its work for the builder; a held pull request is shipped and left for the builder to merge.
   */
  shipBatch(id: BatchId, by: Answerer): BatchDto;
  /** `answerer` is who asked, as `retryWorkstream` takes it. */
  abandonBatch(id: BatchId, answerer?: Answerer): BatchDto;
  /**
   * Reads a goal brief from a path or its text, checks it and, unless `dryRun`, writes the goal in
   * `draft` with its tasks in one transaction. A refusal lists every error and writes nothing.
   * Throws NotFoundError for an unknown project.
   */
  adoptGoal(projectId: ProjectId, input: GoalAdoptInput): Promise<GoalAdoptResult>;
  /** Throws NotFoundError for an unknown goal. */
  getGoal(id: GoalId): GoalDto;
  /** Edit Goal: changes the goal's words and its unproven criteria; NotFoundError or InvalidError (400) says why not. */
  updateGoal(id: GoalId, patch: GoalPatch): GoalDto;
  /**
   * The active runs, or the run list: every run not finished, the latest run of each task the task window
   * lists (`listTaskWindow`) and every run of the tasks `reach` names or of its goal, or all of history. No
   * run's steps: a view that needs them reads `readWorkstream`. With `batchId`, that batch's runs instead,
   * however old: the reach and the window don't apply.
   */
  listWorkstreams(filter: {
    readonly active: boolean;
    readonly reach: ListReach;
    readonly batchId?: BatchId;
  }): WorkstreamSummaryDto[];
  /** One run with its steps. Throws NotFoundError for an unknown run. */
  readWorkstream(id: WorkstreamId): WorkstreamDto;
  cancelWorkstream(id: WorkstreamId): Promise<WorkstreamDto>;
  /** `answerer` is who asked: a retry by anyone but the builder of a failure still waiting for 10db is told in Activity. */
  retryWorkstream(id: WorkstreamId, note?: string, answerer?: Answerer): WorkstreamDto;
  /** The diff, commits and file counts of the workstream's work in its checkout, for the builder's check. */
  workstreamChanges(id: WorkstreamId, scope?: ChangesScope): Promise<WorkstreamChangesDto>;
  /** What a task's tab reads of it: where it works and what it came from. */
  taskSession(taskId: TaskId): TaskSessionDto;
  /** What the run skipped and the questions it was answered at once, oldest first. */
  listWorkstreamSkips(id: WorkstreamId): SkippedActionDto[];
  /**
   * Run These Now from the task's drawer: the follow-up task that runs what the run skipped, approved. With
   * `makeRoutine` (Run and Make Routine) each call's kind also becomes a standing approval; a ConflictError when a
   * skip is not 10db's judge's doubt with no limit named.
   */
  runSkippedCalls(id: WorkstreamId, makeRoutine?: boolean): TaskDto;
  /** Every card in these states (all of them for null), most urgent and then oldest first. */
  listInbox(filter: { readonly states: readonly InboxState[] | null }): InboxItemDto[];
  /** One page of open, waiting or resolved cards, filtered and sorted; `total` counts every match. */
  pageInbox(query: InboxPageQuery): InboxPageDto;
  /** One page of notices, newest first, repeats grouped; `next` is null on the last page. */
  pageActivity(query: ActivityPageQuery): ActivityPageDto;
  /** Whether the Activity icon shows its dot. */
  activityAttention(): ActivityAttentionDto;
  /** The builder opened Activity: clears the dot. */
  markActivitySeen(): void;
  /** What each rule decided, had undone and sent up in the last 30 days, in one project or every active one. */
  ruleStats(query: RuleStatsQuery): RuleStatsListDto;
  /**
   * Has Activity say what an agent's call changed. It is called before the call runs, while what it touches can
   * still be named, and answers what to call once the call has gone through.
   */
  tellAgentChange: (
    call: AgentCall,
  ) => (sent: { readonly body: unknown; readonly answer: unknown }) => void;
  /** Takes back the decision an Activity row reports, where it can be; a 404 or 409 says why not. */
  undoActivity(seq: number, by: Answerer): Promise<void>;
  /** Sets the row's rule to ask in its project (or back to deciding), so its next occurrence is a card. */
  askNextTime(seq: number, asking: boolean): void;
  /** The card's conversation's last messages; a `NotFoundError` for an unknown card. */
  inboxCardContext(id: InboxItemId): InboxCardContextDto;
  /** Answers a card, recording `answerer` as who gave the answer. */
  answerInbox(id: InboxItemId, answer: InboxAnswer, answerer: Answerer): InboxItemDto;
  eventsAfter(afterSeq: number, limit: number): DaemonEvent[];
  subscribe(listener: (event: DaemonEvent) => void): () => void;
  /** The live frames of what conversations are streaming; never stored, never in the replay. */
  subscribeLive(listener: (frame: ConversationDeltaFrame) => void): () => void;
  /** Whether a conversation's chat has a plan, read from its rows alone; NotFoundError for one 10db lacks. */
  conversationHasPlan(id: ConversationId): boolean;
  /** An explore conversation as the UI reads it (sessions spec §10); NotFoundError for one 10db lacks. */
  getConversation(id: ConversationId): ConversationDto;
  /** A page of its items in `seq` order, after `afterSeq` when given. */
  conversationItems(id: ConversationId, afterSeq: number | null): ConversationItemsPage;
  /** What it streams now, for a client that joins or reconnects. */
  conversationLive(id: ConversationId): ConversationLiveDto;
  /** A message's pasted pictures, each shrunk to go to an agent as an image. */
  fitPictures(pictures: BuilderMessage['pictures']): Promise<BuilderMessage['pictures']>;
  /**
   * A builder message, stored queued and taken by the conversation's owner, with the paths its `@`
   * mentions name, its pictures and, for a chat, the dropped files it carries; a task's goes to its page's
   * session as its thread's does.
   */
  postConversationMessage(
    id: ConversationId,
    message: BuilderMessage,
    by: Answerer,
  ): Promise<ConversationItemDto>;
  /** A picture sent with one of the conversation's messages; NotFoundError for any other file. */
  conversationPicture(
    id: ConversationId,
    fileId: ConversationFileId,
  ): { readonly bytes: Uint8Array<ArrayBuffer>; readonly mediaType: TaskPictureKind };
  /** The tracked files of the conversation's checkout an `@` query matches (sessions spec §11). */
  conversationFiles(id: ConversationId, q: string): Promise<ProjectFileMatchDto[]>;
  /** Sessions (spec §7.1, §10): the open tabs in strip order, across every project. */
  openChats(): ChatDto[];
  /** The sessions nested in this one, oldest first, closed and archived ones included. */
  nestedChats(id: ChatId): ChatDto[];
  /** A project's chats that have had a message and are not archived, newest first. */
  recentChats(projectId: ProjectId, limit: number): ChatDto[];
  /** One chat by id, open, closed or archived; NotFoundError when there is none. */
  getChat(id: ChatId): ChatDto;
  /** A title search across every session, open, closed or archived, newest activity first. */
  searchChats(query: ChatSearchQuery): ChatSearchPage;
  /** A new chat on the project's account; ConflictError, in words, on an account that runs none yet. */
  createChat(input: ChatCreateInput): ChatDto;
  /** Discuss a goal: a new Plan session in its project that starts from the goal; NotFoundError for an unknown goal. */
  discussGoal(goalId: GoalId, by: Answerer): ChatDto;
  /** The chat the builder asks about a task in, from its drawer; null before the first question. */
  taskDiscussion(taskId: TaskId): DiscussionDto;
  /** The same chat, made when there is none open; NotFoundError for an unknown task. It starts no turn. */
  discussTask(taskId: TaskId): ChatDto;
  /** The chat the builder asks about an Inbox card in, from under it; null before the first question. */
  cardDiscussion(cardId: InboxItemId): DiscussionDto;
  /** The same chat, made when there is none open; NotFoundError for an unknown card. It starts no turn. */
  discussCard(cardId: InboxItemId): ChatDto;
  /** Renames, moves or closes a tab, or picks a model between turns. */
  patchChat(id: ChatId, input: ChatPatchInput): Promise<ChatDto>;
  /** Ends the chat's session in whatever state it is in, then archives it and removes its folder. */
  /** Archives; a list of files at risk longer than the request's answers `{ archived: false }` with the fresh preview. */
  archiveChat(
    id: ChatId,
    request: ArchiveRequest,
  ): Promise<
    | { readonly archived: true; readonly chat: ChatDto }
    | { readonly archived: false; readonly preview: ArchivePreviewDto }
  >;
  unarchiveChat(id: ChatId): ChatDto;
  showChatPlan(id: ChatId): ChatDto;
  /** The builder's choice of where a session's work happens; `settled` is false when another choice had won. */
  chooseChatWork(
    id: ChatId,
    choice: ChatWorkChoice,
    by: Answerer,
  ): Promise<{ readonly settled: boolean; readonly work: ChatWork }>;
  /** The title row's Commit: the files given, in the session's own folder; answers the state after it. */
  chatCommit(
    id: ChatId,
    request: ChatCommitRequest,
    signal: AbortSignal,
  ): Promise<ChatWorkStateDto>;
  /** The title row's Open Pull Request: pushes the session's branch and opens it; answers the state after. */
  chatPullRequest(id: ChatId, signal: AbortSignal): Promise<ChatWorkStateDto>;
  /** The title row's Merge: the session's pull request, or its branch into the base on a local project. */
  chatMerge(id: ChatId, signal: AbortSignal): Promise<ChatWorkStateDto>;
  /** What the session changed, for the drawer's Changes. */
  chatChanges(id: ChatId): Promise<WorkstreamChangesDto>;
  /** The git and GitHub facts the title row and the bar are drawn from; `signal` ends the GitHub read. */
  chatWorkState(id: ChatId, signal: AbortSignal): Promise<ChatWorkStateDto>;
  /** Who holds the project's checkout now, and the branch it is on. */
  projectFolder(projectId: ProjectId): Promise<FolderDto>;
  chatModels(projectId: ProjectId, accountId?: AccountId): ChatModelsDto;
  /** The chat's second-opinion Draft, made when none, and a turn that asks the agent to fill its brief. */
  openSecondOpinion(chatId: ChatId): SecondOpinionBody;
  /** Draft only. */
  patchSecondOpinion(id: SecondOpinionId, patch: SecondOpinionPatch): SecondOpinionBody;
  /** Sends the brief to the reviewer on the account picked: the only way anything leaves. */
  askSecondOpinion(id: SecondOpinionId): SecondOpinionBody;
  cancelSecondOpinion(id: SecondOpinionId): Promise<SecondOpinionBody>;
  againSecondOpinion(id: SecondOpinionId, question: string | null): SecondOpinionBody;
  /** What the Full access confirmation says of where the chat's setup comes from. */
  fullAccessPreview(id: ChatId): FullAccessPreviewDto;
  sessionsSettings(): SessionsSettingsDto;
  /** Sets the fields given and keeps the rest. */
  patchSessionsSettings(input: SessionsSettingsPatch): SessionsSettingsDto;
  /** Sessions spec §7.5: the chat in the builder's terminal. Refusals are ConflictError, in words. */
  /** `copyOnly`: a paired device asked, so it gets the command and no app opens on this Mac. */
  openTakeover(id: ConversationId, ask?: { readonly copyOnly?: boolean }): Promise<TakeoverDto>;
  /** A fresh command to paste, for a chat that is in the terminal. */
  takeoverCommand(id: ConversationId): Promise<TakeoverCommandDto>;
  handBack(id: ConversationId): Promise<void>;
  /** NotFoundError when the chat isn't in the terminal. */
  takeoverOf(id: ConversationId): TakeoverDto;
  takeoverPreview(id: ConversationId): Promise<TakeoverPreviewDto>;
  /** Sends what waits under "Send now"; ConflictError, with the state's words, when nothing would run. */
  sendConversationNow(id: ConversationId, by: Answerer): ConversationDto;
  /** Start Fresh Now; ConflictError where there is nothing to hand off. */
  startFreshConversation(id: ConversationId, by: Answerer): ConversationDto;
  /** Stops the turn; answers once it is stopping or settled. */
  stopConversation(id: ConversationId): Promise<ConversationDto>;
  /** Stops one running subagent, in a turn or after it; ConflictError where the agent can't. */
  stopSubagent(id: ConversationId, taskId: string): Promise<ConversationDto>;
  /** Stops the turn and sends the edited message, with its pictures and files, as the next. */
  redoConversation(
    id: ConversationId,
    message: BuilderMessage,
    by: Answerer,
  ): Promise<ConversationItemDto>;
  /** What an item keeps on disk past what it holds; NotFoundError when it keeps nothing. */
  conversationFull(id: ConversationId, itemId: ConversationItemId): ConversationFullDto;
  /** The system check; `recheck` probes the tools and gh's login again instead of answering from the last probe. */
  systemCheck(options: { readonly recheck: boolean }): Promise<SystemCheckDto>;
  /**
   * Settings › Harnesses: stores whether newer Claude Code and Codex releases of the same major are
   * adopted by themselves (null is the default, on), asks upstream again when on, and returns the check.
   */
  setAgentUpdates(enabled: boolean | null): Promise<SystemCheckDto>;
  /** Fetch It Again: forgets a set-aside or refused copy of `tool`, fetches it afresh, and returns the check. */
  fetchAgentAgain(tool: AgentCopy['tool']): Promise<SystemCheckDto>;
  /** Settings › Harness: the features the pinned Codex lists, with 10db's own value where it sets one. */
  codexFeatures(): Promise<CodexFeaturesDto>;
  /** Settings › Lanes: each handoff band's share of new tasks and what its finished tasks showed. */
  bandTrial(): BandTrialView;
  keepAwake(): KeepAwakeStatus;
  setKeepAwake(mode: KeepAwakeMode): KeepAwakeStatus;
  /** Export data: writes one export file into the folder `dir`. */
  exportData(dir: string, by: Answerer): Promise<ExportResultDto>;
  /** Restore From Export: stages the file and restarts into it; asks first where there are projects. */
  restoreData(input: RestoreInput): RestoreResultDto;
  /** The active projects whose repository is not at the path 10db has for it. */
  missingRepos(): MissingRepoDto[];
  /** Points a project whose repository has gone at where it is now. */
  setRepoPath(projectId: ProjectId, repoPath: string): ProjectDto;
  /** Settings › Backups: the folder the nightly backup is copied to, the folders offered, and the last copy. */
  offsiteBackup(): OffsiteBackupStatus;
  /** Null turns the copy off; a folder 10db did not offer is refused with OffsiteFolderRefused. */
  setOffsiteBackup(folder: string | null): OffsiteBackupStatus;
  /** Settings › Watchpoints: the builder's own list, which starts as the starters. */
  yourWatchpoints(): YourWatchpoints;
  /** Replaces the builder's whole list. */
  setYourWatchpoints(watchpoints: YourWatchpoints): YourWatchpoints;
  /** The watchpoints that apply in the project, each tagged with where it came from. */
  projectWatchpoints(projectId: ProjectId): ProjectWatchpointsDto;
  /** Replaces the project's whole list of its own watchpoints, overrides and `off` entries. */
  setProjectWatchpoints(projectId: ProjectId, entries: ProjectWatchpoints): ProjectWatchpointsDto;
  /** The run's newest watchpoint reading with the agent's and reviewer's notes on each file. */
  watchpointHits(id: WorkstreamId): WatchpointHitsDto;
  /** The tracked files each applying watchpoint and each starter covers in the project's checkout. */
  watchpointCoverage(projectId: ProjectId): Promise<WatchpointCoverageDto>;
  /** The same for the builder's own list and the starters, summed across the active projects. */
  yourWatchpointCoverage(): Promise<WatchpointCoverageDto>;
  /** Each watchpoint's Look cards of the last 14 days in the project, or across the projects for null. */
  watchpointCost(projectId: ProjectId | null): WatchpointCostDto[];
  /** Settings › Agent skill: the shipped skill's switch, installed copy and links. */
  agentSkill(): AgentSkillStatus;
  setAgentSkill(enabled: boolean): AgentSkillStatus;
  /** The skill version this daemon ships; the route adds the build commit. */
  agentSkillInfo(): Pick<AgentSkillInfo, 'version'>;
  /** Settings › Capacity › Cleanup: what the cleanup of finished work removed and the space freed. */
  cleanupReport(): CleanupReport;
  /**
   * Settings › This Mac › Capacity: the lane cap across all projects, the free-disk floor and the
   * gates at once, as in effect now (`TENDB_GATE_SLOTS` sets the gates until one is saved).
   */
  capacitySettings(): CapacitySettingsDto;
  /** Saves them; the gate limit changes at once, without stopping a running gate. */
  setCapacitySettings(input: CapacitySettingsInput): CapacitySettingsDto;
  /** This Mac's cores and memory, and the limits suggested for them. */
  machineFacts(): MachineFactsDto;
  /** What holds new lanes and gates now, for Factory, and the readings behind it. */
  admission(): AdmissionDto;
  /** The holds the header's status line shows now. */
  status(): StatusDto;
  /** The night report for a window (the last night when none is named); also saved as a Markdown file. */
  nightReport(query: NightReportQuery): Promise<NightReportDto>;
  /** The Inbox's Updates: what the builder asked to be told of and need not answer. */
  updates(): UpdatesDto;
  /** Marks updates read or unread, and answers with the list as it is then. */
  markUpdatesRead(input: UpdatesReadInput): UpdatesDto;
  /** Files a task to fix what a run changed under a watchpoint. */
  fixUpdate(input: UpdateFixInput): UpdateFixDto;
  /** Whether lanes decide routine permissions with Claude Code's auto mode; read when each session starts. */
  lanePermissions(): LanePermissionsDto;
  setLanePermissions(autoMode: boolean): LanePermissionsDto;
  /** Settings › Lane Permissions: the card kinds the builder lets a coordinating agent answer for them now. */
  inboxDelegation(): InboxDelegationDto;
  /** Only the builder's own client reaches this: the route refuses any call that isn't theirs. */
  setInboxDelegation(input: InboxDelegationInput): InboxDelegationDto;
  /** Settings › Trust: the app-wide switches and the builder's installed plugins; read when each session starts. */
  trustSettings(): Promise<TrustSettingsDto>;
  setTrustSwitches(switches: TrustSwitches): Promise<TrustSettingsDto>;
  /**
   * Approves one of the builder's MCP servers as it is now; throws ConflictError when its config changed since
   * the page loaded or 10db can't run it, and InvalidError for a plugin's server.
   */
  approveYourMcpServer(input: ApproveYourMcpServer): Promise<TrustSettingsDto>;
  /** Each Codex account's sign-in to each OAuth server of the builder's, and the commands for Claude accounts. */
  mcpSignIns(): Promise<McpSignInsDto>;
  /**
   * Starts a Codex account's sign-in to one server, or opens its page again; throws NotFoundError for an
   * unknown account or server and ConflictError for an account that is not Codex or has no folder.
   */
  startMcpSignIn(input: StartMcpSignIn): Promise<McpSignInsDto>;
  /** A project's Trust: its overrides, the switches its sessions use, and what would come along; throws NotFoundError. */
  projectTrust(projectId: ProjectId): Promise<ProjectTrustDto>;
  setProjectTrust(projectId: ProjectId, overrides: TrustOverrides): Promise<ProjectTrustDto>;
  /**
   * Takes back the builder's approval of one of the project's hooks, so its next sandboxed session leaves the
   * hook out and asks again; throws NotFoundError when the hash is not approved there.
   */
  revokeProjectHook(projectId: ProjectId, hash: HookHash): Promise<ProjectTrustDto>;
  /**
   * Clears the builder's choice to keep one of the project's hooks off, so its next sandboxed session asks
   * about it again; it approves nothing. Throws NotFoundError when the hash is not kept off there, and
   * ConflictError while the same hook is approved.
   */
  askAgainHook(projectId: ProjectId, hash: HookHash): Promise<ProjectTrustDto>;
  /** The hosts, cloud profiles and namespaces the judge treats as live in a project; throws NotFoundError. */
  liveSystems(projectId: ProjectId): LiveSystemsDto;
  /** Replaces them, trimmed and without duplicates; read when each session starts. */
  setLiveSystems(projectId: ProjectId, input: LiveSystemsDto): LiveSystemsDto;
  /** What 10db found in the repo that reads like a production system and isn't listed yet; throws NotFoundError. */
  liveSystemProposals(projectId: ProjectId): Promise<LiveSystemProposalsDto>;
  /** The checkout's `.mcp.json` servers and their verdicts, raising no card; throws NotFoundError. */
  repoMcpServers(projectId: ProjectId): RepoMcpServersDto;
  /**
   * Approves or denies one repo server for the exact config the page showed, answering its open card when
   * there is one; throws ConflictError when the config changed since, NotFoundError for an unknown server.
   */
  setRepoMcpVerdict(
    projectId: ProjectId,
    name: string,
    input: SetRepoMcpVerdict,
  ): RepoMcpServersDto;
  /** What the builder allowed in a project from now on (Always in this project), oldest first; throws NotFoundError. */
  trustGrants(projectId: ProjectId): TrustGrantDto[];
  /** Removes one of the project's grants; throws NotFoundError when the project has none by that id. */
  removeTrustGrant(projectId: ProjectId, grantId: TrustGrantId): void;
  /** The project's standing approvals in every state, with the last calls each allowed, and the kinds on offer; throws NotFoundError. */
  precedents(projectId: ProjectId): Promise<ProjectPrecedentsDto>;
  /**
   * Answers the proposal card: each kind approved, kept skipping or reported, written with the card's rewording in
   * one write. A kind that has a row is left as it is; one no longer offered is a ConflictError.
   */
  answerPrecedents(projectId: ProjectId, answer: PrecedentAnswer): Promise<ProjectPrecedentsDto>;
  /** Approves a standing approval again (`active`), removes it (`revoked`), rewords its kind or keeps its changed text; throws NotFoundError. */
  patchPrecedent(
    projectId: ProjectId,
    id: TrustPrecedentId,
    change: PrecedentPatch,
  ): Promise<TrustPrecedentDto>;
  /** The newest event seq (0 when there are none). */
  eventsHead(): number;
  /** Each server in the project's `.mcp.json` and its verdict; raises an approval card for each one with none. */
  reviewProjectMcp(projectId: ProjectId): McpServerStatusDto[];
  /** What a new project is prefilled from for the folder at `path`, or why it can't be one. */
  inspectFolder(path: string): Promise<FolderInspectResult>;
  /** The project's branches, origin's first; none when its folder can't be read as a repository. */
  projectBranches(projectId: ProjectId): Promise<ProjectBranchesDto>;
  /**
   * Areas for the repository at `path`, each with its globs and a reason, for a new project or for
   * Settings. Reads git's object store only and runs nothing the repository names. Aborting
   * `signal` (the caller went away) stops the model question and ends the process it started.
   */
  proposeAreas(path: string, signal?: AbortSignal): Promise<AreaProposalResult>;
  /** The hosts the project's tasks and checks may reach: its project-wide network rules, one per host. */
  listNetworkHosts(projectId: ProjectId): NetworkHostDto[];
  /**
   * Allows a host as a card's Always allow would. Throws InvalidError with the reason for a host the
   * sandbox profile can't list, loopback, or a pattern over a whole top-level domain; `created` is
   * false when the host was already allowed.
   */
  allowNetworkHost(
    projectId: ProjectId,
    host: string,
  ): { readonly host: NetworkHostDto; readonly created: boolean };
  /** Stops allowing a host; throws NotFoundError when it was not allowed. */
  removeNetworkHost(projectId: ProjectId, host: string): NetworkHostDto;
  /**
   * Reads the project's lockfiles, package manager settings and toolchain files again, as text and
   * without running anything, and answers the hosts they name that are not allowed, each with its
   * file. Allows nothing: the builder allows a host by name, after seeing it.
   */
  scanNetworkHosts(projectId: ProjectId): Promise<FoundHostDto[]>;
  /** The project's eval files at HEAD and result files from its checkout, with the recorded manifest laid over them; nothing is run. */
  evals(projectId: ProjectId): Promise<EvalsDto>;
  /** Assesses the project's evals with a model now, and answers the page as it stands after. */
  assessEvals(projectId: ProjectId): Promise<EvalsDto>;
  /** One suggestion for a wizard step from a model of the project's account; records nothing. */
  evalSuggest(
    projectId: ProjectId,
    request: EvalSuggestRequest,
    signal?: AbortSignal,
  ): Promise<EvalSuggestResult>;
  /** Every model the project's results graded, with its newest result per suite; nothing is run. */
  evalModels(projectId: ProjectId): Promise<EvalModelsDto>;
  /** The models a suite may try, with prices, estimates and last results; none for a suite with no `live.models`. */
  evalCandidates(projectId: ProjectId, suiteKey: EvalSuiteKey): Promise<EvalCandidateDto[]>;
  /** The suites each of the project's tasks touched, with their state against the checkout's results; nothing is run. */
  evalMarkers(projectId: ProjectId): Promise<EvalMarkersDto>;
  /** The suites a task's change touched, with their results before and after it. */
  taskEvalCoverage(taskId: TaskId): Promise<TaskEvalCoverageDto>;
  /** One suite's drawer; throws NotFoundError for an unknown suite, or a run that is not one of its results. */
  evalSuite(
    projectId: ProjectId,
    key: string,
    run: string | undefined,
  ): Promise<EvalSuiteDetailDto>;
  /** What a suite's Run would do, and whether it may; nothing is started. */
  evalLivePreview(
    projectId: ProjectId,
    suiteKey: EvalSuiteKey,
    models: readonly string[],
  ): Promise<EvalLivePreviewDto>;
  /**
   * Who a suite's Run would bill and what it should cost, on `accountId` (absent: the project's). Reads an
   * OpenRouter account's key and asks OpenRouter for the key's own limit.
   */
  evalLiveBilling(
    projectId: ProjectId,
    suiteKey: EvalSuiteKey,
    accountId: AccountId | undefined,
  ): Promise<EvalLiveBillingDto>;
  /**
   * The click: starts the run the window showed, billing the account picked (absent: the project's) under the cap
   * set (absent: the window's default); throws `EvalLiveRefused` (409) when it may not.
   */
  startEvalLive(
    projectId: ProjectId,
    suiteKey: EvalSuiteKey,
    previewHash: string,
    billing: { readonly accountId?: AccountId; readonly capUsd?: number },
  ): Promise<EvalLiveRunDto>;
  /** Starts a model sweep of the suite; throws `EvalLiveRefused` (409) when it may not. */
  startEvalSweep(
    projectId: ProjectId,
    suiteKey: EvalSuiteKey,
    body: StartEvalSweepBody,
  ): Promise<EvalSweepDto>;
  /** The suite's newest sweep, or null. */
  latestEvalSweep(projectId: ProjectId, suiteKey: EvalSuiteKey): EvalSweepDto | null;
  getEvalSweep(projectId: ProjectId, sweepId: EvalSweepId): EvalSweepDto;
  /** Ends a running sweep and aborts its running step; throws NotFoundError when it is not running. */
  stopEvalSweep(projectId: ProjectId, sweepId: EvalSweepId): Promise<void>;
  /** Stops a running live run and settles it; throws NotFoundError when it is not running. */
  stopEvalLive(projectId: ProjectId, runId: EvalLiveRunId): Promise<void>;
  /** The project's newest live runs, of one suite or all. */
  evalLiveRuns(projectId: ProjectId, suiteKey: EvalSuiteKey | null): EvalLiveRunDto[];
  /** Records an eval manifest unless it names a path HEAD does not track; nothing is kept then. */
  recordEvalManifest(projectId: ProjectId, manifest: EvalManifest): Promise<EvalManifestResult>;
  /**
   * Files the task that drafts an eval for the request, a normal task in the areas its files fall in; the
   * project's eval skill and suites are read at HEAD and nothing is run.
   */
  newEvalTask(projectId: ProjectId, request: NewEvalBody): Promise<TaskDto>;
  /**
   * Files "Switch <slot> to <model>": an agent edits the binding and lists every suite on the slot to run
   * before merging, in the areas the suite's covered paths fall in. Nothing is edited or run by 10db.
   */
  switchEvalModel(
    projectId: ProjectId,
    suiteKey: EvalSuiteKey,
    request: EvalSwitchBody,
  ): Promise<TaskDto>;
  /** What 10db added to the project's hazards by itself and why, and how many removals wait on the builder. */
  getHazardAssessment(projectId: ProjectId): HazardAssessmentDto;
  /**
   * Reads the project's main checkout again and applies what it shows as the first look did:
   * additions at once, removals only through the Inbox card. Aborting `signal` (the caller went away)
   * stops the model question. A model that is unavailable or slow changes nothing.
   */
  lookAgainAtHazards(projectId: ProjectId, signal?: AbortSignal): Promise<HazardLookAgainResult>;
  /** Takes one of 10db's additions back out of its hazard; it is not added again. */
  undoHazardAddition(projectId: ProjectId, additionId: string): HazardAssessmentDto;
  listPersonas(): PersonaDto[];
  listPeople(): PersonDto[];
  createPerson(input: PersonInput): PersonDto;
  updatePerson(id: PersonId, input: PersonInput): PersonDto;
  /** Removes a person; the builder, a goal's owner, a person on a criterion and a routed person stay. */
  removePerson(id: PersonId): void;
  /**
   * gh's login, probed when the last answer is older than a minute or `recheck` is set (which also
   * looks for gh again), plus the code and page of a Sign In that waits for the builder.
   */
  githubStatus(recheck: boolean): Promise<GithubStatusDto>;
  /** Runs `gh auth login --web`: 409 while one runs or gh is missing, 502 when gh prints no code. */
  startGithubSignin(): Promise<GithubSigninDto>;
  /** Stops the running sign-in; a no-op when none runs. */
  cancelGithubSignin(): void;
  /** Every signed-in Slack workspace as its reply watch last found it. */
  slackStatus(): SlackStatusDto;
  /** Checks the token with Slack, then keeps it in the Keychain; a refused token, or one for another team than `teamId`, is stored nowhere. */
  setSlackToken(input: SlackTokenInput): Promise<SlackStatusDto>;
  /** Signs a workspace out: its token and entry go; its contacts and project bindings stay. */
  removeSlackWorkspace(teamId: string): Promise<SlackStatusDto>;
  /** The Slack workspace a project is bound to, and its Linear reporting. */
  projectIntegrations(projectId: ProjectId): ProjectIntegrationsDto;
  /** From Linear: a Plan session that imports issues through the project's account; ConflictError when the account has no Linear. */
  importFromLinear(
    projectId: ProjectId,
    issueIds: readonly string[] | undefined,
    by: Answerer,
  ): Promise<ChatDto>;
  /** The open issues the project's key sees; ConflictError without a usable key. */
  listLinearIssues(projectId: ProjectId): Promise<LinearIssuesDto>;
  /** Imports the chosen issues as tasks, all or none, parked or on the board; nothing is written to Linear. */
  importLinearIssues(
    projectId: ProjectId,
    request: LinearImportRequest,
  ): Promise<LinearImportResult>;
  /** Removes tasks an import made that never started. */
  undoLinearImport(
    projectId: ProjectId,
    taskIds: readonly TaskId[],
  ): Promise<LinearImportUndoResult> | LinearImportUndoResult;
  /** Turns the project's Linear reporting on or off and keeps its note; off drops the updates still owed. */
  setLinearReporter(projectId: ProjectId, input: LinearReporterSettings): ProjectIntegrationsDto;
  /** Reads the project's docs for its Linear status convention, for the builder to confirm; ConflictError when the model can't answer now. */
  readLinearConvention(projectId: ProjectId): Promise<ProjectIntegrationsDto>;
  /**
   * Links a task with no issue to a Linear issue: the one `issue` names (a key or url), or, when null, the open
   * issue 10db finds for it. Waits for the read; ConflictError when the task already reports to an issue.
   */
  linkTaskToLinear(taskId: TaskId, issue: string | null): Promise<LinearLinkResult>;
  /** Takes a task's own Linear link off, dropping the updates it still owed; the task is not matched again. */
  unlinkTaskFromLinear(taskId: TaskId): TaskDto;
  /**
   * Binds a project to a signed-in Slack workspace, or turns Slack off for it with a null team. The change takes back
   * what is out in another workspace (those cards go to the builder) and drafts again for the same people.
   */
  setProjectIntegrations(
    projectId: ProjectId,
    input: ProjectIntegrationsInput,
  ): ProjectIntegrationsDto;
  /** How each agent account reaches Linear, from what is already read; it starts no probe. */
  linearSignIns(): Promise<LinearSignInsDto>;
  getLinearReads(projectId: ProjectId): LinearReadsDto;
  setLinearReads(projectId: ProjectId, input: LinearReadsInput): Promise<LinearReadsDto>;
  checkLinearReads(projectId: ProjectId): Promise<LinearReadCheckDto>;
  /** Adds, approves and signs in a service's server for the project's account; ConflictError says which step can't run. */
  connectService(service: ConnectableService, projectId: ProjectId): Promise<ConnectServiceDto>;
  figmaSignIns(): Promise<FigmaSignInsDto>;
  /** A workspace's people, optionally filtered; read from Slack at most every ten minutes. 409 when it is not signed in. */
  listSlackMembers(teamId: string, query: string): Promise<SlackMemberDto[]>;
  /** The channels of the project's Slack workspace, read at most every ten minutes; `missing_scope` when the token can't list them. 409 with no workspace. */
  projectSlackChannels(projectId: ProjectId): Promise<SlackChannelsDto>;
  slackSharing(projectId: ProjectId): ProjectSlackSharingDto;
  /** The switch and channel for posting a pass's pictures to Slack; a channel needs the project's workspace. */
  setSlackSharing(projectId: ProjectId, input: ProjectSlackSharingInput): ProjectSlackSharingDto;
  getStakeholderTimers(): StakeholderTimersDto;
  setStakeholderTimers(input: StakeholderTimersDto): StakeholderTimersDto;
  /** Who a task's questions go to, by scope. */
  questionRoutes(taskId: TaskId): QuestionRouteDto[];
  /** Sends a drafted question to its people (Send, and Send Anyway with `overrideLimit`). */
  sendInbox(id: InboxItemId, input: SendInput): Promise<StakeholderSendDto>;
  askSomeone(id: InboxItemId, input: AskSomeoneInput): InboxItemDto;
  takeBack(id: InboxItemId): Promise<InboxItemDto>;
  keepWaiting(id: InboxItemId): InboxItemDto;
  /** The builder's reply to a stakeholder's question, posted in its thread. */
  stakeholderReply(id: InboxItemId, input: StakeholderReplyInput): Promise<InboxItemDto>;
  composeFor(id: InboxItemId, personIds: PersonId[]): ComposePreviewDto;
  /** The sync's last outcome; whether a key is set is read from the Keychain now. */
  benchmarkStatus(): Promise<BenchmarkStatusDto>;
  syncBenchmarks(): Promise<BenchmarkStatusDto>;
  /** Keeps the Artificial Analysis key in the Keychain and starts a sync with it; the status says it is running. */
  setBenchmarkKey(input: BenchmarkKeyInput): Promise<BenchmarkStatusDto>;
  removeBenchmarkKey(): Promise<BenchmarkStatusDto>;
  /**
   * Every model any account can reach, one row each. With an account, a model it offers lists the efforts it
   * offers, priced on it. Throws NotFoundError for an unknown or archived account.
   */
  listModels(accountId?: AccountId): ModelRowDto[];
  /**
   * What routing chooses for each role on an account at the role's starting need, for a task with no settings
   * of its own, from the cells of `rigor` (Standard when left out) in a project's playbook, or the global one
   * when no project is given. Throws NotFoundError for an unknown or archived account or a missing project.
   */
  modelPicks(accountId: AccountId, rigor?: Rigor, projectId?: ProjectId): RolePicksDto;
  /**
   * The OpenRouter rows stored for one model (a catalogue id or an OpenRouter id), with the provider an account's
   * speed is measured on. Reads the database alone. Throws NotFoundError for an unknown or archived account.
   */
  modelMeasures(model: string, accountId?: AccountId): ModelMeasuresDto;
  /**
   * The playbook a project sees (its own overrides over the global ones over 10db's defaults), or, with null,
   * the global one. Throws NotFoundError for a missing project.
   */
  getPlaybook(projectId: ProjectId | null): PlaybookDto;
  /** Applies a form to one scope's playbook and answers what that scope now sees. */
  setPlaybook(projectId: ProjectId | null, input: PlaybookInput, by: Answerer): PlaybookDto;
  listKinds(): KindDto[];
  /** Throws ConflictError for a key another kind has. */
  createKind(input: KindInput, by: Answerer): KindDto;
  patchKind(id: KindId, patch: KindPatch, by: Answerer): KindDto;
  deleteKind(id: KindId, by: Answerer): void;
  /** Puts a kind at a place in the list and answers the list. */
  moveKind(input: KindOrderInput): KindDto[];
  /** What each account offers, with its launch ID and its own price. */
  listAccountOffers(): AccountModelDto[];
  /** Where the model catalogue came from and when. */
  catalogueStatus(): CatalogueStatusDto;
  /**
   * Fetches the catalogue and reads every account's list now, and answers the catalogue's status. A call made
   * while a refresh runs joins it.
   */
  refreshModels(): Promise<CatalogueStatusDto>;
  /**
   * Throws InvalidError when the default landing names a branch origin does not have, after asking origin. When an
   * agent asks, the same write has Activity say what it changed, from what to what, with Undo; `client` is the tool
   * the agent says it runs in.
   */
  patchProject(
    id: ProjectId,
    patch: ProjectPatch,
    by: Answerer,
    client?: AgentClient | null,
  ): ProjectDto | Promise<ProjectDto>;
  listRoutingRules(projectId: ProjectId): RoutingRuleDto[];
  setRoutingRules(projectId: ProjectId, input: RoutingRulesInput): RoutingRuleDto[];
  /** A rigor or a kind `patch` sets is pinned as set by whoever `by` says asked; one it leaves as it was keeps its own. */
  patchTask(id: TaskId, patch: TaskPatch, by: Answerer): TaskDto | Promise<TaskDto>;
  /** Places a task in a column between new neighbours; throws ConflictError for a stale or locked move. */
  moveTask(id: TaskId, move: TaskMove): TaskDto;
  listBoardColumns(projectId: ProjectId): BoardColumnDto[];
  createBoardColumn(projectId: ProjectId, input: BoardColumnInput): BoardColumnDto;
  patchBoardColumn(id: BoardColumnId, patch: BoardColumnPatch): BoardColumnDto[];
  /** Moves the column's tasks to another column or to planned, then deletes it. */
  deleteBoardColumn(id: BoardColumnId, del: BoardColumnDelete): BoardColumnDto[];
  /**
   * The picker's proposal for the approval sheet; reads only. A `goalId` limits the pool to the
   * goal's tasks; a goal of another project throws InvalidError.
   */
  proposeCandidates(projectId: ProjectId, size: number, goalId?: GoalId): PickerProposalDto;
  listAccounts(): AccountDto[];
  /** Answers the account and, for a subscription, how to sign it in (accounts spec §5). */
  createAccount(input: AccountConfig): AccountCreatedDto;
  patchAccount(id: AccountId, patch: AccountPatch): AccountDto;
  archiveAccount(id: AccountId): AccountDto;
  /** Write-only: the secret goes to the Keychain; the answer carries `secretSet`, never the secret. */
  setAccountSecret(id: AccountId, input: AccountSecretInput): AccountDto;
  /** Starts Claude Code on the account, with no prompt, to read who it is now. */
  accountIdentity(id: AccountId): Promise<AccountIdentityDto>;
  /** Starts an account's browser sign-in and answers the page to open, if the agent names one; its end is an `account.login_ended` event. */
  connectAccount(id: AccountId): Promise<AccountConnectDto>;
  /** The account whose sign-in holds the daemon's one slot, or null. */
  connectingAccount(): AccountConnectingDto | null;
  /** Abandons the account's waiting sign-in; with none waiting it does nothing. */
  cancelAccountConnect(id: AccountId): Promise<void>;
  /** A month's tokens and dollars, in total and per project; `null` is the current month. */
  accountUsage(id: AccountId, month: string | null): AccountUsageDto;
  /** What 10db's own work for the project counted today against its ceiling, and the measure in use. */
  autoCeilingToday(projectId: ProjectId): AutoCeilingTodayDto;
  /** The accounts paused now, with why, since when and until when. */
  listAccountPauses(): AccountPauseDto[];
  /** Lifts a refused or monthly-cap pause and answers the pauses still in force; a usage-limit pause is a conflict. */
  resumeAccount(id: AccountId): AccountPauseDto[];
  /**
   * One page of a project's decisions and principles together, builder-wide ones included, with how
   * many match in all. With `q` and a broken search index the list is empty and `search.available` is
   * false. Throws NotFoundError for an unknown
   * project and InvalidError for an area it lacks.
   */
  listKnowledge(projectId: ProjectId, query: KnowledgeListQuery): KnowledgeListDto;
  /** How often each principle of every project reached the last days' runs, by project. */
  knowledgeReach(): KnowledgeReachDto;
  /** The parts of the project's repository, and the current records each could hold. */
  projectParts(projectId: ProjectId, signal?: AbortSignal): Promise<ProjectPartsDto>;
  /** The folders and files below a part that the tree leaves out, or the ones whose path holds some words. */
  repoPaths(
    projectId: ProjectId,
    query: RepoPathsQuery,
    signal?: AbortSignal,
  ): Promise<RepoPathsDto>;
  /** The current records an agent gets for a folder or file, or for a task at one of its steps, each with why. */
  knowledgeApplying(
    projectId: ProjectId,
    query: AppliesQuery,
    signal?: AbortSignal,
  ): Promise<AppliesDto>;
  /** Dictated text spelled as the project spells it, and its account's tidied version when asked for. */
  tidyDictation(
    projectId: ProjectId,
    input: DictationTidyInput,
    signal?: AbortSignal,
  ): Promise<DictationTidyDto>;
  /** What records could be tagged with, asked of the project's own account; writes nothing. */
  suggestTags(
    projectId: ProjectId,
    ask: TagSuggestionAsk,
    signal?: AbortSignal,
  ): Promise<TagSuggestionsDto>;
  /** Tags several current records in one write, in place; with `dryRun` writes nothing and says how many it would. */
  tagRecords(projectId: ProjectId, body: TagRecords): TagRecordsDto | TagRecordsDryRunDto;
  /** Records a decision as made by `by`; with `dryRun` writes nothing and says what would be written. */
  recordDecision(
    projectId: ProjectId,
    body: DecisionWrite,
    by: Answerer,
  ): DecisionItem | KnowledgeDryRunDto;
  /** Replaces a current decision; a decision that isn't current is a ConflictError naming the one that is. */
  supersedeDecision(
    id: DecisionId,
    body: DecisionEdit,
    by: Answerer,
  ): DecisionItem | KnowledgeDryRunDto;
  withdrawDecision(
    id: DecisionId,
    body: KnowledgeReason,
    by: Answerer,
  ): DecisionItem | KnowledgeDryRunDto;
  decisionProvenance(id: DecisionId): ProvenanceDto;
  createPrinciple(
    projectId: ProjectId,
    body: PrincipleWrite,
    by: Answerer,
  ): PrincipleItem | KnowledgeDryRunDto;
  supersedePrinciple(
    id: PrincipleId,
    body: PrincipleEdit,
    by: Answerer,
  ): PrincipleItem | KnowledgeDryRunDto;
  retirePrinciple(
    id: PrincipleId,
    body: KnowledgeReason,
    by: Answerer,
  ): PrincipleItem | KnowledgeDryRunDto;
  /** A proposed principle is a ConflictError naming the proposal to reject. */
  withdrawPrinciple(
    id: PrincipleId,
    body: KnowledgeReason,
    by: Answerer,
  ): PrincipleItem | KnowledgeDryRunDto;
  principleProvenance(id: PrincipleId): ProvenanceDto;
  /** A project's principle proposals in one status, oldest first. */
  listProposals(projectId: ProjectId, query: ProposalListQuery): ProposalDto[];
  /** Confirms a proposed principle and closes its card; a decided proposal is a ConflictError. */
  acceptProposal(id: ProposalId, body: ProposalVerdictAccept): ProposalDto | KnowledgeDryRunDto;
  rejectProposal(id: ProposalId, body: ProposalVerdictReject): ProposalDto;
}
