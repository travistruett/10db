import { OpenCheckDto } from './acceptance';
import { z } from 'zod';
import {
  PicturesStatusDto,
  ScreensMatrix,
  SignInCheckDto,
  TaskScreenDto,
  TaskScreensDto,
} from './task-screens';
import { TaskPictureSummary } from './task-picture-summary';
import { TaskDesignCheckDto } from './design-check';
import { TaskSessionDto } from './task-session';
import { TaskFileDto, TaskMessageDto, TaskMessageInput, TaskThreadDto } from './task-thread';
import { TaskAttachmentDto, TaskLinkDto, TaskLinkInput } from './task-attachments';
import {
  ChatCreateInput,
  ChatDto,
  ChatModelsDto,
  FullAccessPreviewDto,
  ChatPatchInput,
  ConversationFilesQuery,
  ProjectFileMatchDto,
  SessionsSettingsDto,
  SessionsSettingsPatch,
  TaskDiscussionDto,
} from './chat';
import { TakeoverCommandDto, TakeoverDto, TakeoverPreviewDto } from './takeover';
import { ChatToolResult } from './chat-tools';
import { ChatSearchPage, ChatSearchQuery } from './chat-search';
import {
  ArchivePreviewDto,
  ArchiveRequest,
  ChatCommitRequest,
  ChatWork,
  ChatWorkChoice,
  ChatWorkStateDto,
} from './chat-work';
import { FolderDto } from './folder-hold';
import {
  AgentCommandDto,
  ConversationDeltaFrame,
  ConversationDto,
  ConversationFullDto,
  ConversationItemDto,
  ConversationItemsPage,
  ConversationLiveDto,
  PostConversationMessage,
} from './conversation-dto';
import {
  PassAbandonedDto,
  PassCheckDetail,
  PassCopyLogDto,
  PassDto,
  PassOpenedDto,
  PassOpenRequest,
  PassTurnDto,
  PassViewDto,
  SharedChoice,
  TakeOutResultDto,
} from './passes';
import { SessionActivityData, TurnActivityDto } from './pass-activity';
import { GoalPassPagesDto, PassJoinRequest, PassStartDto, PassTurnWithFilesDto } from './pass-view';
import { PassCardDetail } from './pass-cards';
import { WorkbenchSetupDto } from './workbench-setup';
import { AreaOverlapsDto } from './area-overlaps';
import {
  PlanBundle,
  PlanExportInput,
  PlanExportResult,
  PlanImportError,
  PlanImportInput,
  PlanImportPreview,
  PlanImportResult,
} from './plan-bundle';
import { AnchorCheckDto, PlanAnchor, PlanContext, PlanRef, SectionIndexEntry } from './plan-record';
import {
  PlanDocumentRevisionDto,
  PlanRecordDto,
  PlanRecordPage,
  PlanRecordQuery,
  TaskPlanContextDto,
} from './plan-record-view';
import {
  PassCloseAnswerDto,
  PassCloseContinueDto,
  PassClosePreviewDto,
  PassCloseRequest,
  PassPullRequestDto,
  PassPullRequestPreviewDto,
  PassSignOffDto,
  TakeOutPreviewDto,
  TakeOutRequest,
  PassPullRequestRequest,
} from './pass-close';
import { EvalDefinitionChangedData } from './eval-definition-change';
import { AgentSkillInfo, AgentSkillInput, AgentSkillStatus } from './agent-skill';
import { PassPageSignedOffData } from './pass-events';
import { PassHoldDto, PassSharedChangeDto } from './pass-shared';
import {
  BatchDto,
  BatchStartInput,
  BatchStartResult,
  ProjectViewDto,
  ShipTogetherDto,
  TaskStartResult,
} from './batches';
import {
  AccountCreatedDto,
  AccountDto,
  AccountIdentityDto,
  AccountInput,
  AccountPatch,
  AccountPauseDto,
  AccountSecretInput,
  AccountSignInDto,
  AccountConnectDto,
  AccountConnectingDto,
  AccountUsageDto,
} from './accounts';
import {
  AaModelDto,
  BenchmarkKeyInput,
  BenchmarkStatusDto,
  OpenRouterSyncStatusDto,
} from './benchmarks';
import { GithubSigninDto, GithubStatusDto } from './github';
import { AutoCeilingTodayDto } from './auto-ceiling';
import { DecisionModelListDto } from './decision-models';
import { DecisionStatsListDto } from './decision-stats';
import { RuleStatsListDto } from './rule-stats';
import { ActivityPageDto, ActivityPageQuery, ActivityRowRef, NoticePostedData } from './activity';
import { InboxPageDto, InboxPageQuery } from './inbox-page';
import { InboxDelegationDto, InboxDelegationInput } from './inbox-delegation';
import { InboxCardContextDto } from './inbox-rows';
import {
  JudgeCallDto,
  JudgeCallsPageDto,
  JudgeCallsPageQuery,
  JudgeConfigPatch,
  JudgeStatusDto,
  JudgeTestResultDto,
} from './judge';
import {
  JudgeReplayPreviewDto,
  JudgeReplayPreviewQuery,
  JudgeReplayRequest,
  JudgeReplaysDto,
} from './judge-replay';
import {
  AccountModelDto,
  CatalogueStatusDto,
  ModelEffortDto,
  ModelRowDto,
  ModelsQuery,
  RolePickDto,
  RolePicksDto,
  ModelSetting,
} from './catalogue';
import {
  ModelEvalDto,
  ModelMeasuresDto,
  ModelMeasuresQuery,
  ProviderSpeedDto,
} from './model-measures';
import { AdvertisedBuilderToolInputs, BuilderToolName } from './builder-mcp-tools';
import {
  BoardColumnDelete,
  BoardColumnDto,
  BoardColumnInput,
  BoardColumnPatch,
  TaskMove,
} from './board';
import { ProjectCommandsDto } from './app-commands';
import {
  InboxItemDto,
  ProjectDto,
  ProjectPatch,
  TaskDto,
  TaskPatch,
  WorkstreamDto,
} from './entities';
import { DaemonEvent } from './events';
import { TaskRowDto } from './task-row';
import {
  KindDto,
  KindInput,
  KindOrderInput,
  KindPatch,
  ModelPicksQuery,
  PlaybookDto,
  PlaybookInput,
} from './rigor';
import {
  AreaProposalInput,
  AreaProposalResult,
  FolderInspectInput,
  FolderInspection,
  FolderInspectResult,
} from './folders';
import {
  GoalAdoptError,
  GoalAdoptInput,
  GoalAdoptPreview,
  GoalBrief,
  GoalCriterionDto,
  GoalDigestDto,
  GoalDto,
  GoalListDto,
} from './goals';
import { HumanTouchDayDto, HumanTouchDto } from './human-touch';
import { CardTypeDto, CardTypesDto, CardTypeWindowDto } from './inbox-card-types';
import { RigorFiguresDto, RigorFiguresRowDto } from './rigor-figures';
import { HandoffInput } from './handoff';
import { HealthPublicResponse, HealthResponse } from './health';
import { DeviceDto, PairingCodeDto, PairRequest, PairResponse } from './devices';
import { PowerFactsDto, PutSharingBody, SharingStatusDto, StayReachableBody } from './sharing';
import {
  RadarSearchDto,
  RadarSettingsDto,
  RadarSearchStatusDto,
  ResearchTopicDetailDto,
  ResearchTopicListDto,
  ResearchTopicPatch,
  StartTopicDraftBody,
} from './research-topics';
import { QaChecklistItemDto, QaChecklistItemPatch, QaChecklistQuery } from './qa-checklist';
import {
  FileReportInput,
  FindingDiscussBody,
  FindingNotDoingBody,
  FindingPrincipleBody,
  FindingTaskBody,
  FindingTriageDto,
  ResearchRunDetailDto,
  ResearchRunListDto,
  StartResearchRunBody,
  TaskRadarFindingDto,
} from './research';
import {
  ConnectReviewRouterBody,
  ReviewNote,
  ReviewRoadTestDto,
  ReviewRouterStatusDto,
  ReviewSend,
  RouterSetupDto,
} from './review';
import { EventTicketDto } from './stream-ticket';
import {
  DecisionDto,
  DecisionInput,
  PrincipleDraft,
  PrincipleDto,
  PrincipleInput,
  ProposalAccept,
  ProposalDto,
  ProposalReject,
  ProvenanceDto,
  ReasonInput,
} from './knowledge';
import {
  DecisionEdit,
  DecisionWrite,
  KnowledgeDryRunDto,
  KnowledgeItemDto,
  KnowledgeListDto,
  KnowledgeSource,
  PrincipleEdit,
  PrincipleWrite,
  ProposalVerdictAccept,
  ProposalVerdictReject,
  TagRecords,
  TagRecordsDto,
  TagSuggestionAsk,
  TagSuggestionsDto,
} from './knowledge-api';
import { ProjectPartsDto } from './knowledge-tags';
import { CodexFeaturesDto } from './harness-settings';
import { SelfUpdateInput, SelfUpdateStatusDto, SelfUpdateWaitInput } from './self-update';
import {
  AdmissionDto,
  AdmissionHoldDto,
  CapacitySettingsDto,
  CapacitySettingsInput,
  MachineFactsDto,
} from './admission';
import { StatusDto, StatusLine } from './status';
import { McpToolInputs, McpToolName, McpToolOutputs } from './mcp-tools';
import { ModelProfileDto, ModelProfilePatch } from './model-profiles';
import { PickerProposalDto } from './picker';
import { OpenTaskMove, PlacementMoveRequest } from './placement-move';
import { RunNextResult } from './run-next';
import { PlanDraft, ShapeDto, ShapeMessageDto, ShapeToolInputs, ShapeToolName } from './shape';
import {
  ShapeConvertError,
  ShapeConvertInput,
  ShapeConvertResult,
  ShapeInput,
  ShapeMessageInput,
  ShapeModelsDto,
  ShapeOfDto,
  ShapeProposeResult,
  ShapeViewDto,
  ShapeWithdrawInput,
} from './shape-view';
import { ShapeJevSettingDto, ShapeMeasuresDto } from './shape-measures';
import {
  OneWayPathsDto,
  ShapeApprovalInput,
  ShapeDismissInput,
  ShapeRehearseInput,
  ShapeRehearseResult,
  SmallProposalLimitDto,
} from './shape-review';
import {
  AskSomeoneInput,
  ComposePreviewDto,
  ProjectIntegrationsDto,
  ProjectIntegrationsInput,
  ProjectSlackSharingDto,
  ProjectSlackSharingInput,
  QuestionRouteDto,
  SlackChannelsDto,
  SendInput,
  SlackStatusDto,
  SlackMemberDto,
  SlackTokenInput,
  StakeholderSendDto,
} from './slack';
import { ConnectServiceDto } from './connect-service';
import { LinearSignInsDto } from './linear-sign-ins';
import {
  LinearImportRequest,
  LinearImportResult,
  LinearImportUndoRequest,
  LinearImportUndoResult,
  LinearIssuesDto,
  LinearPlanImportRequest,
} from './linear-issues';
import { LinearReadCheckDto, LinearReadsDto, LinearReadsInput } from './linear-reads';
import { FigmaPressInput, FigmaSignInsDto } from './figma';
import {
  LinearLinkRequest,
  LinearLinkResult,
  LinearPostDto,
  LinearReporterSettings,
  TaskLinearDto,
} from './linear-posts';
import { StepPlanDto } from './steps';
import { WorkstreamChangesDto } from './workstream-changes';
import {
  PersonaDto,
  PersonaInput,
  PersonDto,
  PersonInput,
  RoutingRuleDto,
  RoutingRulesInput,
  StakeholderTimersDto,
} from './team';
import { OffsiteBackupInput, OffsiteBackupStatus, OffsiteCopyResult } from './offsite-backup';
import {
  EventsHead,
  KeepAwakeInput,
  KeepAwakeStatus,
  LanePermissionsDto,
  McpServerReview,
  McpServerStatusDto,
  RepoMcpServersDto,
  SetRepoMcpVerdict,
  SystemCheckDto,
  AgentUpdatesInput,
} from './system';
import { AgentCapabilitiesDto } from './agent-capabilities';
import { WatchpointHitsDto } from './watchpoint-hit';
import { EvalMarkersDto, TaskEvalCoverageDto } from './eval-coverage';
import {
  EvalLivePreviewDto,
  EvalLiveBillingDto,
  EvalLiveRunDto,
  RunEvalLiveBody,
  EvalSweepDto,
  EvalCandidateDto,
  EvalSwitchBody,
  StartEvalSweepBody,
} from './evals';
import { ProjectWatchpoints, ProjectWatchpointsDto, YourWatchpoints } from './watchpoints';
import {
  InstalledPluginDto,
  ProjectTrustDto,
  SetupPreviewDto,
  TrustOverrides,
  TrustSettingsDto,
  TrustSwitches,
} from './trust';
import {
  LiveSystemProposalsDto,
  LiveSystemsDto,
  PrecedentAnswer,
  PrecedentCandidateDto,
  PrecedentPatch,
  ProjectPrecedentsDto,
  TrustGrantDto,
  TrustPrecedentDto,
} from './trust-policy';
import {
  ApproveYourMcpServer,
  McpSignInChangedData,
  McpSignInsDto,
  StartMcpSignIn,
  YourMcpServerDto,
} from './your-mcp';
import { SkippedActionDto } from './skipped-actions';
import { OnboardingRunDto, OnboardingStartBody, ProjectAppStatusDto } from './onboarding';
import { ToolCallView } from './tool-call-view';
import {
  DraftSecondOpinionInput,
  FinishSecondOpinionInput,
  SecondOpinionAgainInput,
  SecondOpinionBody,
  SecondOpinionPatch,
} from './second-opinion';
import { BrowserAnswer, BrowserToolInputs, BrowserToolName } from './lane-browser';

