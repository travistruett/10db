import { inputLines } from './call-rows';
import {
  cutWhole,
  agentAnswererOf,
  isFromAgent,
  type RecordedAnswer,
  Answerer,
  InvalidError,
  Approval,
  approvalOf,
  LimitName,
  SkipKind,
  SkipSource,
  DeniedBy,
  PermissionChoice,
  Provider,
  MCP_TOOL_GRANT_DETAIL,
  CARD_CALL_DETAIL,
  CARD_CALL_NAME_DETAIL,
  CARD_CONSEQUENCE_DETAIL,
  CARD_WHY_DETAIL,
  CardCallBody,
  NotFoundError,
  UNSANDBOXED_DETAIL,
  QuestionCategory,
  Urgency,
  type InboxItemDto,
  type InboxItemId,
  type HazardDef,
  type InboxOption,
  type McpToolGrant,
  type ProjectId,
  type SessionId,
  DEPS_HAZARD,
  INBOX_OPTION_LABEL_MAX,
  commandParagraph,
  visibleLine,
  withBrief,
} from '@10db/contracts';
import {
  getInboxItem,
  getProject,
  getTask,
  listPermissionRules,
  updateInboxItem,
  type Json,
} from '@10db/db';
import { z } from 'zod';
import type { StateStore } from '../events';
import { builderCommandLine, type BuilderRefusal, type BuilderRun, type Git } from '../git';
import {
  editPathOf,
  firstUnread,
  hazardHit,
  hostListOf,
  isEditTool,
  isTooDeep,
  listedHostName,
  MONITOR_INPUT_KEYS,
  passGitCall,
  runsInBackground,
  runsOutsideSandbox,
  startsEndlessBackgroundLoop,
  stringField,
  unreadableHazard,
  type PassGitCall,
} from '../guard';
import type { Logger } from '../log';
import {
  ALLOWED_WRITES_KEY,
  allowedWriteHash,
  allowedWritesIn,
  checkNetworkHost,
  ESCALATED_KEY,
  EXACT_WRITE_KEY,
  foundHostFile,
  isHostAllowed,
  isReadTool,
  matchPermissionRule,
  mcpToolGrant,
  SECRET_READ_KEY,
  storableRule,
} from '../permissions';
import { takeFoundHostsReading } from '../registries';
import {
  isEqualOrUnder,
  isSecretOnCard,
  outsideCopyRefusal,
  reachesSecretOnCard,
  readAccess,
  readPathsOf,
  singleQuoted,
  writeAccess,
  writeSecretRead,
  type FileAccessContext,
} from '../sandbox';
import { readCheckoutText, type ToolDecision, type ToolRequest } from '../sessions';
import { AGENT_NAME, closedReason } from './card-reason';
import {
  callKey,
  callSummary,
  grantCallSummary,
  grantTargetOf,
  isGrantedCall,
  projectGrantedCalls,
  LANE_ASK_ANSWER,
  skipMessage,
  type LimitAt,
  type SkipRecorder,
} from '../trust';
import { foundHostReason } from './gate-host-card';
import type { LimitNotes } from './hook-judge';
import {
  GRANT_CALL_DETAIL,
  LIMIT_DETAIL,
  limitCardTitle,
  limitOptions,
  NOTE_NEEDED_DETAIL,
  PLAIN_CALL_DETAIL,
} from './limit-card';
import { GUARDRAILS_DECISION_DETAIL } from './card-tier';
import { ownToolWords } from './own-tool-words';
import {
  permissionBrief,
  permissionTitle,
  toolSentence,
  WhenLeft,
  type PermissionSubject,
} from './permission-brief';
import { readCardFoldKeyFor, secretReadCardFoldKey } from './read-card-fold';
import { ParkedError, type AskOwner, type InboxService } from './service';

/** What the broker needs to ask the builder about a command that runs outside the sandbox. */
export interface UnsandboxedAsk {
  /** Why the builder may not be asked about it now; null when they may. */
  readonly mayRun: () => string | null;
  /** Read as an allowed command is about to run: why it may not, or null once the chat's turn holds the checkout. */
  readonly enter: () => string | null;
  /**
   * The session's count of calls that could change something, which also moves when its turn ends or another
   * chat joins the checkout: a remembered command lasts until it moves. `toolUseId` is the asking call's,
   * whose own sandboxed attempt (a Codex escalation's) does not count.
   */
  readonly changes: (toolUseId: string | null) => number;
  /** Counts a command the builder allowed to run outside the sandbox: it may have changed anything. */
  readonly bump: () => void;
  /** Whether a background task or job is running now, which may still write. */
  readonly background: () => boolean;
  /**
   * False once the session started something in the background, and while something that can write
   * the checkout shares it (not a waiting chat, nor a closed pass waiting for its merge): no command
   * is remembered then.
   */
  readonly remembers: () => boolean;
  /** The checkout's HEAD and working tree now, as one value; null when they can't be read. */
  readonly checkoutState: () => Promise<string | null>;
}

export interface WaitObserver {
  onWaitStart(item: InboxItemDto): void;
  onWaitEnd(item: InboxItemDto): void;
}

type BrokerContext = AskOwner & {
  /** A chat's session: the builder's no reaches it as a chat's denial text. */
  readonly chat?: true;
  readonly projectId: ProjectId;
  readonly sessionId: SessionId;
  readonly observer: WaitObserver;
  readonly signal: AbortSignal;
  /**
   * The repo MCP servers this session runs, each with the config hash the builder approved (server name to
   * hash). A server grant matches only at that hash, and only a tool of one of these servers is offered one.
   * Absent for a session that runs none (a Plan conversation).
   */
  readonly mcpApproved?: Readonly<Record<string, string>>;
  /**
   * An `allow_once` answered after the workstream was parked: the first identical call is allowed, and an
   * edit's write is recorded on the card it answered (`cardId`).
   */
  readonly allowOnce?: {
    readonly toolName: string;
    readonly summary: string;
    readonly cardId?: InboxItemId;
  } | null;
  /**
   * Present for a sandboxed lane: its commands run without a card unless they are hazards, its
   * unlisted hosts are refused and asked about, and its file tools are judged by real path.
   */
  readonly sandbox?: {
    readonly fileAccess: FileAccessContext;
    readonly hazards: readonly HazardDef[];
    /**
     * Every command that reaches the broker is asked about, hazard or not: a Plan conversation's
     * read-only commands are settled by its PreToolUse hook, and anything else is the builder's call.
     */
    readonly commandsAsk?: boolean;
    /**
     * Present for a chat, whose builder is there to answer: a command that names an unlisted host
     * (`allowed_domains`), or connects to one, waits on that host's card. Absent, the connection is refused
     * at once and the card changes only a later try.
     */
    readonly hostsWait?: true;
    /**
     * Present for an attended chat that may run one command outside its sandbox (`dangerouslyDisableSandbox`):
     * the builder is asked about that exact command. `mayRun` says why they may not be asked now, and `enter`, at
     * the builder's yes, why it may not run. Absent, such a call is refused.
     */
    readonly unsandboxed?: UnsandboxedAsk & {
      /** The agent that asks, named on the card. */
      readonly agent: Provider;
    };
    /**
     * Where an allowed Read of the checkout's secret is served from (`LaneSession.secretReadsDir`):
     * Claude Code's deny rule on the secret stays, so the Read runs on a copy there instead.
     */
    readonly secretReadsDir?: string;
  };
  /**
   * Present for a pass: a plain commit, push or merge (`passGitCall`) gets a card the builder may
   * allow once, as in Claude Code. Once allowed, 10db runs it outside the sandbox with their git and
   * credentials, and the call replays what it printed and how it ended.
   */
  readonly passGit?: {
    readonly baseBranch: string;
    /** The session's temp folder: a call in a throwaway repository there is not one of these. */
    readonly tempDir?: string;
    /** Runs the allowed call as the builder (`runPassGit`), or says why 10db still won't. */
    run(call: Extract<PassGitCall, { kind: 'run' }>): Promise<BuilderRun | BuilderRefusal>;
  };
  /**
   * Present for a lane nobody watches (trust line §5): no call waits on a card. What would raise one
   * is skipped and recorded, unless the builder approved that exact call (Run these now).
   */
  readonly unattended?: {
    readonly checkout: string;
    readonly approvedKeys: readonly string[];
    readonly skips: SkipRecorder;
  };
  /**
   * The limits 10db's judge stopped calls at in this session (`createHookJudge`): a noted call is asked with
   * the trust line's three answers, and no stored rule answers it.
   */
  readonly limits?: LimitNotes;
};

