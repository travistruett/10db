import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ConversationFileId, SessionId, ShapeId } from '@10db/contracts';
import {
  BackgroundTaskKind,
  type BackgroundTaskDto,
  BrowserToolName,
  ChatContextLimit,
  ChatToolInputs,
  ChatToolName,
  FolderAsker,
  JudgeDecision,
  JudgeKind,
  CHAT_DEFAULT_TITLE,
  ConversationId,
  FolderHolderKind,
  ConversationItemAuthor,
  ConversationItemKind,
  NestedKnows,
  DeniedBy,
  ShapeEventKind,
  isFromAgent,
  parseItemBody,
  InvalidError,
  Provider,
  ShapeToolName,
  TrustSurface,
  type AccountId,
  type AccountKind,
  type Effort,
  type ProjectDto,
  type ProjectId,
  type TrustPolicy,
  type ChatId,
  WorkPlace,
} from '@10db/contracts';
import {
  chatOfConversation,
  chatOrigins,
  getChat,
  getAccountRow,
  getConversation,
  getItem,
  getProject,
  insertItem,
  listFiles,
  listItemFiles,
  hasItemOfKind,
  listItems,
  listPermissionRules,
  listPrecedents,
  listProjects,
  planIdOfChat,
  planOfChat,
  planOfConversation,
  setParentSeq,
  touchChat,
  type ConversationItemRow,
  type ChatRow,
  type ConversationRow,
  type WriteContext,
} from '@10db/db';
import {
  BUSY,
  CopiedAs,
  heldInlineBytes,
  isHandoffRequest,
  outgoingMessage,
  pathImageReasons,
  pathReasonText,
  type DeliverableMessage,
  type ExploreOwnerHooks,
  type ExploreStart,
  type PathReason,
  type PictureLimits,
} from '../conversation';
import { storedModelNames } from '../catalogue';
import {
  projectAgentOf,
  HARNESS_TRAITS,
  sessionConfigDir,
  usesClaudeAiConnectors,
  type AccountAgent,
} from '../environment';
import type { Clock } from '../clock';
import type { StateStore } from '../events';
import { holderWords, type FolderBlocker, type FolderHold } from '../folder-hold';
import type { CommittedReader, ComposeServices } from '../folders';
import type { RequiredChecks } from '../github';
import { realPathOrNull } from '../guard';
import { createHookJudge, createLimitNotes } from '../inbox';
import type { Judge } from '../judge';
import { principlesBrief } from '../knowledge';
import type { LaneBrowserSession } from '../lane-browser';
import type { Logger } from '../log';
import { isHostAllowed, trustSwitchesFor, warnInvalidTrust } from '../permissions';
import type { NotesFolderCheck } from '../projects';
import { TOOL_PICTURES_CAPTION, type ToolImages } from '../mcp';
import {
  capabilitiesOf,
  fullAccessSettings,
  StartStep,
  type ExploreProfile,
  type FullAccessSettings,
  type SessionHandle,
  type ShapeToolRequest,
  type ShapeVerdict,
  type ToolRequest,
} from '../sessions';
import {
  owedPlanningRules,
  PLANNING_STUB,
  type PlanParts,
  type ShapeAccess,
  type ShapeLaunch,
  type ShapePrepared,
  type ShapePrepareInput,
} from '../shape';
import {
  buildTrustPolicy,
  FloorReason,
  floorNoticeText,
  floorWhy,
  judgeForCall,
  precedentLines,
  projectGrantLines,
  projectLiveSystems,
  sessionDevAccess,
  startingJudge,
  type PrecedentEvents,
} from '../trust';
import { createAskedPush, isAskedTool } from './asked-push';
import { digestText, type AttachedFileLines } from './brief';
import { chatFreshAtPct, RAISED_WINDOW } from './context-limit';
import {
  FULL_ACCESS_BROWSER_ASK,
  FULL_ACCESS_JUDGED_BROWSER_TOOLS,
  JUDGE_READ_CHAT_TOOLS,
  isJudgedBrowserTool,
  judgeChatCall,
  judgeFullAccessCall,
  CHAT_TURN_ENDED,
  chatFolderInUse,
  outsideSandboxRefusal,
  type ChatCall,
  type ChatPlace,
} from './confinement';
import { freshDigest, HANDOFF_REQUEST, HANDOFF_SHOWN } from './handoff';
import { forgetHeldEdits } from './last-choice';
import {
  forgetStoppedSubagents,
  readStoppedSubagents,
  recordStoppedSubagents,
  stoppedSubagentsNote,
} from './stopped-subagents';
import { nestedNote, workNote } from './work-note';
import { enterHere } from './work-takes-checkout';
import { chatRoot, withWorktreeOnDisk } from './work-root';
import { JUDGED_CHAT_TOOLS } from './git-rule';
import type { ChatLiveSessions } from './live-sessions';
import { chatSystemPrompt } from './prompt';
import { startsBackground } from './background-start';
import { couldChange } from './first-change';

// Sessions spec §7.1, trust line §5: a chat as an owner of the explore engine. Its session is the
// explore profile as the attended one: Plan's read-only sandbox and read tools, commands judged, the
// web where a judge sees each call, Claude Code's own subagents, the builder's setup, and 10db's own
// server with every builder tool. It edits the checkout only while its turn holds Your folder.

/**
 * How long what a turn left behind gets to stop, once told to, before the session is closed instead: a process
 * table that cannot be read must not keep Your folder from the builder. Work the agent still reports is waited
 * for, not stopped.
 */
export const JOBS_STOP_DEADLINE_MS = 30_000;