const shapeMcpSchemas: Record<string, z.ZodType> = Object.fromEntries(
  Object.values(ShapeToolName).map((tool): [string, z.ZodType] => [
    `shape-mcp-${tool.replaceAll('_', '-')}-input`,
    ShapeToolInputs[tool],
  ]),
);

const mcpSchemas: Record<string, z.ZodType> = Object.fromEntries(
  Object.values(McpToolName).flatMap((tool): [string, z.ZodType][] => [
    [`mcp-${tool.replaceAll('_', '-')}-input`, McpToolInputs[tool]],
    [`mcp-${tool.replaceAll('_', '-')}-output`, McpToolOutputs[tool]],
  ]),
);

const builderMcpSchemas: Record<string, z.ZodType> = Object.fromEntries(
  Object.values(BuilderToolName).map((tool): [string, z.ZodType] => [
    `builder-mcp-${tool.replaceAll('_', '-')}-input`,
    AdvertisedBuilderToolInputs[tool],
  ]),
);

const laneBrowserSchemas: Record<string, z.ZodType> = {
  'lane-browser-answer': BrowserAnswer,
  ...Object.fromEntries(
    Object.values(BrowserToolName).map((tool): [string, z.ZodType] => [
      `lane-browser-${tool.replaceAll('_', '-')}-input`,
      BrowserToolInputs[tool],
    ]),
  ),
};