const ALLOWING: readonly string[] = [
  PermissionChoice.AllowOnce,
  PermissionChoice.AllowWorkstream,
  PermissionChoice.AllowProject,
  PermissionChoice.AllowChat,
  PermissionChoice.AllowMcpServer,
  PermissionChoice.AlwaysInProject,
];

const AskUserQuestionInput = z.looseObject({
  questions: z
    .array(
      z.looseObject({
        question: z.string().min(1),
        header: z.string().default(''),
        options: z
          .array(
            z.looseObject({
              // A card's label is its button; one past the bound fails the desktop's parse of the list.
              label: z.string().min(1).max(INBOX_OPTION_LABEL_MAX),
              description: z.string().default(''),
            }),
          )
          .min(2)
          .max(4),
      }),
    )
    .min(1)
    .max(4),
});

function permissionOptions(): InboxOption[] {
  return [
    {
      label: PermissionChoice.AllowOnce,
      description: 'Runs this one call. It asks again next time.',
    },
    {
      label: PermissionChoice.AllowWorkstream,
      description: 'Calls like this run without asking until the task ends.',
    },
    {
      label: PermissionChoice.AllowProject,
      description:
        'Calls like this never ask again in this project, and 10db remembers your answer.',
    },
    { label: PermissionChoice.Deny, description: 'Tells the agent no. Your note goes with it.' },
  ];
}

/** The option a project MCP tool's card adds: the whole server, as far as it listed tools when the card was raised. */
function serverOption(grant: McpToolGrant): InboxOption {
  return {
    label: PermissionChoice.AllowMcpServer,
    description: `Every tool ${grant.name.charAt(0).toUpperCase()}${grant.name.slice(1)} has now, in this project. A tool it adds later still asks.`,
  };
}

/** A card whose call is never stored as a rule: allow it this once, or deny it. */
const ONCE_OPTIONS: readonly InboxOption[] = permissionOptions().filter(
  (o) => o.label === PermissionChoice.AllowOnce || o.label === PermissionChoice.Deny,
);

/** A chat's card for a command outside the sandbox: allow once, for this exact command again in this turn, or deny. */
const chatOnceOptions = (agent: string): readonly InboxOption[] => [
  { label: PermissionChoice.AllowOnce, description: 'Runs this command outside the sandbox once.' },
  {
    label: PermissionChoice.AllowChat,
    description: `Runs it again this turn, until the project's folder changes or ${agent} runs another command.`,
  },
  { label: PermissionChoice.Deny, description: 'Tells the agent no. Your note goes with it.' },
];

/** How much of what the agent says a command is for the card quotes. */
const SAID_MAX = 300;
/** What a command run outside the sandbox gets, by agent: a Codex escalation keeps its network allowlist and the files 10db's profile denies by name. */
const OUTSIDE_CARD_WARNING: Readonly<Record<Provider, string>> = {
  [Provider.Claude]: 'Outside the sandbox it can read and write anywhere you can.',
  [Provider.Codex]:
    'Outside the sandbox it can read and write anywhere you can, except 10db’s own files, your agent config, your Keychain and this checkout’s .env files. Its network stays on the allowlist.',
};
const OUTSIDE_NOT_AVAILABLE =
  'A command outside the sandbox is not available in this session. Run it inside the sandbox.';

const NETWORK_TOOL = 'SandboxNetworkAccess';

const HOST_CARD_BODY =
  'The command was refused. Allow the host for the project and the next session gets it; allow once only reaches a session that is still running.';
/** A chat's card, by what waits on it. A yes for a command covers running it too, since no judge reads it after. */
const HELD_HOST_CARD_BODY = {
  command:
    'The command below waits for your answer. Allow once runs it and lets it reach this host; the next command that needs the host asks again. Allow for the project also opens the host to every session of the project.',
  connection:
    'The command waits for your answer. Allow once opens this connection only. Allow for the project opens the host to every session of the project.',
} as const;
// pnpm 12 locks its store in a fixed `/tmp/pnpm-store-operation-locks-<uid>`, whatever its settings say.
// Lanes can't write it: it is shared with every other lane and the builder's own pnpm.
const PNPM_CARD_BODY =
  "pnpm 12 locks its store in a /tmp directory shared with every lane and your own pnpm, which a lane can't write. Approving lets the command run, and it will fail on that lock. Run it yourself, or use npm.";

/** What allowing a pass's commit, push or merge does: a commit's hooks run contained, a push runs none. */
function passGitCardBody(call: Extract<PassGitCall, { kind: 'run' }>): string {
  const pushes = call.argv[0] === 'gh' || call.argv[1] === 'push';
  const how = pushes
    ? "10db runs it outside the sandbox with your git and your credentials, and runs none of the repository's hooks for it (its pre-push hook included)"
    : "10db runs it with your git identity inside the sandbox, where the repository's hooks run too but can write only the checkout and its history, and no credential of yours reaches them";
  return `Allowing it runs this call once: ${how}. The agent sees what it printed. A force push and a push to main or the base branch stay refused.`;
}

const LOOP_CARD_BODY =
  'This command runs something that never ends (a loop with no exit, `yes`, or the like) in the background, behind an `&` or the Bash tool’s own background flag: the lane goes on working while it holds a core, until something stops it. Behind an `&` it also outlives the command and the session that started it. 10db tries to stop what a session leaves when the session ends, but it cannot promise to find all of it (a job that leaves the command’s process tree and group within a second, with no file open in the lane’s temp dir, escapes), and until then a loop like this holds the Mac busy and makes gates and tests fail on timeouts. Allowing it covers this call only: the next one is asked about again.';

/** Who refused a call on its card, and the note they gave. */
type Refusal = Pick<RecordedAnswer, 'answerer' | 'onBehalfOf' | 'note'>;

/** The note under a refusal; an agent's carries its own mark. */
const refusalNote = (note: string): string =>
  isFromAgent(note) ? note : `Note from the builder: ${note}`;

/** What a chat is told when the builder says no: it invites another way, and carries their note. */
function chatDenialMessage(toolName: string, summary: string, given: Refusal): string {
  const call = summary.length > 300 ? `${cutWhole(summary, 300)}…` : summary;
  const parts = [
    `${agentAnswererOf(given) ?? 'The builder'} said no to this ${toolName} call: ${call}`,
  ];
  if (given.note) parts.push(refusalNote(given.note));
  parts.push('Try another way, or ask the builder.');
  return parts.join('\n');
}

/**
 * What a lane is told when a call is denied on its card. It names the call and says the denial covers
 * its equivalents, because a lane that reads a refusal as being about one spelling tries the next
 * (a `yes` loop denied, then a `while :` loop).
 */
export function denialMessage(toolName: string, summary: string, given: Refusal): string {
  const call = summary.length > 300 ? `${cutWhole(summary, 300)}…` : summary;
  const parts = [
    `${agentAnswererOf(given) ?? 'The builder'} denied this ${toolName} call: ${call}`,
    'The denial covers any equivalent: the same effect written another way (another program, a loop, a script, a wrapper or a different tool) is denied too. Do not retry it or a variant of it; work without it, or ask the builder with ask_human what they would allow.',
  ];
  if (given.note) parts.push(refusalNote(given.note));
  return parts.join('\n');
}

/** Who said no to a host, and the note a chat is given with it. */
interface HostRefusal {
  readonly by: Answerer;
  readonly note?: string;
}

const unansweredHost = (host: string): ToolDecision => ({
  behavior: 'deny',
  message: `The builder did not answer about ${host}, so it stays closed. Work without it, or ask in the chat.`,
  by: DeniedBy.TenDb,
});

const NetworkInput = z.looseObject({ host: z.string().min(1) });