/** `work`, or a rejection once `ms` pass on `clock`; the timer is cleared when `work` settles first. */
function withDeadline<T>(work: Promise<T>, clock: Clock, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = clock.setTimeout(() => {
      reject(new Error('stopping the jobs took too long'));
    }, ms);
    work.then(
      (value) => {
        timer.cancel();
        resolve(value);
      },
      (error: unknown) => {
        timer.cancel();
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/** What a Full access launch reads when the launch names no account facts: the builder's own folder, no key. */
const FULL_ACCESS_DEFAULTS = {
  apiKeyHelper: null,
  keyInEnv: false,
  defaultConfigDir: true,
} as const;

/**
 * A Codex chat's Full access as the spec carries it. Claude's mode, key helper and scrub mean nothing to Codex,
 * which reads only that the chat is Full access; its judge stays 10db's.
 */
const CODEX_FULL_ACCESS = {
  permissionMode: 'default',
  apiKeyHelper: null,
  scrub: false,
  ownSetup: false,
} as const;

/** How often a turn's end looks for background work still running. */
export const BACKGROUND_POLL_MS = 1_000;

/**
 * How long an idle session stays open for commands alone. A subagent ends by itself and is waited for; a dev
 * server never does, and would keep its session for good.
 */
export const COMMANDS_KEPT_MS = 2 * 60 * 60_000;

/** Whether a background task is a command, or a watch on one, rather than an agent at work. */
const isCommand = (task: BackgroundTaskDto): boolean =>
  task.kind === BackgroundTaskKind.Shell || task.kind === BackgroundTaskKind.Monitor;

/** What a chat's session that has no sandbox answers a call it would have asked about. */
const NOTHING_TO_ASK = 'This chat has no sandbox, so it runs no command and asks for nothing.';
const WEB_SWITCH_OFF = 'The Web switch is off for this project, so this chat has no web.';

const READ_TOOLS = ['Read', 'Grep', 'Glob', 'Skill'] as const;
const WEB_TOOLS = ['WebSearch', 'WebFetch'] as const;
const AGENT_TOOLS = ['Task', 'Agent'] as const;
/**
 * Claude Code defers MCP tools only where its search is one of the session's built-ins: without it every
 * connected server's definitions are sent on every request.
 */
const SEARCH_TOOLS = ['ToolSearch'] as const;
/** The file tools a chat edits with, judged on each call by whether its turn holds Your folder. */
const EDIT_TOOLS = ['Edit', 'Write', 'NotebookEdit'] as const;
/** Named so that a built-in that watches without end never reaches a chat. */
const WATCH_TOOLS = ['Monitor'] as const;

/** Whether a call is one of 10db's that sends the session's branch to GitHub. */
const leavesFromABranch = (toolName: string): boolean =>
  toolName === `mcp__10db__${ChatToolName.PushBranch}` ||
  toolName === `mcp__10db__${ChatToolName.OpenPullRequest}`;

/** Every chat tool as the session names it on 10db's own server. */
export const CHAT_MCP_TOOLS: readonly string[] = Object.values(ChatToolName).map(
  (name) => `mcp__10db__${name}`,
);

const BROWSER_MCP_TOOLS: readonly string[] = Object.values(BrowserToolName).map(
  (name) => `mcp__10db__${name}`,
);

/** Every Plan tool as a session names it on 10db's own server. */
const PLAN_MCP_TOOLS: readonly string[] = Object.values(ShapeToolName).map(
  (name) => `mcp__10db__${name}`,
);

/**
 * A chat's tools by whether it has a sandbox to run commands in. The web tools stay out of
 * `allowedTools`: an allow rule would approve a call before auto mode's classifier sees it, and with
 * no judge the hook refuses them. `anyLoopback` is a Full access chat, whose browser reaches any server on
 * this Mac: the tools that can change one stay out too. `autoMode` is a session auto mode's classifier
 * judges, where the tools it should read (`JUDGE_READ_CHAT_TOOLS`) stay out for the same reason; elsewhere
 * they stay in, so a session with no judge runs them with no card.
 */
export function chatProfile(
  sandboxed: boolean,
  anyLoopback = false,
  autoMode = false,
): Omit<ExploreProfile, 'kind' | 'systemPrompt' | 'judge'> {
  return {
    tools: [
      ...READ_TOOLS,
      ...WEB_TOOLS,
      ...AGENT_TOOLS,
      ...SEARCH_TOOLS,
      ...(sandboxed ? ['Bash', ...EDIT_TOOLS] : []),
    ],
    // The tools that reach GitHub are left off: an allow rule would approve them before any judge sees them.
    allowedTools: [
      'Read',
      'Grep',
      'Glob',
      'Skill',
      ...CHAT_MCP_TOOLS.filter((tool) => {
        const own = tool.slice('mcp__10db__'.length);
        return !JUDGED_CHAT_TOOLS.has(own) && !(autoMode && JUDGE_READ_CHAT_TOOLS.has(own));
      }),
      // A contained chat's browser reaches only what the chat started, so it never asks.
      ...BROWSER_MCP_TOOLS.filter(
        (tool) =>
          !anyLoopback || !FULL_ACCESS_JUDGED_BROWSER_TOOLS.has(tool.slice('mcp__10db__'.length)),
      ),
      // Plan's tools never ask, and every session has them: the confinement judges who calls which, and a
      // session started before its plan could not gain them later.
      ...PLAN_MCP_TOOLS,
    ],
    disallowedTools: [...WATCH_TOOLS, ...(sandboxed ? [] : ['Bash', ...EDIT_TOOLS])],
    agents: {},
    // Only a session with the file tools can edit, so only it keeps file history.
    fileCheckpointing: sandboxed,
  };
}

/** Where a chat's pictures and full outputs are kept: a path made only from its id. */
export function chatFolder(dataDir: string, conversationId: ConversationId): string {
  return join(dataDir, 'conversations', ConversationId.parse(conversationId));
}

/** What a chat's open session does with the work a turn leaves running. */
interface SessionJobs {
  /** Settles once that work no longer needs what the turn held: it ended, the session did, or a turn began. */
  over(cancelled: () => boolean): Promise<void>;
  /** Stops what the session's commands left running that its agent doesn't report. */
  stopRest(): Promise<void>;
  /** Commands left running need the folder too, not only subagents. */
  readonly commandsHold: boolean;
}

const ANSWER_CARD = `mcp__10db__${ChatToolName.AnswerCard}`;
/** Why the hook stops a call that gives the builder's own answer: what follows lets it on to the tool. */
const BUILDERS_ANSWER_ASK = 'This answer is the builder’s, so 10db checks it with them.';

export interface ChatHooksDeps {
  readonly state: StateStore;
  /** Who holds Your folder: a chat's turn takes it, and writes only while it holds it. */
  readonly folderHold: FolderHold;
  /**
   * The checkout's HEAD and working tree as one value (`checkoutState`): a command the builder allowed again
   * outside the sandbox asks again once it moves.
   */
  readonly checkoutState: (checkout: string) => Promise<string>;
  /** The branch checked out in a folder; null when none is. */
  readonly currentBranch: (folder: string) => Promise<string | null>;
  /** The checks of pull request `number` of the repository a folder's origin names, for a merge's card. */
  readonly pullRequestChecks: (
    folder: string,
    number: number,
    signal: AbortSignal,
  ) => Promise<RequiredChecks | null>;
  /**
   * The sessions whose next start tells them they moved to a branch before their last change. The move adds a
   * chat; the start takes it, so it is said once and a restart drops it.
   */
  readonly firstStartAfterMove?: Set<ChatId>;
  readonly log: Logger;
  readonly dataDir: string;
  /**
   * The project's notes folder a session without Full access may write, by its real path, or why the one it names
   * can't be written; null when it names none, and none when absent.
   */
  readonly notesFolder?: (projectId: ProjectId) => NotesFolderCheck | null;
  readonly now: () => Date;
  readonly mcp: { readonly url: string };
  /** Resolves a project's launch on `model` or, with null, on the `plan` role's, at `effort` or the model's own. */
  launch(projectId: ProjectId, model: string | null, effort: Effort | null): ShapeLaunch;
  readonly prepare?: (input: ShapePrepareInput) => Promise<ShapePrepared>;
  /**
   * Prepares a Full access chat's session: no sandbox, a broker with no file access, and, where `relay` is set,
   * the builder's setup as a sandboxed chat has it. Absent, such a session can ask for nothing.
   */
  readonly prepareFullAccess?: (
    input: ShapePrepareInput & { readonly relay: boolean },
  ) => Promise<ShapePrepared>;
  /** Parks the turn that is starting until Your folder can be the chat's; a Full access turn never runs without it. */
  readonly parkForFolder?: (chatId: ChatId) => void;
  /** The background tasks the agent reports still running in the conversation's open session. */
  readonly backgroundTasks?: (conversationId: ConversationId) => readonly BackgroundTaskDto[];
  /** What a chat adds to its session for planning: its folder and agents always, and its prompt, intake and read budget once it has a plan. */
  readonly plan?: PlanParts;
  /** Whether the agent on an account and model runs Plan's agents (`capabilities.subagents`). */
  readonly subagentsOf: (account: AccountAgent, model: string) => boolean;
  readonly limitsFor: (
    kind: AccountKind,
    on?: { readonly accountId: AccountId; readonly launchId: string },
  ) => PictureLimits;
  /** Who judges a session's calls on an account and model (`capabilities.judge`). */
  readonly judgeOf: (account: AccountAgent, model: string) => JudgeKind;
  /** Whether the agent on an account and model searches the web (`capabilities.webSearch`). */
  readonly webSearchOf: (account: AccountAgent, model: string) => boolean;
  /** Whether the agent fetches pages but has no search (`capabilities.webFetch` without `webSearch`), as Claude on Bedrock. */
  readonly fetchOnlyOf?: (account: AccountAgent, model: string) => boolean;
  /** 10db's judge, asked whether it is ready as each session starts; absent, a `tendb` chat is on the rules. */
  readonly judge?: Judge;
  /**
   * Whether a call to `answer_card` gives an answer that is the builder's alone. Its tool checks that with them, so no
   * judge of the session's reads it too; absent, one reads every answer.
   */
  readonly buildersAnswer?: (input: unknown) => boolean;
  /** Where a chat's judge reports a standing approval it paused or found changed; absent, none is raised. */
  readonly precedents?: Pick<PrecedentEvents, 'paused' | 'changed'>;
  readonly clock: Clock;
  /** The project's compose services at its committed base, for a session Docker is open to. */
  readonly composeServices: (
    project: Pick<ProjectDto, 'repoPath' | 'baseBranch'>,
  ) => Promise<ComposeServices | null>;
  /**
   * Reads the project's files as committed at its base and unchanged in `checkout`, for what a shell call runs
   * (`readCommitted`); null shows 10db's judge the call alone.
   */
  readonly readCommitted: (
    project: Pick<ProjectDto, 'repoPath' | 'baseBranch'>,
    checkout: string,
  ) => CommittedReader | null;
  /** Where the chat's tools find the session that calls them. */
  readonly live: ChatLiveSessions;
  /** A reading session's first change: asks the builder where the work happens. */
  readonly firstChange?: (chatId: ChatId, call: ChatCall) => void;
  /** Closes a session's browser once the session ends; absent, no chat has one. */
  readonly endLaneBrowser?: (sessionId: SessionId) => Promise<void>;
}

/**
 * A message's words for the session: under its id, saying which of its pictures did not come with it. A
 * session can't read where 10db keeps them, so no path is given. An agent's mark opens a line of its own.
 */
function messageText(message: DeliverableMessage, blocks: ReadonlySet<string>): string {
  const missing = message.files
    .filter((f) => !blocks.has(f.id))
    .map((f) => `[picture not given to you: ${f.name}]`);
  const id = `[m:${message.id}]`;
  const said = isFromAgent(message.body) ? [id, message.body] : [`${id} ${message.body}`];
  return [...said, ...missing].join('\n');
}

/** A message's picture the agent wasn't given. */
interface MissedPicture {
  readonly name: string;
  /** Null when its kept file couldn't be read. */
  readonly reason: PathReason | null;
}

/** The thread's line for the pictures of a message the agent has not seen, each with why. */
function missedPicturesNotice(missed: readonly MissedPicture[], limits: PictureLimits): string {
  const named = missed.map(
    ({ name, reason }) =>
      `${name} (${reason === null ? 'its file couldn’t be read' : pathReasonText(reason, limits)})`,
  );
  const full = missed.some((p) => p.reason === 'too-many' || p.reason === 'conversation-full');
  const them = missed.length === 1 ? 'it' : 'them';
  return (
    `The agent hasn’t seen ${named.join(', ')}.` +
    (full ? ` To show ${them}, send ${them} in a new session.` : '')
  );
}

/** The presses whose note carries an ask for the session: Plan's reviews and the Figma presses. */
const PRESSES_THAT_ASK: ReadonlySet<ShapeEventKind> = new Set([
  ShapeEventKind.Review,
  ShapeEventKind.Rehearse,
  ShapeEventKind.DesignReview,
  ShapeEventKind.FigmaOpen,
  ShapeEventKind.FigmaBringBack,
]);

/** The ask of a press that starts a turn, or null when the item is none. */
function askOf(item: ConversationItemRow): string | null {
  if (item.kind !== ConversationItemKind.ShapeEvent) return null;
  const body = parseItemBody(item.kind, item.body);
  return PRESSES_THAT_ASK.has(body.kind) ? (body.prompt ?? null) : null;
}

/** A builder's message, or the ask of a press, which reaches the session as one. */
function deliverable(state: StateStore, item: ConversationItemRow): DeliverableMessage {
  const body =
    askOf(item) ??
    (item.kind === ConversationItemKind.Message ? parseItemBody(item.kind, item.body).text : '');
  return {
    id: item.id,
    body,
    pushedAt: item.pushedAt,
    pushUuids: item.pushUuids,
    files: listItemFiles(state.db, [item.id]),
  };
}

/** The thread's line for a turn that can only read: who has Your folder. */
function readOnlyNotice(blockers: readonly FolderBlocker[]): string {
  return `Your checkout is in use by ${blockers.map((b) => holderWords(b.holder)).join(' and ')}, so this turn reads only.`;
}

/** A call as the chat's confinement reads it. */
const chatCallOf = (req: Omit<ShapeToolRequest, 'toolUseId'>) => ({
  toolName: req.toolName,
  input: req.input,
  agentId: req.agentId,
  agentType: req.agentType,
  cwd: req.cwd,
  patch: req.patch,
  hunk: req.hunk,
});

const FullAccessWay = {
  /** As Claude Code runs in the builder's terminal, with its own settings, judged by Claude Code. */
  Terminal: 'terminal',
  /** The harness's own full-access mode, under 10db's guard hook and judge. */
  Own: 'own',
} as const;
type FullAccessWay = (typeof FullAccessWay)[keyof typeof FullAccessWay];

/** How a chat runs when the builder turns Full access on. A new harness defines its way here. */
function fullAccessWayOf(harness: Provider): FullAccessWay {
  switch (harness) {
    case Provider.Claude:
      return FullAccessWay.Terminal;
    case Provider.Codex:
      return FullAccessWay.Own;
  }
}

export function chatHooks(deps: ChatHooksDeps): ExploreOwnerHooks {
  const { state, log } = deps;
  const chatOf = (conv: ConversationRow) => {
    const chat = chatOfConversation(state.db, conv.id);
    if (chat === null) throw new Error(`conversation ${conv.id} is no chat's`);
    return chat;
  };
  /** The chat whose conversation this one was nested to know, or null. */
  const knownParent = (chat: ChatRow): ChatRow | null =>
    chat.parentChatId === null || chat.parentKnows !== NestedKnows.Conversation
      ? null
      : getChat(state.db, chat.parentChatId);
  /**
   * Whether the agent session a start resumes, or copies from the parent, last ran with the raised window. It may
   * hold more than the agent's own window does, which would compact it before it wrote its hand-off note.
   */
  const resumesRaised = (chat: ChatRow, conv: ConversationRow, start: ExploreStart): boolean => {
    if (start.resume === null) return false;
    const parent = start.copy ? knownParent(chat) : null;
    const held = parent === null ? conv : getConversation(state.db, parent.conversationId);
    return held.raisedWindow !== null;
  };
  const titleOf = (chat: ChatRow): string => chat.title ?? CHAT_DEFAULT_TITLE;
  /** The plan of a conversation's chat, or null. */
  const planOf = (conv: ConversationRow): ShapeId | null => planOfConversation(state.db, conv.id);
  /**
   * The provider the conversation's agent runs on now. When its launch can't be read (a first turn has no
   * session row yet), the project's harness on its current account, read from the rows: that builds no launch
   * and reads no secret. A project or account row that is gone fails the send, as its launch would.
   */
  const providerKnown = (conv: ConversationRow): Provider => {
    try {
      return deps.launch(conv.projectId, conv.model, conv.effort).account.harness;
    } catch {
      const project = getProject(state.db, conv.projectId);
      return projectAgentOf(project, getAccountRow(state.db, project.accountId)).harness;
    }
  };
  /**
   * The lines that give a session the files a message attaches, in the order sent. A file in `named` already
   * has its path given ahead of the message, so it is only named.
   */
  const fileLinesOf =
    (
      conv: ConversationRow,
      named: ReadonlySet<ConversationFileId> = new Set(),
    ): AttachedFileLines =>
    (ids) => {
      if (ids.length === 0) return [];
      const files = new Map(listFiles(state.db, conv.id).map((file) => [file.id, file]));
      return ids.flatMap((id) => {
        const file = files.get(id);
        if (file === undefined) return [];
        if (named.has(id)) return [`[attached] ${file.name}`];
        return [
          deps.plan?.fileLine(file, providerKnown(conv)) ??
            `[file] ${file.storedPath} (${file.name})`,
        ];
      });
    };
  /** The files the chat was given of its parent's: copied in the write that made it, so they share its time. */
  const parentFilesOf = (conv: ConversationRow, chat: ChatRow): readonly string[] =>
    knownParent(chat) === null
      ? []
      : fileLinesOf(conv)(
          listFiles(state.db, conv.id)
            .filter((file) => file.itemId === null && file.createdAt === chat.createdAt)
            .map((file) => file.id),
        );
  /**
   * What was said in the chats this one was nested to know, the outermost first, each up to where its nested one
   * split off. A file is named without its path, which only its own chat can read.
   */
  const saidBefore = (chat: ChatRow): string[] => {
    const parent = knownParent(chat);
    if (parent === null) return [];
    const { conversationId } = parent;
    const named = new Map(listFiles(state.db, conversationId).map((file) => [file.id, file.name]));
    const upTo = chat.parentSeq ?? Number.POSITIVE_INFINITY;
    const text = digestText(
      listItems(state.db, conversationId, {}).filter((item) => item.seq <= upTo),
      (ids) => ids.map((id) => `[file] ${named.get(id) ?? id}`),
    );
    return [
      ...saidBefore(parent),
      ...(text === ''
        ? []
        : [
            `What was said in the session "${titleOf(parent)}", which this one was split off from:\n\n${text}`,
          ]),
    ];
  };
  /** The pictures the conversation's session resends with every request: its own, and those a copy came with. */
  const carriedBy = (
    conv: ConversationRow,
    limits: PictureLimits,
  ): { readonly bytes: number; readonly pictures: number } => {
    const shapeId = planOf(conv);
    const files = listFiles(state.db, conv.id);
    // A plan's session counts its screens and Reads too: one budget for everything it carries.
    const own =
      shapeId !== null && deps.plan !== undefined
        ? {
            bytes: deps.plan.inlineSpent(shapeId, limits),
            pictures: deps.plan.picturesHeld(shapeId),
          }
        : {
            bytes: heldInlineBytes(files, limits),
            pictures: files.filter((file) => file.inlineSent).length,
          };
    const parent = knownParent(chatOf(conv));
    // A session that started from the text holds none of the parent's.
    if (parent === null || hasItemOfKind(state.db, conv.id, ConversationItemKind.Digest))
      return own;
    // The parent's as they stand now, which is at least what the copy holds: a picture too many goes as a path.
    const copied = carriedBy(getConversation(state.db, parent.conversationId), limits);
    return { bytes: own.bytes + copied.bytes, pictures: own.pictures + copied.pictures };
  };
  const describe = (conv: ConversationRow, model: string | null) => {
    const launch = deps.launch(conv.projectId, model, conv.effort);
    const name = storedModelNames(state.db).find((m) => m.id === launch.modelId)?.name;
    return {
      model: launch.modelId,
      label: name ?? launch.modelId,
      launchId: launch.model,
      effort: launch.effort,
    };
  };

  // What the thread says once the turn that took the folder has begun, keyed by chat: the take is made before
  // anyone knows a turn will start, so nothing is written until the state says it did.
  const notices = new Map<ChatId, string[]>();
  /** Chats whose turn is under way, so the end of one is told from an idle report of a parked start. */
  const running = new Set<ChatId>();
  /** Chats in a turn the agent began while something else had Your folder. */
  const awaitsFolder = new Set<ChatId>();
  // What the chats already in the folder are told once the joining chat's turn has begun.
  const toldOthers = new Map<
    ChatId,
    { readonly conversationId: ConversationId; readonly line: string }[]
  >();
  // The open sessions' ways to stop what their commands left running, keyed by conversation: it stops when
  // a turn ends and the folder goes back, so nothing a warm session started outlives its turn.
  const sessionJobs = new Map<ConversationId, SessionJobs>();
  // The session each chat's hold belongs to now: a session that is not it (an older one, closed, whose
  // background agent is still calling) holds nothing even when the chat's next turn holds Your folder.
  const holdingSession = new Map<ChatId, string>();
  // The planning rules a session that started with no plan is owed, keyed by conversation (one session is
  // live per conversation, as `holdingSession`): the next message carries them, or a passing `propose_plan`
  // answers them.
  const owedRules = new Map<
    ConversationId,
    { readonly sessionId: SessionId; peek(): string | null; take(): string | null }
  >();
  // Each chat's release of Your folder that waits for its jobs to stop. The chat's next turn cancels it: the
  // hold stays with the chat, and what is stopped meanwhile is the turn's before.
  const pendingReleases = new Map<ChatId, { cancelled: boolean }>();
  // How each conversation's open session is closed, for a job that would not stop.
  const sessionClosers = new Map<ConversationId, () => Promise<void>>();
  // The access each chat's starting turn was given, as `turnStarting` decided its hold and writes. Full access
  // can be switched meanwhile and only applies from the next turn, so the session that turn opens reads this,
  // not the chat's row. Dropped when the chat's turns end.
  const turnAccess = new Map<ChatId, boolean>();
  // How many stopped subagents each chat's last start was told of, forgotten once a turn of it finishes.
  const toldOfStopped = new Map<ChatId, number>();
  // How each chat's open session forgets the commands the builder allowed again outside the sandbox: when its
  // turn ends, and when another chat's turn joins it in the checkout.
  const outsideForget = new Map<
    ChatId,
    { readonly sessionId: SessionId; readonly forget: () => void }
  >();
  const say = (conv: ConversationRow, lines: readonly string[]): void => {
    if (lines.length === 0) return;
    state.write((ctx) => {
      for (const text of lines)
        insertItem(ctx, conv.id, {
          author: ConversationItemAuthor.System,
          kind: ConversationItemKind.Notice,
          body: { text },
        });
    });
  };

  /** Whether the chat's turn takes Your folder: Here, or any place while Full access is on. */
  const takesHold = (chat: ChatRow): boolean =>
    chat.workPlace === WorkPlace.Here || (chat.fullAccess && chat.workPlace !== WorkPlace.Moving);

  /** A turn begins before the last one's release came: the folder stays the chat's. */
  const cancelRelease = (chatId: ChatId): void => {
    const waiting = pendingReleases.get(chatId);
    if (waiting === undefined) return;
    waiting.cancelled = true;
    pendingReleases.delete(chatId);
  };

  /** Takes Your folder for the chat's turn, or says who is in the way. */
  const takeFolder = (chat: ChatRow): ReturnType<FolderHold['takeTurn']> => {
    const taken = deps.folderHold.takeTurn(chat.projectId, chat.id);
    // What the chats already here allowed again outside the sandbox would now run on this chat's changes too.
    if (taken.taken)
      for (const h of taken.sharedWith)
        if (h.chatId !== null) outsideForget.get(h.chatId)?.forget();
    return taken;
  };

  // The chats whose turn took Your folder for a command the builder let out of the sandbox, not for where they work.
  const heldForCommand = new Set<ChatId>();

  /**
   * Gives back what a turn took for such a command. Nothing else would where the next message follows at once: no
   * state between two turns releases it, and a turn that takes nothing of its own keeps what it finds.
   */
  const releaseCommandHold = (chat: ChatRow): void => {
    if (heldForCommand.delete(chat.id) && !takesHold(chat)) deps.folderHold.releaseTurn(chat.id);
  };

  /** The chat's turn holds Your folder; one the agent began while something else had it takes it once it is free. */
  const holdsFolder = (chat: ChatRow): boolean => {
    if (awaitsFolder.has(chat.id) && takeFolder(chat).taken) awaitsFolder.delete(chat.id);
    return deps.folderHold.holdsTurn(chat.id);
  };

  // Whether the chat's session can write now: Here, while its turn holds the checkout; a branch, in its worktree.
  // A branch with no worktree has nowhere to write, and never falls back to the checkout.
  const writesNow = (chat: ChatRow, repoPath: string): boolean =>
    chatRoot(withWorktreeOnDisk(chat), { repoPath }).writes &&
    (chat.workPlace !== WorkPlace.Here || deps.folderHold.holdsTurn(chat.id));

  /** The picture limits of a session this launch starts: the account's sizes and the model's count. */
  const limitsOf = (launch: ShapeLaunch): PictureLimits =>
    deps.limitsFor(launch.account.kind, {
      accountId: launch.account.accountId,
      launchId: launch.model,
    });

  /** Where the checks of the pull request a merge names stand, read from `folder`; undefined for any other call. */
  const mergeChecks = async (
    { toolName, input, signal }: ToolRequest,
    folder: string,
  ): Promise<RequiredChecks | null | undefined> => {
    if (toolName !== `mcp__10db__${ChatToolName.MergePullRequest}`) return undefined;
    const call = ChatToolInputs.merge_pull_request.safeParse(input).data;
    if (call === undefined) return undefined;
    try {
      return await deps.pullRequestChecks(folder, call.number, signal);
    } catch (error) {
      log.warn({ err: error }, "a merge's card is raised without its pull request's checks");
      return null;
    }
  };

  return {
    freshAtContextPct: (conv, { raisesContextWindow }) =>
      chatFreshAtPct({
        limit: chatOf(conv).contextLimit,
        raises: raisesContextWindow,
        raisedWindow: conv.raisedWindow,
      }),

    turnStarting(conv) {
      // Full access switched on during the previous turn records a reading session as Here now that its turn is over.
      if (chatOf(conv).fullAccess) enterHere(state, chatOf(conv).id);
      const chat = chatOf(conv);
      if (chat.workPlace === WorkPlace.Choosing)
        state.write((ctx) => {
          forgetHeldEdits(ctx, chat.id);
        });
      turnAccess.set(chat.id, chat.fullAccess);
      cancelRelease(chat.id);
      // Only a session working in the builder's checkout takes the hold. One that reads or is being asked holds
      // nothing, and one on its own branch writes its own worktree. A Full access chat has no kernel to keep
      // its shell in its worktree, so it takes the hold wherever it works.
      releaseCommandHold(chat);
      if (!takesHold(chat)) {
        notices.set(chat.id, []);
        return { writes: writesNow(chat, getProject(state.db, conv.projectId).repoPath) };
      }
      const taken = takeFolder(chat);
      if (!taken.taken) {
        if (chat.fullAccess) {
          // No kernel keeps its shell out of the checkout, so it waits for the hold instead of running read-only.
          deps.parkForFolder?.(chat.id);
          return { writes: false };
        }
        notices.set(chat.id, [readOnlyNotice(taken.blockers)]);
        return { writes: false };
      }
      const others = taken.sharedWith.map((h) => holderWords(h));
      const joined = holderWords({
        kind: FolderHolderKind.ChatTurn,
        name: chat.title ?? CHAT_DEFAULT_TITLE,
        more: 0,
        chatId: chat.id,
        what: null,
      });
      toldOthers.set(
        chat.id,
        taken.sharedWith.flatMap((h) =>
          h.kind === FolderHolderKind.ChatTurn && h.chatId !== null
            ? [
                {
                  conversationId: getChat(state.db, h.chatId).conversationId,
                  line: `Your checkout is also in use by ${joined}.`,
                },
              ]
            : [],
        ),
      );
      notices.set(
        chat.id,
        others.length === 0 ? [] : [`Your checkout is also in use by ${others.join(' and ')}.`],
      );
      return { writes: true };
    },

    // The agent is already at work, so nothing waits or closes here: where something else has the folder, each
    // call that needs it is refused with who does, until it is free.
    turnWoke(conv) {
      const chat = chatOf(conv);
      cancelRelease(chat.id);
      // The open session keeps the access it started with, whatever the chat was switched to since.
      if (!takesHold(chat) && sessionJobs.get(conv.id)?.commandsHold !== false) return;
      if (!takeFolder(chat).taken) awaitsFolder.add(chat.id);
    },

    // Commands alone never keep the folder from 10db's own work past the time an idle session has.
    keepsOpen(conv, { tasks, idleForMs }) {
      if (!tasks.every(isCommand)) return true;
      const holdsFolder =
        sessionJobs.get(conv.id)?.commandsHold === true &&
        deps.folderHold.holdsTurn(chatOf(conv).id);
      return idleForMs < COMMANDS_KEPT_MS && !holdsFolder;
    },

    // Full access is switched during a turn and stored at once; the session that ran that turn keeps the access it
    // opened with, and the turn after it starts a fresh one.
    launchStale(conv, launch) {
      // The session that replaces it starts the next turn through `turnStarting`, which records Here, takes the
      // hold and notes the stored access, as for any turn that begins from outside a turn.
      const chat = chatOf(conv);
      if ((launch.fullAccess ?? false) !== chat.fullAccess) return 'the chat’s access changed';
      // Its sandbox and its prompt were made with the switch as it was: the builder who just turned it on for this
      // chat would be told again that it is off.
      const { sandboxLoopback } = getProject(state.db, chat.projectId);
      if (launch.localhost !== undefined && launch.localhost !== sandboxLoopback)
        return 'the project’s Allow localhost changed';
      // An edit refused outside the checkout sends the builder to name this folder, and the chat's next try would
      // be refused again.
      const notes = deps.notesFolder?.(chat.projectId)?.folder ?? null;
      if (launch.notesFolder !== undefined && launch.notesFolder !== notes)
        return 'the project’s notes folder changed';
      // The agent takes its compaction window as it opens. The choice alone never stops work still running, and a
      // session opened with the raised window serves Standard too.
      return chat.contextLimit === ChatContextLimit.Longer &&
        launch.raisedWindow === false &&
        (deps.backgroundTasks?.(conv.id) ?? []).length === 0
        ? 'the chat runs longer before it starts fresh'
        : null;
    },

    turnAccess: (conv) => turnAccess.get(chatOf(conv).id) ?? null,

    fullAccess: (conv) => chatOf(conv).fullAccess,

    onState(conv, to) {
      const chat = chatOf(conv);
      if (BUSY.has(to)) {
        running.add(chat.id);
        const lines = notices.get(chat.id) ?? [];
        notices.delete(chat.id);
        say(conv, lines);
        for (const other of toldOthers.get(chat.id) ?? [])
          say(getConversation(state.db, other.conversationId), [other.line]);
        toldOthers.delete(chat.id);
        return;
      }
      notices.delete(chat.id);
      toldOthers.delete(chat.id);
      running.delete(chat.id);
      awaitsFolder.delete(chat.id);
      turnAccess.delete(chat.id);
      // A release already waits for this chat's jobs: a later change outside a turn (an idle close) joins it, so the
      // chat's next turn has one release to cancel and no earlier one outlives the cancel.
      if (pendingReleases.has(chat.id)) return;
      const jobs = sessionJobs.get(conv.id);
      if (jobs === undefined) {
        deps.folderHold.releaseTurn(chat.id);
        return;
      }
      // The folder goes back once nothing the turn left running can write to it: the work its agent still
      // reports runs to its own end, then what nothing reports is stopped.
      const release = { cancelled: false };
      const cancelled = (): boolean => release.cancelled;
      pendingReleases.set(chat.id, release);
      void (async () => {
        await jobs.over(cancelled);
        if (cancelled()) return;
        try {
          await withDeadline(jobs.stopRest(), deps.clock, JOBS_STOP_DEADLINE_MS);
        } catch (error) {
          log.warn(
            { err: error, conversationId: conv.id },
            'a chat’s jobs could not be stopped, so its session is closed',
          );
          // A job that could not be stopped runs inside this session's sandbox: closing it ends them. A next turn
          // that already began is using the session, so it is left to that turn's own end.
          if (!cancelled()) await sessionClosers.get(conv.id)?.();
        }
        if (cancelled()) return;
        if (pendingReleases.get(chat.id) === release) pendingReleases.delete(chat.id);
        deps.folderHold.releaseTurn(chat.id);
      })();
    },

    limits(conv) {
      return limitsOf(deps.launch(conv.projectId, conv.model, conv.effort));
    },

    // A message pushed and never seen taken is looked for in the thread, where the agent can be read back.
    readBackSpec(conv) {
      const launch = deps.launch(conv.projectId, conv.model, conv.effort);
      const { root } = chatRoot(withWorktreeOnDisk(chatOf(conv)), { repoPath: launch.cwd });
      return Promise.resolve({ account: launch.account, env: launch.env, cwd: root });
    },

    async spec(conv, start) {
      const chat = chatOf(conv);
      const launch = deps.launch(conv.projectId, conv.model, conv.effort);
      const limits = limitsOf(launch);
      // A chat asks for its agent's judge, as Plan does; 10db's judge where it is the account's and ready.
      const tendbReady = (await deps.judge?.ready(JudgeDecision.CrossesLimit)) ?? false;
      start.onStartStep?.(StartStep.Judge);
      const judge = startingJudge(deps.judgeOf(launch.account, launch.modelId), true, tendbReady);
      const project = getProject(state.db, conv.projectId);
      const { root } = chatRoot(withWorktreeOnDisk(chat), { repoPath: launch.cwd });
      const harness = launch.account.harness;
      const fullAccess = turnAccess.get(chat.id) ?? chat.fullAccess;
      const fullWay = fullAccess ? fullAccessWayOf(harness) : null;
      // Full access in the terminal's way runs as Claude Code does in a terminal.
      const fullInputs =
        fullWay === FullAccessWay.Terminal ? (launch.fullAccess?.() ?? FULL_ACCESS_DEFAULTS) : null;
      const full: FullAccessSettings | null =
        fullInputs === null
          ? null
          : fullAccessSettings({
              kind: launch.account.kind,
              autoModeRuns: deps.judgeOf(launch.account, launch.modelId) === JudgeKind.Native,
              apiKeyHelper: fullInputs.apiKeyHelper,
              defaultConfigDir: fullInputs.defaultConfigDir,
              keyInEnv: fullInputs.keyInEnv,
            });
      // A harness's own full-access mode runs still under 10db's guard hook and judge.
      const fullOwn = fullWay === FullAccessWay.Own;
      const fullAgent = full !== null || fullOwn ? harness : null;
      // A harness's own full-access mode is judged by 10db alone, so a turn it can't judge never starts: the builder reads why
      // in the thread and turns Full access off to go on in the sandbox.
      if (fullOwn && (deps.judge === undefined || judge === JudgeKind.Rules))
        throw new InvalidError(
          `Full access on Codex needs 10db’s judge, and it is off: ${floorWhy(FloorReason.NoJudge)} Turn Full access off to continue in the sandbox.`,
        );
      // A Full access session can write wherever its turn holds the folder, which every one of its turns does.
      const writable = full !== null || fullOwn || writesNow(chat, launch.cwd);
      const tasksNow = (): readonly BackgroundTaskDto[] => deps.backgroundTasks?.(conv.id) ?? [];
      const raises = capabilitiesOf(launch.account, launch.modelId).raisesContextWindow;
      const raisedWindow =
        raises &&
        (chat.contextLimit === ChatContextLimit.Longer || resumesRaised(chat, conv, start));
      // Read once: the sandbox's grant is fixed as the session starts, so the edit rule and the prompt follow it.
      // Full access writes anywhere already.
      const named = full !== null || fullOwn ? null : (deps.notesFolder?.(conv.projectId) ?? null);
      if (named?.why !== undefined)
        log.warn(
          { projectId: conv.projectId, why: named.why },
          'a session starts without its project’s notes folder',
        );
      const notes = named?.folder ?? null;
      const folder: ChatPlace = {
        get place() {
          return getChat(state.db, chat.id).workPlace;
        },
        holds: () => {
          const place = getChat(state.db, chat.id).workPlace;
          const current = holdingSession.get(chat.id) === start.sessionId;
          if (full !== null || fullOwn || place === WorkPlace.Here)
            return current && holdsFolder(chat);
          // Its worktree is its own, so the work a turn left running goes on there until it ends.
          if (place === WorkPlace.Branch)
            return (
              current &&
              (running.has(chat.id) || pendingReleases.has(chat.id)) &&
              withWorktreeOnDisk(getChat(state.db, chat.id)).worktreePath !== null
            );
          return false;
        },
        current: () => holdingSession.get(chat.id) === start.sessionId,
        writable,
        heldBy: () =>
          running.has(chat.id)
            ? deps.folderHold
                .blockers(conv.projectId, { kind: FolderAsker.ChatTurn, chatId: chat.id })
                .map((b) => holderWords(b.holder))
                .join(' and ') || null
            : null,
        root,
        checkout: launch.cwd,
        notes: named,
        firstChange: (call) => deps.firstChange?.(chat.id, call),
      };
      // A chat's sandbox lets one command ask to run outside it, each judged by the hook and then the builder:
      // Claude's flagged command, or Codex's sandbox escalation. Full access has no sandbox.
      // How many calls that could change something this session has let through, moved too when its turn ends
      // and when another chat joins the checkout: a command the builder allowed to run again outside the
      // sandbox lasts only until this moves, or a background task runs.
      let changes = 0;
      // The call behind the latest count, if one was: a Codex escalation follows its own sandboxed attempt, which
      // the hook counted, so that one count is not held against the command it escalates.
      let lastChangeBy: string | null = null;
      let backgrounded = false;
      const asksOutside = full === null && !fullOwn;
      if (asksOutside)
        outsideForget.set(chat.id, {
          sessionId: start.sessionId,
          forget: () => {
            changes += 1;
          },
        });
      const shapeId = planOfConversation(state.db, conv.id);
      const plan = deps.plan;
      // Every chat has its plan's folder, derived from the chat until a plan exists. Made before the sandbox,
      // which opens it only when it exists, and fixed for the session: Codex's kernel grant is set at start and
      // Claude's guard reads `access`, so a file dropped once a plan begins mid-session lands inside it.
      const planFiles = plan?.filesDir(shapeId ?? planIdOfChat(chat.id));
      const limitNotes = createLimitNotes();
      const ending = new AbortController();
      const prepareInput: ShapePrepareInput = {
        projectId: conv.projectId,
        conversationId: conv.id,
        sessionId: start.sessionId,
        harness: launch.account.harness,
        env: launch.env,
        resumeProviderSessionId: start.resume,
        writes: writable,
        ...(planFiles === undefined ? {} : { planFiles }),
        ...(notes === null ? {} : { notes }),
        ...(root === launch.cwd ? {} : { checkout: root }),
        signal: ending.signal,
        observer: start.observer,
        ...(start.onStartStep === undefined ? {} : { onStartStep: start.onStartStep }),
        limits: limitNotes,
        chat: true,
        ...(asksOutside
          ? {
              unsandboxedAsk: {
                mayRun: () => outsideSandboxRefusal(folder),
                enter: () => {
                  const refusal = outsideSandboxRefusal(folder);
                  if (refusal !== null || folder.place === WorkPlace.Here) return refusal;
                  // A session with no place yet takes the checkout for the rest of its turn, whose end gives it back:
                  // with no turn running, nothing would.
                  if (!running.has(chat.id)) return CHAT_TURN_ENDED;
                  if (deps.folderHold.holdsTurn(chat.id)) return null;
                  const taken = takeFolder(getChat(state.db, chat.id));
                  if (!taken.taken)
                    return chatFolderInUse(
                      taken.blockers.map((b) => holderWords(b.holder)).join(' and '),
                    );
                  heldForCommand.add(chat.id);
                  return null;
                },
                changes: (toolUseId) =>
                  toolUseId !== null && toolUseId === lastChangeBy ? changes - 1 : changes,
                bump: () => {
                  changes += 1;
                  lastChangeBy = null;
                },
                background: () => tasksNow().length > 0,
                // A checkout shared with something that can write it can change between two reads of it, unseen
                // by this session. A chat waiting for the folder writes nothing while this turn holds it.
                remembers: () =>
                  !backgrounded &&
                  !deps.folderHold
                    .holders(conv.projectId, chat.id)
                    .some((h) => h.kind !== FolderHolderKind.WaitingChat),
                checkoutState: () =>
                  deps.checkoutState(launch.cwd).catch((err: unknown) => {
                    log.warn(
                      { err, conversationId: conv.id },
                      'the checkout could not be read for a remembered command',
                    );
                    return null;
                  }),
              },
            }
          : {}),
      };
      let ready: ShapePrepared | null;
      if (full !== null || fullOwn)
        // Where Claude Code finds the builder's own setup (their default config folder) nothing is relayed;
        // Codex's home is 10db's own, so its instructions and servers always are.
        ready =
          (await deps.prepareFullAccess?.({
            ...prepareInput,
            relay: !full?.ownSetup,
          })) ?? null;
      else ready = deps.prepare === undefined ? null : await deps.prepare(prepareInput);
      // A session that starts with no plan is owed the planning rules once it has one. A session that has its
      // plan at start, resumed or not, holds the rules in its system prompt (a resumed Codex thread's
      // developer instructions are configuration overrides for it), so it is owed nothing.
      const owesRules = shapeId === null;
      let owed: string | null = null;
      const planRules =
        owesRules && plan !== undefined
          ? {
              peek: () => owed,
              take: () => {
                const rules = owed;
                owed = null;
                return rules;
              },
            }
          : null;
      let noSubagents = false;
      let opened: SessionHandle | null = null;
      // As the session's sandbox is built: Docker for a session that writes, loopback by the project's switch.
      // A Full access Codex session has no sandbox, so Docker and loopback are open to it, as they are to its shell.
      const open = fullOwn
        ? { docker: true, localhost: true }
        : sessionDevAccess(project, {
            sandboxed: (ready?.sandbox ?? null) !== null,
            writes: writable,
          });
      // The browser over what the chat started itself, or, with Full access, over any server on this Mac.
      const host =
        full !== null || fullOwn
          ? {
              copy: realPathOrNull(root) ?? root,
              tempDir: chatFolder(deps.dataDir, conv.id),
              fileAccess: null,
              members: () => [],
              loopback: true,
              anyLoopback: true,
              docker: false,
            }
          : ready?.browser === undefined
            ? null
            : { ...ready.browser, loopback: open.localhost, docker: open.docker };
      const browser: LaneBrowserSession | null =
        host === null
          ? null
          : {
              ...host,
              sessionId: start.sessionId,
              projectId: project.id,
              owner: {
                kind: 'chat',
                conversationId: conv.id,
                picturesDir: chatFolder(deps.dataDir, conv.id),
              },
              registeredCheckouts: listProjects(state.db).map(
                (other) => realPathOrNull(other.repoPath) ?? other.repoPath,
              ),
              builderApp: null,
              runtimeApp: null,
              copySignIn: null,
            };
      deps.live.open(conv.id, {
        sessionId: start.sessionId,
        observer: start.observer,
        signal: ending.signal,
        planRules,
        ...(browser === null
          ? { noBrowser: 'This chat has no sandbox, so 10db can’t give it a browser.' }
          : { browser }),
        noSubagents: () => noSubagents,
        // Codex's code mode answers a script text only, so the pictures a tool returned reach its model as a
        // message steered into the turn, under 10db's own caption and never the tool's text.
        ...(HARNESS_TRAITS[harness].steersToolImages
          ? {
              showImages: (shown: ToolImages) => {
                if (shown.images.length > 0)
                  opened?.send(TOOL_PICTURES_CAPTION, shown.images, undefined, { steerOnly: true });
              },
            }
          : {}),
        ...(ready?.readRequest === undefined ? {} : { readRequest: ready.readRequest }),
      });
      holdingSession.set(chat.id, start.sessionId);
      // With Full access a command left running goes on without the folder, as one started in a terminal does. In
      // the sandbox it keeps the folder: 10db's own work there would take what it writes as its own.
      const unsandboxed = full !== null || fullOwn;
      const atWork = (): boolean =>
        unsandboxed ? !tasksNow().every(isCommand) : tasksNow().length > 0;
      const jobs: SessionJobs | undefined =
        !unsandboxed && ready === null
          ? undefined
          : {
              commandsHold: !unsandboxed,
              over: (cancelled) =>
                new Promise<void>((resolve) => {
                  // The agent takes a turn on the work's end a moment after it stops being reported, so a look
                  // that finds none left after one that did looks once more.
                  let last = false;
                  const look = (): void => {
                    const now = atWork();
                    if (ending.signal.aborted || cancelled() || (!now && !last)) {
                      resolve();
                      return;
                    }
                    last = now;
                    deps.clock.setTimeout(look, BACKGROUND_POLL_MS);
                  };
                  look();
                }),
              stopRest: () => {
                if (unsandboxed || ready === null) return Promise.resolve();
                // A session closing over its commands ends them with its sandbox.
                return ending.signal.aborted ? release() : ready.endJobs();
              },
            };
      if (jobs !== undefined) sessionJobs.set(conv.id, jobs);
      let marked = false;
      const askedPush = createAskedPush(
        { state, judge: deps.judge, currentBranch: deps.currentBranch, log },
        chat.id,
      );
      // The calls the session itself made to a tool that reaches GitHub: a subagent's is never taken as asked for.
      const ownPushes = new Set<string>();
      let released: Promise<void> | null = null;
      const release = (): Promise<void> => {
        released ??= (async () => {
          ending.abort();
          if (sessionJobs.get(conv.id) === jobs) sessionJobs.delete(conv.id);
          if (sessionClosers.get(conv.id) === closer) sessionClosers.delete(conv.id);
          if (holdingSession.get(chat.id) === start.sessionId) holdingSession.delete(chat.id);
          if (outsideForget.get(chat.id)?.sessionId === start.sessionId)
            outsideForget.delete(chat.id);
          if (owedRules.get(conv.id)?.sessionId === start.sessionId) owedRules.delete(conv.id);
          deps.live.end(conv.id, start.sessionId);
          // Before the sandbox goes: the browser reaches only what that sandbox's processes serve.
          try {
            await deps.endLaneBrowser?.(start.sessionId);
          } catch (error) {
            log.warn(
              { err: error, conversationId: conv.id },
              'a chat session’s browser could not be closed',
            );
          }
          try {
            await ready?.release();
          } catch (error) {
            log.warn(
              { err: error, conversationId: conv.id },
              'a chat session’s sandbox could not be removed',
            );
          }
        })();
        return released;
      };
      // A Full access session's commands run outside any sandbox, so closing it is what stops them.
      const closer = async (): Promise<void> => {
        if (full !== null || fullOwn) await opened?.stop();
        await release();
      };
      sessionClosers.set(conv.id, closer);
      const setup = ready?.setup ?? null;
      const openReads = ready?.openReads ?? null;
      const openedReads = [...(setup?.reads ?? []), ...(notes === null ? [] : [notes])];
      // A branch session reads and runs in its own worktree, so that is the checkout its reads are judged against.
      const access: ShapeAccess = {
        ...launch.access,
        checkout: root,
        filesDir: chatFolder(deps.dataDir, conv.id),
        ...(planFiles === undefined ? {} : { planFilesDir: planFiles }),
        ownSession: {
          configDir: sessionConfigDir(harness, launch.env, homedir()),
          // Read at each call: the id is known once the session starts, and a copy gets one of its own.
          get providerSessionId() {
            return getConversation(state.db, conv.id).providerSessionId;
          },
          ...(ready?.tempDir === undefined ? {} : { tempDir: ready.tempDir }),
        },
        agentModels: launch.agentModels,
        judge,
        ...(asksOutside
          ? {
              unsandboxed: 'ask' as const,
              // Read at each call: a host allowed on a card counts from the next command on.
              hostListed: (host: string) =>
                isHostAllowed(listPermissionRules(state.db, project.id, null), host),
            }
          : {}),
        ...(openedReads.length === 0 ? {} : { setupReads: openedReads }),
        ...(openReads === null
          ? setup === null || setup.reads.length === 0
            ? {}
            : { secretFiles: [...(launch.access.secretFiles ?? []), ...setup.secretFiles] }
          : {
              openReads,
              secretFiles: [
                ...(launch.access.secretFiles ?? []),
                ...(setup === null || setup.reads.length === 0 ? [] : setup.secretFiles),
                ...openReads.secretFiles,
                ...(ready?.openReadsSecrets?.files ?? []),
              ],
              ...(ready?.openReadsSecrets === undefined
                ? {}
                : { secretPatterns: ready.openReadsSecrets.patterns }),
            }),
        ...(ready?.commands === undefined ? {} : { commands: ready.commands }),
      };
      const switches = trustSwitchesFor(state.db, project.id, warnInvalidTrust(log));
      const claudeConnectors =
        (ready?.claudeConnectors ?? false) && usesClaudeAiConnectors(harness, launch.account.kind);
      const policyOf = (compose: ComposeServices | null): TrustPolicy =>
        buildTrustPolicy({
          surface: TrustSurface.Chat,
          projectName: project.name,
          checkout: root,
          gateCommand: project.gateCommand,
          liveSystems: projectLiveSystems(state.db, project.id, (stored) => {
            log.warn(
              { stored },
              'the stored live systems are not a list 10db reads, so it reads none',
            );
          }),
          switches,
          grants: projectGrantLines(state.db, project.id),
          yourMcpServers: Object.keys(ready?.yourMcpServers ?? {}),
          claudeConnectors,
          devAccess: { ...open, compose: open.docker ? compose : null },
          // A chat never runs in a separate copy.
          precedents: precedentLines(listPrecedents(state.db, project.id), false),
          builderFolder: project.repoPath,
          ...(notes === null ? {} : { notesFolder: notes }),
        });
      // A Claude Full access session is judged by Claude Code, which reads no policy: it is built only if read.
      const policy =
        full === null ? policyOf(open.docker ? await deps.composeServices(project) : null) : null;
      // The thread says once per session that 10db's judge stopped answering.
      let saidUnavailable = false;
      const webOn =
        deps.webSearchOf(launch.account, launch.modelId) &&
        (!HARNESS_TRAITS[harness].providerSideSearch || switches.web);
      const fetchOnly = webOn && deps.fetchOnlyOf?.(launch.account, launch.modelId) === true;
      // Claude on Bedrock has WebFetch and no WebSearch: the agent is told, so it fetches what it is given.
      const withFetchNote = (prompt: string): string =>
        fetchOnly
          ? `${prompt}\n\nOn this account you have WebFetch only and no web search: fetch pages you are given or know, and say when you could not search.`
          : prompt;
      const about =
        chatOrigins(state.db, [{ id: chat.id, title: chat.title ?? '' }]).get(chat.id) ?? null;
      const subagents = deps.subagentsOf(launch.account, launch.modelId);
      noSubagents = !subagents;
      // The web the session has: the chat's confinement refuses Claude's web tools on any judge but auto
      // mode's, while a provider's own search needs no tool call and runs under the Web switch.
      const web =
        webOn && (judge === JudgeKind.Native || HARNESS_TRAITS[harness].providerSideSearch);
      // A plan can begin while the session runs, so its read budget is resolved at each call, once per plan.
      const readsOf = new Map<ShapeId, ReturnType<PlanParts['reads']>>();
      const readsNow = (): ReturnType<PlanParts['reads']> | undefined => {
        const id = planOf(conv);
        if (id === null || plan === undefined) return undefined;
        let reads = readsOf.get(id);
        if (reads === undefined) {
          reads = plan.reads(id, access, limits);
          readsOf.set(id, reads);
        }
        return reads;
      };
      // What the chat's rules say of one call, by its own judge: a native session's call outside auto mode
      // has no classifier behind it.
      const buildersAnswer = (req: { readonly toolName: string; readonly input: unknown }) =>
        req.toolName === ANSWER_CARD && deps.buildersAnswer?.(req.input) === true;
      const confine = (req: ShapeToolRequest): ShapeVerdict => {
        const verdict =
          full !== null || fullOwn
            ? judgeFullAccessCall(chatCallOf(req), root, folder)
            : judgeChatCall(
                chatCallOf(req),
                { ...access, judge: judgeForCall(judge, req.reportedMode ?? null, tendbReady) },
                folder,
              );
        return verdict.decision === 'allow' && buildersAnswer(req)
          ? { decision: 'ask', reason: BUILDERS_ANSWER_ASK }
          : verdict;
      };
      if (plan !== undefined && planRules !== null) {
        owed = owedPlanningRules(plan.systemPrompt(launch.agentModels, subagents, web));
        owedRules.set(conv.id, { sessionId: start.sessionId, ...planRules });
      }
      // A session with nothing to resume is told the standing rules, and what it missed as a digest.
      const where =
        chat.workPlace === WorkPlace.Branch
          ? workNote(chat, launch.cwd, deps.firstStartAfterMove?.delete(chat.id) ?? false)
          : null;
      const lost = readStoppedSubagents(state.db, chat.id);
      toldOfStopped.set(chat.id, lost.length);
      // Said at the start that is given the parent's conversation, whose copy keeps it.
      const parent = knownParent(chat);
      const nested =
        parent !== null && (start.copy || (chat.parentSeq === null && start.digest !== null))
          ? nestedNote(
              {
                workPlace: parent.workPlace,
                branch: parent.branch,
                title: titleOf(parent),
                plan: planOfChat(state.db, parent.id) !== null,
              },
              { copy: start.copy, files: parentFilesOf(conv, chat) },
            )
          : null;
      const chatPrompt = withFetchNote(
        chatSystemPrompt(webOn, fullAgent, harness, project.sandboxLoopback, about, notes),
      );
      const parts = [
        ...(nested === null ? [] : [nested]),
        ...(where === null ? [] : [where]),
        ...(lost.length === 0 ? [] : [stoppedSubagentsNote(lost)]),
        ...(ready?.note === null || ready?.note === undefined ? [] : [ready.note]),
        ...(start.resume === null ? [principlesBrief(state.db, conv.projectId, false)] : []),
        ...(start.digest === null ? [] : [start.digest]),
        ...(plan === undefined || shapeId === null ? [] : plan.opening(shapeId, conv, start)),
        start.first.text,
      ].filter((part) => part !== '');
      return {
        spec: {
          sessionId: start.sessionId,
          conversationId: conv.id,
          get policy() {
            return policy ?? policyOf(null);
          },
          profile: {
            kind: 'explore',
            judge,
            systemPrompt:
              plan === undefined
                ? chatPrompt
                : `${chatPrompt}\n\n${
                    shapeId === null
                      ? PLANNING_STUB
                      : plan.systemPrompt(launch.agentModels, subagents, web)
                  }`,
            ...chatProfile(
              full !== null || fullOwn || ready?.commands !== undefined,
              full !== null || fullOwn,
              judge === JudgeKind.Native,
            ),
            ...(plan === undefined
              ? {}
              : {
                  agents: plan.agents(
                    full !== null || fullOwn || ready?.commands !== undefined,
                    subagents,
                  ),
                }),
          },
          cwd: root,
          instructions: ready?.instructions ?? null,
          ...(setup === null
            ? {}
            : {
                setup: {
                  plugins: setup.pluginDirs,
                  skillRoots: setup.skillRoots,
                  skillOverrides: setup.skillOverrides,
                },
              }),
          prompt: parts.join('\n\n'),
          ...(start.first.images.length === 0 ? {} : { images: start.first.images }),
          model: launch.model,
          effort: launch.effort,
          resumeProviderSessionId: start.resume,
          ...(start.copy ? { resumeAsCopy: true } : {}),
          ...(raisedWindow ? { contextWindow: RAISED_WINDOW } : {}),
          env: launch.env,
          account: launch.account,
          // Codex's web search, under the Web switch as a lane's is; Claude's web is its hook's.
          webSearch: switches.web ? 'live' : 'disabled',
          // A tool that asks waits on the builder as long as a lane's question does.
          mcp: {
            url: deps.mcp.url,
            token: start.mcpToken,
            toolTimeoutMs: (project.humanWaitMinutes + 5) * 60_000,
          },
          hookWaitMs: (project.humanWaitMinutes + 5) * 60_000,
          ...(full === null ? {} : { fullAccess: full }),
          ...(fullOwn ? { fullAccess: CODEX_FULL_ACCESS } : {}),
          sandbox: ready?.sandbox ?? null,
          projectMcpServers: ready?.projectMcpServers ?? {},
          projectHooks: ready?.projectHooks ?? null,
          yourMcpServers: ready?.yourMcpServers ?? {},
          claudeConnectors,
          claudeConnectorsOff: ready?.claudeConnectorsOff ?? [],
          canUseTool: async (req) => {
            if (ready === null)
              return { behavior: 'deny', message: NOTHING_TO_ASK, by: DeniedBy.TenDb };
            if (
              req.toolUseId !== null &&
              ownPushes.delete(req.toolUseId) &&
              (await askedPush.allows(req))
            )
              return { behavior: 'allow' };
            // The tool asks them itself when it must.
            if (buildersAnswer(req)) return { behavior: 'allow' };
            // A card for a push or a pull request names the branch it leaves from, and a merge's card says
            // where the checks stand: the call says neither.
            const branch = leavesFromABranch(req.toolName) ? await deps.currentBranch(root) : null;
            const checks = await mergeChecks(req, root);
            return ready.canUseTool({
              ...req,
              ...(branch === null ? {} : { branch }),
              ...(checks === undefined ? {} : { checks }),
            });
          },
          // A running call is moved to the background, for a message sent behind it, only where the agent could
          // have started it there.
          mayBackground: (req) => {
            const asked =
              typeof req.input === 'object' && req.input !== null
                ? { ...req, input: { ...req.input, run_in_background: true } }
                : req;
            if (confine(asked).decision === 'deny') return false;
            // As for a background start the agent asks for: what runs on can change things unseen.
            if (req.toolName === 'Bash') backgrounded = true;
            return true;
          },
          preToolUse: (req) => {
            if (
              req.agentId === undefined &&
              req.toolUseId !== undefined &&
              isAskedTool(req.toolName)
            )
              ownPushes.add(req.toolUseId);
            if (full !== null || fullOwn) {
              const verdict = confine(req);
              return readsNow()?.preToolUse(req, verdict) ?? verdict;
            }
            // The first command marks what the session runs, so the jobs its commands start can be told apart.
            if (req.toolName === 'Bash' && !marked) {
              marked = true;
              ready?.markOwn();
            }
            // A chat whose provider searches itself, with the Web switch off, is offered no web tool; one called
            // anyway is refused.
            const verdict =
              HARNESS_TRAITS[harness].providerSideSearch &&
              !switches.web &&
              (req.toolName === 'WebFetch' || req.toolName === 'WebSearch')
                ? ({ decision: 'deny', reason: WEB_SWITCH_OFF } as const)
                : confine(req);
            const settled = readsNow()?.preToolUse(req, verdict) ?? verdict;
            if (settled.decision !== 'deny') {
              if (couldChange(chatCallOf(req))) {
                changes += 1;
                lastChangeBy = req.toolUseId ?? null;
              }
              // From a background start on, the session can change things unseen: nothing is remembered.
              if (startsBackground(chatCallOf(req))) backgrounded = true;
            }
            return settled;
          },
          ...(plan === undefined
            ? {}
            : {
                postToolUse: (req) => {
                  readsNow()?.postToolUse(req);
                },
                toolFailed: (req) => {
                  readsNow()?.toolFailed(req);
                },
              }),
          ...(full !== null || deps.judge === undefined || judge === JudgeKind.Rules
            ? {}
            : {
                judgeCall: createHookJudge(
                  { judge: deps.judge, state, logger: log },
                  {
                    projectId: project.id,
                    workstreamId: null,
                    taskId: null,
                    // The fast path's write rule is a lane's; a chat's edits are judged by `folder` above it.
                    fastPath: {
                      checkout: root,
                      tmpDir: root,
                      secretFiles: access.secretFiles ?? [],
                      preExisting: [],
                      setupReads: access.setupReads ?? [],
                      // Codex's Full access chat is the one of the two that 10db's judge watches, so only
                      // it has its browser's calls read.
                      judgedOwnTools: fullOwn
                        ? new Set([...JUDGE_READ_CHAT_TOOLS, ...FULL_ACCESS_JUDGED_BROWSER_TOOLS])
                        : JUDGE_READ_CHAT_TOOLS,
                    },
                    policy: policy ?? policyOf(null),
                    allowLines: () => projectGrantLines(state.db, project.id),
                    // A chat is no run, so it has no Retry or Send back notes.
                    builderNotes: [],
                    judgeNow: (req) => judgeForCall(judge, req.reportedMode ?? null, tendbReady),
                    // A chat's allow list holds none of the project's allowed commands.
                    coveredByBuilderRule: () => false,
                    floorVerdict: (req) => {
                      const floor = judgeChatCall(
                        chatCallOf(req),
                        { ...access, judge: JudgeKind.Rules },
                        folder,
                      );
                      // A Full access chat's browser reaches any server on this Mac, so with no judge to read
                      // the call the builder decides.
                      if (
                        fullOwn &&
                        floor.decision === 'allow' &&
                        isJudgedBrowserTool(req.toolName)
                      )
                        return { decision: 'ask', reason: FULL_ACCESS_BROWSER_ASK };
                      // A rewrite of the call is the guard's; its decision is what the floor gives.
                      return 'updatedInput' in floor ? { decision: 'allow' } : floor;
                    },
                    readCommitted: deps.readCommitted(project, root),
                    skips: null,
                    limits: limitNotes,
                    // Read on every call, so a Remove or a pause takes effect at once.
                    precedents: () => listPrecedents(state.db, project.id),
                    inCopy: false,
                    onPrecedentPaused: (precedentId) => {
                      log.info({ precedentId }, 'a precedent was paused');
                      deps.precedents?.paused(project.id, precedentId);
                    },
                    onPrecedentChanged: (precedentId, hash) => {
                      log.info({ precedentId, hash }, 'what a precedent runs has changed');
                      deps.precedents?.changed(project.id, precedentId, hash);
                    },
                    onFloor: (detail) => {
                      if (saidUnavailable) return;
                      saidUnavailable = true;
                      state.write((ctx) => {
                        insertItem(ctx, conv.id, {
                          author: ConversationItemAuthor.System,
                          kind: ConversationItemKind.Notice,
                          body: {
                            text: floorNoticeText(FloorReason.JudgeUnavailable, {
                              attended: true,
                              detail,
                            }),
                          },
                        });
                      });
                    },
                    clock: deps.clock,
                  },
                ),
              }),
        },
        limits,
        writes: writable,
        ...((ready?.sandbox ?? null) === null ? {} : { localhost: project.sandboxLoopback }),
        ...(full !== null || fullOwn ? {} : { notesFolder: notes }),
        fullAccess,
        ...(raises ? { raisedWindow } : {}),
        expiresAt: ready?.credentialsExpireAt ?? null,
        accountId: launch.account.accountId,
        model: launch.modelId,
        release,
        track: (pid) => {
          ready?.trackProcesses(pid);
        },
        opened: (handle) => {
          opened = handle;
        },
      };
    },

    digest(conv) {
      const shapeId = planOf(conv);
      const chat = chatOf(conv);
      // Until a nested chat was given its parent's words, its own are only the message it starts with.
      const begins = knownParent(chat) !== null && chat.parentSeq === null;
      // The first start's note names the files it was given; a later one finds them here.
      const given = begins ? [] : parentFilesOf(conv, chat);
      return [
        ...saidBefore(chat),
        ...(given.length === 0
          ? []
          : [
              [
                'The files given to the session this one was split off from, copied for you:',
                ...given,
              ].join('\n'),
            ]),
        ...(begins ? [] : [chatDigest(state, conv.id, fileLinesOf(conv))]),
        ...(shapeId === null || deps.plan === undefined ? [] : [deps.plan.digest(shapeId)]),
      ]
        .filter((part) => part !== '')
        .join('\n\n');
    },

    copySource(conv) {
      const chat = chatOf(conv);
      const parent = knownParent(chat);
      if (parent === null) return null;
      const source = getConversation(state.db, parent.conversationId);
      // One already taken is never copied again, so what it would carry isn't worked out.
      if (chat.parentSeq !== null) return { conversation: source, taken: true, fits: false };
      const limits = limitsOf(deps.launch(conv.projectId, conv.model, conv.effort));
      const carried = carriedBy(source, limits);
      return {
        conversation: source,
        taken: false,
        fits: carried.pictures <= limits.maxPictures && carried.bytes <= limits.inlineMaxBytes,
      };
    },

    copied(ctx, conv, given) {
      const chat = chatOf(conv);
      // Claude Code says a session has started at each turn; where it split off is told once.
      if (chat.parentSeq !== null) return;
      setParentSeq(ctx, chat.id, given.seq);
      const parent = knownParent(chat);
      if (given.as !== CopiedAs.Digest || parent === null) return;
      insertItem(ctx, conv.id, {
        author: ConversationItemAuthor.System,
        kind: ConversationItemKind.Notice,
        body: {
          text: `10db couldn’t copy “${titleOf(parent)}” whole, so this session starts from the text of what was said there.`,
        },
      });
    },

    keepsResume(conv) {
      const shapeId = planOf(conv);
      if (shapeId === null || deps.plan === undefined) return true;
      // A launch that can't be resolved resumes: the start that follows fails with the reason.
      let launch: ShapeLaunch;
      try {
        launch = deps.launch(conv.projectId, conv.model, conv.effort);
      } catch (error) {
        if (error instanceof InvalidError) return true;
        throw error;
      }
      return deps.plan.keepsResume(shapeId, limitsOf(launch), launch.account.label);
    },

    onParked(conv) {
      const shapeId = planOf(conv);
      if (shapeId !== null) deps.plan?.announce(shapeId);
    },

    handoff: () => ({ text: HANDOFF_REQUEST, shown: HANDOFF_SHOWN }),

    outgoing(conv, item, session) {
      // The request for a note is 10db's alone: it takes no plan lines, and the rules a session is owed wait.
      if (item.kind === ConversationItemKind.Message && isHandoffRequest(item)) {
        const { text } = parseItemBody(item.kind, item.body);
        return { text, images: [], blocks: [], sent: () => undefined };
      }
      const shapeId = planOf(conv);
      const message = deliverable(state, item);
      const carried = session.fresh ? { bytes: 0, pictures: 0 } : carriedBy(conv, session.limits);
      // The message's own pictures go again, so what the session holds is counted without them.
      const again = session.fresh ? [] : message.files.filter((file) => file.inlineSent);
      const spent =
        Math.max(0, carried.bytes - heldInlineBytes(again, session.limits)) + session.bytesAhead;
      // The starters ahead in the same message have used their share of what one message carries.
      const limits = {
        ...session.limits,
        messageMaxBytes: session.limits.messageMaxBytes - session.bytesAhead,
      };
      // How many pictures that is, with those of the starters ahead of this one in the same message.
      const held = session.picturesAhead + Math.max(0, carried.pictures - again.length);
      // Codex reads each picture from its stored file, as in a task's thread, so no budget leaves one out.
      const asFiles = HARNESS_TRAITS[providerKnown(conv)].picturesAsFiles;
      const out = outgoingMessage(message, spent, limits, asFiles, messageText, randomUUID, held);
      // What the budget counts from here on: a picture sent as its file is not held against it.
      const blocks = asFiles ? [] : out.blocks;
      const reasons = pathImageReasons(message.files, message.files, spent, limits, held);
      const given = new Set<string>(out.blocks);
      const missed = message.files
        .filter((file) => !given.has(file.id))
        .map((file) => ({
          name: file.name,
          reason: asFiles ? null : (reasons.get(file.id) ?? null),
        }));
      const tellMissed = (ctx: WriteContext): void => {
        if (missed.length === 0) return;
        const text = missedPicturesNotice(missed, session.limits);
        // A message sent again says it once.
        const told = listItems(ctx.tx, conv.id, {}).some((later) => {
          if (later.seq <= item.seq || later.kind !== ConversationItemKind.Notice) return false;
          const body = parseItemBody(later.kind, later.body);
          return 'text' in body && body.text === text;
        });
        if (told) return;
        insertItem(ctx, conv.id, {
          author: ConversationItemAuthor.System,
          kind: ConversationItemKind.Notice,
          body: { text },
        });
      };
      const attached =
        item.kind === ConversationItemKind.Message
          ? (parseItemBody(item.kind, item.body).attached ?? [])
          : [];
      const withFiles = (named?: ReadonlySet<ConversationFileId>): string =>
        [out.text, ...fileLinesOf(conv, named)(attached)].join('\n');
      if (shapeId === null || deps.plan === undefined)
        return { text: withFiles(), images: out.images, blocks, sent: tellMissed };
      // The plan's lines go ahead of the message, and its pictures join the message's under the one budget.
      const sentAsBlocks = new Set<string>(blocks);
      const carrying = listFiles(state.db, conv.id)
        .filter((file) => sentAsBlocks.has(file.id))
        .reduce((sum, file) => sum + file.size, 0);
      const intake = deps.plan.intake(shapeId, conv, item, {
        fresh: session.fresh,
        digest: session.digest,
        limits: session.limits,
        provider: providerKnown(conv),
        carrying: session.bytesAhead + carrying,
        carryingPictures: session.picturesAhead + blocks.length,
      });
      // A session that started before its plan is owed the planning rules: they go first, and are owed no
      // longer once the send has happened, so a send that throws leaves them for the next message.
      const owing = owedRules.get(conv.id);
      const rules = owing?.peek() ?? null;
      const lines = [
        ...(rules === null ? [] : [rules]),
        ...(intake.lines === '' ? [] : [intake.lines]),
      ];
      const text = withFiles(intake.named);
      return {
        text: lines.length === 0 ? text : `${lines.join('\n\n')}\n\n${text}`,
        images: [...out.images, ...intake.images],
        blocks: [...blocks, ...intake.blocks],
        sent: (ctx) => {
          intake.sent(ctx);
          tellMissed(ctx);
          owing?.take();
        },
      };
    },

    onTurnEnded(conv, end) {
      const chat = chatOf(conv);
      // The builder's yes to run a command again outside the sandbox lasts for the turn it was given in.
      outsideForget.get(chat.id)?.forget();
      releaseCommandHold(chat);
      state.write((ctx) => {
        touchChat(ctx, chat.id, deps.now().toISOString());
      });
      const shapeId = planOf(conv);
      if (shapeId !== null) {
        // A note's turn answers nothing the builder sent: a failed one is not theirs to send again.
        if (end.starters.some((id) => isHandoffRequest(getItem(state.db, id))))
          deps.plan?.announce(shapeId);
        else deps.plan?.onTurnEnded(shapeId, end);
      }
      // A turn that did not finish may not have reached the agent, so the next start tells it again.
      const told = toldOfStopped.get(chat.id) ?? 0;
      if (told > 0 && end.how === 'complete') {
        toldOfStopped.delete(chat.id);
        state.write((ctx) => {
          forgetStoppedSubagents(ctx, chat.id, told);
        });
      }
      return Promise.resolve();
    },

    onBackgroundStopped(conv, tasks, byBuilder) {
      const chat = chatOf(conv);
      const agents = tasks.filter((task) => task.kind === BackgroundTaskKind.Agent);
      // The builder's Stop is theirs; during a move the stop is 10db's, whatever ended the turn.
      const moving = chat.workPlace === WorkPlace.Choosing || chat.workPlace === WorkPlace.Moving;
      if (agents.length === 0 || (byBuilder && !moving)) return;
      state.write((ctx) => {
        recordStoppedSubagents(
          ctx,
          chat.id,
          agents.map((agent) => agent.description),
        );
      });
    },

    describeModel: describe,
  };
}

/**
 * What a fresh session is told of the chat so far: the builder's messages, with the files each attached, and
 * the agent's replies.
 */
export function chatDigest(
  state: StateStore,
  conversationId: ConversationId,
  fileLines: AttachedFileLines,
): string {
  return freshDigest(listItems(state.db, conversationId, {}), fileLines);
}