/** Every schema visible outside the daemon, keyed by the file stem of its generated JSON Schema. */
export const CONTRACT_SCHEMAS: Record<string, z.ZodType> = {
  'health-response': HealthResponse,
  'onboarding-run-dto': OnboardingRunDto,
  'onboarding-start-body': OnboardingStartBody,
  'project-app-status-dto': ProjectAppStatusDto,
  'health-public-response': HealthPublicResponse,
  'device-dto': DeviceDto,
  'pairing-code-dto': PairingCodeDto,
  'pair-request': PairRequest,
  'pair-response': PairResponse,
  'sharing-status-dto': SharingStatusDto,
  'put-sharing-body': PutSharingBody,
  'stay-reachable-body': StayReachableBody,
  'power-facts-dto': PowerFactsDto,
  'review-router-status-dto': ReviewRouterStatusDto,
  'router-setup-dto': RouterSetupDto,
  'review-road-test-dto': ReviewRoadTestDto,
  'connect-review-router-body': ConnectReviewRouterBody,
  'review-send': ReviewSend,
  'review-note': ReviewNote,
  'file-report-input': FileReportInput,
  'start-research-run-body': StartResearchRunBody,
  'research-run-detail-dto': ResearchRunDetailDto,
  'research-run-list-dto': ResearchRunListDto,
  'finding-task-body': FindingTaskBody,
  'finding-not-doing-body': FindingNotDoingBody,
  'finding-discuss-body': FindingDiscussBody,
  'finding-principle-body': FindingPrincipleBody,
  'finding-triage-dto': FindingTriageDto,
  'task-radar-finding-dto': TaskRadarFindingDto,
  'research-topic-detail-dto': ResearchTopicDetailDto,
  'research-topic-list-dto': ResearchTopicListDto,
  'research-topic-patch': ResearchTopicPatch,
  'start-topic-draft-body': StartTopicDraftBody,
  'qa-checklist-item-dto': QaChecklistItemDto,
  'qa-checklist-query': QaChecklistQuery,
  'qa-checklist-item-patch': QaChecklistItemPatch,
  'radar-settings-dto': RadarSettingsDto,
  'radar-search-status-dto': RadarSearchStatusDto,
  'radar-search-dto': RadarSearchDto,
  'event-ticket-dto': EventTicketDto,
  'agent-capabilities-dto': AgentCapabilitiesDto,
  'agent-command-dto': AgentCommandDto,
  'chat-create-input': ChatCreateInput,
  'chat-dto': ChatDto,
  'task-session-dto': TaskSessionDto,
  'task-discussion-dto': TaskDiscussionDto,
  'chat-models-dto': ChatModelsDto,
  'full-access-preview-dto': FullAccessPreviewDto,
  'chat-patch-input': ChatPatchInput,
  'chat-tool-result': ChatToolResult,
  'chat-work': ChatWork,
  'chat-work-choice': ChatWorkChoice,
  'chat-work-state-dto': ChatWorkStateDto,
  'chat-commit-request': ChatCommitRequest,
  'archive-preview-dto': ArchivePreviewDto,
  'archive-request': ArchiveRequest,
  'chat-search-query': ChatSearchQuery,
  'chat-search-page': ChatSearchPage,
  'conversation-files-query': ConversationFilesQuery,
  'project-file-match-dto': ProjectFileMatchDto,
  'sessions-settings-dto': SessionsSettingsDto,
  'sessions-settings-patch': SessionsSettingsPatch,
  'takeover-command-dto': TakeoverCommandDto,
  'takeover-dto': TakeoverDto,
  'takeover-preview-dto': TakeoverPreviewDto,
  'conversation-delta-frame': ConversationDeltaFrame,
  'conversation-dto': ConversationDto,
  'conversation-full-dto': ConversationFullDto,
  'conversation-item-dto': ConversationItemDto,
  'conversation-items-page': ConversationItemsPage,
  'conversation-live-dto': ConversationLiveDto,
  'folder-dto': FolderDto,
  'post-conversation-message': PostConversationMessage,
  'account-created-dto': AccountCreatedDto,
  'account-dto': AccountDto,
  'account-identity-dto': AccountIdentityDto,
  'account-input': AccountInput,
  'account-patch': AccountPatch,
  'account-pause-dto': AccountPauseDto,
  'account-secret-input': AccountSecretInput,
  'account-sign-in-dto': AccountSignInDto,
  'account-connect-dto': AccountConnectDto,
  'account-connecting-dto': AccountConnectingDto,
  'account-usage-dto': AccountUsageDto,
  'daemon-event': DaemonEvent,
  'handoff-input': HandoffInput,
  'batch-dto': BatchDto,
  'batch-start-input': BatchStartInput,
  'batch-start-result': BatchStartResult,
  'open-check-dto': OpenCheckDto,
  'ship-together-dto': ShipTogetherDto,
  'project-view-dto': ProjectViewDto,
  'auto-ceiling-today-dto': AutoCeilingTodayDto,
  'task-start-result': TaskStartResult,
  'project-dto': ProjectDto,
  'project-commands-dto': ProjectCommandsDto,
  'task-dto': TaskDto,
  'task-row-dto': TaskRowDto,
  'project-patch': ProjectPatch,
  'task-patch': TaskPatch,
  'workstream-dto': WorkstreamDto,
  'inbox-card-context-dto': InboxCardContextDto,
  'inbox-item-dto': InboxItemDto,
  'system-check-dto': SystemCheckDto,
  'agent-updates-input': AgentUpdatesInput,
  'watchpoint-hits-dto': WatchpointHitsDto,
  'eval-markers-dto': EvalMarkersDto,
  'eval-live-preview-dto': EvalLivePreviewDto,
  'eval-live-billing-dto': EvalLiveBillingDto,
  'eval-live-run-dto': EvalLiveRunDto,
  'run-eval-live-body': RunEvalLiveBody,
  'eval-sweep-dto': EvalSweepDto,
  'eval-candidate-dto': EvalCandidateDto,
  'eval-switch-body': EvalSwitchBody,
  'start-eval-sweep-body': StartEvalSweepBody,
  'task-eval-coverage-dto': TaskEvalCoverageDto,
  'project-watchpoints-dto': ProjectWatchpointsDto,
  'your-watchpoints': YourWatchpoints,
  'project-watchpoints': ProjectWatchpoints,
  'keep-awake-status': KeepAwakeStatus,
  'events-head': EventsHead,
  'keep-awake-input': KeepAwakeInput,
  'offsite-copy-result': OffsiteCopyResult,
  'offsite-backup-status': OffsiteBackupStatus,
  'offsite-backup-input': OffsiteBackupInput,
  'self-update-input': SelfUpdateInput,
  'self-update-status-dto': SelfUpdateStatusDto,
  'self-update-wait-input': SelfUpdateWaitInput,
  'codex-features-dto': CodexFeaturesDto,
  'admission-dto': AdmissionDto,
  'admission-hold-dto': AdmissionHoldDto,
  'status-dto': StatusDto,
  'status-line': StatusLine,
  'capacity-settings-dto': CapacitySettingsDto,
  'capacity-settings-input': CapacitySettingsInput,
  'machine-facts-dto': MachineFactsDto,
  'lane-permissions-dto': LanePermissionsDto,
  'trust-switches': TrustSwitches,
  'live-systems-dto': LiveSystemsDto,
  'live-system-proposals-dto': LiveSystemProposalsDto,
  'trust-grant-dto': TrustGrantDto,
  'trust-precedent-dto': TrustPrecedentDto,
  'precedent-candidate-dto': PrecedentCandidateDto,
  'precedent-answer': PrecedentAnswer,
  'precedent-patch': PrecedentPatch,
  'project-precedents-dto': ProjectPrecedentsDto,
  'tool-call-view': ToolCallView,
  'trust-overrides': TrustOverrides,
  'trust-settings-dto': TrustSettingsDto,
  'project-trust-dto': ProjectTrustDto,
  'setup-preview-dto': SetupPreviewDto,
  'installed-plugin-dto': InstalledPluginDto,
  'your-mcp-server-dto': YourMcpServerDto,
  'approve-your-mcp-server': ApproveYourMcpServer,
  'mcp-sign-ins-dto': McpSignInsDto,
  'mcp-sign-in-changed-data': McpSignInChangedData,
  'start-mcp-sign-in': StartMcpSignIn,
  'mcp-server-review': McpServerReview,
  'mcp-server-status-dto': McpServerStatusDto,
  'repo-mcp-servers-dto': RepoMcpServersDto,
  'set-repo-mcp-verdict': SetRepoMcpVerdict,
  'aa-model-dto': AaModelDto,
  'benchmark-key-input': BenchmarkKeyInput,
  'benchmark-status-dto': BenchmarkStatusDto,
  'github-signin-dto': GithubSigninDto,
  'github-status-dto': GithubStatusDto,
  'decision-model-list-dto': DecisionModelListDto,
  'decision-stats-list-dto': DecisionStatsListDto,
  'rule-stats-list-dto': RuleStatsListDto,
  'judge-call-dto': JudgeCallDto,
  'judge-calls-page-dto': JudgeCallsPageDto,
  'judge-calls-page-query': JudgeCallsPageQuery,
  'notice-posted-data': NoticePostedData,
  'activity-page-query': ActivityPageQuery,
  'activity-page-dto': ActivityPageDto,
  'activity-row-ref': ActivityRowRef,
  'inbox-page-dto': InboxPageDto,
  'inbox-page-query': InboxPageQuery,
  'inbox-delegation-dto': InboxDelegationDto,
  'inbox-delegation-input': InboxDelegationInput,
  'openrouter-sync-status-dto': OpenRouterSyncStatusDto,
  'judge-config-patch': JudgeConfigPatch,
  'judge-status-dto': JudgeStatusDto,
  'judge-test-result-dto': JudgeTestResultDto,
  'judge-replay-preview-query': JudgeReplayPreviewQuery,
  'judge-replay-preview-dto': JudgeReplayPreviewDto,
  'judge-replay-request': JudgeReplayRequest,
  'judge-replays-dto': JudgeReplaysDto,
  'board-column-delete': BoardColumnDelete,
  'board-column-dto': BoardColumnDto,
  'board-column-input': BoardColumnInput,
  'board-column-patch': BoardColumnPatch,
  'task-move': TaskMove,
  'placement-move-request': PlacementMoveRequest,
  'open-task-move': OpenTaskMove,
  'run-next-result': RunNextResult,
  'kind-dto': KindDto,
  'kind-input': KindInput,
  'kind-patch': KindPatch,
  'kind-order-input': KindOrderInput,
  'playbook-dto': PlaybookDto,
  'playbook-input': PlaybookInput,
  'folder-inspect-input': FolderInspectInput,
  'folder-inspection': FolderInspection,
  'folder-inspect-result': FolderInspectResult,
  'area-proposal-input': AreaProposalInput,
  'area-proposal-result': AreaProposalResult,
  'account-model-dto': AccountModelDto,
  'catalogue-status-dto': CatalogueStatusDto,
  'model-effort-dto': ModelEffortDto,
  'model-row-dto': ModelRowDto,
  'models-query': ModelsQuery,
  'model-measures-query': ModelMeasuresQuery,
  'model-measures-dto': ModelMeasuresDto,
  'model-eval-dto': ModelEvalDto,
  'provider-speed-dto': ProviderSpeedDto,
  'model-picks-query': ModelPicksQuery,
  'role-pick-dto': RolePickDto,
  'role-picks-dto': RolePicksDto,
  'model-setting': ModelSetting,
  'model-profile-dto': ModelProfileDto,
  'model-profile-patch': ModelProfilePatch,
  'picker-proposal-dto': PickerProposalDto,
  'decision-input': DecisionInput,
  'decision-dto': DecisionDto,
  'principle-draft': PrincipleDraft,
  'principle-input': PrincipleInput,
  'principle-dto': PrincipleDto,
  'reason-input': ReasonInput,
  'proposal-dto': ProposalDto,
  'proposal-accept': ProposalAccept,
  'proposal-reject': ProposalReject,
  'provenance-dto': ProvenanceDto,
  'knowledge-list-dto': KnowledgeListDto,
  'project-parts-dto': ProjectPartsDto,
  'tag-suggestion-ask': TagSuggestionAsk,
  'tag-suggestions-dto': TagSuggestionsDto,
  'tag-records': TagRecords,
  'tag-records-dto': TagRecordsDto,
  'knowledge-item-dto': KnowledgeItemDto,
  'knowledge-dry-run-dto': KnowledgeDryRunDto,
  'knowledge-source': KnowledgeSource,
  'decision-write': DecisionWrite,
  'decision-edit': DecisionEdit,
  'principle-write': PrincipleWrite,
  'principle-edit': PrincipleEdit,
  'proposal-verdict-accept': ProposalVerdictAccept,
  'proposal-verdict-reject': ProposalVerdictReject,
  'person-dto': PersonDto,
  'person-input': PersonInput,
  'persona-dto': PersonaDto,
  'persona-input': PersonaInput,
  'routing-rule-dto': RoutingRuleDto,
  'routing-rules-input': RoutingRulesInput,
  'stakeholder-timers-dto': StakeholderTimersDto,
  'stakeholder-send-dto': StakeholderSendDto,
  'send-input': SendInput,
  'ask-someone-input': AskSomeoneInput,
  'question-route-dto': QuestionRouteDto,
  'slack-status-dto': SlackStatusDto,
  'slack-member-dto': SlackMemberDto,
  'slack-token-input': SlackTokenInput,
  'project-integrations-dto': ProjectIntegrationsDto,
  'project-integrations-input': ProjectIntegrationsInput,
  'slack-channels-dto': SlackChannelsDto,
  'project-slack-sharing-dto': ProjectSlackSharingDto,
  'project-slack-sharing-input': ProjectSlackSharingInput,
  'linear-sign-ins-dto': LinearSignInsDto,
  'linear-read-check-dto': LinearReadCheckDto,
  'linear-reads-dto': LinearReadsDto,
  'linear-reads-input': LinearReadsInput,
  'linear-issues-dto': LinearIssuesDto,
  'linear-import-request': LinearImportRequest,
  'linear-import-result': LinearImportResult,
  'linear-import-undo-request': LinearImportUndoRequest,
  'linear-import-undo-result': LinearImportUndoResult,
  'linear-plan-import-request': LinearPlanImportRequest,
  'connect-service-dto': ConnectServiceDto,
  'figma-sign-ins-dto': FigmaSignInsDto,
  'figma-press-input': FigmaPressInput,
  'linear-post-dto': LinearPostDto,
  'task-linear-dto': TaskLinearDto,
  'linear-link-request': LinearLinkRequest,
  'linear-link-result': LinearLinkResult,
  'linear-reporter-settings': LinearReporterSettings,
  'compose-preview-dto': ComposePreviewDto,
  'step-plan-dto': StepPlanDto,
  'workstream-changes-dto': WorkstreamChangesDto,
  'goal-adopt-error': GoalAdoptError,
  'goal-adopt-input': GoalAdoptInput,
  'goal-adopt-preview': GoalAdoptPreview,
  'goal-brief': GoalBrief,
  'goal-criterion-dto': GoalCriterionDto,
  'goal-digest-dto': GoalDigestDto,
  'goal-dto': GoalDto,
  'goal-list-dto': GoalListDto,
  'human-touch-day-dto': HumanTouchDayDto,
  'human-touch-dto': HumanTouchDto,
  'card-type-dto': CardTypeDto,
  'card-type-window-dto': CardTypeWindowDto,
  'card-types-dto': CardTypesDto,
  'rigor-figures-dto': RigorFiguresDto,
  'rigor-figures-row-dto': RigorFiguresRowDto,
  'plan-draft': PlanDraft,
  'second-opinion-body': SecondOpinionBody,
  'second-opinion-patch': SecondOpinionPatch,
  'second-opinion-again-input': SecondOpinionAgainInput,
  'second-opinion-draft-input': DraftSecondOpinionInput,
  'second-opinion-finish-input': FinishSecondOpinionInput,
  'shape-dto': ShapeDto,
  'shape-message-dto': ShapeMessageDto,
  'shape-view-dto': ShapeViewDto,
  'skipped-action-dto': SkippedActionDto,
  'shape-input': ShapeInput,
  'shape-message-input': ShapeMessageInput,
  'shape-propose-result': ShapeProposeResult,
  'shape-convert-input': ShapeConvertInput,
  'shape-convert-result': ShapeConvertResult,
  'shape-convert-error': ShapeConvertError,
  'shape-withdraw-input': ShapeWithdrawInput,
  'shape-of-dto': ShapeOfDto,
  'shape-measures-dto': ShapeMeasuresDto,
  'shape-jev-setting-dto': ShapeJevSettingDto,
  'one-way-paths-dto': OneWayPathsDto,
  'small-proposal-limit-dto': SmallProposalLimitDto,
  'shape-rehearse-input': ShapeRehearseInput,
  'shape-rehearse-result': ShapeRehearseResult,
  'shape-approval-input': ShapeApprovalInput,
  'shape-dismiss-input': ShapeDismissInput,
  'shape-models-dto': ShapeModelsDto,
  'plan-bundle': PlanBundle,
  'plan-import-input': PlanImportInput,
  'plan-import-error': PlanImportError,
  'plan-import-preview': PlanImportPreview,
  'plan-import-result': PlanImportResult,
  'plan-export-input': PlanExportInput,
  'plan-export-result': PlanExportResult,
  'plan-anchor': PlanAnchor,
  'plan-ref': PlanRef,
  'section-index-entry': SectionIndexEntry,
  'anchor-check-dto': AnchorCheckDto,
  'plan-context': PlanContext,
  'plan-record-dto': PlanRecordDto,
  'plan-document-revision-dto': PlanDocumentRevisionDto,
  'plan-record-query': PlanRecordQuery,
  'plan-record-page': PlanRecordPage,
  'task-plan-context-dto': TaskPlanContextDto,
  'task-file-dto': TaskFileDto,
  'task-attachment-dto': TaskAttachmentDto,
  'task-link-dto': TaskLinkDto,
  'task-link-input': TaskLinkInput,
  'task-message-dto': TaskMessageDto,
  'task-message-input': TaskMessageInput,
  'task-thread-dto': TaskThreadDto,
  'task-screen-dto': TaskScreenDto,
  'task-screens-dto': TaskScreensDto,
  'task-picture-summary': TaskPictureSummary,
  'task-design-check-dto': TaskDesignCheckDto,
  'screens-matrix': ScreensMatrix,
  'pictures-status-dto': PicturesStatusDto,
  'sign-in-check-dto': SignInCheckDto,
  'pass-dto': PassDto,
  'pass-copy-log-dto': PassCopyLogDto,
  'pass-view-dto': PassViewDto,
  'pass-turn-dto': PassTurnDto,
  'pass-check-detail': PassCheckDetail,
  'pass-open-request': PassOpenRequest,
  'pass-opened-dto': PassOpenedDto,
  'take-out-result-dto': TakeOutResultDto,
  'pass-abandoned-dto': PassAbandonedDto,
  'shared-choice': SharedChoice,
  'pass-start-dto': PassStartDto,
  'pass-join-request': PassJoinRequest,
  'workbench-setup-dto': WorkbenchSetupDto,
  'area-overlaps-dto': AreaOverlapsDto,
  'goal-pass-pages-dto': GoalPassPagesDto,
  'pass-turn-with-files-dto': PassTurnWithFilesDto,
  'turn-activity-dto': TurnActivityDto,
  'session-activity-data': SessionActivityData,
  'pass-hold-dto': PassHoldDto,
  'pass-shared-change-dto': PassSharedChangeDto,
  'pass-card-detail': PassCardDetail,
  'pass-sign-off-dto': PassSignOffDto,
  'pass-pull-request-preview-dto': PassPullRequestPreviewDto,
  'pass-pull-request-dto': PassPullRequestDto,
  'take-out-preview-dto': TakeOutPreviewDto,
  'agent-skill-status': AgentSkillStatus,
  'agent-skill-input': AgentSkillInput,
  'agent-skill-info': AgentSkillInfo,
  'take-out-request': TakeOutRequest,
  'pass-pull-request-request': PassPullRequestRequest,
  'pass-close-preview-dto': PassClosePreviewDto,
  'pass-close-request': PassCloseRequest,
  'pass-close-answer-dto': PassCloseAnswerDto,
  'pass-close-continue-dto': PassCloseContinueDto,
  'pass-page-signed-off-data': PassPageSignedOffData,
  'eval-definition-changed-data': EvalDefinitionChangedData,
  ...mcpSchemas,
  ...builderMcpSchemas,
  ...laneBrowserSchemas,
  ...shapeMcpSchemas,
};

/** Renders each registered schema as JSON Schema text, keyed by file name. */
export function renderJsonSchemas(): Map<string, string> {
  return new Map(
    Object.entries(CONTRACT_SCHEMAS)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([stem, schema]) => [
        `${stem}.schema.json`,
        `${JSON.stringify(z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'input', unrepresentable: 'any' }), null, 2)}\n`,
      ]),
  );
}