/**
 * A file tool whose path the broker cannot judge is refused, never asked about: a card would carry
 * no real path, so a stored unscoped rule could allow it. The guard refuses these calls too.
 */
const UNJUDGED_PATH: ToolDecision = {
  behavior: 'deny',
  message: "10db could not judge this call's path.",
  by: DeniedBy.TenDb,
};

/** What the broker asks about once a sandboxed call needs a person: the card's text and the real paths it names. */
interface Ask {
  readonly summary: string;
  readonly body?: string;
  /** What the agent says the call is for, and what 10db says it means: the card shows them as two rows. */
  readonly why?: string;
  readonly consequence?: string;
  readonly realPaths?: readonly string[];
  /**
   * Only ever allowed once: no stored rule answers it and the card offers no rule to store, so the
   * next such call is asked about again (an endless background loop).
   */
  readonly onceOnly?: boolean;
  /** What an unattended lane records it as, when it is skipped. */
  readonly kind?: SkipKind;
  /**
   * A chat's command outside the sandbox: only the builder answers it, so no stored rule, carried allowance or
   * project grant does. The one yes that is remembered is this exact call, for this session. The value is the
   * agent that asks, which the card names.
   */
  readonly chatOnce?: Provider;
  /** A Read of the checkout's secret: its card is the builder's alone, never an agent's to answer. */
  readonly secret?: boolean;
  /**
   * A command that runs inside the sandbox and hits no hazard, or an edit in the session's own copy: the only
   * calls whose Allow once the builder can hand to an agent. Set where the call is judged, never worked out after.
   */
  readonly plain?: boolean;
}

/** Why an unattended lane skipped what would have been a card, by kind; null where the kind says it. */
function unattendedReason(kind: SkipKind, path: string | null): string {
  switch (kind) {
    case SkipKind.Escalation:
      return 'Auto mode sent this call to a person, and nobody is watching this task.';
    case SkipKind.HazardCard:
      return 'This changes a dependency or a migration; use the install_dependencies tool, which runs it for the task.';
    case SkipKind.UnreadHazard:
      return "10db can't read whether this changes a dependency or a migration this task hasn't claimed. Write the command out plainly, or claim the hazard first.";
    case SkipKind.EndlessLoop:
      return 'This starts something in the background that never ends.';
    case SkipKind.ReadOutside:
      return `${path ?? 'This path'} is outside what a task reads without asking. Read it with a Bash command, which the sandbox bounds.`;
    case SkipKind.EditorConfigWrite:
      return `${path ?? 'This path'} is editor config, which runs outside the sandbox when the builder opens the folder.`;
    case SkipKind.PassGit:
      return 'A commit, push or merge waits for the builder in the UI Workbench; nobody is here to allow it.';
    case SkipKind.DefaultModeCard:
    case SkipKind.Classifier:
    case SkipKind.CantRunInLane:
    case SkipKind.ConfigWrite:
    case SkipKind.Deploy:
    case SkipKind.DockerOff:
    case SkipKind.HomeRcWrite:
    case SkipKind.Host:
    case SkipKind.MonitorNoCommand:
    case SkipKind.MonitorSocket:
    case SkipKind.Question:
    case SkipKind.SafetyCheck:
    case SkipKind.SecretRead:
    case SkipKind.UnknownTool:
    case SkipKind.UnreadEditPath:
    case SkipKind.WebOrMcp:
      return "This call needs a person's approval on this account, and nobody is watching this task.";
  }
}

/**
 * A skip's record of the call an approval would run, whole: an edit's whole input, since its content is part of
 * what runs; a read's every path, one a line; any other call as its card names it.
 */
function skipSummary(req: ToolRequest, ask: Ask): string {
  if (isEditTool(req.toolName)) return callSummary(req.toolName, req.input).text;
  const paths = ask.realPaths ?? [];
  return paths.length > 1 ? paths.join('\n') : ask.summary;
}

const unattendedLimit = (kind: SkipKind): LimitName | null => {
  if (kind === SkipKind.MonitorSocket) return LimitName.SendsDataOut;
  return kind === SkipKind.SecretRead ? LimitName.ReadsSecrets : null;
};

/** The result of `read`, or `fallback` when the command is too deeply nested to scan. */
function unlessTooDeep<T>(read: () => T, fallback: T): T {
  try {
    return read();
  } catch (cause) {
    if (isTooDeep(cause)) return fallback;
    throw cause;
  }
}

/** The key a chat's remembered command is looked up by: the tool and the call as the card shows it. */
const chatCallKey = (toolName: string, summary: string, cwd: string | undefined): string =>
  `${toolName}\u0000${cwd ?? ''}\u0000${summary}`;

/**
 * What an MCP tool's card shows of the call: each input as a line of its name and value, not the JSON the
 * rule matches on. A call of any tool with no input shows nothing. Null for any other call, which its summary
 * shows.
 */
function callLines(req: ToolRequest): string | null {
  if (req.toolName.startsWith('mcp__')) return inputLines(req.input).join('\n');
  return Object.keys(req.input).length === 0 ? '' : null;
}

/** What a title of 10db's own reads of a row the call names; null when it is no longer here. */
function titleOf(read: () => { readonly title: string }): string | null {
  try {
    return read().title;
  } catch (cause) {
    if (cause instanceof NotFoundError) return null;
    throw cause;
  }
}

function summarize(req: ToolRequest): string {
  return grantCallSummary(req.toolName, req.input);
}

/**
 * The file an edit call writes, for its card's detail: the watcher reads it to tell that the builder allowed
 * the write and raises no stray-write card for it. A sandboxed lane's is the real path the judge resolved.
 */
function editedPath(req: ToolRequest, ask: Ask | null): string | null {
  if (!isEditTool(req.toolName)) return null;
  const [real, ...more] = ask?.realPaths ?? [];
  return real !== undefined && more.length === 0 ? real : editPathOf(req.toolName, req.input);
}

/**
 * An edit card's detail: its file, and the mark that it excuses only the exact write its allowed call makes
 * (`recordAllowedWrite`), so the watcher never takes another lane's write to the same file for it.
 */
function editDetail(req: ToolRequest, ask: Ask | null): Record<string, string | boolean> {
  const path = editedPath(req, ask);
  return path === null ? {} : { path, [EXACT_WRITE_KEY]: true };
}

/** What the brief says the call is. A call with no judged path is named by its tool, never by a path it claims. */
function subjectOf(req: ToolRequest, ask: Ask | null): PermissionSubject {
  if (ask?.chatOnce !== undefined) return { kind: 'outside' };
  if (ask?.onceOnly === true) return { kind: 'loop' };
  if (req.toolName === 'Bash' || req.toolName === 'Monitor') return { kind: 'command' };
  const [path, ...more] = ask?.realPaths ?? [];
  if (path !== undefined && isReadTool(req.toolName))
    return { kind: 'read', paths: [path, ...more], secret: ask?.secret === true };
  if (path !== undefined && isEditTool(req.toolName)) return { kind: 'edit', path };
  return { kind: 'tool', name: req.toolName };
}

