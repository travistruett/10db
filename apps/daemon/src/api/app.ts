import type { NewTaskInput } from '@10db/contracts';
import {
  GithubSigninDto,
  GithubStatusDto,
  AccountId,
  AccountInput,
  AccountPatch,
  AccountSecretInput,
  BatchId,
  BatchStartInput,
  BoardColumnDelete,
  BoardColumnId,
  BoardColumnInput,
  BoardColumnPatch,
  AreaProposalInput,
  DecisionEdit,
  DecisionId,
  DecisionWrite,
  TagRecords,
  TagSuggestionAsk,
  RepoPathsQuery,
  AppliesQuery,
  DomainError,
  KnowledgeListQuery,
  KnowledgeReason,
  ListReachQuery,
  readListReach,
  WorkstreamListQuery,
  PrincipleEdit,
  PrincipleId,
  PrincipleWrite,
  ProposalId,
  ProposalListQuery,
  RigorFiguresQuery,
  AcceptanceFiguresQuery,
  ProposalVerdictAccept,
  ProposalVerdictReject,
  EventsHead,
  PushSubscriptionInput,
  type PushKeyDto,
  FolderInspectInput,
  GoalAdoptInput,
  GoalPatch,
  QaChecklistItemId,
  QaChecklistItemPatch,
  QaChecklistQuery,
  PlanExportInput,
  PlanImportInput,
  PlanRecordList,
  PlanRecordQuery,
  GoalId,
  DevUiConnectionDto,
  HealthPublicResponse,
  HealthResponse,
  InboxAnswer,
  InboxItemId,
  InboxState,
  JudgeCallsPageQuery,
  ActivityPageQuery,
  RuleStatsQuery,
  ActivityRowRef,
  InboxPageQuery,
  JudgeConfigPatch,
  JudgeReplayPreviewQuery,
  JudgeReplayRequest,
  BenchmarkKeyInput,
  ModelMeasuresQuery,
  ModelPicksQuery,
  ModelsQuery,
  AgentSkillInput,
  KeepAwakeInput,
  OffsiteBackupInput,
  AgentOsApply,
  AgentOsInput,
  ExportInput,
  RepoPathInput,
  RestoreInput,
  ProjectWatchpoints,
  YourWatchpoints,
  SKILL_VERSION_HEADER,
  ANSWERER_HEADER,
  InboxDelegationInput,
  KindId,
  KindInput,
  KindOrderInput,
  KindPatch,
  PlaybookInput,
  LanePermissionsDto,
  LiveSystemsDto,
  McpServerName,
  SetRepoMcpVerdict,
  TrustOverrides,
  TrustSwitches,
  ApproveYourMcpServer,
  StartMcpSignIn,
  ModelProfileId,
  NetworkHostInput,
  Month,
  ModelProfilePatch,
  StakeholderReplyInput,
  AskSomeoneInput,
  PersonId,
  SendInput,
  SlackMembersQuery,
  SlackTokenInput,
  LinearLinkRequest,
  LinearReporterSettings,
  LinearImportRequest,
  LinearImportUndoRequest,
  LinearPlanImportRequest,
  LinearReadsInput,
  ConnectableService,
  ConnectServiceInput,
  ProjectIntegrationsInput,
  ProjectSlackSharingInput,
  StakeholderTimersDto,
  PersonaId,
  PersonaInput,
  PersonaPatch,
  EvalManifest,
  type NewEvalBody,
  EvalSuggestRequest,
  NewEvalRequest,
  EvalSuiteKey,
  EvalLiveRunId,
  EvalLiveRefused,
  RunEvalLiveBody,
  EvalSweepId,
  StartEvalSweepBody,
  EvalSwitchBody,
  EvalSuiteQuery,
  PersonInput,
  PickSize,
  BrowserSignInBody,
  BrowserSignInDto,
  PreviewSignInDto,
  AppAnswerBody,
  AppResourcesDto,
  AppSeenBody,
  ProjectCommandsDto,
  TaskPreviewDto,
  TaskPreviewOpenDto,
  TaskPreviewOpenBody,
  ProjectAppDto,
  AppStopBody,
  ProjectId,
  TrustGrantId,
  HookHash,
  TrustPrecedentId,
  PrecedentAnswer,
  PrecedentPatch,
  ProjectInput,
  type ProjectPatch,
  PROTOCOL_VERSION,
  RetryInput,
  RoutingRulesInput,
  SelfUpdateInput,
  SelfUpdateWaitInput,
  SHAPE_FILE_MAX_BYTES,
  ATTACHMENT_MAX_BYTES,
  AttachmentQuery,
  TaskAttachmentId,
  TaskLinkId,
  TaskLinkInput,
  OneWayPathsDto,
  PassId,
  PassJoinRequest,
  PassOpenRequest,
  PassRename,
  PassTurnId,
  SmallProposalLimitDto,
  SCREEN_READ_HEADER,
  ScreenClaimInput,
  ScreenImageInput,
  ScreenRefusalInput,
  WINDOW_READS,
  ShapeConvertInput,
  ShapeStartCountsQuery,
  ShapeDismissInput,
  ShapeAttachmentId,
  ShapeEditInput,
  ShapeFindingId,
  ShapeAcceptId,
  FigmaPressInput,
  ShapeApprovalInput,
  ShapeId,
  ShapeProposalId,
  ShapeModelInput,
  ShapeRehearseInput,
  ShapeResumeInput,
  ShapeUnpinInput,
  ShapeWithdrawInput,
  ShapeJevSettingDto,
  StartTaskInput,
  ReleaseDependentsInput,
  SystemCheckDto,
  AgentCopy,
  AgentUpdatesInput,
  CodexFeaturesDto,
  TakeOutRequest,
  PassCloseRequest,
  PassPullRequestRequest,
  ConversationFileId,
  TaskScreenId,
  DesignCheckId,
  TaskId,
  ChangesScope,
  WindowTaskInput,
  PlacementMoveRequest,
  OnboardingRunDto,
  OnboardingAllowHostsBody,
  OnboardingCommitBody,
  ProjectBranchesDto,
  OnboardingStartBody,
  OnboardingSpeedUpBody,
  OnboardingFileDto,
  OnboardingLogDto,
  ProjectAppStatusDto,
  TaskMessageInput,
  TASK_MESSAGE_PICTURES_MAX_BYTES,
  TaskMove,
  TaskPatch,
  toTaskRow,
  WorkstreamId,
  type AccountConfig,
  type GoalAdoptError,
  type PlanImportError,
  type ScreenRenderRequest,
  type ShapeConvertError,
  type ConversationDeltaFrame,
  ConversationId,
  NotFoundError,
  ConversationItemId,
  PostConversationMessage,
  FolderWhileHeldInput,
  type FolderWhileHeld,
  ChatCreateInput,
  ChatId,
  SecondOpinionAgainInput,
  SecondOpinionId,
  SecondOpinionPatch,
  ArchiveRequest,
  ChatCommitRequest,
  ChatSearchQuery,
  ChatWorkChoice,
  ChatPatchInput,
  ConversationFilesQuery,
  SessionsSettingsDto,
  SessionsSettingsPatch,
  CapacitySettingsInput,
  NightReportQuery,
  UpdateFixInput,
  UpdatesReadInput,
  TicketScope,
  EventTicketDto,
  PairRequest,
  PutSharingBody,
  ConnectReviewRouterBody,
  CreateReviewLinkBody,
  ReviewNotesSentBody,
  ReviewNoteId,
  REVIEW_MAIL_MAX,
  ReviewLinkId,
  type CreateReviewLinkAnswer,
  type ReviewLinkDto,
  type ReviewLinkUrlDto,
  type ReviewNoteDto,
  type ShareCheckDto,
  type ReviewRoadTestDto,
  type ReviewRouterStatusDto,
  type RouterSetupDto,
  type SharingStatusDto,
  StayReachableBody,
  type PowerFactsDto,
  DeviceId,
  FindingDiscussBody,
  ReportDiscussBody,
  FindingDecisionBody,
  FindingNotDoingBody,
  FindingPrincipleBody,
  FindingTaskBody,
  RadarSettingsDto,
  ResearchTopicId,
  ResearchTopicPatch,
  StartTopicDraftBody,
  ResearchFindingId,
  ResearchRunId,
  RunTargetQuery,
  StartResearchRunBody,
  RunRenameBody,
  PassOpenInEditorRequest,
} from '@10db/contracts';
import {
  AGENT_SKILL_REFUSAL,
  agentSkillMay,
  agentSkillMayPatchProject,
} from './agent-skill-access';
import { ProjectPatchRequest } from './project-patch-route';
import {
  BUILDER_ONLY_SETTING_REFUSAL,
  builderOnlyJudgePatch,
  builderOnlyProjectPatch,
  builderOnlySetting,
  isBuilderCall,
} from './builder-only-settings';
import { serveApp } from './app-static';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import { matchedRoutes } from 'hono/route';
import { validator } from 'hono/validator';
import type { RadarRoutes } from './radar-routes';
import type { UpgradeWebSocket } from 'hono/ws';
import { z } from 'zod';
import type { ApiServices } from './services';
import type { SelfUpdateServices, TaskRemovalServices } from './services';
import { PairingRefusedError, SharingNotReadyError, type DeviceService } from '../devices';
import { credentialMiddleware, type CredentialDeps } from './credential';
import type { SocketRegistry, Tickets } from '../devices';
import { Listener, listenerOf } from '../listeners';
import { answererOfRequest } from './answerer';
import { fromBuilder, ticketScopeOf } from './principal';
import type { ApiEnv } from './request-context';
import {
  hostGuard,
  originGuard,
  remoteMark,
  requestAllowlists,
  type RequestGuardDeps,
} from './request-guards';
import type { ListenerAllowlists } from '../listeners';
import { streamEvents } from './stream';
import { meterRequests, type RequestMeter } from './request-meter';

/** A kept picture never changes. */
const PICTURE_HEADERS = {
  'content-type': 'image/png',
  'cache-control': 'private, max-age=31536000, immutable',
  'x-content-type-options': 'nosniff',
} as const;

/** What the screen routes need from the screens module: the broker's window side and the kept pictures. */
export interface ScreenRoutes {
  /**
   * A window's ask. `window` names it, so its next ask puts back a request whose answer never reached it.
   */
  claim(
    signal: AbortSignal,
    ask: { readonly visible: boolean; readonly window: string },
  ): Promise<ScreenRenderRequest | null>;
  /** Puts a claimed request back for another window. */
  release(id: string): boolean;
  deliver(id: string, image: ScreenImageInput): boolean;
  refuse(id: string, reason: string): boolean;
  tokenValid(token: string): boolean;
  /** Whether a render token may make this request: a GET of a route a screen shows, nothing else. */
  mayRead(method: string, path: string): boolean;
  image(
    shapeId: ShapeId,
    name: string,
  ): { readonly bytes: Uint8Array; readonly mediaType: string } | null;
}

/**
 * What the sharing routes call. Declared here, not imported, so the API (and the desktop's `AppType`) never pulls in
 * the sharing module's daemon-only imports; the sharing service fits it.
 */
export interface SharingRoutes {
  status(): SharingStatusDto;
  set(body: PutSharingBody): Promise<SharingStatusDto>;
  requestCertificate(): Promise<SharingStatusDto>;
  connect(): Promise<SharingStatusDto>;
  setStayReachable(body: StayReachableBody): SharingStatusDto;
  power(): Promise<PowerFactsDto>;
}

/**
 * What the review router's routes call: Connect This Mac, Test and Disconnect. Declared here, as `SharingRoutes`
 * is, so the desktop's `AppType` pulls in no daemon import; the review-links connection fits it.
 */
export interface ReviewRouterRoutes {
  status(): ReviewRouterStatusDto;
  connect(body: ConnectReviewRouterBody): Promise<ReviewRouterStatusDto>;
  test(): Promise<ReviewRoadTestDto>;
  disconnect(): Promise<ReviewRouterStatusDto>;
}

/** What Set Up Review Links' routes call: a sign-in to Cloudflare that finds the router and connects this Mac. */
export interface RouterSetupRoutes {
  status(): RouterSetupDto;
  start(): Promise<RouterSetupDto>;
  cancel(): Promise<RouterSetupDto>;
}

/**
 * What the review links' routes call: Create, the list, one link and Revoke. Declared here, as
 * `ReviewRouterRoutes` is; the review-links `ReviewLinks` fits it.
 */
export interface ReviewLinkRoutes {
  create(body: CreateReviewLinkBody): Promise<CreateReviewLinkAnswer>;
  list(projectId: ProjectId | null): ReviewLinkDto[];
  get(id: ReviewLinkId): ReviewLinkDto;
  revoke(id: ReviewLinkId): Promise<ReviewLinkDto>;
  shareCheck(taskId: TaskId): ShareCheckDto;
  url(id: ReviewLinkId): ReviewLinkUrlDto;
  newLink(id: ReviewLinkId): Promise<ReviewLinkDto>;
  endSessions(id: ReviewLinkId): Promise<ReviewLinkDto>;
  extend(id: ReviewLinkId): Promise<ReviewLinkDto>;
  startOver(id: ReviewLinkId): Promise<ReviewLinkDto>;
  revokeAll(): Promise<ReviewLinkDto[]>;
  notes(id: ReviewLinkId): ReviewNoteDto[];
  notesSent(id: ReviewLinkId, body: ReviewNotesSentBody): ReviewLinkDto;
}

export interface ApiDeps {
  readonly startedAt: Date;
  /** Origins the UI is served from (Vite dev server, Tauri webview). */
  readonly allowedOrigins: readonly string[];
  /** The UI's bearer token, generated by the daemon at start. */
  readonly token: string;
  /** The 10db-task skill's bearer token, generated at start; a call with it acts as an agent, never the builder. */
  readonly agentSkillToken?: string;
  /** The port the main listener is bound to; null until it listens. Host names on it carry this port. */
  readonly listenPort: () => number | null;
  /** The share listener's Host and Origin lists, and the host's own tailnet login. */
  readonly share: {
    allowlists(): ListenerAllowlists | null;
    hostLogin(): string | null;
  };
  /** Device tokens, for the share listener. */
  readonly devices: CredentialDeps['devices'];
  /** Stream tickets: the route issues them, the credential middleware spends them. */
  readonly tickets: CredentialDeps['tickets'] & Pick<Tickets, 'issue'>;
  /** Open stream sockets, so a revoked device or a stopped listener closes them. */
  readonly sockets: SocketRegistry;
  /** The sharing and device-management services behind their routes; the routes answer 501 without it. */
  readonly remote?: { readonly sharing: SharingRoutes; readonly devices: DeviceService };
  /** This Mac's connection to its review router; the routes answer 501 without it. */
  readonly reviewRouter?: ReviewRouterRoutes;
  readonly routerSetup?: RouterSetupRoutes;
  /** The review links on this Mac; the routes answer 501 without it. */
  readonly reviewLinks?: ReviewLinkRoutes;
  /** Radar's runs and findings; the routes answer 501 without it. */
  readonly radar?: RadarRoutes;
  readonly services: ApiServices;
  /** Removes tasks that haven't started; the route answers 501 without it. */
  readonly taskRemoval?: TaskRemovalServices;
  /** Times each request's synchronous part as a unit of the daemon's work; absent, none is. */
  readonly requestMeter?: RequestMeter;
  /** The commit the app was built from, for `/health`; null or absent for a run from source. */
  readonly commit?: string | null;
  /**
   * The version of the skill this daemon ships. A call carrying another `x-10db-skill-version` is refused
   * with 409; null or absent when it ships none, or for a call with no header.
   */
  readonly skillVersion?: string | null;
  /** The browser origin opted in as 10db's own dev UI, for `/health`; absent when none is. */
  readonly devUiOrigin?: string | null;
  /** Every origin that is 10db's own dev UI now (`devUiOrigins`), read at each request. */
  readonly devUiOrigins?: () => ReadonlySet<string>;
  /**
   * 10db's own dev UI: its read-only token and what that token may reach (`devUiMayRead`); absent
   * when no dev UI origin is opted in.
   */
  readonly devUi?: {
    readonly token: string;
    mayRead(method: string, path: string): boolean;
  } | null;
  /** Push for paired devices; its routes answer 501 without it. */
  readonly push?: PushRoutes;
  /** The built served app (`dist-app/`) that `/app/` serves on the share listener; null or absent when there is none. */
  readonly appDir?: string | null;
  /** The self-update setting; its routes answer 501 without it. */
  readonly selfUpdate?: SelfUpdateServices;
  readonly upgradeWebSocket: UpgradeWebSocket;
  /** The MCP endpoint; it authenticates sessions itself. */
  mcp(req: Request): Promise<Response>;
  /** The builder's MCP endpoint, for the builder's own clients; the UI token guards it. */
  builderMcp?(req: Request): Promise<Response>;
  /** Draws Shape's `see_screen` pictures in the window (§5.5); the routes answer 501 without it. */
  readonly screens?: ScreenRoutes;
  /** Called with every error the API answers as a 500, so the daemon can log it. */
  onUnexpectedError(error: unknown): void;
}

const STATUS = { not_found: 404, conflict: 409, invalid: 400, upstream: 502 } as const;
/** What a route made for the calling device says to a client that is not one (the window's own token). */
const deviceOnly = {
  error: 'conflict',
  message: 'This is for a paired device: the 10db window has none',
} as const;
/** What a route that acts on the Mac itself says to any token but the 10db window's. */
const macOnly = {
  error: 'forbidden',
  message: 'Only the 10db app on this Mac can do this',
} as const;
const builderOnly = {
  error: 'forbidden',
  message: "Only the builder's own 10db app or paired devices can share or revoke a link",
} as const;
const OPEN_PATHS = new Set(['/health', '/mcp']);
/** A page of a conversation's items starts after this `seq`. */
const EvalLiveModelsWire = z.strictObject({ models: z.string().optional() });
// The picked models, comma-separated; each is checked against the suite when it is used.
const EvalLiveModelsQuery = z.strictObject({
  models: z
    .string()
    .max(1100)
    .transform((v) => (v === '' ? [] : v.split(',')))
    .pipe(z.array(z.string().min(1).max(100)).max(10))
    .optional(),
});
// The account the Run window's billing figures are for; absent is the project's own.
const EvalLiveBillingQuery = z.strictObject({ account: AccountId.optional() });
type EvalLiveBillingQuery = z.infer<typeof EvalLiveBillingQuery>;

const ConversationItemsQuery = z.object({
  afterSeq: z.coerce.number().int().nonnegative().optional(),
});

const STREAM_PATH = '/events/stream';

const Cursor = z.coerce.number().int().min(0).catch(0);
/** `recheck` is `1` or absent; anything else is a 400. */
const SystemQuery = z.object({ recheck: z.literal('1').optional() });
const AgentToolParam = z.object({ tool: AgentCopy.shape.tool });
const Limit = z.coerce.number().int().min(1).max(1000).catch(500);
/** How many judge calls to list: 1 to 100, and a larger number is read as 100. */
const JudgeCallsQuery = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .catch(20)
    .transform((n) => Math.min(n, 100)),
});
const StateList = z
  .string()
  .optional()
  // InboxState is an `as const` object, not a schema, so wrap it in z.enum to parse.
  .transform((s) => (s ? s.split(',').map((x) => z.enum(InboxState).parse(x)) : null));

/**
 * The largest request body the API reads: 8 MiB. The daemon's only thread buffers and parses a body
 * whole, so an unbounded one stalls every lane. A brief is held to 1 MiB of text (`goals/adopt.ts`),
 * and JSON escaping writes at most six bytes for a byte (`\u0001`), so 8 MiB takes any brief the
 * adopt route would accept.
 */
export const MAX_BODY_BYTES = 8 * 1024 * 1024;

const SHAPE_FILE_PATH = /^\/(shapes|chats)\/[^/]+\/files$/;
const ShapeFileQuery = z.object({ name: z.string().min(1).max(255) });
type ShapeFileQuery = z.infer<typeof ShapeFileQuery>;
const bodyLimiter = bodyLimit({ maxSize: MAX_BODY_BYTES });
// A dropped file is the one body that may be larger: up to 20 MB, and a little over so the service
// can name the limit in its refusal.
const fileBodyLimit = bodyLimit({ maxSize: SHAPE_FILE_MAX_BYTES + 1024 });
const TASK_THREAD_PATH =
  /^\/tasks\/[^/]+\/thread(\/redo)?$|^\/conversations\/[^/]+\/(messages|redo)$/;
// A builder's message carries its pictures in the one request, and a little over so the service can
// name the limit.
const messageBodyLimit = bodyLimit({ maxSize: TASK_MESSAGE_PICTURES_MAX_BYTES + 1024 * 1024 });
const ATTACHMENT_PATH = /^\/tasks\/[^/]+\/attachments$/;
// An attached file streams to disk and is counted as it goes (`receiveToPart`), so this limit reads only
// the length a request declares; Hono's would hold an undeclared body in memory whole.
const attachmentBodyLimit: MiddlewareHandler = async (c, next) => {
  if (Number(c.req.header('content-length') ?? '0') > ATTACHMENT_MAX_BYTES + 1024)
    throw new HTTPException(413, { message: 'The file is over the limit of 100 MB' });
  await next();
};
const limitBody: MiddlewareHandler = (c, next) =>
  (SHAPE_FILE_PATH.test(c.req.path)
    ? fileBodyLimit
    : TASK_THREAD_PATH.test(c.req.path)
      ? messageBodyLimit
      : ATTACHMENT_PATH.test(c.req.path)
        ? attachmentBodyLimit
        : bodyLimiter)(c, next);

/** A builder's message as a multipart form: a `text` part and a `picture` part for each picture. */
const TaskMessageForm = z.object({
  text: TaskMessageInput.shape.text.default(''),
  picture: z
    .union([z.instanceof(File), z.array(z.instanceof(File))])
    .optional()
    .transform((parts) => (parts === undefined ? [] : [parts].flat())),
});

/** A multipart field that may be sent once, many times or not at all. */
const RepeatedField = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((parts) => (parts === undefined ? [] : [parts].flat()));

const TaskThreadForm = TaskMessageForm.extend({
  mention: RepeatedField.pipe(PostConversationMessage.shape.mentions.unwrap()),
  reviewNoteId: RepeatedField.pipe(z.array(ReviewNoteId).max(REVIEW_MAIL_MAX)),
  redo: z.literal('true').optional(),
}).refine(
  (form) => form.redo === undefined || form.reviewNoteId.length > 0,
  'Review redo needs a note',
);
type TaskThreadForm = z.infer<typeof TaskThreadForm>;

/**
 * A conversation message as a multipart form: its text, a `mention` part per path, a `fileId` part per
 * dropped file, and its pictures.
 */
const ConversationMessageForm = TaskMessageForm.extend({
  folder: FolderWhileHeldInput.optional(),
  mention: RepeatedField,
  fileId: RepeatedField,
});

/**
 * The JSON of a route whose body is optional, whatever its content type: an empty body is `{}`, and one
 * that is not JSON throws, which `onError` answers as a 400.
 */
async function optionalJson(req: Context['req']): Promise<unknown> {
  const text = await req.text();
  return text.trim() === '' ? {} : JSON.parse(text);
}

/** A close or remove's body: an empty one is a plain call. */
async function releaseInput(req: Context['req']): Promise<ReleaseDependentsInput> {
  return ReleaseDependentsInput.parse(await optionalJson(req));
}

/** The pictures of a message's form, read whole. */
function pastedPictures(
  parts: readonly File[],
): Promise<{ readonly name: string; readonly bytes: Uint8Array }[]> {
  return Promise.all(
    parts.map(async (file) => ({
      name: file.name,
      bytes: new Uint8Array(await file.arrayBuffer()),
    })),
  );
}

/**
 * A builder message as a conversation route takes it: JSON for words alone, a multipart form when
 * pictures go with them.
 */
async function builderMessage(c: Context): Promise<{
  readonly text: string;
  readonly mentions: readonly string[];
  readonly fileIds: readonly ConversationFileId[];
  readonly pictures: readonly { readonly name: string; readonly bytes: Uint8Array }[];
  readonly folder?: FolderWhileHeld;
}> {
  if ((c.req.header('content-type') ?? '').startsWith('multipart/form-data')) {
    const form = ConversationMessageForm.parse(await c.req.parseBody({ all: true }));
    const { mentions, fileIds } = PostConversationMessage.parse({
      text: form.text,
      mentions: form.mention,
      fileIds: form.fileId,
    });
    return {
      text: form.text,
      mentions,
      fileIds,
      pictures: await pastedPictures(form.picture),
      ...(form.folder === undefined ? {} : { folder: form.folder }),
    };
  }
  const body = PostConversationMessage.parse(await c.req.json());
  return {
    text: body.text,
    mentions: body.mentions,
    fileIds: body.fileIds,
    pictures: [],
    ...(body.folder === undefined ? {} : { folder: body.folder }),
  };
}

/** `GET /chats?open=1`: the open tabs. `GET /chats?nestedIn=<id>`: the chats nested in one, open or not. */
const OpenChatsQuery = z.union([
  z.strictObject({ open: z.literal('1') }),
  z.strictObject({ nestedIn: ChatId }),
]);
const RecentChatsQuery = z.strictObject({
  projectId: ProjectId,
  limit: z.coerce.number().int().min(1).max(50).default(6),
});

/** The conversation a `/conversations/:id…` path names, when it does. */
const CONVERSATION_PATH = /^\/conversations\/([^/]+)/;

/** What a token held by code an agent may edit is told of a conversation it may not read. */
const CONVERSATION_WITHHELD = {
  error: 'forbidden',
  message: 'This conversation is shown only in the 10db app',
} as const;

/** What a paired device does about push; `push/` implements it (this file is typechecked by the desktop). */
export interface PushRoutes {
  key(): Promise<PushKeyDto>;
  subscribe(deviceId: DeviceId, input: PushSubscriptionInput): Promise<void>;
  unsubscribe(deviceId: DeviceId): void;
}