/** Decides every canUseTool call: stored rules first, then a card for the builder. Never an LLM. */
export function createPermissionBroker(
  deps: {
    readonly state: StateStore;
    readonly inbox: InboxService;
    /** Reads a project's package files from its default branch, for a project with no reading yet. */
    readonly git: Pick<Git, 'commitAt' | 'folderAt' | 'fileAt'>;
    readonly logger: Logger;
  },
  ctx: BrokerContext,
): (req: ToolRequest) => Promise<ToolDecision> {
  let allowOnce = ctx.allowOnce ?? null;
  // The commands outside the sandbox the builder allowed for this session: forgotten when it ends.
  // Each with the session's change count and the checkout's state when it was last allowed.
  const chatAllowed = new Map<string, { readonly changes: number; readonly checkout: string }>();
  const isChat = ctx.chat === true;
  /** Why the chat's command may not run outside the sandbox now, or may not be asked about yet; null when it may. */
  const outsideRefusal = (at: 'mayRun' | 'enter'): string | null => {
    const outside = ctx.sandbox?.unsandboxed;
    return outside === undefined ? OUTSIDE_NOT_AVAILABLE : outside[at]();
  };
  const denied = (toolName: string, summary: string, given: Refusal): string =>
    isChat ? chatDenialMessage(toolName, summary, given) : denialMessage(toolName, summary, given);
  const owner: AskOwner =
    ctx.workstreamId === null
      ? {
          workstreamId: null,
          conversationId: ctx.conversationId,
          ...(ctx.shapeId === undefined ? {} : { shapeId: ctx.shapeId }),
        }
      : { workstreamId: ctx.workstreamId };
  // A conversation has no workstream, so it is never offered a rule for one.
  // A call that can't be kept as a rule is offered only the answers that do what they say.
  const optionsFor = (storable: boolean): InboxOption[] =>
    (storable ? permissionOptions() : ONCE_OPTIONS).filter(
      (o) => ctx.workstreamId !== null || o.label !== PermissionChoice.AllowWorkstream,
    );

  async function wait(
    item: InboxItemDto,
    answer: Promise<RecordedAnswer>,
  ): Promise<RecordedAnswer> {
    ctx.observer.onWaitStart(item);
    const result = await answer;
    ctx.observer.onWaitEnd(item);
    return result;
  }

  /**
   * A conversation that stops waiting withdraws its card: no lane resumes on a late answer, and the
   * next session asks again. A lane's card stays for its parked workstream.
   */
  /** Whether a call's card goes with the call: a conversation's, and one that waits in a hook. */
  const cardGoesWith = (req: ToolRequest): boolean =>
    ctx.workstreamId === null || req.cardGoesWithCall === true;

  async function waitOrWithdraw(
    item: InboxItemDto,
    answer: Promise<RecordedAnswer>,
    withCall = ctx.workstreamId === null,
  ): Promise<RecordedAnswer> {
    try {
      return await wait(item, answer);
    } catch (error) {
      if (error instanceof ParkedError && withCall) deps.inbox.withdraw(item.id);
      throw error;
    }
  }

  async function askQuestions(req: ToolRequest): Promise<ToolDecision> {
    const parsed = AskUserQuestionInput.safeParse(req.input);
    if (!parsed.success) {
      return {
        behavior: 'deny',
        message: `AskUserQuestion input was not understood (2-4 options a question, each label at most ${String(INBOX_OPTION_LABEL_MAX)} characters); ask again with shorter labels, or use ask_human instead.`,
        by: DeniedBy.TenDb,
      };
    }
    const answers: Record<string, string> = {};
    // A lane nobody watches asks with ask_human, which records what it assumed; no card is raised here.
    if (ctx.unattended !== undefined) {
      for (const q of parsed.data.questions) answers[q.question] = LANE_ASK_ANSWER;
      return { behavior: 'allow', updatedInput: { ...req.input, answers } };
    }
    for (const q of parsed.data.questions) {
      const { item, answer } = deps.inbox.ask({
        projectId: ctx.projectId,
        ...owner,
        sessionId: ctx.sessionId,
        kind: 'question',
        title: q.question,
        body: q.header,
        options: q.options.map((o) => ({ label: o.label, description: o.description })),
        recommendation: null,
        category: QuestionCategory.Other,
        urgency: Urgency.Normal,
        detail: null,
        signal: ctx.signal,
      });
      const result = await wait(item, answer);
      const agent = agentAnswererOf(result);
      answers[q.question] =
        agent !== null
          ? [result.choice, `${agent} answered this.`, result.note].filter(Boolean).join('\n')
          : result.note
            ? `${result.choice} (${result.note})`
            : result.choice;
    }
    return { behavior: 'allow', updatedInput: { ...req.input, answers } };
  }

  /**
   * Records on the card `cardId` the file the allowed edit call `req` leaves, for this lane: the file as it is
   * now with the call applied as Claude Code applies it, hashed. Claude Code writes it next, so the watcher
   * excuses that exact write and no other lane's to the same file; a write that lands in between makes the
   * call's own write differ, and it is carded. A call whose result can't be told (a NotebookEdit, a file that
   * can't be read) records nothing, and its write is carded.
   */
  function recordAllowedWrite(cardId: InboxItemId, req: ToolRequest, ask: Ask | null): void {
    const lane = ctx.workstreamId;
    if (lane === null) return;
    const path = editedPath(req, ask);
    if (path === null) return;
    const hash = allowedWriteHash(req.toolName, req.input, path);
    if (hash === undefined) return;
    try {
      deps.state.write((w) => {
        const item = getInboxItem(w.tx, cardId);
        const detail = item.detail ?? {};
        updateInboxItem(w, cardId, {
          detail: {
            ...detail,
            [ALLOWED_WRITES_KEY]: { ...allowedWritesIn(detail), [lane]: hash },
          },
        });
      });
    } catch (error) {
      // Without the record the write is carded, never excused: the builder sees it again.
      deps.logger.warn({ err: error, cardId }, 'could not record the write an allowed edit makes');
    }
  }

  /** A card an unattended lane can't wait on: skipped and recorded, or allowed when approved. */
  function skipUnattended(
    req: ToolRequest,
    ask: Ask | null,
    unattended: NonNullable<BrokerContext['unattended']>,
  ): ToolDecision {
    const kind = req.escalated ? SkipKind.Escalation : (ask?.kind ?? SkipKind.DefaultModeCard);
    const key = callKey(req.toolName, req.input, unattended.checkout);
    if (approvalOf(kind, false) === Approval.Exact && unattended.approvedKeys.includes(key))
      return { behavior: 'allow' };
    const limit = unattendedLimit(kind);
    const reason = unattendedReason(kind, ask?.realPaths?.[0] ?? null);
    unattended.skips.record({
      toolName: req.toolName,
      toolUseId: req.toolUseId,
      callKey: key,
      summary: ask === null ? summarize(req) : skipSummary(req, ask),
      kind,
      limit,
      reason,
      source: SkipSource.Broker,
    });
    return { behavior: 'deny', message: skipMessage(limit, reason), by: DeniedBy.TenDb };
  }

  async function askPermission(
    req: ToolRequest,
    ask: Ask | null = null,
    notedIn?: LimitAt,
  ): Promise<ToolDecision> {
    const chatOnce = ask?.chatOnce !== undefined;
    // A command outside the sandbox is the builder's alone, whatever a limit note says about it.
    const noted = chatOnce ? undefined : notedIn;
    if (chatOnce) {
      const key = chatCallKey(req.toolName, ask.summary, req.cwd);
      const outside = ctx.sandbox?.unsandboxed;
      const remembers = outside?.remembers() !== false;
      if (!remembers) chatAllowed.clear();
      const seen = chatAllowed.get(key);
      // Anything that may have changed since (a change, another command allowed to run outside, a job started
      // or still running, the turn's end, HEAD or a file of the checkout's) makes the same command ask again.
      const unchanged = (): boolean =>
        outside !== undefined &&
        outside.remembers() &&
        seen?.changes === outside.changes(req.toolUseId) &&
        !outside.background();
      // Read again after the checkout's git read: a chat that joins the checkout meanwhile ends the yes.
      const remembered =
        unchanged() &&
        seen !== undefined &&
        outside !== undefined &&
        (await outside.checkoutState()) === seen.checkout &&
        unchanged();
      const refusal = outsideRefusal(remembered ? 'enter' : 'mayRun');
      if (refusal !== null) return { behavior: 'deny', message: refusal, by: DeniedBy.TenDb };
      if (remembered) return { behavior: 'allow' };
    }
    const stored = listPermissionRules(deps.state.db, ctx.projectId, ctx.workstreamId);
    // A read tool's ask that reaches the checkout's secret is answered only by a rule for the secret itself, which
    // only an answer on the secret's own card stores: a folder's rule above it never opens it.
    const fileAccess = ctx.sandbox?.fileAccess;
    const rules =
      ask?.secret === true
        ? stored.filter(
            (rule) =>
              rule.pattern !== null &&
              fileAccess !== undefined &&
              isSecretOnCard(rule.pattern, fileAccess),
          )
        : stored;
    const paths = ask?.realPaths === undefined ? undefined : { realPaths: ask.realPaths };
    const onceOnly = ask?.onceOnly === true;
    // A call a judge handed to a person (an escalation, or a limit 10db's judge noted) is answered by a
    // person, never by a stored grant or a carried allowance.
    const judged = req.escalated || noted !== undefined;
    if (
      !judged &&
      !onceOnly &&
      !chatOnce &&
      unlessTooDeep(() => matchPermissionRule(req, rules, paths, ctx.mcpApproved), undefined)
    ) {
      return { behavior: 'allow' };
    }
    const summary = ask?.summary ?? summarize(req);
    if (
      !judged &&
      !chatOnce &&
      allowOnce?.toolName === req.toolName &&
      allowOnce.summary === summary
    ) {
      const { cardId } = allowOnce;
      allowOnce = null;
      if (cardId !== undefined) recordAllowedWrite(cardId, req, ask);
      return { behavior: 'allow' };
    }
    // The builder's Always in this project on this very call, matched as written.
    if (
      judged &&
      !onceOnly &&
      !chatOnce &&
      isGrantedCall(projectGrantedCalls(deps.state.db, ctx.projectId), req.toolName, req.input)
    )
      return { behavior: 'allow' };
    if (ctx.unattended !== undefined) return skipUnattended(req, ask, ctx.unattended);
    const storable =
      unlessTooDeep(() => storableRule(req.toolName, summary), undefined) !== undefined;
    // Only a project MCP server's tool, listed by this session, whose server runs at an approved config.
    const grant =
      onceOnly || ctx.mcpApproved === undefined || req.listedTools === undefined
        ? null
        : mcpToolGrant(req.toolName, req.listedTools, ctx.mcpApproved);
    // Always in this project keeps the call itself only when it is short enough to keep whole.
    const grantCall = grantCallSummary(req.toolName, req.input);
    const noteNeeded = judged && !onceOnly && grantTargetOf(null, grantCall, req.toolName) === null;
    // A once-only call offers no rule to store, Always in this project included.
    const options = chatOnce
      ? chatOnceOptions(AGENT_NAME[ask.chatOnce]).filter(
          (o) =>
            o.label !== PermissionChoice.AllowChat ||
            ctx.sandbox?.unsandboxed?.remembers() !== false,
        )
      : onceOnly
        ? ONCE_OPTIONS
        : judged
          ? limitOptions(noteNeeded)
          : optionsFor(storable);
    // A sandboxed lane's Read card is folded by path: a path under a folder with an open card joins it, and the
    // builder's Allow on the folder covers it (`readCardFoldKeyFor`), as for a Codex session's request_read.
    // A read tool's ask that reaches the checkout's secret keeps a card of its own, which no folder's card joins
    // or covers; one that names several paths folds with nothing.
    const readFold =
      judged || onceOnly || !storable || !isReadTool(req.toolName) || ask?.realPaths === undefined
        ? null
        : ask.secret === true
          ? ask.realPaths.length === 1 && ask.realPaths[0] !== undefined
            ? secretReadCardFoldKey(ask.realPaths[0])
            : null
          : ctx.workstreamId === null
            ? null
            : readCardFoldKeyFor(deps.state.db, ctx.projectId, ask.realPaths);
    // The service refuses a choice the card does not offer, so a once-only card stores no rule.
    const offered =
      grant === null
        ? options
        : options.flatMap((o) =>
            o.label === PermissionChoice.Deny ? [serverOption(grant), o] : [o],
          );
    // One of 10db's own tools is said in words; another server's shows every input, once.
    const own = ownToolWords(req.toolName, req.input, {
      branch: req.branch ?? null,
      base: getProject(deps.state.db, ctx.projectId).baseBranch,
      checks: req.checks,
      taskTitle: (id) => titleOf(() => getTask(deps.state.db, id)),
      cardTitle: (id) => titleOf(() => getInboxItem(deps.state.db, id)),
    });
    const lines = own === null ? callLines(req) : own.body;
    // A limit card's title says the limit, so the body opens with what the call does.
    const notedBody =
      lines === null
        ? summary
        : [own?.title ?? toolSentence(req.toolName), lines].filter(Boolean).join('\n\n');
    const subject: PermissionSubject =
      own === null
        ? subjectOf(req, ask)
        : { kind: 'own', title: own.title, happened: own.happened };
    // The body says the whole call, unless the judge of the call wrote a body of its own.
    const saysCall = lines !== null && ask?.body === undefined;
    const detail: Record<string, Json> = {
      toolName: req.toolName,
      summary,
      ...(saysCall ? { [CARD_CALL_DETAIL]: own?.drawn ?? CardCallBody.Text } : {}),
      ...(saysCall && noted !== undefined
        ? { [CARD_CALL_NAME_DETAIL]: permissionTitle(subject) }
        : {}),
      // What Always in this project quotes, as the hook judge names the call when it matches it.
      ...(judged && !onceOnly ? { [GRANT_CALL_DETAIL]: grantCall } : {}),
      ...(grant === null ? {} : { [MCP_TOOL_GRANT_DETAIL]: grant }),
      ...editDetail(req, ask),
      // A command outside the sandbox stays a one-way door; every other tool card is a guardrail.
      ...(chatOnce ? { [UNSANDBOXED_DETAIL]: true } : GUARDRAILS_DECISION_DETAIL),
      ...(ask?.why === undefined || ask.why === '' ? {} : { [CARD_WHY_DETAIL]: ask.why }),
      ...(ask?.consequence === undefined ? {} : { [CARD_CONSEQUENCE_DETAIL]: ask.consequence }),
      ...(req.escalated ? { [ESCALATED_KEY]: true } : {}),
      ...(ask?.secret === true ? { [SECRET_READ_KEY]: true } : {}),
      ...(noted?.limit == null ? {} : { [LIMIT_DETAIL]: noted.limit }),
      ...(noteNeeded ? { [NOTE_NEEDED_DETAIL]: true } : {}),
      ...(ask?.plain === true && !judged && !onceOnly && !chatOnce && grant === null
        ? { [PLAIN_CALL_DETAIL]: true }
        : {}),
    };
    const brief = permissionBrief({
      subject,
      judged,
      whenLeft: cardGoesWith(req) ? WhenLeft.ClosesWithCall : WhenLeft.Parks,
    });
    const { item, answer } = deps.inbox.ask({
      projectId: ctx.projectId,
      ...owner,
      sessionId: ctx.sessionId,
      kind: 'permission',
      ...(readFold === null ? {} : { foldKey: readFold }),
      title: noted === undefined ? permissionTitle(subject) : limitCardTitle(noted),
      body: noted === undefined ? (ask?.body ?? lines ?? summary) : notedBody,
      options: offered,
      recommendation: null,
      category: QuestionCategory.Access,
      urgency: Urgency.Normal,
      detail: withBrief(detail, brief, offered),
      signal: ctx.signal,
      // An edit's result depends on the file it lands on. Folded with another lane's, both lanes would read the
      // file on the one answer, before either writes, and the second write would match neither record.
      // A Write's content doesn't depend on the file, so Writes still fold.
      foldPerLane: isEditTool(req.toolName) && req.toolName !== 'Write',
      // A conversation's card goes with its call: Claude Code cancels the call when the turn is stopped.
      // So does one that waits in the PreToolUse hook, which Claude Code may cancel.
      ...(cardGoesWith(req) ? { signal: AbortSignal.any([ctx.signal, req.signal]) } : {}),
      // The escalation is only in the detail, so without this an escalated and an ordinary ask would share a card.
      escalated: req.escalated,
    });
    const result = await waitOrWithdraw(item, answer, cardGoesWith(req));
    // inbox.answer has already written any rule this choice implies, in the answer's transaction.
    if (ALLOWING.includes(result.choice)) {
      if (chatOnce) {
        // The turn may have ended or the checkout moved while the card waited: the yes is read again.
        const refusal = outsideRefusal('enter');
        if (refusal !== null) return { behavior: 'deny', message: refusal, by: DeniedBy.TenDb };
        // A command allowed now may change anything, so what was remembered before it asks again.
        const outside = ctx.sandbox?.unsandboxed;
        outside?.bump();
        if (
          outside !== undefined &&
          result.choice === PermissionChoice.AllowChat &&
          outside.remembers() &&
          !outside.background()
        ) {
          // The count first: a change while the checkout is read moves it, so the yes is never newer than both.
          const changes = outside.changes(req.toolUseId);
          const checkout = await outside.checkoutState();
          const key = chatCallKey(req.toolName, summary, req.cwd);
          if (checkout === null) chatAllowed.delete(key);
          else chatAllowed.set(key, { changes, checkout });
        }
      }
      recordAllowedWrite(item.id, req, ask);
      return { behavior: 'allow' };
    }
    return {
      behavior: 'deny',
      message: denied(req.toolName, summary, result),
      // The card was answered with Deny: the one refusal that is the builder's or an agent's for them.
      by: DeniedBy.Builder,
    };
  }

  const hostsAsked = new Set<string>();
  const hostsAllowedOnce = new Set<string>();
  const hostsDenied = new Map<string, HostRefusal>();
  /** The answer a chat's connections to a host wait on now. */
  const hostsWaiting = new Map<string, Promise<RecordedAnswer | null>>();

  /** A host the lane's command reached for: allowed by a rule or a one-time allowance, else refused and asked about once. */
  async function judgeHost(req: ToolRequest): Promise<ToolDecision> {
    const parsed = NetworkInput.safeParse(req.input);
    if (!parsed.success) {
      return {
        behavior: 'deny',
        message: 'The network request named no host, so 10db refused it.',
        by: DeniedBy.TenDb,
      };
    }
    const host = parsed.data.host.toLowerCase();
    const rules = listPermissionRules(deps.state.db, ctx.projectId, ctx.workstreamId);
    // A sandboxed call: a host names no path, and an unscoped network rule covers no host.
    if (
      matchPermissionRule({ toolName: NETWORK_TOOL, input: { host } }, rules, { realPaths: [] })
    ) {
      return { behavior: 'allow' };
    }
    if (hostsAllowedOnce.delete(host)) {
      // The allowance was for this one request: the next is asked about again.
      hostsAsked.delete(host);
      return { behavior: 'allow' };
    }
    if (allowOnce?.toolName === NETWORK_TOOL && allowOnce.summary === host) {
      allowOnce = null;
      return { behavior: 'allow' };
    }
    if (ctx.sandbox?.hostsWait === true) return holdConnection(host, req);
    if (!hostsAsked.has(host)) {
      hostsAsked.add(host);
      const { item, answer } = await raiseHostCard(host, {
        subject: { kind: 'host', host },
        whenLeft: ctx.workstreamId === null ? WhenLeft.ClosesWithSession : WhenLeft.HoldsNothing,
        says: HOST_CARD_BODY,
        signal: ctx.signal,
      });
      // A conversation's host card goes when the conversation stops waiting: no lane resumes on it.
      if (ctx.workstreamId === null) {
        const withdraw = (): void => {
          deps.inbox.withdraw(item.id);
        };
        if (ctx.signal.aborted) withdraw();
        else ctx.signal.addEventListener('abort', withdraw, { once: true });
      }
      // The lane keeps working while the card is open, so nothing waits on it and the workstream
      // never enters WAITING_HUMAN. A parked or cancelled card adds nothing.
      void answer.then(
        (result) => {
          if (result.choice === PermissionChoice.AllowOnce) hostsAllowedOnce.add(host);
          if (result.choice !== PermissionChoice.Deny) return;
          const by = getInboxItem(deps.state.db, item.id).answer?.answerer;
          hostsDenied.set(host, { by: by ?? Answerer.Builder });
        },
        () => undefined,
      );
    }
    const refusal = hostsDenied.get(host);
    if (refusal !== undefined) return refusedHost(host, refusal);
    return {
      behavior: 'deny',
      message: `10db asked the builder about ${host}. Retry after the card is answered, or work without it.`,
      by: DeniedBy.TenDb,
    };
  }

  /** The card for one host the project doesn't list; `says` is what its answers do, in 10db's words. */
  async function raiseHostCard(
    host: string,
    card: {
      readonly subject: PermissionSubject;
      readonly whenLeft: WhenLeft;
      readonly says: string;
      readonly command?: string;
      readonly signal: AbortSignal;
    },
  ): Promise<{ readonly item: InboxItemDto; readonly answer: Promise<RecordedAnswer> }> {
    // A project added before 10db kept a reading of its package files gets one, from the default branch.
    await takeFoundHostsReading(deps, ctx.projectId);
    // A project file that needs the host is a reason to allow it, not a grant.
    const file = foundHostFile(deps.state.db, ctx.projectId, host);
    const options = permissionOptions().filter((o) => o.label !== PermissionChoice.AllowWorkstream);
    const brief = permissionBrief({
      subject: card.subject,
      judged: false,
      whenLeft: card.whenLeft,
    });
    return deps.inbox.ask({
      projectId: ctx.projectId,
      ...owner,
      sessionId: ctx.sessionId,
      kind: 'permission',
      title: permissionTitle(card.subject),
      // The host is what is allowed, so it leads the body, which the card draws whole above the answers.
      body: [
        host,
        file === null ? card.says : `${foundHostReason(file, host)}\n${card.says}`,
        ...(card.command === undefined ? [] : [commandParagraph(card.command)]),
      ].join('\n\n'),
      options,
      recommendation: file === null ? null : PermissionChoice.AllowProject,
      category: QuestionCategory.Access,
      urgency: Urgency.Normal,
      detail: withBrief(
        { toolName: NETWORK_TOOL, summary: host, ...GUARDRAILS_DECISION_DETAIL },
        brief,
        options,
      ),
      signal: card.signal,
    });
  }

  /** What a call is told about a host answered with Deny. */
  function refusedHost(host: string, { by, note }: HostRefusal): ToolDecision {
    // A delegated agent or a rule can answer Deny too, and is never passed off as the builder.
    const who = {
      [Answerer.Builder]: 'The builder',
      [Answerer.Agent]: 'An agent',
      [Answerer.Stakeholder]: 'A stakeholder',
      [Answerer.Rule]: 'A rule',
    }[by];
    const said = `${who} said no to ${host}. Work without it.`;
    return {
      behavior: 'deny',
      message: note === undefined || note === '' ? said : `${said}\n${refusalNote(note)}`,
      by: by === Answerer.Builder ? DeniedBy.Builder : DeniedBy.TenDb,
    };
  }

  /**
   * Asks a chat's builder about one host and waits. Null when the call or the session stopped waiting first,
   * which withdraws the card. A no holds for the session's later connections, until a yes on that host.
   */
  async function askHost(
    host: string,
    req: ToolRequest,
    command?: string,
  ): Promise<RecordedAnswer | null> {
    const signal = AbortSignal.any([ctx.signal, req.signal]);
    const held = command === undefined ? 'connection' : 'command';
    const { item, answer } = await raiseHostCard(host, {
      subject: { kind: 'host', host, held },
      whenLeft: held === 'command' ? WhenLeft.ClosesWithCall : WhenLeft.ClosesWithConnection,
      says: HELD_HOST_CARD_BODY[held],
      ...(command === undefined ? {} : { command }),
      signal,
    });
    let result: RecordedAnswer;
    try {
      result = await waitOrWithdraw(item, answer, true);
    } catch (error) {
      if (error instanceof ParkedError) return null;
      throw error;
    }
    if (ALLOWING.includes(result.choice)) hostsDenied.delete(host);
    else
      hostsDenied.set(host, {
        by: result.answerer ?? Answerer.Builder,
        ...(result.note === undefined ? {} : { note: result.note }),
      });
    return result;
  }

  /** A chat's running command waits to connect: its connections to one host at once share one card. */
  async function holdConnection(host: string, req: ToolRequest): Promise<ToolDecision> {
    const refusal = hostsDenied.get(host);
    if (refusal !== undefined) return refusedHost(host, refusal);
    let waiting = hostsWaiting.get(host);
    if (waiting === undefined) {
      waiting = askHost(host, req).finally(() => hostsWaiting.delete(host));
      hostsWaiting.set(host, waiting);
    }
    const result = await waiting;
    if (result === null) {
      // The card went with the connection that raised it; one still waiting asks on its own.
      return ctx.signal.aborted || req.signal.aborted
        ? unansweredHost(host)
        : holdConnection(host, req);
    }
    const no = hostsDenied.get(host);
    return no === undefined ? { behavior: 'allow' } : refusedHost(host, no);
  }

  /**
   * A chat's command that names its own hosts (`allowed_domains`): one card at a time for each the project
   * doesn't list, always asked, since an earlier answer was about another command. `allowed` holds the hosts
   * allowed this once, or null when there was nothing to ask.
   */
  async function askNamedHosts(
    req: ToolRequest,
    command: string,
  ): Promise<{ readonly refused: ToolDecision } | { readonly allowed: string[] | null }> {
    const listed = (host: string): boolean =>
      isHostAllowed(listPermissionRules(deps.state.db, ctx.projectId, null), host);
    const hosts = new Set<string>();
    for (const entry of hostListOf(req.input)) {
      const host = listedHostName(entry) ?? '';
      if (listed(host)) continue;
      try {
        hosts.add(checkNetworkHost(host));
      } catch (error) {
        if (!(error instanceof InvalidError)) throw error;
        return {
          refused: {
            behavior: 'deny',
            message: `10db can't open a host this command names. ${error.message}`,
            by: DeniedBy.TenDb,
          },
        };
      }
    }
    if (hosts.size === 0) return { allowed: null };
    const allowed: string[] = [];
    for (const host of hosts) {
      // An answer on an earlier card may have covered it since.
      if (listed(host)) continue;
      const result = await askHost(host, req, command);
      if (result === null) return { refused: unansweredHost(host) };
      const no = hostsDenied.get(host);
      if (no !== undefined) return { refused: refusedHost(host, no) };
      if (result.choice === PermissionChoice.AllowOnce) allowed.push(host);
    }
    return { allowed };
  }

  /**
   * A yes on every host lets the command go on as it came, so its list applies: the card showed the command
   * too. What a judge handed to a person, and a loop that never ends, still get their own card. Null when the
   * command names no host to ask about.
   */
  async function judgeNamedHosts(
    req: ToolRequest,
    sandbox: NonNullable<BrokerContext['sandbox']>,
    noted: LimitAt | undefined,
  ): Promise<ToolDecision | null> {
    const command = stringField(req.input, 'command');
    if (command === null || runsOutsideSandbox(req.input)) return null;
    const named = await askNamedHosts(req, command);
    if ('refused' in named) return named.refused;
    if (named.allowed === null) return null;
    const verdict = judgeBash(req, sandbox);
    const ask = isDecision(verdict) ? null : verdict;
    const decision: ToolDecision =
      req.escalated || noted !== undefined || ask?.onceOnly === true
        ? await askPermission(req, ask, noted)
        : { behavior: 'allow' };
    // A session that ignores the list asks when the command connects: the yes just given answers that.
    if (decision.behavior === 'allow') for (const host of named.allowed) hostsAllowedOnce.add(host);
    return decision;
  }

  /**
   * A sandboxed Bash command runs without a card unless it is a hazard or something unread could
   * make it one: a program 10db cannot name, a script it cannot read, or an argument that could
   * select a hazard form. An unread argument to a program with no hazard form does not matter.
   */
  function judgeBash(
    req: ToolRequest,
    sandbox: NonNullable<BrokerContext['sandbox']>,
  ): ToolDecision | Ask {
    const command = req.input['command'];
    if (typeof command !== 'string') return { summary: summarize(req) };
    if (runsOutsideSandbox(req.input)) {
      if (sandbox.unsandboxed === undefined)
        return { behavior: 'deny', message: OUTSIDE_NOT_AVAILABLE, by: DeniedBy.TenDb };
      // What the agent says the command is for stays one line, led by the agent's name, with its hidden
      // characters shown: a paragraph of its own, or a bidi or format character, could pass for 10db's words.
      const said = (stringField(req.input, 'description') ?? '').replace(/\s+/g, ' ').trim();
      const why = visibleLine(said.length > SAID_MAX ? `${cutWhole(said, SAID_MAX)}…` : said);
      const reason = closedReason(why);
      const consequence = OUTSIDE_CARD_WARNING[sandbox.unsandboxed.agent];
      return {
        summary: command,
        why: reason,
        consequence,
        // The command is the card's detail.summary, shown on its own in a code block; the body is only what
        // the agent says and 10db's warning, so nothing in the command can pass for either.
        body: [
          reason === '' ? '' : `${AGENT_NAME[sandbox.unsandboxed.agent]}: ${reason}`,
          consequence,
        ]
          .filter((part) => part !== '')
          .join('\n'),
        chatOnce: sandbox.unsandboxed.agent,
      };
    }
    let hit: ReturnType<typeof hazardHit>;
    let unread: ReturnType<typeof firstUnread>;
    let unreadable: string | null;
    try {
      hit = hazardHit(command, sandbox.hazards);
      unread = firstUnread(command, sandbox.hazards);
      unreadable = unreadableHazard(command, sandbox.hazards);
    } catch (cause) {
      if (isTooDeep(cause)) return { summary: command };
      throw cause;
    }
    // A background call never blocks the lane, so its loop holds a core while the lane goes on.
    if (
      startsEndlessBackgroundLoop(command, {
        background: req.toolName === 'Monitor' || runsInBackground(req.input),
      })
    ) {
      return {
        summary: command,
        body: [LOOP_CARD_BODY, commandParagraph(command)].join('\n\n'),
        onceOnly: true,
        kind: SkipKind.EndlessLoop,
      };
    }
    const plain = hit === null;
    if (sandbox.commandsAsk === true) return { summary: command, plain };
    if (hit === null && !req.escalated && unread === null && unreadable === null)
      return { behavior: 'allow' };
    const kind = hit !== null ? SkipKind.HazardCard : SkipKind.UnreadHazard;
    return hit?.name === DEPS_HAZARD && hit.words[0] === 'pnpm'
      ? { summary: command, body: [PNPM_CARD_BODY, commandParagraph(command)].join('\n\n'), kind }
      : { summary: command, kind, plain };
  }

  /**
   * A sandboxed Monitor call gets the checks a Bash command gets and no more: its command runs inside
   * the sandbox, so it is judged as a Bash command, and any input key beyond command, description
   * and timeout_ms is asked about (`ws` opens a socket from Claude Code's own process, outside the
   * sandbox's network proxy).
   */
  function judgeMonitor(
    req: ToolRequest,
    sandbox: NonNullable<BrokerContext['sandbox']>,
  ): ToolDecision | Ask | null {
    const command = req.input['command'];
    if (typeof command !== 'string') return null;
    if (!Object.keys(req.input).every((key) => MONITOR_INPUT_KEYS.has(key))) {
      return { summary: command, kind: SkipKind.MonitorSocket };
    }
    return judgeBash(req, sandbox);
  }

  /** A read tool: protected paths are refused, the checkout and the read list are open, the rest is asked about by real path. */
  function judgeRead(
    req: ToolRequest,
    sandbox: NonNullable<BrokerContext['sandbox']>,
  ): ToolDecision | Ask {
    const inputs = readPathsOf(req.toolName, req.input);
    if (inputs.length === 0) return UNJUDGED_PATH;
    const asking: string[] = [];
    try {
      for (const path of inputs) {
        const { access, realPath } = readAccess(
          path,
          sandbox.fileAccess,
          req.toolName !== 'Read',
          req.cwd,
        );
        if (access === 'protected' || access === 'contains-protected') {
          return {
            behavior: 'deny',
            message: `${path} is a protected path; 10db never lets a lane read it.`,
            by: DeniedBy.TenDb,
          };
        }
        if (access === 'outside-copy') {
          // Never right, so never a card: the lane's paths come from its own copy.
          return {
            behavior: 'deny',
            message: outsideCopyRefusal(path, sandbox.fileAccess),
            by: DeniedBy.TenDb,
          };
        }
        if (access === 'ask') asking.push(realPath);
      }
    } catch {
      return {
        behavior: 'deny',
        message: `${req.toolName} could not be judged; 10db refuses it.`,
        by: DeniedBy.TenDb,
      };
    }
    const [first] = asking;
    if (first === undefined && !req.escalated) return { behavior: 'allow' };
    const body = asking.length > 1 ? asking.join('\n') : undefined;
    const secret = asking.some((path) => reachesSecretOnCard(path, sandbox.fileAccess));
    return {
      // A real path: an answer stores it as the Read rule, and the body lists every path.
      summary: first ?? summarize(req),
      ...(body === undefined ? {} : { body }),
      realPaths: asking,
      kind: secret ? SkipKind.SecretRead : SkipKind.ReadOutside,
      ...(secret ? { secret } : {}),
    };
  }

  function judgeEdit(
    req: ToolRequest,
    sandbox: NonNullable<BrokerContext['sandbox']>,
  ): ToolDecision | Ask {
    const path = editPathOf(req.toolName, req.input);
    if (path === null) return UNJUDGED_PATH;
    try {
      const { realPath, access } = writeAccess(path, sandbox.fileAccess);
      const parts = realPath.split('/');
      const editor = parts.includes('.vscode') || parts.includes('.idea');
      // Unattended, the checkout's own agent config is written without a card: none of
      // it runs before the builder approves it.
      if (
        ctx.unattended !== undefined &&
        !editor &&
        access === 'claude-protected' &&
        isEqualOrUnder(realPath, sandbox.fileAccess.checkout)
      )
        return { behavior: 'allow' };
      return {
        summary: realPath,
        realPaths: [realPath],
        ...(editor ? { kind: SkipKind.EditorConfigWrite } : {}),
        plain: !editor && access === 'ok' && isEqualOrUnder(realPath, sandbox.fileAccess.checkout),
      };
    } catch {
      return UNJUDGED_PATH;
    }
  }

  function isDecision(verdict: ToolDecision | Ask): verdict is ToolDecision {
    return 'behavior' in verdict;
  }

  /**
   * A pass's commit, push or merge: one card, allowed once or denied. The call then runs as the
   * builder would run it (`runPassGit`, which checks the remote and the current branch first), and
   * the agent's Bash call prints what it printed and ends as it ended.
   */
  async function runPassGit(
    req: ToolRequest,
    command: string,
    call: Extract<PassGitCall, { kind: 'run' }>,
    passGit: NonNullable<BrokerContext['passGit']>,
  ): Promise<ToolDecision> {
    // The words 10db runs: a comment or spacing on the line as written runs nothing.
    const line = builderCommandLine(call.argv);
    if (ctx.unattended !== undefined)
      return skipUnattended(req, { summary: line, kind: SkipKind.PassGit }, ctx.unattended);
    const called = call.argv.slice(0, call.argv[0] === 'gh' ? 3 : 2).join(' ');
    const brief = permissionBrief({
      subject: { kind: 'git', call: called },
      judged: req.escalated,
      whenLeft: ctx.workstreamId === null ? WhenLeft.ClosesWithCall : WhenLeft.Parks,
    });
    const { item, answer } = deps.inbox.ask({
      projectId: ctx.projectId,
      ...owner,
      sessionId: ctx.sessionId,
      kind: 'permission',
      title: permissionTitle({ kind: 'git', call: called }),
      body: `${line}\n\n${passGitCardBody(call)}`,
      options: ONCE_OPTIONS,
      recommendation: null,
      category: QuestionCategory.Access,
      urgency: Urgency.Normal,
      detail: withBrief({ toolName: req.toolName, summary: line }, brief, ONCE_OPTIONS),
      signal: ctx.signal,
      escalated: req.escalated,
    });
    const result = await waitOrWithdraw(item, answer);
    if (!ALLOWING.includes(result.choice)) {
      return {
        behavior: 'deny',
        message: denialMessage(req.toolName, command, result),
        by: DeniedBy.Builder,
      };
    }
    const ran = await passGit.run(call);
    if ('refused' in ran) return { behavior: 'deny', message: ran.refused, by: DeniedBy.TenDb };
    return {
      behavior: 'allow',
      updatedInput: {
        ...req.input,
        command: `printf '%s' ${singleQuoted(ran.output)}; exit ${String(ran.exitCode)}`,
      },
      ranForBuilder: {
        command: builderCommandLine(call.argv),
        exitCode: ran.exitCode,
        output: ran.output,
      },
    };
  }

  async function decide(req: ToolRequest): Promise<ToolDecision> {
    if (req.toolName === 'AskUserQuestion') return askQuestions(req);
    // 10db's judge stopped this call at a limit: 10db's own gates still refuse what they refuse, and the builder
    // answers the rest, whatever the lane's rules allow.
    const noted = req.toolUseId === null ? undefined : ctx.limits?.take(req.toolUseId);
    if (req.toolName === 'Bash' && ctx.passGit !== undefined) {
      const command = stringField(req.input, 'command');
      const { baseBranch, tempDir } = ctx.passGit;
      const call = command === null ? null : passGitCall(command, baseBranch, tempDir);
      if (call?.kind === 'run') return runPassGit(req, command ?? '', call, ctx.passGit);
      if (call?.kind === 'refuse')
        return { behavior: 'deny', message: call.reason, by: DeniedBy.TenDb };
    }
    const { sandbox } = ctx;
    if (sandbox === undefined) return askPermission(req, null, noted);
    if (req.toolName === NETWORK_TOOL) return judgeHost(req);
    if (req.toolName === 'Bash' && sandbox.hostsWait === true) {
      const decision = await judgeNamedHosts(req, sandbox, noted);
      if (decision !== null) return decision;
    }
    let verdict: ToolDecision | Ask | null = null;
    if (req.toolName === 'Bash') verdict = judgeBash(req, sandbox);
    else if (req.toolName === 'Monitor') verdict = judgeMonitor(req, sandbox);
    else if (isReadTool(req.toolName)) verdict = judgeRead(req, sandbox);
    else if (isEditTool(req.toolName)) verdict = judgeEdit(req, sandbox);
    if (verdict === null) return askPermission(req, null, noted);
    if (isDecision(verdict)) {
      if (verdict.behavior === 'deny' || noted === undefined) return verdict;
      return askPermission(req, null, noted);
    }
    const decision = await askPermission(req, verdict, noted);
    return req.toolName === 'Read' ? servedSecretRead(req, decision, verdict, sandbox) : decision;
  }

  /**
   * An allowed Read of the checkout's secret, pointed at a copy in the session's reads folder:
   * Claude Code's deny rule on the secret stays. Any read tool's ask that reaches the secret gets the
   * secret's own card, but inside the checkout Claude Code's Grep and Glob are kept off it only by that rule.
   */
  function servedSecretRead(
    req: ToolRequest,
    decision: ToolDecision,
    ask: Ask,
    sandbox: NonNullable<BrokerContext['sandbox']>,
  ): ToolDecision {
    const [real] = ask.realPaths ?? [];
    if (
      decision.behavior !== 'allow' ||
      real === undefined ||
      !isSecretOnCard(real, sandbox.fileAccess)
    )
      return decision;
    const refuse = (why: string): ToolDecision => ({
      behavior: 'deny',
      message: `${real} was allowed, but ${why}, so 10db did not read it.`,
      by: DeniedBy.TenDb,
    });
    if (sandbox.secretReadsDir === undefined) return refuse('this session has no place to read it');
    const text = readCheckoutText(sandbox.fileAccess.checkout, real);
    if (text.kind !== 'text') return refuse('it is not one plain file inside the checkout');
    try {
      return {
        behavior: 'allow',
        updatedInput: {
          ...req.input,
          file_path: writeSecretRead(sandbox.secretReadsDir, text.text),
        },
      };
    } catch {
      return refuse('its copy could not be written');
    }
  }

  return async (req) => {
    try {
      return await decide(req);
    } catch (error) {
      if (error instanceof ParkedError) {
        return {
          behavior: 'deny',
          message: 'Parked until the builder answers.',
          interrupt: true,
          by: DeniedBy.TenDb,
        };
      }
      throw error;
    }
  };
}