export function createApp(deps: ApiDeps) {
  /**
   * A token held by code an agent may edit (a screen's, the dev UI's) reads a conversation only where it
   * has a plan: what Plan's screen read before its transcript moved, never a task's thread, its tool
   * output or a chat with no plan. A path that names no conversation, or one 10db lacks (which answers 404), passes;
   * an ownership that can't be read refuses. The refusal is `CONVERSATION_WITHHELD`, which the view shows
   * where the conversation would be.
   */
  const shapeOwnedOrNone = (path: string): boolean => {
    const raw = CONVERSATION_PATH.exec(path)?.[1];
    if (raw === undefined) return true;
    const id = ConversationId.safeParse(raw);
    if (!id.success) return true;
    try {
      return deps.services.conversationHasPlan(id.data);
    } catch (error) {
      // Only a conversation 10db lacks passes, so its route answers 404; any other error refuses.
      return error instanceof NotFoundError;
    }
  };
  /** Whether a conversation is a Plan's; one that can't be read is not. */
  const planConversation = (id: ConversationId): boolean => {
    try {
      return deps.services.conversationHasPlan(id);
    } catch {
      return false;
    }
  };
  const shareLists = (): ListenerAllowlists | null => deps.share.allowlists();
  const guards: RequestGuardDeps = {
    allowlists: (listener) => {
      if (listener === Listener.Share) return shareLists();
      const port = deps.listenPort();
      return {
        hosts:
          port === null
            ? []
            : [`127.0.0.1:${String(port)}`, `localhost:${String(port)}`, `[::1]:${String(port)}`],
        origins: [...new Set([...deps.allowedOrigins, ...(deps.devUiOrigins?.() ?? [])])],
      };
    },
    hostLogin: () => deps.share.hostLogin(),
  };
  // The guards are statements, not links of the route chain below, so that chain stays shallow.
  const base = new Hono<ApiEnv>();
  // First, so a refusal by a guard below is timed like any other answer.
  if (deps.requestMeter) meterRequests(base, deps.requestMeter);
  base.use(
    '*',
    cors({
      // cors types its context loosely, so the binding is narrowed by hand.
      origin: (origin, c) => {
        const env: unknown = c.env;
        const bound = typeof env === 'object' && env !== null && 'listener' in env;
        const listener = bound && env.listener === Listener.Share ? Listener.Share : Listener.Main;
        return requestAllowlists(guards, c.req.raw, listener)?.origins.includes(origin) === true
          ? origin
          : null;
      },
      allowHeaders: ['Authorization', 'Content-Type', ANSWERER_HEADER, SCREEN_READ_HEADER],
    }),
  );
  base.use('*', hostGuard(guards));
  base.use('*', originGuard(guards));
  base.use('*', remoteMark(guards));
  base.use(
    '*',
    credentialMiddleware({
      uiToken: deps.token,
      ...(deps.agentSkillToken !== undefined ? { agentSkillToken: deps.agentSkillToken } : {}),
      ...(deps.devUi ? { devUi: deps.devUi } : {}),
      ...(deps.screens ? { screens: deps.screens } : {}),
      devices: deps.devices,
      tickets: deps.tickets,
    }),
  );
  // A token held by code an agent may edit reads only what its allowance names.
  base.use('*', async (c: Context<ApiEnv>, next) => {
    const principal = c.var.principal;
    if (OPEN_PATHS.has(c.req.path)) return next();
    // The dev UI's token: the page is code a pass's agents may be editing, so it only reads.
    if (principal.kind === 'dev_ui') {
      if (deps.devUi?.mayRead(c.req.method, c.req.path) !== true)
        return c.json(
          { error: 'forbidden', message: 'The dev UI reads only: act in the 10db app' },
          403,
        );
      return shapeOwnedOrNone(c.req.path) ? next() : c.json(CONVERSATION_WITHHELD, 403);
    }
    // A render token (Shape spec §5.5) belongs to one screen being drawn: it reads what a screen
    // shows and nothing else, so no write, no digest and no command can be reached with it.
    if (principal.kind === 'render') {
      if (deps.screens?.mayRead(c.req.method, c.req.path) !== true)
        return c.json({ error: 'forbidden', message: 'A screen is drawn read-only' }, 403);
      return shapeOwnedOrNone(c.req.path) ? next() : c.json(CONVERSATION_WITHHELD, 403);
    }
    // The skill's token reaches only the routes its commands call, judged by the routes Hono matched.
    if (principal.kind === 'agent_skill' && !agentSkillMay(matchedRoutes(c)))
      return c.json(AGENT_SKILL_REFUSAL, 403);
    // A setting that widens what agents may do is changed only by a call the builder makes.
    if (
      builderOnlySetting(matchedRoutes(c)) &&
      !isBuilderCall(c.req.header(ANSWERER_HEADER), principal)
    )
      return c.json(BUILDER_ONLY_SETTING_REFUSAL, 403);
    return next();
  });
  base.use('*', async (c, next) => {
    const shipped = deps.skillVersion ?? null;
    const presented = c.req.header(SKILL_VERSION_HEADER);
    if (
      OPEN_PATHS.has(c.req.path) ||
      shipped === null ||
      presented === undefined ||
      presented === shipped
    )
      return next();
    return c.json(
      {
        error: 'skill_version',
        message: `This 10db-task skill (${presented}) isn't the one this 10db ships (${shipped}). Restart 10db to update it, or turn on Settings › Agent skill › Agents in any repo can use 10db.`,
      },
      409,
    );
  });
  // After the token check, before any route reads the body. A declared length over the limit is
  // refused unread; a body with none is read only up to the limit.
  base.use('*', limitBody);
  // The served app's files: only the share listener reaches them, the matrix answers 404 on the main one.
  const served = serveApp(deps.appDir ?? null);
  base.get('/app', served);
  base.get('/app/*', served);
  const routes = base
    .all('/mcp', (c) => deps.mcp(c.req.raw))
    // Behind the UI-token middleware above: a managed session's token fails it.
    .all('/builder/mcp', async (c) =>
      deps.builderMcp
        ? await deps.builderMcp(c.req.raw)
        : c.json({ error: 'not_implemented', message: 'This daemon has no builder endpoint' }, 501),
    )
    .get('/health', (c) =>
      c.json(
        c.var.principal.kind === 'none'
          ? HealthPublicResponse.parse({ status: 'ok', protocolVersion: PROTOCOL_VERSION })
          : HealthResponse.parse({
              status: 'ok',
              protocolVersion: PROTOCOL_VERSION,
              startedAt: deps.startedAt.toISOString(),
              commit: deps.commit ?? null,
              devUiOrigin: deps.devUiOrigin ?? null,
              devUiOrigins: [...(deps.devUiOrigins?.() ?? [])],
            }),
      ),
    )
    .get('/projects', (c) => c.json(deps.services.listProjects()))
    .get('/projects/archived', (c) => c.json(deps.services.listArchivedProjects()))
    .post('/projects/:projectId/archive', (c) => {
      deps.services.archiveProject(ProjectId.parse(c.req.param('projectId')));
      return c.body(null, 204);
    })
    .post('/projects/:projectId/restore', (c) => {
      deps.services.restoreProject(ProjectId.parse(c.req.param('projectId')));
      return c.body(null, 204);
    })
    .post(
      '/projects',
      validator('json', (value): ProjectInput => ProjectInput.parse(value)),
      async (c) => c.json(await deps.services.createProject(c.req.valid('json')), 201),
    )
    .get(
      '/projects/:projectId/tasks',
      validator('query', (value): ListReachQuery => ListReachQuery.parse(value)),
      (c) =>
        c.json(
          deps.services
            .listTaskWindow(
              ProjectId.parse(c.req.param('projectId')),
              readListReach(c.req.valid('query')),
            )
            .map(toTaskRow),
        ),
    )
    .get('/tasks/:taskId', (c) =>
      c.json(deps.services.getTask(TaskId.parse(c.req.param('taskId')))),
    )
    .get('/tasks/:taskId/radar-finding', (c) =>
      deps.radar
        ? c.json(deps.radar.forTask(TaskId.parse(c.req.param('taskId'))))
        : c.json({ error: 'not_implemented' }, 501),
    )
    .post(
      '/radar/runs',
      validator('json', (value): StartResearchRunBody => StartResearchRunBody.parse(value)),
      (c) =>
        deps.radar
          ? c.json(deps.radar.start(c.req.valid('json')), 201)
          : c.json({ error: 'not_implemented' }, 501),
    )
    .get('/radar/runs', (c) =>
      deps.radar ? c.json({ runs: deps.radar.list() }) : c.json({ error: 'not_implemented' }, 501),
    )
    .get('/radar/runs/:id', (c) =>
      deps.radar
        ? c.json(deps.radar.detail(ResearchRunId.parse(c.req.param('id'))))
        : c.json({ error: 'not_implemented' }, 501),
    )
    .get('/radar/findings/:id', (c) =>
      deps.radar
        ? c.json({ finding: deps.radar.finding(ResearchFindingId.parse(c.req.param('id'))) })
        : c.json({ error: 'not_implemented' }, 501),
    )
    .post(
      '/radar/findings/:id/task',
      validator('json', (value): FindingTaskBody => FindingTaskBody.parse(value)),
      async (c) =>
        deps.radar
          ? c.json({
              finding: await deps.radar.task(
                ResearchFindingId.parse(c.req.param('id')),
                c.req.valid('json'),
              ),
            })
          : c.json({ error: 'not_implemented' }, 501),
    )
    .post(
      '/radar/findings/:id/not-doing',
      validator('json', (value): FindingNotDoingBody => FindingNotDoingBody.parse(value)),
      (c) =>
        deps.radar
          ? c.json({
              finding: deps.radar.notDoing(
                ResearchFindingId.parse(c.req.param('id')),
                c.req.valid('json'),
              ),
            })
          : c.json({ error: 'not_implemented' }, 501),
    )
    .post(
      '/radar/findings/:id/principle',
      validator('json', (value): FindingPrincipleBody => FindingPrincipleBody.parse(value)),
      (c) =>
        deps.radar
          ? c.json({
              finding: deps.radar.principle(
                ResearchFindingId.parse(c.req.param('id')),
                c.req.valid('json'),
              ),
            })
          : c.json({ error: 'not_implemented' }, 501),
    )
    .post(
      '/radar/findings/:id/decision',
      validator('json', (value): FindingDecisionBody => FindingDecisionBody.parse(value)),
      (c) =>
        deps.radar
          ? c.json({
              finding: deps.radar.decision(
                ResearchFindingId.parse(c.req.param('id')),
                c.req.valid('json'),
              ),
            })
          : c.json({ error: 'not_implemented' }, 501),
    )
    .post('/radar/findings/:id/discuss', async (c) => {
      // The body is optional: a press with no project names none.
      const body = FindingDiscussBody.parse(await optionalJson(c.req));
      return deps.radar
        ? c.json({
            finding: deps.radar.discuss(ResearchFindingId.parse(c.req.param('id')), body),
          })
        : c.json({ error: 'not_implemented' }, 501);
    })
    .post('/radar/runs/:id/discuss', async (c) => {
      const body = ReportDiscussBody.parse(await optionalJson(c.req));
      return deps.radar
        ? c.json(deps.radar.discussReport(ResearchRunId.parse(c.req.param('id')), body))
        : c.json({ error: 'not_implemented' }, 501);
    })
    .patch(
      '/radar/runs/:id',
      validator('json', (value): RunRenameBody => RunRenameBody.parse(value)),
      (c) =>
        deps.radar
          ? c.json(
              deps.radar.renameRun(
                ResearchRunId.parse(c.req.param('id')),
                c.req.valid('json').name,
              ),
            )
          : c.json({ error: 'not_implemented' }, 501),
    )
    .post('/radar/runs/:id/archive', (c) =>
      deps.radar
        ? c.json(deps.radar.archiveRun(ResearchRunId.parse(c.req.param('id')), true))
        : c.json({ error: 'not_implemented' }, 501),
    )
    .post('/radar/runs/:id/unarchive', (c) =>
      deps.radar
        ? c.json(deps.radar.archiveRun(ResearchRunId.parse(c.req.param('id')), false))
        : c.json({ error: 'not_implemented' }, 501),
    )
    .post('/radar/findings/:id/reopen', (c) =>
      deps.radar
        ? c.json({ finding: deps.radar.reopen(ResearchFindingId.parse(c.req.param('id'))) })
        : c.json({ error: 'not_implemented' }, 501),
    )
    .get('/radar/topics', (c) =>
      deps.radar ? c.json(deps.radar.topics()) : c.json({ error: 'not_implemented' }, 501),
    )
    .get('/radar/recommendations', async (c) =>
      deps.radar
        ? c.json(await deps.radar.recommendations(ProjectId.parse(c.req.query('project'))))
        : c.json({ error: 'not_implemented' }, 501),
    )
    .post(
      '/radar/topics/draft',
      validator('json', (value): StartTopicDraftBody => StartTopicDraftBody.parse(value)),
      (c) =>
        deps.radar
          ? c.json(deps.radar.draftTopic(c.req.valid('json')), 201)
          : c.json({ error: 'not_implemented' }, 501),
    )
    .post('/radar/topics/:id/conversation', (c) =>
      deps.radar
        ? c.json(deps.radar.startTopicConversation(ResearchTopicId.parse(c.req.param('id'))))
        : c.json({ error: 'not_implemented' }, 501),
    )
    .get('/radar/topics/:id', (c) =>
      deps.radar
        ? c.json(deps.radar.topic(ResearchTopicId.parse(c.req.param('id'))))
        : c.json({ error: 'not_implemented' }, 501),
    )
    .patch(
      '/radar/topics/:id',
      validator('json', (value): ResearchTopicPatch => ResearchTopicPatch.parse(value)),
      (c) =>
        deps.radar
          ? c.json(
              deps.radar.patchTopic(ResearchTopicId.parse(c.req.param('id')), c.req.valid('json')),
            )
          : c.json({ error: 'not_implemented' }, 501),
    )
    .post('/radar/topics/:id/save', (c) =>
      deps.radar
        ? c.json(deps.radar.saveTopic(ResearchTopicId.parse(c.req.param('id'))))
        : c.json({ error: 'not_implemented' }, 501),
    )
    .post('/radar/topics/:id/pause', (c) =>
      deps.radar
        ? c.json(deps.radar.pauseTopic(ResearchTopicId.parse(c.req.param('id'))))
        : c.json({ error: 'not_implemented' }, 501),
    )
    .post('/radar/topics/:id/resume', (c) =>
      deps.radar
        ? c.json(deps.radar.resumeTopic(ResearchTopicId.parse(c.req.param('id'))))
        : c.json({ error: 'not_implemented' }, 501),
    )
    .post('/radar/topics/:id/run', (c) =>
      deps.radar
        ? c.json(deps.radar.runTopic(ResearchTopicId.parse(c.req.param('id'))), 201)
        : c.json({ error: 'not_implemented' }, 501),
    )
    .delete('/radar/topics/:id', async (c) => {
      if (!deps.radar) return c.json({ error: 'not_implemented' }, 501);
      await deps.radar.deleteTopic(ResearchTopicId.parse(c.req.param('id')));
      return c.body(null, 204);
    })
    .get('/radar/run-target', (c) =>
      deps.radar
        ? c.json(deps.radar.runTarget(RunTargetQuery.parse(c.req.query())))
        : c.json({ error: 'not_implemented' }, 501),
    )
    .get('/radar/search-status', (c) =>
      deps.radar ? c.json(deps.radar.searchStatus()) : c.json({ error: 'not_implemented' }, 501),
    )
    .get('/radar/search', (c) =>
      deps.radar
        ? c.json(deps.radar.search(c.req.query('q') ?? ''))
        : c.json({ error: 'not_implemented' }, 501),
    )
    .get('/settings/radar', (c) =>
      deps.radar ? c.json(deps.radar.settings()) : c.json({ error: 'not_implemented' }, 501),
    )
    .put(
      '/settings/radar',
      validator('json', (value): RadarSettingsDto => RadarSettingsDto.parse(value)),
      (c) =>
        deps.radar
          ? c.json(deps.radar.putSettings(c.req.valid('json')))
          : c.json({ error: 'not_implemented' }, 501),
    )
    .post(
      '/projects/:projectId/tasks',
      validator('json', (value): NewTaskInput => WindowTaskInput.parse(value)),
      async (c) =>
        c.json(
          await deps.services.createTask(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('json'),
          ),
          201,
        ),
    )
    .post(
      '/projects/:projectId/placement',
      validator('json', (value): PlacementMoveRequest => PlacementMoveRequest.parse(value)),
      (c) =>
        c.json(
          deps.services.moveProjectTasks(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('json'),
          ),
        ),
    )
    .post(
      '/projects/:projectId/goals/adopt',
      validator('json', (value): GoalAdoptInput => GoalAdoptInput.parse(value)),
      async (c) => {
        const result = await deps.services.adoptGoal(
          ProjectId.parse(c.req.param('projectId')),
          c.req.valid('json'),
        );
        if (result.kind === 'adopted') return c.json(result.goal, 201);
        if (result.kind === 'previewed') return c.json(result.preview, 200);
        return c.json({ errors: result.errors } satisfies GoalAdoptError, 400);
      },
    )
    .get('/goals/:goalId', (c) =>
      c.json(deps.services.getGoal(GoalId.parse(c.req.param('goalId')))),
    )
    .patch(
      '/goals/:goalId',
      validator('json', (value): GoalPatch => GoalPatch.parse(value)),
      (c) =>
        c.json(deps.services.updateGoal(GoalId.parse(c.req.param('goalId')), c.req.valid('json'))),
    )
    .get('/projects/:projectId/shapes', (c) =>
      c.json(deps.services.listShapes(ProjectId.parse(c.req.param('projectId')))),
    )
    .get('/projects/:projectId/shape-jev', (c) =>
      c.json(deps.services.getShapeJev(ProjectId.parse(c.req.param('projectId')))),
    )
    .put(
      '/projects/:projectId/shape-jev',
      validator('json', (value): ShapeJevSettingDto => ShapeJevSettingDto.parse(value)),
      (c) =>
        c.json(
          deps.services.setShapeJev(ProjectId.parse(c.req.param('projectId')), c.req.valid('json')),
        ),
    )
    .get('/projects/:projectId/trust', async (c) =>
      c.json(await deps.services.projectTrust(ProjectId.parse(c.req.param('projectId')))),
    )
    .put(
      '/projects/:projectId/trust',
      validator('json', (value): TrustOverrides => TrustOverrides.parse(value)),
      async (c) =>
        c.json(
          await deps.services.setProjectTrust(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('json'),
          ),
        ),
    )
    .get('/projects/:projectId/live-systems', (c) =>
      c.json(deps.services.liveSystems(ProjectId.parse(c.req.param('projectId')))),
    )
    .put(
      '/projects/:projectId/live-systems',
      validator('json', (value): LiveSystemsDto => LiveSystemsDto.parse(value)),
      (c) =>
        c.json(
          deps.services.setLiveSystems(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('json'),
          ),
        ),
    )
    .get('/projects/:projectId/live-systems/proposals', async (c) =>
      c.json(await deps.services.liveSystemProposals(ProjectId.parse(c.req.param('projectId')))),
    )
    .get('/projects/:projectId/repo-mcp-servers', (c) =>
      c.json(deps.services.repoMcpServers(ProjectId.parse(c.req.param('projectId')))),
    )
    .put(
      '/projects/:projectId/repo-mcp-servers/:name',
      validator('json', (value): SetRepoMcpVerdict => SetRepoMcpVerdict.parse(value)),
      (c) =>
        c.json(
          deps.services.setRepoMcpVerdict(
            ProjectId.parse(c.req.param('projectId')),
            McpServerName.parse(c.req.param('name')),
            c.req.valid('json'),
          ),
        ),
    )
    .delete('/projects/:projectId/hook-approvals/:hash', async (c) =>
      c.json(
        await deps.services.revokeProjectHook(
          ProjectId.parse(c.req.param('projectId')),
          HookHash.parse(c.req.param('hash')),
        ),
      ),
    )
    .delete('/projects/:projectId/kept-off-hooks/:hash', async (c) =>
      c.json(
        await deps.services.askAgainHook(
          ProjectId.parse(c.req.param('projectId')),
          HookHash.parse(c.req.param('hash')),
        ),
      ),
    )
    .get('/projects/:projectId/trust-grants', (c) =>
      c.json(deps.services.trustGrants(ProjectId.parse(c.req.param('projectId')))),
    )
    .delete('/projects/:projectId/trust-grants/:grantId', (c) => {
      deps.services.removeTrustGrant(
        ProjectId.parse(c.req.param('projectId')),
        TrustGrantId.parse(c.req.param('grantId')),
      );
      return c.body(null, 204);
    })
    .get('/projects/:projectId/precedents', async (c) =>
      c.json(await deps.services.precedents(ProjectId.parse(c.req.param('projectId')))),
    )
    .post(
      '/projects/:projectId/precedents/answer',
      validator('json', (value): PrecedentAnswer => PrecedentAnswer.parse(value)),
      async (c) =>
        c.json(
          await deps.services.answerPrecedents(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('json'),
          ),
        ),
    )
    .patch(
      '/projects/:projectId/precedents/:precedentId',
      validator('json', (value): PrecedentPatch => PrecedentPatch.parse(value)),
      async (c) =>
        c.json(
          await deps.services.patchPrecedent(
            ProjectId.parse(c.req.param('projectId')),
            TrustPrecedentId.parse(c.req.param('precedentId')),
            c.req.valid('json'),
          ),
        ),
    )
    .get('/projects/:projectId/one-way-paths', (c) =>
      c.json(deps.services.getOneWayPaths(ProjectId.parse(c.req.param('projectId')))),
    )
    .put(
      '/projects/:projectId/one-way-paths',
      validator('json', (value): OneWayPathsDto => OneWayPathsDto.parse(value)),
      (c) =>
        c.json(
          deps.services.setOneWayPaths(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('json'),
          ),
        ),
    )
    .get('/projects/:projectId/small-proposal-limit', (c) =>
      c.json(deps.services.getSmallProposalLimit(ProjectId.parse(c.req.param('projectId')))),
    )
    .put(
      '/projects/:projectId/small-proposal-limit',
      validator('json', (value): SmallProposalLimitDto => SmallProposalLimitDto.parse(value)),
      (c) =>
        c.json(
          deps.services.setSmallProposalLimit(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('json'),
          ),
        ),
    )
    // The builder's knowledge (docs/knowledge-api.md): one list, writes with dry runs, provenance.
    .get(
      '/projects/:projectId/knowledge',
      validator('query', (value): KnowledgeListQuery => KnowledgeListQuery.parse(value)),
      (c) =>
        c.json(
          deps.services.listKnowledge(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('query'),
          ),
        ),
    )
    .get('/projects/:projectId/parts', async (c) =>
      c.json(
        await deps.services.projectParts(
          ProjectId.parse(c.req.param('projectId')),
          c.req.raw.signal,
        ),
      ),
    )
    .get(
      '/projects/:projectId/paths',
      validator('query', (value): RepoPathsQuery => RepoPathsQuery.parse(value)),
      async (c) =>
        c.json(
          await deps.services.repoPaths(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('query'),
            c.req.raw.signal,
          ),
        ),
    )
    .get(
      '/projects/:projectId/applies',
      validator('query', (value): AppliesQuery => AppliesQuery.parse(value)),
      async (c) =>
        c.json(
          await deps.services.knowledgeApplying(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('query'),
            c.req.raw.signal,
          ),
        ),
    )
    .post(
      '/projects/:projectId/tag-suggestions',
      validator('json', (value): TagSuggestionAsk => TagSuggestionAsk.parse(value)),
      async (c) =>
        c.json(
          await deps.services.suggestTags(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('json'),
            c.req.raw.signal,
          ),
        ),
    )
    .patch(
      '/projects/:projectId/tags',
      validator('json', (value): TagRecords => TagRecords.parse(value)),
      (c) =>
        c.json(
          deps.services.tagRecords(ProjectId.parse(c.req.param('projectId')), c.req.valid('json')),
        ),
    )
    .post(
      '/projects/:projectId/decisions',
      validator('json', (value): DecisionWrite => DecisionWrite.parse(value)),
      (c) => {
        const out = deps.services.recordDecision(
          ProjectId.parse(c.req.param('projectId')),
          c.req.valid('json'),
        );
        return 'dryRun' in out ? c.json(out, 200) : c.json(out, 201);
      },
    )
    .post(
      '/decisions/:id/supersede',
      validator('json', (value): DecisionEdit => DecisionEdit.parse(value)),
      (c) => {
        const out = deps.services.supersedeDecision(
          DecisionId.parse(c.req.param('id')),
          c.req.valid('json'),
        );
        return 'dryRun' in out ? c.json(out, 200) : c.json(out, 201);
      },
    )
    .post(
      '/decisions/:id/withdraw',
      validator('json', (value): KnowledgeReason => KnowledgeReason.parse(value)),
      (c) =>
        c.json(
          deps.services.withdrawDecision(DecisionId.parse(c.req.param('id')), c.req.valid('json')),
        ),
    )
    .get('/decisions/:id/provenance', (c) =>
      c.json(deps.services.decisionProvenance(DecisionId.parse(c.req.param('id')))),
    )
    .post(
      '/projects/:projectId/principles',
      validator('json', (value): PrincipleWrite => PrincipleWrite.parse(value)),
      (c) => {
        const out = deps.services.createPrinciple(
          ProjectId.parse(c.req.param('projectId')),
          c.req.valid('json'),
        );
        return 'dryRun' in out ? c.json(out, 200) : c.json(out, 201);
      },
    )
    .post(
      '/principles/:id/supersede',
      validator('json', (value): PrincipleEdit => PrincipleEdit.parse(value)),
      (c) => {
        const out = deps.services.supersedePrinciple(
          PrincipleId.parse(c.req.param('id')),
          c.req.valid('json'),
        );
        return 'dryRun' in out ? c.json(out, 200) : c.json(out, 201);
      },
    )
    .post(
      '/principles/:id/retire',
      validator('json', (value): KnowledgeReason => KnowledgeReason.parse(value)),
      (c) =>
        c.json(
          deps.services.retirePrinciple(PrincipleId.parse(c.req.param('id')), c.req.valid('json')),
        ),
    )
    .post(
      '/principles/:id/withdraw',
      validator('json', (value): KnowledgeReason => KnowledgeReason.parse(value)),
      (c) =>
        c.json(
          deps.services.withdrawPrinciple(
            PrincipleId.parse(c.req.param('id')),
            c.req.valid('json'),
          ),
        ),
    )
    .get('/principles/:id/provenance', (c) =>
      c.json(deps.services.principleProvenance(PrincipleId.parse(c.req.param('id')))),
    )
    .get(
      '/projects/:projectId/proposals',
      validator('query', (value): ProposalListQuery => ProposalListQuery.parse(value)),
      (c) =>
        c.json(
          deps.services.listProposals(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('query'),
          ),
        ),
    )
    .post(
      '/proposals/:id/accept',
      validator('json', (value): ProposalVerdictAccept => ProposalVerdictAccept.parse(value)),
      (c) =>
        c.json(
          deps.services.acceptProposal(ProposalId.parse(c.req.param('id')), c.req.valid('json')),
        ),
    )
    .post(
      '/proposals/:id/reject',
      validator('json', (value): ProposalVerdictReject => ProposalVerdictReject.parse(value)),
      (c) =>
        c.json(
          deps.services.rejectProposal(ProposalId.parse(c.req.param('id')), c.req.valid('json')),
        ),
    )
    .get('/shape-measures', (c) => c.json(deps.services.shapeMeasures()))
    // Sessions spec §10: one set of routes for every explore conversation, whoever owns it.
    .get('/conversations/:conversationId', (c) =>
      c.json(deps.services.getConversation(ConversationId.parse(c.req.param('conversationId')))),
    )
    .get(
      '/conversations/:conversationId/items',
      validator('query', (value) => ConversationItemsQuery.parse(value)),
      (c) =>
        c.json(
          deps.services.conversationItems(
            ConversationId.parse(c.req.param('conversationId')),
            c.req.valid('query').afterSeq ?? null,
          ),
        ),
    )
    // A paired device never opens an app on this Mac's screen: it gets the command, whatever the setting.
    .post('/conversations/:conversationId/takeover', async (c) =>
      c.json(
        await deps.services.openTakeover(ConversationId.parse(c.req.param('conversationId')), {
          copyOnly: c.var.principal.kind === 'device',
        }),
      ),
    )
    .post('/conversations/:conversationId/takeover/command', async (c) =>
      c.json(
        await deps.services.takeoverCommand(ConversationId.parse(c.req.param('conversationId'))),
      ),
    )
    .get('/conversations/:conversationId/takeover/preview', async (c) =>
      c.json(
        await deps.services.takeoverPreview(ConversationId.parse(c.req.param('conversationId'))),
      ),
    )
    .get('/conversations/:conversationId/takeover', (c) =>
      c.json(deps.services.takeoverOf(ConversationId.parse(c.req.param('conversationId')))),
    )
    .post('/conversations/:conversationId/hand-back', async (c) => {
      await deps.services.handBack(ConversationId.parse(c.req.param('conversationId')));
      return c.body(null, 204);
    })
    .get('/conversations/:conversationId/live', (c) =>
      c.json(deps.services.conversationLive(ConversationId.parse(c.req.param('conversationId')))),
    )
    // JSON for words alone, a multipart form when pictures go with them.
    .post('/conversations/:conversationId/messages', async (c) => {
      const id = ConversationId.parse(c.req.param('conversationId'));
      return c.json(await deps.services.postConversationMessage(id, await builderMessage(c)), 202);
    })
    .get('/conversations/:conversationId/files/:fileId', (c) => {
      const picture = deps.services.conversationPicture(
        ConversationId.parse(c.req.param('conversationId')),
        ConversationFileId.parse(c.req.param('fileId')),
      );
      return c.body(picture.bytes, 200, {
        'content-type': picture.mediaType,
        'cache-control': 'private, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
      });
    })
    .get(
      '/conversations/:conversationId/files',
      validator('query', (value): ConversationFilesQuery => ConversationFilesQuery.parse(value)),
      async (c) =>
        c.json(
          await deps.services.conversationFiles(
            ConversationId.parse(c.req.param('conversationId')),
            c.req.valid('query').q,
          ),
        ),
    )
    .put(
      '/chats/:chatId/planning',
      validator('json', (value): { on: boolean } => z.object({ on: z.boolean() }).parse(value)),
      (c) => {
        const chatId = ChatId.parse(c.req.param('chatId'));
        deps.services.setPlanning(chatId, c.req.valid('json').on);
        return c.json({ planning: deps.services.getChat(chatId).planning });
      },
    )
    // A file dropped into a chat: kept for its next message, and the plan's file if one is made; no plan is made.
    .post(
      '/chats/:chatId/files',
      validator('query', (value): ShapeFileQuery => ShapeFileQuery.parse(value)),
      async (c) => {
        const { name } = c.req.valid('query');
        const bytes = new Uint8Array(await c.req.arrayBuffer());
        return c.json(
          await deps.services.addChatFile(ChatId.parse(c.req.param('chatId')), { name, bytes }),
          201,
        );
      },
    )
    .get('/chats/:chatId/files', (c) =>
      c.json(deps.services.chatFiles(ChatId.parse(c.req.param('chatId')))),
    )
    // The builder left an unsent file out: it goes, and its place under the cap is free again.
    .delete('/chats/:chatId/files/:fileId', (c) => {
      deps.services.removeChatFile(
        ChatId.parse(c.req.param('chatId')),
        ConversationFileId.parse(c.req.param('fileId')),
      );
      return c.body(null, 204);
    })
    // Sessions (spec §7.1, §10): a chat's own routes; its conversation is served by the ones above.
    .get(
      '/chats',
      validator('query', (value): z.infer<typeof OpenChatsQuery> => OpenChatsQuery.parse(value)),
      (c) => {
        const query = c.req.valid('query');
        return c.json(
          'open' in query ? deps.services.openChats() : deps.services.nestedChats(query.nestedIn),
        );
      },
    )
    .get(
      '/chats/recent',
      validator('query', (value): z.infer<typeof RecentChatsQuery> =>
        RecentChatsQuery.parse(value),
      ),
      (c) => {
        const query = c.req.valid('query');
        return c.json(deps.services.recentChats(query.projectId, query.limit));
      },
    )
    // Registered before every `/chats/:chatId` route, so "search" is never read as a chat id.
    .get(
      '/chats/search',
      validator('query', (value): ChatSearchQuery => ChatSearchQuery.parse(value)),
      (c) => c.json(deps.services.searchChats(c.req.valid('query'))),
    )
    .get('/chats/:chatId', (c) =>
      c.json(deps.services.getChat(ChatId.parse(c.req.param('chatId')))),
    )
    .post(
      '/chats',
      validator('json', (value): ChatCreateInput => ChatCreateInput.parse(value)),
      (c) => c.json(deps.services.createChat(c.req.valid('json')), 201),
    )
    .patch(
      '/chats/:chatId',
      validator('json', (value): ChatPatchInput => ChatPatchInput.parse(value)),
      async (c) =>
        c.json(
          await deps.services.patchChat(ChatId.parse(c.req.param('chatId')), c.req.valid('json')),
        ),
    )
    .post('/chats/:chatId/stop-waiting', (c) =>
      c.json(deps.services.stopChatWaiting(ChatId.parse(c.req.param('chatId')))),
    )
    .get('/projects/:projectId/folder', async (c) =>
      c.json(await deps.services.projectFolder(ProjectId.parse(c.req.param('projectId')))),
    )
    .post('/chats/:chatId/archive', async (c) => {
      // The body is optional: a session with no worktree has nothing to be warned about.
      const request = ArchiveRequest.parse(await optionalJson(c.req));
      const answer = await deps.services.archiveChat(ChatId.parse(c.req.param('chatId')), request);
      return answer.archived ? c.json(answer.chat, 200) : c.json(answer.preview, 409);
    })
    .post(
      '/chats/:chatId/commit',
      validator('json', (value): ChatCommitRequest => ChatCommitRequest.parse(value)),
      async (c) =>
        c.json(
          await deps.services.chatCommit(
            ChatId.parse(c.req.param('chatId')),
            c.req.valid('json'),
            c.req.raw.signal,
          ),
        ),
    )
    .post('/chats/:chatId/pull-request', async (c) =>
      c.json(
        await deps.services.chatPullRequest(ChatId.parse(c.req.param('chatId')), c.req.raw.signal),
      ),
    )
    .post('/chats/:chatId/merge', async (c) =>
      c.json(await deps.services.chatMerge(ChatId.parse(c.req.param('chatId')), c.req.raw.signal)),
    )
    .get('/chats/:chatId/changes', async (c) =>
      c.json(await deps.services.chatChanges(ChatId.parse(c.req.param('chatId')))),
    )
    .get('/chats/:chatId/work', async (c) =>
      c.json(
        await deps.services.chatWorkState(ChatId.parse(c.req.param('chatId')), c.req.raw.signal),
      ),
    )
    .post(
      '/chats/:chatId/work',
      validator('json', (value): ChatWorkChoice => ChatWorkChoice.parse(value)),
      async (c) => {
        const answer = await deps.services.chooseChatWork(
          ChatId.parse(c.req.param('chatId')),
          c.req.valid('json'),
        );
        return c.json(answer.work, answer.settled ? 200 : 409);
      },
    )
    .post('/chats/:chatId/unarchive', (c) =>
      c.json(deps.services.unarchiveChat(ChatId.parse(c.req.param('chatId')))),
    )
    .post('/chats/:chatId/plan', (c) =>
      c.json(deps.services.showChatPlan(ChatId.parse(c.req.param('chatId')))),
    )
    .post('/chats/:chatId/second-opinions/draft', (c) =>
      c.json(deps.services.openSecondOpinion(ChatId.parse(c.req.param('chatId')))),
    )
    .get('/second-opinions/:id', (c) =>
      c.json(deps.services.getSecondOpinion(SecondOpinionId.parse(c.req.param('id')))),
    )
    .patch(
      '/second-opinions/:id',
      validator('json', (value): SecondOpinionPatch => SecondOpinionPatch.parse(value)),
      (c) =>
        c.json(
          deps.services.patchSecondOpinion(
            SecondOpinionId.parse(c.req.param('id')),
            c.req.valid('json'),
          ),
        ),
    )
    .post('/second-opinions/:id/ask', (c) =>
      c.json(deps.services.askSecondOpinion(SecondOpinionId.parse(c.req.param('id')))),
    )
    .post('/second-opinions/:id/cancel', async (c) =>
      c.json(await deps.services.cancelSecondOpinion(SecondOpinionId.parse(c.req.param('id')))),
    )
    .post(
      '/second-opinions/:id/again',
      validator('json', (value): SecondOpinionAgainInput => SecondOpinionAgainInput.parse(value)),
      (c) =>
        c.json(
          deps.services.againSecondOpinion(
            SecondOpinionId.parse(c.req.param('id')),
            c.req.valid('json').question ?? null,
          ),
        ),
    )
    .get('/chats/:chatId/full-access/preview', (c) =>
      c.json(deps.services.fullAccessPreview(ChatId.parse(c.req.param('chatId')))),
    )
    .get(
      '/projects/:projectId/chat-models',
      validator('query', (value): { account?: AccountId | undefined } =>
        z.object({ account: AccountId.optional() }).parse(value),
      ),
      (c) =>
        c.json(
          deps.services.chatModels(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('query').account,
          ),
        ),
    )
    .post('/conversations/:conversationId/send-now', (c) =>
      c.json(
        deps.services.sendConversationNow(ConversationId.parse(c.req.param('conversationId'))),
      ),
    )
    .post('/conversations/:conversationId/stop', async (c) =>
      c.json(
        await deps.services.stopConversation(ConversationId.parse(c.req.param('conversationId'))),
      ),
    )
    .post('/conversations/:conversationId/redo', async (c) => {
      const id = ConversationId.parse(c.req.param('conversationId'));
      return c.json(await deps.services.redoConversation(id, await builderMessage(c)), 202);
    })
    .get('/conversations/:conversationId/items/:itemId/full', (c) =>
      c.json(
        deps.services.conversationFull(
          ConversationId.parse(c.req.param('conversationId')),
          ConversationItemId.parse(c.req.param('itemId')),
        ),
      ),
    )
    .get('/shapes/:shapeId', (c) =>
      c.json(deps.services.getShapeView(ShapeId.parse(c.req.param('shapeId')))),
    )
    .post(
      '/shapes/:shapeId/rehearse',
      validator('json', (value): ShapeRehearseInput => ShapeRehearseInput.parse(value)),
      (c) =>
        c.json(
          deps.services.rehearseShape(ShapeId.parse(c.req.param('shapeId')), c.req.valid('json')),
          202,
        ),
    )
    // A mock-up the builder dropped, drawn as an <img> and never in a frame.
    .get('/shapes/:shapeId/attachments/:attachmentId/image', (c) => {
      const image = deps.services.shapeMockupImage(
        ShapeId.parse(c.req.param('shapeId')),
        ShapeAttachmentId.parse(c.req.param('attachmentId')),
      );
      return c.body(image.bytes, 200, {
        'content-type': image.mediaType,
        'cache-control': 'private, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
      });
    })
    .post(
      '/shapes/:shapeId/attachments/:attachmentId/approval',
      validator('json', (value): ShapeApprovalInput => ShapeApprovalInput.parse(value)),
      (c) => {
        deps.services.approveShapeAttachment(
          ShapeId.parse(c.req.param('shapeId')),
          ShapeAttachmentId.parse(c.req.param('attachmentId')),
          c.req.valid('json'),
        );
        return c.body(null, 204);
      },
    )
    .post(
      '/shapes/:shapeId/attachments/:attachmentId/figma',
      validator('json', (value): FigmaPressInput => FigmaPressInput.parse(value)),
      (c) =>
        c.json(
          deps.services.figmaShapeAttachment(
            ShapeId.parse(c.req.param('shapeId')),
            ShapeAttachmentId.parse(c.req.param('attachmentId')),
            c.req.valid('json'),
          ),
          202,
        ),
    )
    .post('/shapes/:shapeId/attachments/:attachmentId/figma/open', async (c) => {
      await deps.services.openFigmaFrame(
        ShapeId.parse(c.req.param('shapeId')),
        ShapeAttachmentId.parse(c.req.param('attachmentId')),
      );
      return c.body(null, 204);
    })
    .post(
      '/shapes/:shapeId/review',
      validator('json', (value): ShapeRehearseInput => ShapeRehearseInput.parse(value)),
      (c) =>
        c.json(
          deps.services.reviewShape(ShapeId.parse(c.req.param('shapeId')), c.req.valid('json')),
          202,
        ),
    )
    .post(
      '/shapes/:shapeId/design-review',
      validator('json', (value): ShapeRehearseInput => ShapeRehearseInput.parse(value)),
      async (c) =>
        c.json(
          await deps.services.designReviewShape(
            ShapeId.parse(c.req.param('shapeId')),
            c.req.valid('json'),
          ),
          202,
        ),
    )
    .post(
      '/shapes/:shapeId/findings/:findingId/dismiss',
      validator('json', (value): ShapeDismissInput => ShapeDismissInput.parse(value)),
      (c) => {
        deps.services.dismissShapeFinding(
          ShapeId.parse(c.req.param('shapeId')),
          ShapeFindingId.parse(c.req.param('findingId')),
          c.req.valid('json'),
        );
        return c.body(null, 204);
      },
    )
    .put(
      '/shapes/:shapeId/model',
      validator('json', (value): ShapeModelInput => ShapeModelInput.parse(value)),
      (c) =>
        c.json(
          deps.services.chooseShapeModel(
            ShapeId.parse(c.req.param('shapeId')),
            c.req.valid('json').model,
            c.req.valid('json').effort,
          ),
        ),
    )
    .get(
      '/shapes/:shapeId/start-counts',
      validator('query', (value): ShapeStartCountsQuery => ShapeStartCountsQuery.parse(value)),
      (c) =>
        c.json(
          deps.services.shapeStartCounts(
            ShapeId.parse(c.req.param('shapeId')),
            c.req.valid('query').proposalIds,
          ),
        ),
    )
    .post(
      '/shapes/:shapeId/convert',
      validator('json', (value): ShapeConvertInput => ShapeConvertInput.parse(value)),
      async (c) => {
        const outcome = await deps.services.convertShape(
          ShapeId.parse(c.req.param('shapeId')),
          c.req.valid('json'),
        );
        if (outcome.kind === 'converted') return c.json(outcome.result, 200);
        return c.json({ errors: outcome.errors } satisfies ShapeConvertError, 400);
      },
    )
    .post(
      '/shapes/:shapeId/resume',
      validator('json', (value): ShapeResumeInput => ShapeResumeInput.parse(value)),
      (c) =>
        c.json(
          deps.services.resumeShape(
            ShapeId.parse(c.req.param('shapeId')),
            c.req.valid('json').event,
          ),
        ),
    )
    .get('/goals/:goalId/shape', (c) =>
      c.json(deps.services.getGoalShape(GoalId.parse(c.req.param('goalId')))),
    )
    .post('/goals/:goalId/discuss', (c) =>
      c.json(deps.services.discussGoal(GoalId.parse(c.req.param('goalId')))),
    )
    .get('/tasks/:taskId/discussion', (c) =>
      c.json(deps.services.taskDiscussion(TaskId.parse(c.req.param('taskId')))),
    )
    .post('/tasks/:taskId/discuss', (c) =>
      c.json(deps.services.discussTask(TaskId.parse(c.req.param('taskId')))),
    )
    .get('/tasks/:taskId/shape', (c) =>
      c.json(deps.services.getTaskShape(TaskId.parse(c.req.param('taskId')))),
    )
    .post('/goals/:goalId/remove-draft', (c) => {
      deps.services.removeDraftGoal(GoalId.parse(c.req.param('goalId')));
      return c.body(null, 204);
    })
    .post('/shapes/:shapeId/accepts/:acceptId/undo', (c) =>
      c.json(
        deps.services.undoShapeAccept(
          ShapeId.parse(c.req.param('shapeId')),
          ShapeAcceptId.parse(c.req.param('acceptId')),
        ),
      ),
    )
    .post('/shapes/:shapeId/tasks/:taskId/split', (c) => {
      deps.services.splitShapeTask(
        ShapeId.parse(c.req.param('shapeId')),
        TaskId.parse(c.req.param('taskId')),
      );
      return c.body(null, 204);
    })
    .post(
      '/shapes/:shapeId/decisions/:decisionId/withdraw',
      validator('json', (value): ShapeWithdrawInput => ShapeWithdrawInput.parse(value)),
      (c) => {
        deps.services.withdrawShapeDecision(
          ShapeId.parse(c.req.param('shapeId')),
          DecisionId.parse(c.req.param('decisionId')),
          c.req.valid('json').reason,
        );
        return c.body(null, 204);
      },
    )
    .post(
      '/shapes/:shapeId/principles/:principleId/withdraw',
      validator('json', (value): ShapeWithdrawInput => ShapeWithdrawInput.parse(value)),
      (c) => {
        deps.services.withdrawShapePrinciple(
          ShapeId.parse(c.req.param('shapeId')),
          PrincipleId.parse(c.req.param('principleId')),
          c.req.valid('json').reason,
        );
        return c.body(null, 204);
      },
    )
    .patch(
      '/shapes/:shapeId/proposals/:proposalId',
      validator('json', (value): ShapeEditInput => ShapeEditInput.parse(value)),
      (c) => {
        deps.services.editShapeProposal(
          ShapeId.parse(c.req.param('shapeId')),
          ShapeProposalId.parse(c.req.param('proposalId')),
          c.req.valid('json').fields,
        );
        return c.body(null, 204);
      },
    )
    .post(
      '/shapes/:shapeId/proposals/:proposalId/unpin',
      validator('json', (value): ShapeUnpinInput => ShapeUnpinInput.parse(value)),
      (c) => {
        deps.services.unpinShapeProposal(
          ShapeId.parse(c.req.param('shapeId')),
          ShapeProposalId.parse(c.req.param('proposalId')),
          c.req.valid('json').field,
        );
        return c.body(null, 204);
      },
    )
    .post('/shapes/:shapeId/proposals/:proposalId/restore', (c) => {
      deps.services.restoreShapeProposal(
        ShapeId.parse(c.req.param('shapeId')),
        ShapeProposalId.parse(c.req.param('proposalId')),
      );
      return c.body(null, 204);
    })
    .post('/shapes/:shapeId/proposals/:proposalId/drop', (c) => {
      deps.services.dropShapeProposal(
        ShapeId.parse(c.req.param('shapeId')),
        ShapeProposalId.parse(c.req.param('proposalId')),
      );
      return c.body(null, 204);
    })
    // The file itself is the body, so a 20 MB drop is not base64 inside JSON: its name is the query and
    // what it is comes from its bytes.
    .post(
      '/shapes/:shapeId/files',
      validator('query', (value): ShapeFileQuery => ShapeFileQuery.parse(value)),
      async (c) => {
        const { name } = c.req.valid('query');
        const bytes = new Uint8Array(await c.req.arrayBuffer());
        return c.json(
          await deps.services.addShapeFile(ShapeId.parse(c.req.param('shapeId')), { name, bytes }),
          201,
        );
      },
    );
  // The chain is cut into statements of under about 150 routes each: a longer one is deeper than
  // the linter's parser and TypeScript's assignment walk can follow on a single file's lint.
  const front = routes
    // Screens (§5.5): the window asks for a screen to draw, and answers with the picture or a reason.
    // A window's token reaches them: this Mac's on the main listener, a paired device's on the share one.
    // A render token answers nothing: its reads are held to GETs.
    .post(
      '/screens/claim',
      // A window that says nothing, with no body, asks as a visible one.
      validator('json', (value): ScreenClaimInput =>
        ScreenClaimInput.partial()
          .transform(({ visible }) => ({ visible: visible ?? true }))
          .parse(value),
      ),
      async (c) => {
        if (!deps.screens) return c.json({ error: 'not_implemented' }, 501);
        const principal = c.var.principal;
        const shared = listenerOf(c.env) === Listener.Share;
        const device = shared && principal.kind === 'device' ? principal.deviceId : null;
        // Whether the device may still be handed a screen: not revoked, and the share listener still serving.
        const live = (): boolean =>
          device === null || (deps.devices.isActive(device) && deps.share.allowlists() !== null);
        // A device's ask ends when the device is revoked or sharing stops, as its sockets do, so a revoked
        // device is never handed a request it is still waiting on. A revoke between the credential check and
        // this registration closed no socket of this ask, so liveness is read again once it is registered.
        const ended = new AbortController();
        const forget =
          device === null
            ? () => undefined
            : deps.sockets.add(
                { scope: TicketScope.Full, deviceId: device, listener: Listener.Share },
                {
                  close: () => {
                    ended.abort();
                  },
                },
              );
        let request: ScreenRenderRequest | null = null;
        try {
          if (live())
            request = await deps.screens.claim(AbortSignal.any([c.req.raw.signal, ended.signal]), {
              visible: c.req.valid('json').visible,
              // One window per device, and this Mac's own on the main listener.
              window: device === null ? principal.kind : `device:${device}`,
            });
          else ended.abort();
        } finally {
          forget();
        }
        // The window stopped waiting as the request was handed over: the answer would go nowhere.
        if (c.req.raw.signal.aborted) {
          if (request !== null) deps.screens.release(request.id);
          return c.body(null, 204);
        }
        if (ended.signal.aborted || !live()) {
          // Handed over as the ask ended: the next window to ask draws it instead.
          if (request !== null) deps.screens.release(request.id);
          // Only a revoke is a 401, which the window reads as Pair Again; sharing that stopped or changed its
          // name ends the ask as empty, and the window asks again.
          return device !== null && !deps.devices.isActive(device)
            ? c.json({ error: 'unauthorized' }, 401)
            : c.body(null, 204);
        }
        if (request === null) return c.body(null, 204);
        // The render token never leaves this Mac: a frame on the share listener reads over its window's own
        // token, which the daemon holds to a screen's reads by the frame's header.
        return c.json(shared ? { ...request, token: WINDOW_READS } : request);
      },
    )
    .post(
      '/screens/:requestId/image',
      validator('json', (value): ScreenImageInput => ScreenImageInput.parse(value)),
      (c) => {
        if (!deps.screens) return c.json({ error: 'not_implemented' }, 501);
        return deps.screens.deliver(c.req.param('requestId'), c.req.valid('json'))
          ? c.body(null, 204)
          : c.json({ error: 'not_found', message: 'No screen is waiting for that picture' }, 404);
      },
    )
    .post(
      '/screens/:requestId/refuse',
      validator('json', (value): ScreenRefusalInput => ScreenRefusalInput.parse(value)),
      (c) => {
        if (!deps.screens) return c.json({ error: 'not_implemented' }, 501);
        return deps.screens.refuse(c.req.param('requestId'), c.req.valid('json').reason)
          ? c.body(null, 204)
          : c.json({ error: 'not_found', message: 'No screen is waiting for that answer' }, 404);
      },
    )
    // Sharing this Mac and the devices paired to it. The auth matrix decides which listener and
    // credential reach them; the skill's token is refused them, as every route it doesn't call.
    .get('/sharing', (c) =>
      deps.remote
        ? c.json(deps.remote.sharing.status())
        : c.json({ error: 'not_implemented' }, 501),
    )
    .put(
      '/sharing',
      validator('json', (value) => PutSharingBody.parse(value)),
      async (c) =>
        deps.remote
          ? c.json(await deps.remote.sharing.set(c.req.valid('json')))
          : c.json({ error: 'not_implemented' }, 501),
    )
    // Runs Tailscale's cert on the Mac, so only the 10db window may, as with connect below.
    .post('/sharing/certificate', async (c) => {
      if (c.var.principal.kind !== 'this_mac') return c.json(macOnly, 403);
      return deps.remote
        ? c.json(await deps.remote.sharing.requestCertificate())
        : c.json({ error: 'not_implemented' }, 501);
    })
    // Runs a command on the Mac, so only the 10db window may: a paired device's token passes the share listener's
    // API row, and is refused here.
    .post('/sharing/connect', async (c) => {
      if (c.var.principal.kind !== 'this_mac') return c.json(macOnly, 403);
      return deps.remote
        ? c.json(await deps.remote.sharing.connect())
        : c.json({ error: 'not_implemented' }, 501);
    })
    // Keeps the Mac awake, a setting of the Mac itself, so only the 10db window on it may change it.
    .put(
      '/sharing/stay-reachable',
      validator('json', (value) => StayReachableBody.parse(value)),
      (c) => {
        if (c.var.principal.kind !== 'this_mac') return c.json(macOnly, 403);
        return deps.remote
          ? c.json(deps.remote.sharing.setStayReachable(c.req.valid('json')))
          : c.json({ error: 'not_implemented' }, 501);
      },
    )
    .get('/sharing/power', async (c) =>
      deps.remote
        ? c.json(await deps.remote.sharing.power())
        : c.json({ error: 'not_implemented' }, 501),
    )
    // This Mac's review router. Connecting hands a router the means to reach this Mac's previews, so the three writes
    // are the 10db window's alone: a paired device's token passes the share listener's API row, and is refused here.
    .get('/review-router', (c) =>
      deps.reviewRouter
        ? c.json(deps.reviewRouter.status())
        : c.json({ error: 'not_implemented' }, 501),
    )
    .post(
      '/review-router/connect',
      async (c, next) => {
        if (c.var.principal.kind !== 'this_mac') return c.json(macOnly, 403);
        await next();
        return undefined;
      },
      validator('json', (value) => ConnectReviewRouterBody.parse(value)),
      async (c) =>
        deps.reviewRouter
          ? c.json(await deps.reviewRouter.connect(c.req.valid('json')))
          : c.json({ error: 'not_implemented' }, 501),
    )
    .post('/review-router/test', async (c) => {
      if (c.var.principal.kind !== 'this_mac') return c.json(macOnly, 403);
      return deps.reviewRouter
        ? c.json(await deps.reviewRouter.test())
        : c.json({ error: 'not_implemented' }, 501);
    })
    .delete('/review-router', async (c) => {
      if (c.var.principal.kind !== 'this_mac') return c.json(macOnly, 403);
      return deps.reviewRouter
        ? c.json(await deps.reviewRouter.disconnect())
        : c.json({ error: 'not_implemented' }, 501);
    })
    // Its sign-in is the 10db window's alone too, the read included: the address it answers names the sign-in under way.
    .get('/review-router/setup', (c) => {
      if (c.var.principal.kind !== 'this_mac') return c.json(macOnly, 403);
      return deps.routerSetup
        ? c.json(deps.routerSetup.status())
        : c.json({ error: 'not_implemented' }, 501);
    })
    .post('/review-router/setup', async (c) => {
      if (c.var.principal.kind !== 'this_mac') return c.json(macOnly, 403);
      return deps.routerSetup
        ? c.json(await deps.routerSetup.start())
        : c.json({ error: 'not_implemented' }, 501);
    })
    .delete('/review-router/setup', async (c) => {
      if (c.var.principal.kind !== 'this_mac') return c.json(macOnly, 403);
      return deps.routerSetup
        ? c.json(await deps.routerSetup.cancel())
        : c.json({ error: 'not_implemented' }, 501);
    })
    // Review links send a build of the builder's work out, so only the builder's clients make, read or
    // revoke one (spec V6): the 10db window, or a paired device that shares from a laptop onto this Mac.
    .post(
      '/review-links',
      async (c, next) => {
        if (!fromBuilder(c.var.principal)) return c.json(builderOnly, 403);
        await next();
        return undefined;
      },
      validator('json', (value) => CreateReviewLinkBody.parse(value)),
      async (c) =>
        deps.reviewLinks
          ? c.json(await deps.reviewLinks.create(c.req.valid('json')), 202)
          : c.json({ error: 'not_implemented' }, 501),
    )
    .get('/review-links', (c) => {
      if (!fromBuilder(c.var.principal)) return c.json(builderOnly, 403);
      const projectId = c.req.query('projectId');
      return deps.reviewLinks
        ? c.json(deps.reviewLinks.list(projectId === undefined ? null : ProjectId.parse(projectId)))
        : c.json({ error: 'not_implemented' }, 501);
    })
    .get('/review-share', (c) => {
      if (!fromBuilder(c.var.principal)) return c.json(builderOnly, 403);
      return deps.reviewLinks
        ? c.json(deps.reviewLinks.shareCheck(TaskId.parse(c.req.query('taskId'))))
        : c.json({ error: 'not_implemented' }, 501);
    })
    .post('/review-links/revoke-all', async (c) => {
      if (!fromBuilder(c.var.principal)) return c.json(builderOnly, 403);
      return deps.reviewLinks
        ? c.json(await deps.reviewLinks.revokeAll())
        : c.json({ error: 'not_implemented' }, 501);
    })
    .get('/review-links/:id/url', (c) => {
      if (!fromBuilder(c.var.principal)) return c.json(builderOnly, 403);
      return deps.reviewLinks
        ? c.json(deps.reviewLinks.url(ReviewLinkId.parse(c.req.param('id'))))
        : c.json({ error: 'not_implemented' }, 501);
    })
    .post('/review-links/:id/new-link', async (c) => {
      if (!fromBuilder(c.var.principal)) return c.json(builderOnly, 403);
      return deps.reviewLinks
        ? c.json(await deps.reviewLinks.newLink(ReviewLinkId.parse(c.req.param('id'))))
        : c.json({ error: 'not_implemented' }, 501);
    })
    .post('/review-links/:id/end-sessions', async (c) => {
      if (!fromBuilder(c.var.principal)) return c.json(builderOnly, 403);
      return deps.reviewLinks
        ? c.json(await deps.reviewLinks.endSessions(ReviewLinkId.parse(c.req.param('id'))))
        : c.json({ error: 'not_implemented' }, 501);
    })
    .post('/review-links/:id/extend', async (c) => {
      if (!fromBuilder(c.var.principal)) return c.json(builderOnly, 403);
      return deps.reviewLinks
        ? c.json(await deps.reviewLinks.extend(ReviewLinkId.parse(c.req.param('id'))))
        : c.json({ error: 'not_implemented' }, 501);
    })
    .post('/review-links/:id/start-over', async (c) => {
      if (!fromBuilder(c.var.principal)) return c.json(builderOnly, 403);
      return deps.reviewLinks
        ? c.json(await deps.reviewLinks.startOver(ReviewLinkId.parse(c.req.param('id'))), 202)
        : c.json({ error: 'not_implemented' }, 501);
    })
    .get('/review-links/:id/notes', (c) => {
      if (!fromBuilder(c.var.principal)) return c.json(builderOnly, 403);
      return deps.reviewLinks
        ? c.json(deps.reviewLinks.notes(ReviewLinkId.parse(c.req.param('id'))))
        : c.json({ error: 'not_implemented' }, 501);
    })
    .post('/review-links/:id/notes/sent', async (c) => {
      if (!fromBuilder(c.var.principal)) return c.json(builderOnly, 403);
      return deps.reviewLinks
        ? c.json(
            deps.reviewLinks.notesSent(
              ReviewLinkId.parse(c.req.param('id')),
              ReviewNotesSentBody.parse(await c.req.json()),
            ),
          )
        : c.json({ error: 'not_implemented' }, 501);
    })
    .get('/review-links/:id', (c) => {
      if (!fromBuilder(c.var.principal)) return c.json(builderOnly, 403);
      return deps.reviewLinks
        ? c.json(deps.reviewLinks.get(ReviewLinkId.parse(c.req.param('id'))))
        : c.json({ error: 'not_implemented' }, 501);
    })
    .delete('/review-links/:id', async (c) => {
      if (!fromBuilder(c.var.principal)) return c.json(builderOnly, 403);
      return deps.reviewLinks
        ? c.json(await deps.reviewLinks.revoke(ReviewLinkId.parse(c.req.param('id'))))
        : c.json({ error: 'not_implemented' }, 501);
    })
    .get('/devices', (c) =>
      deps.remote ? c.json(deps.remote.devices.list()) : c.json({ error: 'not_implemented' }, 501),
    )
    .post('/devices/pairing-code', (c) =>
      deps.remote
        ? c.json(deps.remote.devices.pairingCode())
        : c.json({ error: 'not_implemented' }, 501),
    )
    .post(
      '/devices/pair',
      validator('json', (value) => PairRequest.parse(value)),
      async (c) => {
        if (!deps.remote) return c.json({ error: 'not_implemented' }, 501);
        // Serve replaces a forged header on the share listener; the main listener's value is the client's.
        const forwarded = c.req.header('X-Forwarded-For')?.split(',').at(-1)?.trim();
        const peer = listenerOf(c.env) === Listener.Share && forwarded ? forwarded : null;
        return c.json(await deps.remote.devices.pair(c.req.valid('json'), peer));
      },
    )
    // The calling device's own routes come before `/devices/:deviceId`, which would read `me` as an id.
    .delete('/devices/me', (c) => {
      const principal = c.var.principal;
      if (!deps.remote || principal.kind !== 'device') return c.json(deviceOnly, 409);
      return deps.remote.devices.revoke(principal.deviceId)
        ? c.body(null, 204)
        : c.json({ error: 'not_found', message: 'No such device' }, 404);
    })
    .get('/push/key', async (c) =>
      deps.push ? c.json(await deps.push.key()) : c.json({ error: 'not_implemented' }, 501),
    )
    .put(
      '/devices/me/push',
      validator('json', (value) => PushSubscriptionInput.parse(value)),
      async (c) => {
        const principal = c.var.principal;
        if (!deps.push) return c.json({ error: 'not_implemented' }, 501);
        if (principal.kind !== 'device') return c.json(deviceOnly, 409);
        await deps.push.subscribe(principal.deviceId, c.req.valid('json'));
        return c.body(null, 204);
      },
    )
    .delete('/devices/me/push', (c) => {
      const principal = c.var.principal;
      if (!deps.push) return c.json({ error: 'not_implemented' }, 501);
      if (principal.kind !== 'device') return c.json(deviceOnly, 409);
      deps.push.unsubscribe(principal.deviceId);
      return c.body(null, 204);
    })
    .delete('/devices/:deviceId', (c) => {
      if (!deps.remote) return c.json({ error: 'not_implemented' }, 501);
      return deps.remote.devices.revoke(DeviceId.parse(c.req.param('deviceId')))
        ? c.body(null, 204)
        : c.json({ error: 'not_found', message: 'No such device' }, 404);
    })
    // A kept screenshot, for the transcript row that names it.
    .get('/shapes/:shapeId/screens/:name', (c) => {
      const image = deps.screens?.image(ShapeId.parse(c.req.param('shapeId')), c.req.param('name'));
      if (!image) return c.json({ error: 'not_found', message: 'No such screenshot' }, 404);
      return c.body(image.bytes as Uint8Array<ArrayBuffer>, 200, {
        'content-type': image.mediaType,
        'cache-control': 'private, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
      });
    })
    // A planning effort as one Plan: 201 when it makes the Plan, 200 for an update or a dry run.
    .post(
      '/projects/:projectId/plans/import',
      validator('json', (value): PlanImportInput => PlanImportInput.parse(value)),
      async (c) => {
        const outcome = await deps.services.importPlan(
          ProjectId.parse(c.req.param('projectId')),
          c.req.valid('json'),
        );
        if (outcome.kind === 'imported')
          return c.json(outcome.result, outcome.result.created ? 201 : 200);
        if (outcome.kind === 'previewed') return c.json(outcome.preview, 200);
        return c.json({ errors: outcome.errors } satisfies PlanImportError, 400);
      },
    )
    // The record as Markdown, outside every checkout; a refused folder answers 400 naming why.
    .post(
      '/shapes/:shapeId/export',
      validator('json', (value): PlanExportInput => PlanExportInput.parse(value)),
      async (c) =>
        c.json(
          await deps.services.exportPlan(
            ShapeId.parse(c.req.param('shapeId')),
            c.req.valid('json'),
          ),
        ),
    )
    // The Record view's reads: the record whole, a revision's text, and each list a page at a time.
    .get('/shapes/:shapeId/record', (c) =>
      c.json(deps.services.getPlanRecord(ShapeId.parse(c.req.param('shapeId')))),
    )
    .get('/shapes/:shapeId/documents/:documentId/revisions/:number', (c) =>
      c.json(
        deps.services.getPlanRevision(
          ShapeId.parse(c.req.param('shapeId')),
          ShapeAttachmentId.parse(c.req.param('documentId')),
          z.coerce.number().int().min(1).parse(c.req.param('number')),
        ),
      ),
    )
    .get(
      '/shapes/:shapeId/record/:list',
      validator('query', (value): PlanRecordQuery => PlanRecordQuery.parse(value)),
      (c) =>
        c.json(
          deps.services.getPlanRecordPage(
            ShapeId.parse(c.req.param('shapeId')),
            z.enum(PlanRecordList).parse(c.req.param('list')),
            c.req.valid('query'),
          ),
        ),
    )
    .get('/tasks/:taskId/plan-context', (c) =>
      c.json(deps.services.getTaskPlanContext(TaskId.parse(c.req.param('taskId')))),
    )
    .post('/projects/:projectId/mcp-servers/review', (c) =>
      c.json(deps.services.reviewProjectMcp(ProjectId.parse(c.req.param('projectId')))),
    )
    .get(
      '/projects/:projectId/batches',
      validator('query', (value): ListReachQuery => ListReachQuery.parse(value)),
      (c) =>
        c.json(
          deps.services.listBatchWindow(
            ProjectId.parse(c.req.param('projectId')),
            readListReach(c.req.valid('query')),
          ),
        ),
    )
    .get('/projects/:projectId/goals', (c) =>
      c.json(deps.services.listGoals(ProjectId.parse(c.req.param('projectId')))),
    )
    .get(
      '/projects/:projectId/qa-checklist',
      validator('query', (value): QaChecklistQuery => QaChecklistQuery.parse(value)),
      (c) =>
        c.json(
          deps.services.listQaChecklist(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('query').goalId ?? null,
          ),
        ),
    )
    .patch(
      '/qa-checklist/:itemId',
      validator('json', (value): QaChecklistItemPatch => QaChecklistItemPatch.parse(value)),
      (c) =>
        c.json(
          deps.services.setQaChecklistItemDone(
            QaChecklistItemId.parse(c.req.param('itemId')),
            c.req.valid('json').done,
          ),
        ),
    )
    .get('/projects/:projectId/human-touch', (c) =>
      c.json(deps.services.humanTouch(ProjectId.parse(c.req.param('projectId')))),
    )
    .get('/projects/:projectId/card-types', (c) =>
      c.json(deps.services.cardTypes(ProjectId.parse(c.req.param('projectId')))),
    )
    .get(
      '/projects/:projectId/rigor-figures',
      validator('query', (value): RigorFiguresQuery => RigorFiguresQuery.parse(value)),
      (c) =>
        c.json(
          deps.services.rigorFigures(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('query').days,
          ),
        ),
    )
    .get(
      '/projects/:projectId/acceptance-figures',
      validator('query', (value): AcceptanceFiguresQuery => AcceptanceFiguresQuery.parse(value)),
      (c) =>
        c.json(
          deps.services.acceptanceFigures(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('query').days,
          ),
        ),
    )
    .get('/goals/:goalId/digest', (c) =>
      c.json(deps.services.openGoalDigest(GoalId.parse(c.req.param('goalId')))),
    )
    .post(
      '/projects/:projectId/batches',
      validator('json', (value): BatchStartInput => BatchStartInput.parse(value)),
      async (c) => {
        const input = c.req.valid('json');
        await deps.services.settleSizing(input.taskIds);
        return c.json(
          deps.services.startBatch(ProjectId.parse(c.req.param('projectId')), input, {
            refusalAnswered: true,
          }),
          202,
        );
      },
    )
    .post(
      '/projects/:projectId/passes',
      validator('json', (value): PassOpenRequest => PassOpenRequest.parse(value)),
      async (c) =>
        c.json(
          await deps.services.openPass(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('json'),
          ),
        ),
    )
    .get('/passes/:passId', (c) =>
      c.json(deps.services.passView(PassId.parse(c.req.param('passId')))),
    )
    .get('/passes/:passId/tasks/:taskId/take-out', async (c) =>
      c.json(
        await deps.services.takeOutPreview(
          PassId.parse(c.req.param('passId')),
          TaskId.parse(c.req.param('taskId')),
        ),
      ),
    )
    .post(
      '/passes/:passId/tasks/:taskId/take-out',
      validator('json', (value): TakeOutRequest => TakeOutRequest.parse(value)),
      async (c) =>
        c.json(
          await deps.services.takeOutPage(
            PassId.parse(c.req.param('passId')),
            TaskId.parse(c.req.param('taskId')),
            c.req.valid('json'),
          ),
        ),
    )
    .post('/passes/:passId/abandon', async (c) =>
      c.json(await deps.services.abandonPass(PassId.parse(c.req.param('passId')))),
    )
    .post('/passes/:passId/copy/retry', async (c) => {
      const body = AppAnswerBody.parse(await optionalJson(c.req));
      deps.services.retryPassCopy(PassId.parse(c.req.param('passId')), body.answer);
      return c.body(null, 202);
    })
    .post(
      '/passes/:passId/open-in-editor',
      // No body opens the whole copy, as before a file could be named.
      validator('json', (value): PassOpenInEditorRequest =>
        PassOpenInEditorRequest.parse(value ?? {}),
      ),
      async (c) => {
        await deps.services.openPassInEditor(
          PassId.parse(c.req.param('passId')),
          c.req.raw.signal,
          c.req.valid('json'),
        );
        return c.body(null, 204);
      },
    )
    // The Workbench's own routes (Workbench spec §4). Only the live list of passes is served.
    .get(
      '/passes',
      validator('query', (query) => z.object({ live: z.literal('true') }).parse(query)),
      (c) => c.json(deps.services.livePasses()),
    )
    .post(
      '/passes/:passId/pages',
      validator('json', (value): PassJoinRequest => PassJoinRequest.parse(value)),
      async (c) =>
        c.json(
          await deps.services.addPassPages(
            PassId.parse(c.req.param('passId')),
            c.req.valid('json'),
          ),
        ),
    )
    .patch(
      '/passes/:passId',
      validator('json', (value): PassRename => PassRename.parse(value)),
      (c) =>
        c.json(deps.services.renamePass(PassId.parse(c.req.param('passId')), c.req.valid('json'))),
    )
    .delete('/tasks/:taskId/kept-work', async (c) => {
      await deps.services.discardKeptWork(TaskId.parse(c.req.param('taskId')));
      return c.body(null, 204);
    })
    .get('/tasks/:taskId/open-checks', (c) =>
      c.json(deps.services.openChecks(TaskId.parse(c.req.param('taskId')))),
    )
    .get('/tasks/:taskId/ship-together', (c) =>
      c.json(deps.services.shipTogether(TaskId.parse(c.req.param('taskId')))),
    )
    .post('/tasks/:taskId/split-pull-request', async (c) =>
      c.json(await deps.services.splitPullRequest(TaskId.parse(c.req.param('taskId'))), 202),
    )
    .post('/projects/:projectId/workbench-setup', async (c) =>
      c.json(
        await deps.services.workbenchSetup(
          ProjectId.parse(c.req.param('projectId')),
          c.req.raw.signal,
        ),
      ),
    )
    .get('/projects/:projectId/area-overlaps', async (c) =>
      c.json(await deps.services.areaOverlaps(ProjectId.parse(c.req.param('projectId')))),
    )
    .get('/goals/:goalId/pass-pages', async (c) =>
      c.json(await deps.services.goalPassPages(GoalId.parse(c.req.param('goalId')))),
    )
    .get('/tasks/:taskId/turns', async (c) =>
      c.json(await deps.services.taskTurns(TaskId.parse(c.req.param('taskId')))),
    )
    .get(
      '/tasks/:taskId/turns/:turnId/diff',
      validator('query', (query) => z.object({ path: z.string().min(1).max(1024) }).parse(query)),
      async (c) =>
        c.json(
          await deps.services.turnFileDiff(
            TaskId.parse(c.req.param('taskId')),
            PassTurnId.parse(c.req.param('turnId')),
            c.req.valid('query').path,
          ),
        ),
    )
    .get('/pass-turns/:turnId/activity', (c) =>
      c.json(deps.services.turnActivity(PassTurnId.parse(c.req.param('turnId')))),
    )
    .post('/tasks/:taskId/turns/:turnId/opened', (c) => {
      deps.services.openedTurn(
        TaskId.parse(c.req.param('taskId')),
        PassTurnId.parse(c.req.param('turnId')),
      );
      return c.body(null, 204);
    })
    .get('/projects/:projectId/pass-start', async (c) =>
      c.json(await deps.services.passStart(ProjectId.parse(c.req.param('projectId')))),
    )
    .get('/passes/:passId/copy-log', async (c) =>
      c.json(await deps.services.passCopyLog(PassId.parse(c.req.param('passId')))),
    )
    .get('/passes/:passId/close', async (c) =>
      c.json(await deps.services.passClosePreview(PassId.parse(c.req.param('passId')))),
    )
    .post(
      '/passes/:passId/close',
      validator('json', (value): PassCloseRequest => PassCloseRequest.parse(value)),
      async (c) =>
        c.json(
          await deps.services.closePass(PassId.parse(c.req.param('passId')), c.req.valid('json')),
        ),
    )
    .post('/passes/:passId/close/continue', (c) =>
      c.json(deps.services.continueClose(PassId.parse(c.req.param('passId'))), 202),
    )
    .post('/passes/:passId/tasks/:taskId/sign-off', (c) =>
      c.json(
        deps.services.signOffPage(
          PassId.parse(c.req.param('passId')),
          TaskId.parse(c.req.param('taskId')),
        ),
        202,
      ),
    )
    .delete('/passes/:passId/tasks/:taskId/sign-off', (c) => {
      deps.services.cancelSignOff(
        PassId.parse(c.req.param('passId')),
        TaskId.parse(c.req.param('taskId')),
      );
      return c.body(null, 204);
    })
    .get('/passes/:passId/pull-request', async (c) =>
      c.json(await deps.services.passPullRequest(PassId.parse(c.req.param('passId')))),
    )
    .post(
      '/passes/:passId/pull-request',
      validator('json', (value): PassPullRequestRequest => PassPullRequestRequest.parse(value)),
      async (c) =>
        c.json(
          await deps.services.openPassPullRequest(
            PassId.parse(c.req.param('passId')),
            c.req.valid('json'),
          ),
          202,
        ),
    )
    .post('/tasks/:taskId/thread/:messageId/send-to-agent', async (c) =>
      c.json(
        await deps.services.sendToAgent(
          TaskId.parse(c.req.param('taskId')),
          z.string().min(1).max(200).parse(c.req.param('messageId')),
        ),
        201,
      ),
    )
    .post('/batches/:batchId/ship', (c) =>
      c.json(deps.services.shipBatch(BatchId.parse(c.req.param('batchId')))),
    )
    .post('/batches/:batchId/abandon', (c) =>
      c.json(
        deps.services.abandonBatch(
          BatchId.parse(c.req.param('batchId')),
          answererOfRequest(c.req.header(ANSWERER_HEADER), c.var.principal),
        ),
      ),
    )
    .post(
      '/folders/inspect',
      validator('json', (value): FolderInspectInput => FolderInspectInput.parse(value)),
      async (c) => c.json(await deps.services.inspectFolder(c.req.valid('json').path)),
    )
    .post(
      '/folders/propose-areas',
      validator('json', (value): AreaProposalInput => AreaProposalInput.parse(value)),
      async (c) =>
        c.json(await deps.services.proposeAreas(c.req.valid('json').path, c.req.raw.signal)),
    )
    .patch(
      '/projects/:projectId',
      validator('json', (value): ProjectPatch => ProjectPatchRequest.parse(value)),
      async (c) => {
        const patch = c.req.valid('json');
        // The skill adds hazards; every other field decides what 10db runs or how, so it is the builder's.
        if (c.var.principal.kind === 'agent_skill' && !agentSkillMayPatchProject(patch))
          return c.json(AGENT_SKILL_REFUSAL, 403);
        if (
          builderOnlyProjectPatch(patch) &&
          !isBuilderCall(c.req.header(ANSWERER_HEADER), c.var.principal)
        )
          return c.json(BUILDER_ONLY_SETTING_REFUSAL, 403);
        return c.json(
          await deps.services.patchProject(ProjectId.parse(c.req.param('projectId')), patch),
        );
      },
    )
    // The icon is the body, raw: what it is comes from its bytes, never its name or content type.
    .put('/projects/:projectId/icon', async (c) => {
      const projectId = ProjectId.parse(c.req.param('projectId'));
      const bytes = new Uint8Array(await c.req.arrayBuffer());
      return c.json(deps.services.setProjectIcon(projectId, bytes));
    })
    .delete('/projects/:projectId/icon', (c) =>
      c.json(deps.services.removeProjectIcon(ProjectId.parse(c.req.param('projectId')))),
    )
    // The same address answers a new icon once it is replaced, so the window asks again each time.
    .get('/projects/:projectId/icon', (c) => {
      const icon = deps.services.projectIcon(ProjectId.parse(c.req.param('projectId')));
      return c.body(icon.bytes, 200, {
        'content-type': icon.mediaType,
        'cache-control': 'private, no-cache',
        'x-content-type-options': 'nosniff',
      });
    })
    .get('/projects/:projectId/network-hosts', (c) =>
      c.json(deps.services.listNetworkHosts(ProjectId.parse(c.req.param('projectId')))),
    )
    .post(
      '/projects/:projectId/network-hosts',
      validator('json', (value): NetworkHostInput => NetworkHostInput.parse(value)),
      (c) => {
        const { host, created } = deps.services.allowNetworkHost(
          ProjectId.parse(c.req.param('projectId')),
          c.req.valid('json').host,
        );
        return c.json(host, created ? 201 : 200);
      },
    )
    .post('/projects/:projectId/network-hosts/scan', async (c) =>
      c.json(await deps.services.scanNetworkHosts(ProjectId.parse(c.req.param('projectId')))),
    )
    .get('/projects/:projectId/evals', async (c) =>
      c.json(await deps.services.evals(ProjectId.parse(c.req.param('projectId')))),
    )
    .post('/projects/:projectId/evals/assess', async (c) =>
      c.json(
        // Not tied to the request: a dropped connection must not end a run another page is waiting on.
        await deps.services.assessEvals(ProjectId.parse(c.req.param('projectId'))),
      ),
    )
    .get('/projects/:projectId/eval-suggest', (c) =>
      c.json(deps.services.evalSuggestStatus(ProjectId.parse(c.req.param('projectId')))),
    )
    .post(
      '/projects/:projectId/evals/suggest',
      validator('json', (value): EvalSuggestRequest => EvalSuggestRequest.parse(value)),
      async (c) =>
        c.json(
          await deps.services.evalSuggest(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('json'),
            c.req.raw.signal,
          ),
        ),
    )
    .get('/projects/:projectId/eval-models', async (c) =>
      c.json(await deps.services.evalModels(ProjectId.parse(c.req.param('projectId')))),
    )
    .put(
      '/projects/:projectId/evals/manifest',
      validator('json', (value): EvalManifest => EvalManifest.parse(value)),
      async (c) => {
        const result = await deps.services.recordEvalManifest(
          ProjectId.parse(c.req.param('projectId')),
          c.req.valid('json'),
        );
        return c.json(result, result.ok ? 200 : 400);
      },
    )
    .get('/projects/:projectId/eval-markers', async (c) =>
      c.json(await deps.services.evalMarkers(ProjectId.parse(c.req.param('projectId')))),
    )
    .get('/tasks/:taskId/eval-coverage', async (c) =>
      c.json(await deps.services.taskEvalCoverage(TaskId.parse(c.req.param('taskId')))),
    )
    .post(
      '/projects/:projectId/evals/tasks',
      validator('json', (value): NewEvalBody => NewEvalRequest.parse(value)),
      async (c) =>
        c.json(
          await deps.services.newEvalTask(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('json'),
          ),
          201,
        ),
    )
    .post(
      '/projects/:projectId/evals/:suiteKey/switch',
      validator('json', (value): EvalSwitchBody => EvalSwitchBody.parse(value)),
      async (c) =>
        c.json(
          await deps.services.switchEvalModel(
            ProjectId.parse(c.req.param('projectId')),
            EvalSuiteKey.parse(c.req.param('suiteKey')),
            c.req.valid('json'),
          ),
          201,
        ),
    )
    .get(
      '/projects/:projectId/evals/live/runs',
      validator('query', (value) =>
        z.strictObject({ suite: EvalSuiteKey.optional() }).parse(value),
      ),
      (c) =>
        c.json(
          deps.services.evalLiveRuns(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('query').suite ?? null,
          ),
        ),
    )
    .post('/projects/:projectId/evals/live/runs/:runId/stop', async (c) => {
      await deps.services.stopEvalLive(
        ProjectId.parse(c.req.param('projectId')),
        EvalLiveRunId.parse(c.req.param('runId')),
      );
      return c.body(null, 204);
    })
    .get('/projects/:projectId/evals/sweeps/:sweepId', (c) =>
      c.json(
        deps.services.getEvalSweep(
          ProjectId.parse(c.req.param('projectId')),
          EvalSweepId.parse(c.req.param('sweepId')),
        ),
      ),
    )
    .post('/projects/:projectId/evals/sweeps/:sweepId/stop', async (c) => {
      await deps.services.stopEvalSweep(
        ProjectId.parse(c.req.param('projectId')),
        EvalSweepId.parse(c.req.param('sweepId')),
      );
      return c.body(null, 204);
    })
    .get('/projects/:projectId/evals/:suiteKey/candidates', async (c) =>
      c.json(
        await deps.services.evalCandidates(
          ProjectId.parse(c.req.param('projectId')),
          EvalSuiteKey.parse(c.req.param('suiteKey')),
        ),
      ),
    )
    .get(
      '/projects/:projectId/evals/:suiteKey/live',
      // The validated query keeps `models` as the wire string, so the typed client's input is that string;
      // the handler reads the picks from the same schema's output.
      validator('query', (value): { models?: string } => {
        const { models } = EvalLiveModelsWire.parse(value);
        EvalLiveModelsQuery.parse({ models });
        return models === undefined ? {} : { models };
      }),
      async (c) =>
        c.json(
          await deps.services.evalLivePreview(
            ProjectId.parse(c.req.param('projectId')),
            EvalSuiteKey.parse(c.req.param('suiteKey')),
            EvalLiveModelsQuery.parse(c.req.valid('query')).models ?? [],
          ),
        ),
    )
    // Apart from the preview: it reads an account's key and asks the provider about it, which no screen may do.
    .get(
      '/projects/:projectId/evals/:suiteKey/live/billing',
      validator('query', (value): EvalLiveBillingQuery => EvalLiveBillingQuery.parse(value)),
      async (c) => {
        const { account } = c.req.valid('query');
        // The skill reads the figures of the account its run would bill, never another account's key limit.
        if (c.var.principal.kind === 'agent_skill' && account !== undefined)
          return c.json(AGENT_SKILL_REFUSAL, 403);
        return c.json(
          await deps.services.evalLiveBilling(
            ProjectId.parse(c.req.param('projectId')),
            EvalSuiteKey.parse(c.req.param('suiteKey')),
            account,
          ),
        );
      },
    )
    .post(
      '/projects/:projectId/evals/:suiteKey/sweeps',
      validator('json', (value): StartEvalSweepBody => StartEvalSweepBody.parse(value)),
      async (c) => {
        try {
          const sweep = await deps.services.startEvalSweep(
            ProjectId.parse(c.req.param('projectId')),
            EvalSuiteKey.parse(c.req.param('suiteKey')),
            c.req.valid('json'),
          );
          return c.json(sweep, 201);
        } catch (error) {
          if (error instanceof EvalLiveRefused)
            return c.json({ refusal: error.refusal, message: error.message }, 409);
          throw error;
        }
      },
    )
    .get('/projects/:projectId/evals/:suiteKey/sweeps/latest', (c) =>
      c.json(
        deps.services.latestEvalSweep(
          ProjectId.parse(c.req.param('projectId')),
          EvalSuiteKey.parse(c.req.param('suiteKey')),
        ),
      ),
    )
    .post(
      '/projects/:projectId/evals/:suiteKey/live/runs',
      validator('json', (value): RunEvalLiveBody => RunEvalLiveBody.parse(value)),
      async (c) => {
        const projectId = ProjectId.parse(c.req.param('projectId'));
        const suiteKey = EvalSuiteKey.parse(c.req.param('suiteKey'));
        const { previewHash, accountId, capUsd } = c.req.valid('json');
        // The skill spends the builder's money only as the window's defaults would: the account 10db picks and
        // the default cap or a lower one. Picking an account or raising the cap is the builder's.
        if (c.var.principal.kind === 'agent_skill') {
          if (accountId !== undefined) return c.json(AGENT_SKILL_REFUSAL, 403);
          if (capUsd !== undefined) {
            const billing = await deps.services.evalLiveBilling(projectId, suiteKey, undefined);
            if (capUsd > billing.defaultCapUsd) return c.json(AGENT_SKILL_REFUSAL, 403);
          }
        }
        try {
          const run = await deps.services.startEvalLive(projectId, suiteKey, previewHash, {
            ...(accountId === undefined ? {} : { accountId }),
            ...(capUsd === undefined ? {} : { capUsd }),
          });
          return c.json(run, 201);
        } catch (error) {
          if (error instanceof EvalLiveRefused)
            return c.json({ refusal: error.refusal, message: error.message }, 409);
          throw error;
        }
      },
    )
    .get(
      '/projects/:projectId/evals/:suiteKey',
      validator('query', (value): EvalSuiteQuery => EvalSuiteQuery.parse(value)),
      async (c) =>
        c.json(
          await deps.services.evalSuite(
            ProjectId.parse(c.req.param('projectId')),
            EvalSuiteKey.parse(c.req.param('suiteKey')),
            c.req.valid('query').run,
          ),
        ),
    )
    .get('/projects/:projectId/hazard-assessment', (c) =>
      c.json(deps.services.getHazardAssessment(ProjectId.parse(c.req.param('projectId')))),
    )
    .post('/projects/:projectId/hazard-assessment/look-again', async (c) =>
      c.json(
        await deps.services.lookAgainAtHazards(
          ProjectId.parse(c.req.param('projectId')),
          c.req.raw.signal,
        ),
      ),
    )
    .delete('/projects/:projectId/hazard-assessment/additions/:additionId', (c) =>
      c.json(
        deps.services.undoHazardAddition(
          ProjectId.parse(c.req.param('projectId')),
          c.req.param('additionId'),
        ),
      ),
    )
    .delete('/projects/:projectId/network-hosts/:host', (c) =>
      c.json(
        deps.services.removeNetworkHost(
          ProjectId.parse(c.req.param('projectId')),
          c.req.param('host'),
        ),
      ),
    )
    .get('/accounts', (c) => c.json(deps.services.listAccounts()))
    .post(
      '/accounts',
      validator('json', (value): AccountConfig => AccountInput.parse(value)),
      (c) => c.json(deps.services.createAccount(c.req.valid('json')), 201),
    )
    .patch(
      '/accounts/:accountId',
      validator('json', (value): AccountPatch => AccountPatch.parse(value)),
      (c) =>
        c.json(
          deps.services.patchAccount(
            AccountId.parse(c.req.param('accountId')),
            c.req.valid('json'),
          ),
        ),
    )
    .get('/accounts/pauses', (c) => c.json(deps.services.listAccountPauses()))
    .post('/accounts/:accountId/resume', (c) =>
      c.json(deps.services.resumeAccount(AccountId.parse(c.req.param('accountId')))),
    )
    .post('/accounts/:accountId/archive', (c) =>
      c.json(deps.services.archiveAccount(AccountId.parse(c.req.param('accountId')))),
    )
    .put(
      '/accounts/:accountId/secret',
      validator('json', (value): AccountSecretInput => AccountSecretInput.parse(value)),
      (c) =>
        c.json(
          deps.services.setAccountSecret(
            AccountId.parse(c.req.param('accountId')),
            c.req.valid('json'),
          ),
        ),
    )
    .get('/accounts/:accountId/signin', (c) =>
      c.json(deps.services.accountSignIn(AccountId.parse(c.req.param('accountId')))),
    )
    .get('/accounts/:accountId/identity', async (c) =>
      c.json(await deps.services.accountIdentity(AccountId.parse(c.req.param('accountId')))),
    )
    .post('/accounts/:accountId/test', async (c) =>
      c.json(await deps.services.testAccount(AccountId.parse(c.req.param('accountId')))),
    )
    .get('/accounts/connecting', (c) => c.json(deps.services.connectingAccount()))
    .post('/accounts/:accountId/connect', async (c) =>
      c.json(await deps.services.connectAccount(AccountId.parse(c.req.param('accountId')))),
    )
    .delete('/accounts/:accountId/connect', async (c) => {
      await deps.services.cancelAccountConnect(AccountId.parse(c.req.param('accountId')));
      return c.body(null, 204);
    })
    .get(
      '/accounts/:accountId/usage',
      validator('query', (query) => z.object({ month: Month.optional() }).parse(query)),
      (c) =>
        c.json(
          deps.services.accountUsage(
            AccountId.parse(c.req.param('accountId')),
            c.req.valid('query').month ?? null,
          ),
        ),
    )
    .get('/projects/:projectId/auto-ceiling', (c) =>
      c.json(deps.services.autoCeilingToday(ProjectId.parse(c.req.param('projectId')))),
    )
    .get('/projects/:projectId/routing-rules', (c) =>
      c.json(deps.services.listRoutingRules(ProjectId.parse(c.req.param('projectId')))),
    )
    .put(
      '/projects/:projectId/routing-rules',
      validator('json', (value): RoutingRulesInput => RoutingRulesInput.parse(value)),
      (c) =>
        c.json(
          deps.services.setRoutingRules(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('json'),
          ),
        ),
    )
    .get(
      '/projects/:projectId/candidates',
      validator('query', (query): { size?: string; goalId?: string } => ({
        ...(typeof query['size'] === 'string' ? { size: query['size'] } : {}),
        ...(typeof query['goalId'] === 'string' ? { goalId: query['goalId'] } : {}),
      })),
      (c) => {
        const { size, goalId } = c.req.valid('query');
        return c.json(
          deps.services.proposeCandidates(
            ProjectId.parse(c.req.param('projectId')),
            PickSize.parse(size),
            // Absent means the whole project; a malformed id is a 400, not the whole project.
            goalId === undefined ? undefined : GoalId.parse(goalId),
          ),
        );
      },
    )
    .get('/personas', (c) => c.json(deps.services.listPersonas()))
    .post(
      '/personas',
      validator('json', (value): PersonaInput => PersonaInput.parse(value)),
      (c) => c.json(deps.services.createPersona(c.req.valid('json')), 201),
    )
    .patch(
      '/personas/:personaId',
      validator('json', (value): PersonaPatch => PersonaPatch.parse(value)),
      (c) =>
        c.json(
          deps.services.patchPersona(
            PersonaId.parse(c.req.param('personaId')),
            c.req.valid('json'),
          ),
        ),
    )
    .get('/people', (c) => c.json(deps.services.listPeople()))
    .post(
      '/people',
      validator('json', (value): PersonInput => PersonInput.parse(value)),
      (c) => c.json(deps.services.createPerson(c.req.valid('json')), 201),
    )
    .put(
      '/people/:personId',
      validator('json', (value): PersonInput => PersonInput.parse(value)),
      (c) =>
        c.json(
          deps.services.updatePerson(PersonId.parse(c.req.param('personId')), c.req.valid('json')),
        ),
    )
    .delete('/people/:personId', (c) => {
      deps.services.removePerson(PersonId.parse(c.req.param('personId')));
      return c.json({});
    })
    .get(
      '/github',
      validator('query', (query): { recheck?: '1' | undefined } => SystemQuery.parse(query)),
      async (c) =>
        c.json(
          GithubStatusDto.parse(
            await deps.services.githubStatus(c.req.valid('query').recheck === '1'),
          ),
        ),
    )
    .post('/github/signin', async (c) =>
      c.json(GithubSigninDto.parse(await deps.services.startGithubSignin())),
    )
    .delete('/github/signin', (c) => {
      deps.services.cancelGithubSignin();
      return c.body(null, 204);
    })
    .get('/slack', (c) => c.json(deps.services.slackStatus()))
    .put(
      '/slack/token',
      validator('json', (value): SlackTokenInput => SlackTokenInput.parse(value)),
      async (c) => c.json(await deps.services.setSlackToken(c.req.valid('json'))),
    )
    .delete('/slack/workspaces/:teamId', async (c) =>
      c.json(
        await deps.services.removeSlackWorkspace(z.string().min(1).parse(c.req.param('teamId'))),
      ),
    )
    .get('/projects/:projectId/integrations', async (c) =>
      c.json(await deps.services.projectIntegrations(ProjectId.parse(c.req.param('projectId')))),
    )
    .put(
      '/projects/:projectId/integrations',
      validator('json', (value): ProjectIntegrationsInput => ProjectIntegrationsInput.parse(value)),
      async (c) =>
        c.json(
          await deps.services.setProjectIntegrations(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('json'),
          ),
        ),
    )
    .get('/projects/:projectId/slack/channels', async (c) =>
      c.json(await deps.services.projectSlackChannels(ProjectId.parse(c.req.param('projectId')))),
    )
    .get('/projects/:projectId/slack-sharing', (c) =>
      c.json(deps.services.slackSharing(ProjectId.parse(c.req.param('projectId')))),
    )
    .put(
      '/projects/:projectId/slack-sharing',
      validator('json', (value): ProjectSlackSharingInput => ProjectSlackSharingInput.parse(value)),
      (c) =>
        c.json(
          deps.services.setSlackSharing(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('json'),
          ),
        ),
    );
  const app = front
    .post(
      '/projects/:projectId/integrations/linear/import',
      // The body is optional: none opens the chat that asks which issues, ids open a Plan over them.
      validator('json', (value): LinearPlanImportRequest => LinearPlanImportRequest.parse(value)),
      async (c) =>
        c.json(
          await deps.services.importFromLinear(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('json').issueIds,
          ),
        ),
    )
    .get('/projects/:projectId/linear/issues', async (c) =>
      c.json(await deps.services.listLinearIssues(ProjectId.parse(c.req.param('projectId')))),
    )
    .post(
      '/projects/:projectId/linear/issues/import',
      validator('json', (value): LinearImportRequest => LinearImportRequest.parse(value)),
      async (c) =>
        c.json(
          await deps.services.importLinearIssues(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('json'),
          ),
        ),
    )
    .post(
      '/projects/:projectId/linear/issues/import/undo',
      validator('json', (value): LinearImportUndoRequest => LinearImportUndoRequest.parse(value)),
      async (c) =>
        c.json(
          await deps.services.undoLinearImport(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('json').taskIds,
          ),
        ),
    )
    .post('/projects/:projectId/integrations/linear/convention', async (c) =>
      c.json(await deps.services.readLinearConvention(ProjectId.parse(c.req.param('projectId')))),
    )
    .put(
      '/projects/:projectId/integrations/linear',
      validator('json', (value): LinearReporterSettings => LinearReporterSettings.parse(value)),
      async (c) =>
        c.json(
          await deps.services.setLinearReporter(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('json'),
          ),
        ),
    )
    .post(
      '/settings/connect/:service',
      validator('json', (value): ConnectServiceInput => ConnectServiceInput.parse(value)),
      async (c) =>
        c.json(
          await deps.services.connectService(
            ConnectableService.parse(c.req.param('service')),
            c.req.valid('json').projectId,
          ),
        ),
    )
    .get('/settings/sign-ins/linear', async (c) => c.json(await deps.services.linearSignIns()))
    .get('/projects/:projectId/integrations/linear/reads', (c) => {
      if (!fromBuilder(c.var.principal)) return c.json(BUILDER_ONLY_SETTING_REFUSAL, 403);
      return c.json(deps.services.getLinearReads(ProjectId.parse(c.req.param('projectId'))));
    })
    .put(
      '/projects/:projectId/integrations/linear/reads',
      async (c, next) => {
        if (!fromBuilder(c.var.principal)) return c.json(BUILDER_ONLY_SETTING_REFUSAL, 403);
        await next();
        return undefined;
      },
      validator('json', (value) => LinearReadsInput.parse(value)),
      async (c) =>
        c.json(
          await deps.services.setLinearReads(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('json'),
          ),
        ),
    )
    .post('/projects/:projectId/integrations/linear/reads/check', async (c) => {
      if (!fromBuilder(c.var.principal)) return c.json(BUILDER_ONLY_SETTING_REFUSAL, 403);
      return c.json(
        await deps.services.checkLinearReads(ProjectId.parse(c.req.param('projectId'))),
      );
    })
    .get('/settings/sign-ins/figma', async (c) => c.json(await deps.services.figmaSignIns()))
    .get(
      '/slack/members',
      validator('query', (value): SlackMembersQuery => SlackMembersQuery.parse(value)),
      async (c) => {
        const { teamId, query } = c.req.valid('query');
        return c.json(await deps.services.listSlackMembers(teamId, query));
      },
    )
    .get('/stakeholders/timers', (c) => c.json(deps.services.getStakeholderTimers()))
    .put(
      '/stakeholders/timers',
      validator('json', (value): StakeholderTimersDto => StakeholderTimersDto.parse(value)),
      (c) => c.json(deps.services.setStakeholderTimers(c.req.valid('json'))),
    )
    .get('/tasks/:taskId/question-routes', (c) =>
      c.json(deps.services.questionRoutes(TaskId.parse(c.req.param('taskId')))),
    )
    .post(
      '/inbox/:id/send',
      validator('json', (value): SendInput => SendInput.parse(value)),
      async (c) =>
        c.json(
          await deps.services.sendInbox(InboxItemId.parse(c.req.param('id')), c.req.valid('json')),
        ),
    )
    .post(
      '/inbox/:id/ask',
      validator('json', (value): AskSomeoneInput => AskSomeoneInput.parse(value)),
      (c) =>
        c.json(deps.services.askSomeone(InboxItemId.parse(c.req.param('id')), c.req.valid('json'))),
    )
    .post('/inbox/:id/take-back', async (c) =>
      c.json(await deps.services.takeBack(InboxItemId.parse(c.req.param('id')))),
    )
    .post('/inbox/:id/keep-waiting', (c) =>
      c.json(deps.services.keepWaiting(InboxItemId.parse(c.req.param('id')))),
    )
    .post(
      '/inbox/:id/stakeholder-reply',
      validator('json', (value): StakeholderReplyInput => StakeholderReplyInput.parse(value)),
      async (c) =>
        c.json(
          await deps.services.stakeholderReply(
            InboxItemId.parse(c.req.param('id')),
            c.req.valid('json'),
          ),
        ),
    )
    .get(
      '/inbox/:id/compose',
      validator('query', (query): { personIds?: string } => ({
        ...(typeof query['personIds'] === 'string' ? { personIds: query['personIds'] } : {}),
      })),
      (c) =>
        c.json(
          deps.services.composeFor(
            InboxItemId.parse(c.req.param('id')),
            (c.req.valid('query').personIds ?? '')
              .split(',')
              .filter((id) => id !== '')
              .map((id) => PersonId.parse(id)),
          ),
        ),
    )
    .get('/playbook', (c) => c.json(deps.services.getPlaybook(null)))
    .put(
      '/playbook',
      validator('json', (value): PlaybookInput => PlaybookInput.parse(value)),
      (c) => c.json(deps.services.setPlaybook(null, c.req.valid('json'))),
    )
    .get('/projects/:projectId/playbook', (c) =>
      c.json(deps.services.getPlaybook(ProjectId.parse(c.req.param('projectId')))),
    )
    .put(
      '/projects/:projectId/playbook',
      validator('json', (value): PlaybookInput => PlaybookInput.parse(value)),
      (c) =>
        c.json(
          deps.services.setPlaybook(ProjectId.parse(c.req.param('projectId')), c.req.valid('json')),
        ),
    )
    .get('/playbook/move-report', (c) => c.json(deps.services.playbookMoveReport()))
    .delete('/playbook/move-report', (c) => {
      deps.services.dismissPlaybookMoveReport();
      return c.body(null, 204);
    })
    .get('/kinds', (c) => c.json(deps.services.listKinds()))
    .post(
      '/kinds',
      validator('json', (value): KindInput => KindInput.parse(value)),
      (c) => c.json(deps.services.createKind(c.req.valid('json')), 201),
    )
    .put(
      '/kinds/order',
      validator('json', (value): KindOrderInput => KindOrderInput.parse(value)),
      (c) => c.json(deps.services.moveKind(c.req.valid('json'))),
    )
    .patch(
      '/kinds/:kindId',
      validator('json', (value): KindPatch => KindPatch.parse(value)),
      (c) =>
        c.json(deps.services.patchKind(KindId.parse(c.req.param('kindId')), c.req.valid('json'))),
    )
    .delete('/kinds/:kindId', (c) => {
      deps.services.deleteKind(KindId.parse(c.req.param('kindId')));
      return c.body(null, 204);
    })
    .get('/model-profiles', (c) => c.json(deps.services.listModelProfiles()))
    .patch(
      '/model-profiles/:profileId',
      validator('json', (value): ModelProfilePatch => ModelProfilePatch.parse(value)),
      (c) =>
        c.json(
          deps.services.patchModelProfile(
            ModelProfileId.parse(c.req.param('profileId')),
            c.req.valid('json'),
          ),
        ),
    )
    .get('/judge', async (c) => c.json(await deps.services.judgeStatus()))
    .patch(
      '/judge',
      validator('json', (value): JudgeConfigPatch => JudgeConfigPatch.parse(value)),
      async (c) => {
        const patch = c.req.valid('json');
        // How the limits judge decides is the builder's; which account answers stays open.
        if (
          builderOnlyJudgePatch(patch) &&
          !isBuilderCall(c.req.header(ANSWERER_HEADER), c.var.principal)
        )
          return c.json(BUILDER_ONLY_SETTING_REFUSAL, 403);
        return c.json(await deps.services.patchJudge(patch));
      },
    )
    .get('/judge/models', async (c) => c.json(await deps.services.listDecisionModels()))
    .get(
      '/judge/calls',
      validator('query', (query) => JudgeCallsQuery.parse(query)),
      (c) => c.json(deps.services.listJudgeCalls(c.req.valid('query').limit)),
    )
    .get(
      '/judge/calls/page',
      validator('query', (query) => JudgeCallsPageQuery.parse(query)),
      (c) => c.json(deps.services.pageJudgeCalls(c.req.valid('query'))),
    )
    .get('/judge/decisions', (c) => c.json(deps.services.judgeDecisionStats()))
    .get(
      '/judge/replay',
      validator('query', (query) => JudgeReplayPreviewQuery.parse(query)),
      async (c) => c.json(await deps.services.previewJudgeReplay(c.req.valid('query'))),
    )
    .post(
      '/judge/replay',
      validator('json', (value): JudgeReplayRequest => JudgeReplayRequest.parse(value)),
      async (c) => c.json(await deps.services.startJudgeReplay(c.req.valid('json')), 202),
    )
    .get('/judge/replays', (c) => c.json(deps.services.listJudgeReplays()))
    .get('/benchmarks/status', async (c) => c.json(await deps.services.benchmarkStatus()))
    .put(
      '/benchmarks/key',
      validator('json', (value): BenchmarkKeyInput => BenchmarkKeyInput.parse(value)),
      async (c) => c.json(await deps.services.setBenchmarkKey(c.req.valid('json'))),
    )
    .delete('/benchmarks/key', async (c) => c.json(await deps.services.removeBenchmarkKey()))
    .post('/benchmarks/sync', async (c) => c.json(await deps.services.syncBenchmarks()))
    .get('/benchmarks/models', (c) => c.json(deps.services.listAaModels()))
    .get(
      '/models',
      validator('query', (query) => ModelsQuery.parse(query)),
      (c) => c.json(deps.services.listModels(c.req.valid('query').account)),
    )
    .get(
      '/models/picks',
      validator('query', (query) => ModelPicksQuery.parse(query)),
      (c) => {
        const { account, rigor, project } = c.req.valid('query');
        return c.json(deps.services.modelPicks(account, rigor, project));
      },
    )
    .get(
      '/models/measures',
      validator('query', (query) => ModelMeasuresQuery.parse(query)),
      (c) => {
        const { model, account } = c.req.valid('query');
        return c.json(deps.services.modelMeasures(model, account));
      },
    )
    .get('/models/offers', (c) => c.json(deps.services.listAccountOffers()))
    .get('/models/status', (c) => c.json(deps.services.catalogueStatus()))
    .post('/models/refresh', async (c) => c.json(await deps.services.refreshModels()))
    .patch(
      '/tasks/:taskId',
      validator('json', (value): TaskPatch => TaskPatch.parse(value)),
      async (c) =>
        c.json(
          await deps.services.patchTask(TaskId.parse(c.req.param('taskId')), c.req.valid('json')),
        ),
    )
    .post(
      '/tasks/:taskId/move',
      validator('json', (value): TaskMove => TaskMove.parse(value)),
      (c) =>
        c.json(deps.services.moveTask(TaskId.parse(c.req.param('taskId')), c.req.valid('json'))),
    )
    .get('/projects/:projectId/board-columns', (c) =>
      c.json(deps.services.listBoardColumns(ProjectId.parse(c.req.param('projectId')))),
    )
    .post(
      '/projects/:projectId/board-columns',
      validator('json', (value): BoardColumnInput => BoardColumnInput.parse(value)),
      (c) =>
        c.json(
          deps.services.createBoardColumn(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('json'),
          ),
          201,
        ),
    )
    .patch(
      '/board-columns/:columnId',
      validator('json', (value): BoardColumnPatch => BoardColumnPatch.parse(value)),
      (c) =>
        c.json(
          deps.services.patchBoardColumn(
            BoardColumnId.parse(c.req.param('columnId')),
            c.req.valid('json'),
          ),
        ),
    )
    .post(
      '/board-columns/:columnId/delete',
      validator('json', (value): BoardColumnDelete => BoardColumnDelete.parse(value)),
      (c) =>
        c.json(
          deps.services.deleteBoardColumn(
            BoardColumnId.parse(c.req.param('columnId')),
            c.req.valid('json'),
          ),
        ),
    )
    // A task's thread (Workbench spec §4.3): the builder's message and the pictures pasted with it, as
    // `POST /conversations/:id/messages` takes it for the task's conversation. It stays beside that route
    // because only this one:
    // - takes a reviewer's note ids, and closes the notes in the same write as the message;
    // - takes the Board's Try It notes, for a task that may be in no pass and have no conversation: it
    //   makes the conversation;
    // - takes the first message of a page that was opened with no conversation.
    // It can go once the conversation routes take note ids and Try It's notes have an intake of their own.
    .post(
      '/tasks/:taskId/thread',
      validator('form', (value): TaskThreadForm => TaskThreadForm.parse(value)),
      async (c) => {
        const { text, mention, picture, reviewNoteId, redo } = c.req.valid('form');
        return c.json(
          await deps.services.postTaskMessage(
            TaskId.parse(c.req.param('taskId')),
            {
              text,
              mentions: mention,
              pictures: await pastedPictures(picture),
            },
            { reviewNoteIds: reviewNoteId, redo: redo === 'true' },
          ),
          201,
        );
      },
    )
    // A task's attached files: the body is the file's bytes, streamed to disk, never read whole.
    .post(
      '/tasks/:taskId/attachments',
      validator('query', (value): AttachmentQuery => AttachmentQuery.parse(value)),
      async (c) =>
        c.json(
          await deps.services.addTaskAttachment(
            TaskId.parse(c.req.param('taskId')),
            c.req.valid('query').name,
            // No body is an empty file, which the service refuses by name.
            c.req.raw.body ?? new Blob([]).stream(),
          ),
          201,
        ),
    )
    .get('/tasks/:taskId/attachments', (c) =>
      c.json(deps.services.listTaskAttachments(TaskId.parse(c.req.param('taskId')))),
    )
    .delete('/tasks/:taskId/attachments/:attachmentId', (c) => {
      deps.services.removeTaskAttachment(
        TaskId.parse(c.req.param('taskId')),
        TaskAttachmentId.parse(c.req.param('attachmentId')),
      );
      return c.body(null, 204);
    })
    // A small PNG of a picture or a PDF's first page, made once and kept by the file's hash.
    .get('/tasks/:taskId/attachments/:attachmentId/thumbnail', async (c) =>
      c.body(
        await deps.services.taskAttachmentThumbnail(
          TaskId.parse(c.req.param('taskId')),
          TaskAttachmentId.parse(c.req.param('attachmentId')),
        ),
        200,
        PICTURE_HEADERS,
      ),
    )
    .post('/tasks/:taskId/attachments/:attachmentId/open', async (c) => {
      await deps.services.openTaskAttachment(
        TaskId.parse(c.req.param('taskId')),
        TaskAttachmentId.parse(c.req.param('attachmentId')),
      );
      return c.body(null, 204);
    })
    // A task's linked files and folders: paths in the builder's home that sessions read in place.
    .get('/tasks/:taskId/links', (c) =>
      c.json(deps.services.listTaskLinks(TaskId.parse(c.req.param('taskId')))),
    )
    .post(
      '/tasks/:taskId/links',
      validator('json', (value): TaskLinkInput => TaskLinkInput.parse(value)),
      (c) =>
        c.json(
          deps.services.addTaskLink(TaskId.parse(c.req.param('taskId')), c.req.valid('json').path),
          201,
        ),
    )
    .delete('/tasks/:taskId/links/:linkId', (c) => {
      deps.services.removeTaskLink(
        TaskId.parse(c.req.param('taskId')),
        TaskLinkId.parse(c.req.param('linkId')),
      );
      return c.body(null, 204);
    })
    .post('/tasks/:taskId/stop', async (c) => {
      await deps.services.stopPage(TaskId.parse(c.req.param('taskId')));
      return c.body(null, 204);
    })
    // Pictures of the builder's app (Workbench spec §10): a task's, one picture's bytes, and Settings'
    // status line for a project's browser and sign-in.
    .get('/tasks/:taskId/linear-posts', (c) =>
      c.json(deps.services.taskLinearPosts(TaskId.parse(c.req.param('taskId')))),
    )
    .post(
      '/tasks/:taskId/linear-link',
      validator('json', (value): LinearLinkRequest => LinearLinkRequest.parse(value)),
      async (c) =>
        c.json(
          await deps.services.linkTaskToLinear(
            TaskId.parse(c.req.param('taskId')),
            c.req.valid('json').issue,
          ),
        ),
    )
    .delete('/tasks/:taskId/linear-link', (c) =>
      c.json(deps.services.unlinkTaskFromLinear(TaskId.parse(c.req.param('taskId')))),
    )
    .get('/tasks/:taskId/screens', (c) =>
      c.json(deps.services.taskScreens(TaskId.parse(c.req.param('taskId')))),
    )
    // The 10db-task skill's `pictures`: its refusals are fixed words, so neither the ID nor a message is echoed.
    .get('/tasks/:taskId/picture-summary', (c) => {
      const taskId = TaskId.safeParse(c.req.param('taskId'));
      if (!taskId.success) return c.json({ error: 'invalid' }, 400);
      try {
        return c.json(deps.services.taskPictureSummary(taskId.data));
      } catch (error) {
        if (error instanceof NotFoundError) return c.json({ error: 'not_found' }, 404);
        throw error;
      }
    })
    .get('/screens/:screenId', (c) =>
      c.body(
        deps.services.screenPicture(TaskScreenId.parse(c.req.param('screenId'))),
        200,
        PICTURE_HEADERS,
      ),
    )
    // A design check (plan-in-sessions spec §4): a task's newest, and its pictures.
    .get('/tasks/:taskId/design-checks', (c) =>
      c.json(deps.services.taskDesignCheck(TaskId.parse(c.req.param('taskId')))),
    )
    .get('/design-checks/:checkId/mockup', (c) =>
      c.body(
        deps.services.designCheckPicture(DesignCheckId.parse(c.req.param('checkId')), 'mockup'),
        200,
        PICTURE_HEADERS,
      ),
    )
    .get('/design-checks/:checkId/shots/:index', (c) =>
      c.body(
        deps.services.designCheckPicture(
          DesignCheckId.parse(c.req.param('checkId')),
          z.coerce.number().int().min(0).parse(c.req.param('index')),
        ),
        200,
        PICTURE_HEADERS,
      ),
    )
    .get('/dev-ui/connection', (c) =>
      deps.devUi
        ? c.json(DevUiConnectionDto.parse({ token: deps.devUi.token }))
        : c.json({ error: 'not_found', message: 'No dev UI origin is opted in' }, 404),
    )
    .get('/projects/:projectId/pictures', (c) =>
      c.json(deps.services.picturesStatus(ProjectId.parse(c.req.param('projectId')))),
    )
    .post('/projects/:projectId/pictures/sign-in-check', async (c) =>
      c.json(await deps.services.checkSignIn(ProjectId.parse(c.req.param('projectId')))),
    )
    .get('/projects/:projectId/commands', async (c) =>
      c.json(
        ProjectCommandsDto.parse(
          await deps.services.projectCommands(ProjectId.parse(c.req.param('projectId'))),
        ),
      ),
    )
    .get('/projects/:projectId/commands/shot', (c) =>
      c.body(
        deps.services.projectCommandsShot(ProjectId.parse(c.req.param('projectId'))),
        200,
        // Each sign-in replaces the picture at this one address.
        { ...PICTURE_HEADERS, 'cache-control': 'private, no-store' },
      ),
    )
    .get('/projects/:projectId/branches', async (c) =>
      c.json(
        ProjectBranchesDto.parse(
          await deps.services.projectBranches(ProjectId.parse(c.req.param('projectId'))),
        ),
      ),
    )
    .get('/projects/:projectId/onboarding', (c) => {
      const projectId = ProjectId.parse(c.req.param('projectId'));
      const run = deps.services.onboardingRun(projectId);
      if (run === null) throw new NotFoundError('onboarding run', projectId);
      return c.json(OnboardingRunDto.parse(run));
    })
    .post(
      '/projects/:projectId/onboarding',
      validator('json', (value): OnboardingStartBody => OnboardingStartBody.parse(value)),
      (c) =>
        c.json(
          OnboardingRunDto.parse(
            deps.services.startOnboarding(
              ProjectId.parse(c.req.param('projectId')),
              c.req.valid('json'),
            ),
          ),
        ),
    )
    .post('/projects/:projectId/onboarding/background', (c) => {
      deps.services.backgroundOnboarding(ProjectId.parse(c.req.param('projectId')));
      return c.body(null, 204);
    })
    .post('/projects/:projectId/onboarding/retry', (c) =>
      c.json(
        OnboardingRunDto.parse(
          deps.services.retryOnboarding(ProjectId.parse(c.req.param('projectId'))),
        ),
      ),
    )
    .post('/projects/:projectId/onboarding/task', (c) =>
      c.json({
        taskId: deps.services.openOnboardingAsTask(ProjectId.parse(c.req.param('projectId'))),
      }),
    )
    .post('/projects/:projectId/onboarding/commit', async (c) =>
      c.json(
        OnboardingRunDto.parse(
          await deps.services.commitOnboarding(
            ProjectId.parse(c.req.param('projectId')),
            c.req.raw.signal,
            // A click with no body keeps the hosts, as it always has.
            OnboardingCommitBody.parse(commitBody(await c.req.text())),
          ),
        ),
      ),
    )
    .post(
      '/projects/:projectId/onboarding/allow-hosts',
      validator('json', (value): OnboardingAllowHostsBody => OnboardingAllowHostsBody.parse(value)),
      (c) =>
        c.json(
          OnboardingRunDto.parse(
            deps.services.allowOnboardingHosts(
              ProjectId.parse(c.req.param('projectId')),
              c.req.valid('json'),
            ),
          ),
        ),
    )
    .post('/projects/:projectId/onboarding/keep-hosts', (c) =>
      c.json(
        OnboardingRunDto.parse(
          deps.services.keepOnboardingHosts(ProjectId.parse(c.req.param('projectId'))),
        ),
      ),
    )
    .post('/projects/:projectId/onboarding/not-now', (c) => {
      deps.services.notNowOnboarding(ProjectId.parse(c.req.param('projectId')));
      return c.body(null, 204);
    })
    .post('/projects/:projectId/onboarding/stop', async (c) => {
      const run = await deps.services.stopOnboarding(ProjectId.parse(c.req.param('projectId')));
      return run === null ? c.body(null, 204) : c.json(OnboardingRunDto.parse(run));
    })
    .post(
      '/projects/:projectId/onboarding/speed-up',
      validator('json', (value): OnboardingSpeedUpBody => OnboardingSpeedUpBody.parse(value)),
      async (c) => {
        await deps.services.speedUpOnboarding(
          ProjectId.parse(c.req.param('projectId')),
          c.req.valid('json').stops,
        );
        return c.body(null, 204);
      },
    )
    .get('/projects/:projectId/onboarding/picture', (c) =>
      c.body(
        deps.services.onboardingPicture(ProjectId.parse(c.req.param('projectId'))),
        200,
        // A new proof replaces the picture at this one address.
        { ...PICTURE_HEADERS, 'cache-control': 'private, no-store' },
      ),
    )
    .get('/projects/:projectId/onboarding/file', async (c) =>
      c.json(
        OnboardingFileDto.parse(
          await deps.services.onboardingFile(ProjectId.parse(c.req.param('projectId'))),
        ),
      ),
    )
    .get('/projects/:projectId/onboarding/log', (c) =>
      c.json(
        OnboardingLogDto.parse(
          deps.services.onboardingLog(ProjectId.parse(c.req.param('projectId'))),
        ),
      ),
    )
    .get('/app-status', (c) =>
      c.json(deps.services.appStatuses().map((status) => ProjectAppStatusDto.parse(status))),
    )
    .post('/projects/:projectId/commands/test', async (c) => {
      const body = AppAnswerBody.parse(await optionalJson(c.req));
      deps.services.testProjectCommands(ProjectId.parse(c.req.param('projectId')), body.answer);
      return c.body(null, 202);
    })
    .post('/projects/:projectId/preview/sign-in', async (c) =>
      c.json(
        PreviewSignInDto.parse(
          await deps.services.previewSignIn(ProjectId.parse(c.req.param('projectId'))),
        ),
      ),
    )
    .post('/projects/:projectId/browser-sign-in', async (c) => {
      const body = BrowserSignInBody.parse(await optionalJson(c.req));
      return c.json(
        BrowserSignInDto.parse(
          await deps.services.browserSignIn(ProjectId.parse(c.req.param('projectId')), body.route),
        ),
      );
    })
    .get('/tasks/:taskId/preview', async (c) =>
      c.json(
        TaskPreviewDto.parse(await deps.services.taskPreview(TaskId.parse(c.req.param('taskId')))),
      ),
    )
    .post('/tasks/:taskId/preview', async (c) => {
      const body = TaskPreviewOpenBody.parse(await optionalJson(c.req));
      return c.json(
        TaskPreviewOpenDto.parse(
          await deps.services.openTaskPreview(
            TaskId.parse(c.req.param('taskId')),
            body.answer,
            body.how,
          ),
        ),
      );
    })
    .delete('/tasks/:taskId/preview', async (c) => {
      const taskId = TaskId.parse(c.req.param('taskId'));
      await deps.services.stopTaskPreview(taskId);
      return c.json(TaskPreviewDto.parse(await deps.services.taskPreview(taskId)));
    })
    .post('/tasks/:taskId/open-in-editor', async (c) => {
      await deps.services.openTaskInEditor(TaskId.parse(c.req.param('taskId')), c.req.raw.signal);
      return c.body(null, 204);
    })
    .get('/projects/:projectId/app', (c) =>
      c.json(
        ProjectAppDto.parse(deps.services.projectApp(ProjectId.parse(c.req.param('projectId')))),
      ),
    )
    .post('/projects/:projectId/app', async (c) => {
      const body = TaskPreviewOpenBody.parse(await optionalJson(c.req));
      return c.json(
        TaskPreviewOpenDto.parse(
          await deps.services.openProjectApp(
            ProjectId.parse(c.req.param('projectId')),
            body.answer,
            body.how,
          ),
        ),
      );
    })
    .post('/app-runtime/stop', async (c) =>
      c.json(
        AppResourcesDto.parse(
          await deps.services.stopApp(AppStopBody.parse(await c.req.json()).target),
        ),
      ),
    )
    .get('/app-runtime', (c) => c.json(AppResourcesDto.parse(deps.services.appRuntimeResources())))
    .post('/app-runtime/seen', async (c) => {
      deps.services.appRuntimeSeen(AppSeenBody.parse(await c.req.json()).copyIds);
      return c.body(null, 204);
    })
    .post('/projects/:projectId/preview/restart', async (c) => {
      await deps.services.restartPreview(ProjectId.parse(c.req.param('projectId')));
      return c.body(null, 204);
    })
    .get('/tasks/:taskId/step-plan', (c) =>
      c.json(deps.services.stepPlan(TaskId.parse(c.req.param('taskId')))),
    )
    .post('/tasks/:taskId/remove', async (c) => {
      const taskId = TaskId.parse(c.req.param('taskId'));
      if (!deps.taskRemoval) return c.json({ error: 'not_implemented' }, 501);
      const input = await releaseInput(c.req);
      // Saved work is the builder's to drop, as `DELETE /tasks/:taskId/kept-work` is.
      if (input.discardSavedWork === true && c.var.principal.kind === 'agent_skill')
        return c.json(AGENT_SKILL_REFUSAL, 403);
      return c.json(
        input.discardSavedWork === true
          ? await deps.taskRemoval.removeTaskDiscardingSavedWork(taskId, input)
          : deps.taskRemoval.removeTask(taskId, input),
      );
    })
    .post('/tasks/:taskId/hold', (c) =>
      c.json(
        deps.services.holdTask(
          TaskId.parse(c.req.param('taskId')),
          c.var.principal.kind === 'agent_skill',
        ),
      ),
    )
    .post('/tasks/:taskId/close', async (c) => {
      const taskId = TaskId.parse(c.req.param('taskId'));
      if (!deps.taskRemoval) return c.json({ error: 'not_implemented' }, 501);
      const by = answererOfRequest(c.req.header(ANSWERER_HEADER), c.var.principal);
      return c.json(deps.taskRemoval.closeTask(taskId, await releaseInput(c.req), by));
    })
    .post('/tasks/:taskId/reopen', (c) => {
      const taskId = TaskId.parse(c.req.param('taskId'));
      if (!deps.taskRemoval) return c.json({ error: 'not_implemented' }, 501);
      return c.json(deps.taskRemoval.reopenTask(taskId));
    })
    .post('/tasks/:taskId/start', async (c) => {
      const taskId = TaskId.parse(c.req.param('taskId'));
      // Before any read, so two quick Starts of one task run their checks one after the other.
      await deps.services.settleSizing([taskId]);
      // An empty body is a plain start.
      const input = StartTaskInput.parse(await optionalJson(c.req));
      // A refusal of the start itself goes back in this answer, so it needs no card.
      const started = deps.services.startTask(taskId, input, { refusalAnswered: true });
      // A pull-request start answers before its branch is cut: 202, as a batch start does.
      switch (started.kind) {
        case 'workstream':
          return c.json(started.workstream, 201);
        case 'batch':
          return c.json(started.batch, 202);
      }
    })
    .post('/tasks/:taskId/run-next', (c) =>
      c.json(deps.services.runNext(TaskId.parse(c.req.param('taskId')))),
    )
    .get(
      '/workstreams',
      validator('query', (value): WorkstreamListQuery => WorkstreamListQuery.parse(value)),
      (c) => {
        const query = c.req.valid('query');
        return c.json(
          deps.services.listWorkstreams({
            active: query.active !== 'false',
            reach: readListReach(query),
            ...(query.batchId === undefined ? {} : { batchId: query.batchId }),
          }),
        );
      },
    )
    .get('/workstreams/:id', (c) =>
      c.json(deps.services.readWorkstream(WorkstreamId.parse(c.req.param('id')))),
    )
    .post('/workstreams/:id/cancel', async (c) =>
      c.json(await deps.services.cancelWorkstream(WorkstreamId.parse(c.req.param('id')))),
    )
    .post(
      '/workstreams/:id/retry',
      // No body is a retry with no note: the validator hands over {} when the request is not JSON.
      validator('json', (value): RetryInput => RetryInput.parse(value)),
      (c) => {
        const { note } = c.req.valid('json');
        const id = WorkstreamId.parse(c.req.param('id'));
        const by = answererOfRequest(c.req.header(ANSWERER_HEADER), c.var.principal);
        return c.json(deps.services.retryWorkstream(id, note, by));
      },
    )
    .get(
      '/workstreams/:id/changes',
      validator('query', (query): { scope?: ChangesScope } => {
        const scope = query['scope'];
        return scope === undefined ? {} : { scope: z.enum(ChangesScope).parse(scope) };
      }),
      async (c) =>
        c.json(
          await deps.services.workstreamChanges(
            WorkstreamId.parse(c.req.param('id')),
            c.req.valid('query').scope,
          ),
        ),
    )
    .get('/tasks/:taskId/session', (c) =>
      c.json(deps.services.taskSession(TaskId.parse(c.req.param('taskId')))),
    )
    .get('/projects/:projectId/watchpoints', (c) =>
      c.json(deps.services.projectWatchpoints(ProjectId.parse(c.req.param('projectId')))),
    )
    .put(
      '/projects/:projectId/watchpoints',
      validator('json', (value): ProjectWatchpoints => ProjectWatchpoints.parse(value)),
      (c) =>
        c.json(
          deps.services.setProjectWatchpoints(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('json'),
          ),
        ),
    )
    .get('/projects/:projectId/watchpoints/coverage', async (c) =>
      c.json(await deps.services.watchpointCoverage(ProjectId.parse(c.req.param('projectId')))),
    )
    .get('/projects/:projectId/watchpoints/cost', (c) =>
      c.json(deps.services.watchpointCost(ProjectId.parse(c.req.param('projectId')))),
    )
    .get('/workstreams/:id/watchpoint-hits', (c) =>
      c.json(deps.services.watchpointHits(WorkstreamId.parse(c.req.param('id')))),
    )
    .get('/workstreams/:id/skips', (c) =>
      c.json(deps.services.listWorkstreamSkips(WorkstreamId.parse(c.req.param('id')))),
    )
    .post(
      '/workstreams/:id/skips/run',
      // `?routine=true` is Run and Make Routine.
      validator('query', (query): { routine: boolean } => ({
        routine: z.enum(['true', 'false']).optional().parse(query['routine']) === 'true',
      })),
      (c) =>
        c.json(
          deps.services.runSkippedCalls(
            WorkstreamId.parse(c.req.param('id')),
            c.req.valid('query').routine,
          ),
          201,
        ),
    )
    .get(
      '/inbox',
      validator('query', (query): { state?: string } =>
        typeof query['state'] === 'string' ? { state: query['state'] } : {},
      ),
      (c) =>
        c.json(deps.services.listInbox({ states: StateList.parse(c.req.valid('query').state) })),
    )
    .get(
      '/inbox/page',
      validator('query', (query) => InboxPageQuery.parse(query)),
      (c) => c.json(deps.services.pageInbox(c.req.valid('query'))),
    )
    .get(
      '/activity/page',
      validator('query', (query) => ActivityPageQuery.parse(query)),
      (c) => c.json(deps.services.pageActivity(c.req.valid('query'))),
    )
    .get('/activity/attention', (c) => c.json(deps.services.activityAttention()))
    .post('/activity/seen', (c) => {
      deps.services.markActivitySeen();
      return c.body(null, 204);
    })
    .get(
      '/rules/stats',
      validator('query', (query) => RuleStatsQuery.parse(query)),
      (c) => c.json(deps.services.ruleStats(c.req.valid('query'))),
    )
    .post('/activity/:seq/undo', async (c) => {
      await deps.services.undoActivity(
        ActivityRowRef.parse({ seq: Number(c.req.param('seq')) }).seq,
      );
      return c.body(null, 204);
    })
    .put('/activity/:seq/ask-next-time', (c) => {
      deps.services.askNextTime(
        ActivityRowRef.parse({ seq: Number(c.req.param('seq')) }).seq,
        true,
      );
      return c.body(null, 204);
    })
    .delete('/activity/:seq/ask-next-time', (c) => {
      deps.services.askNextTime(
        ActivityRowRef.parse({ seq: Number(c.req.param('seq')) }).seq,
        false,
      );
      return c.body(null, 204);
    })
    .get('/inbox/:id/context', (c) =>
      c.json(deps.services.inboxCardContext(InboxItemId.parse(c.req.param('id')))),
    )
    .post(
      '/inbox/:id/answer',
      validator('json', (value): InboxAnswer => InboxAnswer.parse(value)),
      (c) =>
        c.json(
          deps.services.answerInbox(
            InboxItemId.parse(c.req.param('id')),
            c.req.valid('json'),
            answererOfRequest(c.req.header(ANSWERER_HEADER), c.var.principal),
          ),
        ),
    )
    .get('/events', (c) =>
      c.json(
        deps.services.eventsAfter(
          Cursor.parse(c.req.query('after')),
          Limit.parse(c.req.query('limit')),
        ),
      ),
    )
    .get('/events/head', (c) => c.json(EventsHead.parse({ seq: deps.services.eventsHead() })))
    .get(
      '/system',
      validator('query', (query): { recheck?: '1' | undefined } => SystemQuery.parse(query)),
      async (c) =>
        c.json(
          SystemCheckDto.parse(
            await deps.services.systemCheck({ recheck: c.req.valid('query').recheck === '1' }),
          ),
        ),
    )
    .put(
      '/settings/agent-updates',
      validator('json', (value): AgentUpdatesInput => AgentUpdatesInput.parse(value)),
      async (c) =>
        c.json(
          SystemCheckDto.parse(await deps.services.setAgentUpdates(c.req.valid('json').enabled)),
        ),
    )
    .post(
      '/system/agents/:tool/fetch-again',
      validator('param', (value): { tool: AgentCopy['tool'] } => AgentToolParam.parse(value)),
      async (c) =>
        c.json(
          SystemCheckDto.parse(await deps.services.fetchAgentAgain(c.req.valid('param').tool)),
        ),
    )
    .get('/settings/codex-features', async (c) =>
      c.json(CodexFeaturesDto.parse(await deps.services.codexFeatures())),
    )
    .get('/settings/self-update', (c) => {
      if (!deps.selfUpdate) return c.json({ error: 'not_implemented' }, 501);
      return c.json(deps.selfUpdate.selfUpdateStatus());
    })
    .put(
      '/settings/self-update',
      validator('json', (value): SelfUpdateInput => SelfUpdateInput.parse(value)),
      (c) => {
        if (!deps.selfUpdate) return c.json({ error: 'not_implemented' }, 501);
        return c.json(deps.selfUpdate.setSelfUpdate(c.req.valid('json').enabled));
      },
    )
    .put(
      '/settings/self-update/wait',
      validator('json', (value): SelfUpdateWaitInput => SelfUpdateWaitInput.parse(value)),
      (c) => {
        if (!deps.selfUpdate) return c.json({ error: 'not_implemented' }, 501);
        return c.json(deps.selfUpdate.setSelfUpdateWait(c.req.valid('json').minutes));
      },
    )
    .post('/settings/self-update/install-now', (c) => {
      if (!deps.selfUpdate) return c.json({ error: 'not_implemented' }, 501);
      return c.json(deps.selfUpdate.installNow());
    })
    .post('/settings/self-update/dismiss-updated', (c) => {
      if (!deps.selfUpdate) return c.json({ error: 'not_implemented' }, 501);
      return c.json(deps.selfUpdate.dismissUpdated());
    })
    .get('/settings/band-trial', (c) => c.json(deps.services.bandTrial()))
    .get('/settings/keep-awake', (c) => c.json(deps.services.keepAwake()))
    .put(
      '/settings/keep-awake',
      validator('json', (value): z.infer<typeof KeepAwakeInput> => KeepAwakeInput.parse(value)),
      (c) => c.json(deps.services.setKeepAwake(c.req.valid('json').mode)),
    )
    .get('/settings/offsite-backup', (c) => c.json(deps.services.offsiteBackup()))
    .put(
      '/settings/offsite-backup',
      validator('json', (value): OffsiteBackupInput => OffsiteBackupInput.parse(value)),
      (c) => c.json(deps.services.setOffsiteBackup(c.req.valid('json').folder)),
    )
    .get('/settings/agent-os', (c) => c.json(deps.services.agentOs()))
    .put(
      '/settings/agent-os',
      validator('json', (value): AgentOsInput => AgentOsInput.parse(value)),
      (c) => c.json(deps.services.setAgentOsFolder(c.req.valid('json').folder)),
    )
    .post(
      '/agent-os/apply',
      validator('json', (value): AgentOsApply => AgentOsApply.parse(value)),
      (c) => c.json(deps.services.applyAgentOs(c.req.valid('json'))),
    )
    .post(
      '/settings/export',
      validator('json', (value): ExportInput => ExportInput.parse(value)),
      async (c) => c.json(await deps.services.exportData(c.req.valid('json').dir)),
    )
    .post(
      '/settings/restore',
      validator('json', (value): RestoreInput => RestoreInput.parse(value)),
      (c) => c.json(deps.services.restoreData(c.req.valid('json'))),
    )
    .get('/settings/missing-repos', (c) => c.json(deps.services.missingRepos()))
    .put(
      '/projects/:projectId/repo-path',
      validator('json', (value): RepoPathInput => RepoPathInput.parse(value)),
      (c) =>
        c.json(
          deps.services.setRepoPath(
            ProjectId.parse(c.req.param('projectId')),
            c.req.valid('json').repoPath,
          ),
        ),
    )
    .get('/settings/watchpoints', (c) => c.json(deps.services.yourWatchpoints()))
    .get('/settings/watchpoints/cost', (c) => c.json(deps.services.watchpointCost(null)))
    .get('/settings/watchpoints/coverage', async (c) =>
      c.json(await deps.services.yourWatchpointCoverage()),
    )
    .put(
      '/settings/watchpoints',
      validator('json', (value): YourWatchpoints => YourWatchpoints.parse(value)),
      (c) => c.json(deps.services.setYourWatchpoints(c.req.valid('json'))),
    )
    .get('/settings/cleanup', (c) => c.json(deps.services.cleanupReport()))
    .get('/settings/agent-skill', (c) => c.json(deps.services.agentSkill()))
    .put(
      '/settings/agent-skill',
      validator('json', (value): z.infer<typeof AgentSkillInput> => AgentSkillInput.parse(value)),
      (c) => c.json(deps.services.setAgentSkill(c.req.valid('json').enabled)),
    )
    .get('/agent-skill', (c) =>
      c.json({ ...deps.services.agentSkillInfo(), appCommit: deps.commit ?? null }),
    )
    .get('/settings/capacity', (c) => c.json(deps.services.capacitySettings()))
    .get('/settings/capacity/machine', (c) => c.json(deps.services.machineFacts()))
    .put(
      '/settings/capacity',
      validator('json', (value): CapacitySettingsInput => CapacitySettingsInput.parse(value)),
      (c) => c.json(deps.services.setCapacitySettings(c.req.valid('json'))),
    )
    .get('/admission', (c) => c.json(deps.services.admission()))
    .get('/status', (c) => c.json(deps.services.status()))
    .get(
      '/night-report',
      validator('query', (value): NightReportQuery => NightReportQuery.parse(value)),
      async (c) => c.json(await deps.services.nightReport(c.req.valid('query'))),
    )
    .get('/updates', (c) => c.json(deps.services.updates()))
    .post(
      '/updates/read',
      validator('json', (value): UpdatesReadInput => UpdatesReadInput.parse(value)),
      (c) => c.json(deps.services.markUpdatesRead(c.req.valid('json'))),
    )
    .post(
      '/updates/fix',
      validator('json', (value): UpdateFixInput => UpdateFixInput.parse(value)),
      (c) => c.json(deps.services.fixUpdate(c.req.valid('json')), 201),
    )
    .get('/settings/sessions', (c) => c.json(deps.services.sessionsSettings()))
    .put(
      '/settings/sessions',
      validator('json', (value): SessionsSettingsDto => SessionsSettingsDto.parse(value)),
      (c) => c.json(deps.services.setSessionsSettings(c.req.valid('json'))),
    )
    .patch(
      '/settings/sessions',
      validator('json', (value): SessionsSettingsPatch => SessionsSettingsPatch.parse(value)),
      (c) => c.json(deps.services.patchSessionsSettings(c.req.valid('json'))),
    )
    .get('/settings/trust', async (c) => c.json(await deps.services.trustSettings()))
    .put(
      '/settings/trust',
      validator('json', (value): TrustSwitches => TrustSwitches.parse(value)),
      async (c) => c.json(await deps.services.setTrustSwitches(c.req.valid('json'))),
    )
    .post(
      '/settings/trust/mcp-servers/approve',
      validator('json', (value): ApproveYourMcpServer => ApproveYourMcpServer.parse(value)),
      async (c) => c.json(await deps.services.approveYourMcpServer(c.req.valid('json'))),
    )
    .get('/settings/trust/mcp-sign-ins', async (c) => c.json(await deps.services.mcpSignIns()))
    .post(
      '/settings/trust/mcp-sign-ins',
      validator('json', (value): StartMcpSignIn => StartMcpSignIn.parse(value)),
      async (c) => c.json(await deps.services.startMcpSignIn(c.req.valid('json'))),
    )
    .get('/settings/lane-permissions', (c) => c.json(deps.services.lanePermissions()))
    .put(
      '/settings/lane-permissions',
      validator('json', (value): LanePermissionsDto => LanePermissionsDto.parse(value)),
      (c) => c.json(deps.services.setLanePermissions(c.req.valid('json').autoMode)),
    )
    .get('/settings/inbox-delegation', (c) => c.json(deps.services.inboxDelegation()))
    .put(
      '/settings/inbox-delegation',
      validator('json', (value): InboxDelegationInput => InboxDelegationInput.parse(value)),
      (c) => c.json(deps.services.setInboxDelegation(c.req.valid('json'))),
    )
    .post('/events/ticket', (c) => {
      const scope = ticketScopeOf(c.var.principal);
      if (scope === null) return c.json({ error: 'unauthorized' }, 401);
      const principal = c.var.principal;
      return c.json(
        EventTicketDto.parse(
          deps.tickets.issue({
            scope,
            deviceId: principal.kind === 'device' ? principal.deviceId : null,
            listener: listenerOf(c.env),
          }),
        ),
      );
    })
    .get(
      STREAM_PATH,
      deps.upgradeWebSocket((c: Context<ApiEnv>) => {
        const after = Cursor.parse(c.req.query('after'));
        // A token held by code an agent may edit gets a conversation's live words only where it is a
        // Plan's, as for its reads. A conversation's owner never changes, so each is looked up once.
        // The credential middleware spent the ticket and set its owner; the stream route always has one.
        const owner = c.var.ticketOwner;
        const full = owner?.scope === TicketScope.Full;
        const planOwned = new Map<ConversationId, boolean>();
        const mayHear = (frame: ConversationDeltaFrame): boolean => {
          if (full) return true;
          let owned = planOwned.get(frame.conversationId);
          if (owned === undefined) {
            owned = planConversation(frame.conversationId);
            planOwned.set(frame.conversationId, owned);
          }
          return owned;
        };
        let stop: (() => void) | null = null;
        let unregister: (() => void) | null = null;
        return {
          onOpen(_event, ws) {
            if (owner === null) {
              ws.close(4401, 'unauthorized');
              return;
            }
            // Registered before the check, so a revoke that lands between them still closes this socket.
            unregister = deps.sockets.add(owner, ws);
            if (owner.deviceId !== null && !deps.devices.isActive(owner.deviceId)) {
              ws.close(4401, 'device revoked');
              return;
            }
            stop = streamEvents(
              after,
              deps.services,
              (event) => {
                ws.send(JSON.stringify(event));
              },
              (frame) => {
                if (mayHear(frame)) ws.send(JSON.stringify(frame));
              },
            );
          },
          onClose() {
            unregister?.();
            stop?.();
          },
        };
      }),
    );

  app.onError((error, c) => {
    // Hono's own request errors (a malformed body, a missing content type) carry their status;
    // answer them in the API's JSON error shape.
    if (error instanceof HTTPException)
      return c.json({ error: 'invalid', message: error.message }, error.status);
    if (error instanceof z.ZodError) {
      return c.json(
        {
          error: 'invalid',
          issues: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
        400,
      );
    }
    if (error instanceof DomainError) {
      return c.json({ error: error.code, message: error.message }, STATUS[error.code]);
    }
    if (error instanceof SharingNotReadyError)
      return c.json({ error: 'not_ready', message: error.message }, 409);
    if (error instanceof PairingRefusedError) {
      return error.rateLimited
        ? c.json({ error: 'rate_limited' }, 429)
        : c.json({ error: 'unauthorized' }, 401);
    }
    // `c.req.json()` and `optionalJson` throw a SyntaxError for a body that is not JSON.
    if (error instanceof SyntaxError)
      return c.json({ error: 'invalid', message: 'The body is not valid JSON' }, 400);
    deps.onUnexpectedError(error);
    return c.json({ error: 'internal' }, 500);
  });
  return app;
}

export type AppType = ReturnType<typeof createApp>;

/** A commit request's JSON body; an empty one is the defaults. */
function commitBody(text: string): unknown {
  if (text.trim() === '') return {};
  try {
    return JSON.parse(text);
  } catch {
    // Not JSON: the schema refuses it, so the caller gets the same 400 as any other bad body.
    return undefined;
  }
}
