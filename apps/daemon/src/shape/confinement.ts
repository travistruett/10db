import { isIP } from 'node:net';
import { realpathSync } from 'node:fs';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { JudgeKind, ShapeToolName } from '@10db/contracts';
import { z } from 'zod';
import {
  isOverLongPath,
  judgePreToolUse,
  laneReadOnlyWords,
  OVER_LONG_PATH_REFUSAL,
  readsEndlessFile,
  runsInBackground,
  splitCommand,
  stringField,
  type FileAccessJudge,
  type GuardVerdict,
  type ProtectedPath,
} from '../guard';
import {
  expandHome,
  isEqualOrUnder,
  namesOwnToolResult,
  readAccess,
  readPathsOf,
  type FileAccessContext,
  type OpenReads,
} from '../sandbox';
import type { ShapeVerdict } from '../sessions';

// Shape spec §5.2. A Shape session's file tools read the project's checkout and its conversation's
// dropped files, and nothing else; this judge refuses the rest with no card. In its read-only lane
// sandbox it also runs commands: a read-only one without asking, any other through the lanes'
// permission broker (`ask`); a call to an MCP server's tool goes to the session's judge, and asks only
// without one. The sandbox, not this judge, keeps every command from writing the checkout.
//
// An attended chat on the open read base (`access.openReads`) reads the Mac as its commands do: any file
// but a secret (by name, or a link to or from one), a credential store or a protected path. Names list
// freely (Glob, LS), a closed region (`~/Library`, `/Volumes`) is refused with a pointer to `request_read`,
// and Grep searches only the project and the conversation's folders, since it can't skip every secret file.

/** What each of Plan's agents' names starts with; the stored reviewer is the rest. */
const AGENT_PREFIX = 'tendb-';

/** The reviewers a Shape session may launch with `Agent` (§7). */
export const PLAN_REVIEWERS = [
  'tendb-scope',
  'tendb-engineering',
  'tendb-rehearsal',
  'tendb-design',
] as const;

/**
 * The agent that reads the code for the session (§5.2): file tools and, in the sandbox, the same
 * commands. It touches neither the web nor an MCP server and launches nothing.
 */
export const PLAN_CODE_RESEARCHER = 'tendb-code-researcher';

/** The models a session may name for an agent it launches: the Agent tool's own aliases. */
export const SHAPE_AGENT_MODELS = ['opus', 'fable', 'sonnet', 'haiku'] as const;

/**
 * The agent that reaches the web (§5.2). It is not a reviewer: it reports no finding and has no file
 * tool, so the agent holding the project's code is never the one that can send a request.
 */
export const PLAN_RESEARCHER = 'tendb-researcher';

/** Most characters of the question the session hands the researcher, of a search and of a URL. */
export const RESEARCH_QUESTION_LIMIT = 1_500;
export const RESEARCH_QUERY_LIMIT = 300;
export const RESEARCH_URL_LIMIT = 2_000;

/** Where a Shape session may read. */
export interface ShapeAccess {
  /** What a shell command that writes git or GitHub is refused with, when the session has tools for that. */
  readonly gitWriteRefusal?: string;
  readonly checkout: string;
  readonly home: string;
  /** Paths no session reads: 10db's data directory, account configs, sign-ins. */
  readonly protectedReads: readonly string[];
  /** The checkout's secret files by exact real path. */
  readonly secretFiles?: readonly string[];
  /**
   * An attended chat's open read set: its file tools read the Mac but for secrets, credential stores and
   * closed regions (`readAccess`). Absent, they read the checkout and the conversation's files only.
   */
  readonly openReads?: OpenReads;
  /** Secret patterns (`FileAccessContext.secretPatterns`) closed alongside `openReads`. */
  readonly secretPatterns?: readonly string[];
  /** The conversation's dropped files (§5.4). */
  readonly filesDir: string;
  /** A plan's folder, readable as `filesDir` is; absent for a session with no plan. */
  readonly planFilesDir?: string;
  /**
   * The session, for the files Claude Code keeps for it and points the agent at: a result too large to show,
   * saved under the session's own id in the config folder, and a background command's output, under the
   * session's own temp dir (`tempDir`, which a session with no sandbox lacks). Absent, both stay closed. The
   * id is read at each call, since a session has none until it starts.
   */
  readonly ownSession?: {
    readonly configDir: string;
    readonly providerSessionId: string | null;
    readonly tempDir?: string;
  };
  /**
   * Every root 10db keeps sandboxes' temp dirs and files in: no Shape session reads there, even
   * inside a checkout that holds one.
   */
  readonly sandboxRoots: readonly string[];
  /**
   * Present when the session runs in its read-only lane sandbox: its commands are judged by the
   * guard, as a lane's are. Absent, it runs no command and calls no MCP server but 10db's.
   */
  readonly commands?: {
    readonly protectedPaths: readonly ProtectedPath[];
    readonly fileAccess: FileAccessJudge;
  };
  /** The folders the session's setup opened read-only, as its sandbox kept them; none without one. */
  readonly setupReads?: readonly string[];
  /** The Agent tool aliases the project's account takes, which an agent may be launched on; empty when it takes none; every alias when absent. */
  readonly agentModels?: readonly string[];
  /** Who judges the session's calls (`capabilities.judge`); today's rules where absent. */
  readonly judge?: JudgeKind;
  /**
   * A chat in the checkout, only reading included, may run one command outside its sandbox after the builder's yes: a
   * flagged command is asked about, after the guard that judges every command. Absent, it is refused.
   */
  readonly unsandboxed?: 'ask';
  /**
   * Whether the project lists this host now. Present for a sandboxed chat, whose command waits on a card
   * for a host it names and the project doesn't list. Absent, a command that names its own is refused.
   */
  readonly hostListed?: (host: string) => boolean;
}

/** One tool call as the PreToolUse hook sees it; the SDK sets `agentId` only inside a subagent. */
export interface ShapeCall {
  readonly toolName: string;
  readonly toolInput: unknown;
  readonly agentId?: string | undefined;
  readonly agentType?: string | undefined;
  /** Where the call runs, from the hook; absent means the checkout. */
  readonly cwd?: string | undefined;
}

const READ_TOOLS: ReadonlySet<string> = new Set(['Read', 'Grep', 'Glob']);
const WEB_TOOLS: ReadonlySet<string> = new Set(['WebSearch', 'WebFetch']);
const MCP_PREFIX = 'mcp__10db__';
const COMMAND_TOOLS: ReadonlySet<string> = new Set(['Bash']);
const SHAPE_TOOLS: ReadonlySet<string> = new Set(Object.values(ShapeToolName));
/** The tool only a reviewer calls; every other Shape tool is the main session's. */
const REVIEWER_TOOL: string = ShapeToolName.ReportFinding;

const deny = (reason: string): GuardVerdict => ({ decision: 'deny', reason });
/** A place no file is: a Shape session has no Claude Code config or temp dir of its own to read. */
const NOWHERE = '/var/empty/10db-shape';
const ask = (reason: string): GuardVerdict => ({ decision: 'ask', reason });
const ALLOW: GuardVerdict = { decision: 'allow' };

/**
 * An agent of the builder's rather than Plan's: a plugin's (`<plugin>:<agent>`) or one of Claude Code's own,
 * `general-purpose` when the call names none. It is confined as the code researcher is.
 */
const isBuilderAgent = (type: string | null | undefined): boolean =>
  type === null || type === undefined || !type.startsWith(AGENT_PREFIX);

/** The agents that may run a command: the session itself, its code researchers and the builder's agents. */
const runsCommands = (call: ShapeCall): boolean =>
  call.agentId === undefined ||
  call.agentType === PLAN_CODE_RESEARCHER ||
  isBuilderAgent(call.agentType);

const BACKGROUND_REFUSAL =
  'A planning session runs its commands in the foreground only, so each ends before the turn does. Run it without run_in_background.';
const UNSANDBOXED_REFUSAL =
  'A planning session runs commands only inside its read-only sandbox. Run it without dangerouslyDisableSandbox.';
const UNSANDBOXED_BACKGROUND_REFUSAL =
  'A command outside the sandbox runs in the foreground only, so it ends before the turn does. Run it without run_in_background, nohup or &.';
const UNSANDBOXED_ASK =
  'This command runs outside the sandbox, so the builder decides whether it runs.';
const NOT_READ_ONLY =
  'This command is not one 10db reads as read-only, so the builder decides whether it runs. It runs in a sandbox that cannot change the checkout.';

/** Programs whose job is to outlive the command that starts them. */
const DETACHERS: ReadonlySet<string> = new Set(['nohup', 'setsid', 'disown']);

/**
 * Whether a command puts a job in the background, nested scripts included: a planning session's
 * process is not watched as a lane's is, so nothing it starts may outlive the command.
 */
export function startsBackgroundJob(command: string): boolean {
  return splitCommand(command).some(
    (segment) => segment.separator === '&' || DETACHERS.has(segment.words[0] ?? ''),
  );
}

/** A command's input, as far as its flags go; anything else in it is the guard's to read. */
const CommandFlags = z.looseObject({});

/** A flag set in a command's input: any value but an absent, null or false one counts. */
function flagged(input: unknown, key: 'run_in_background' | 'dangerouslyDisableSandbox'): boolean {
  const parsed = CommandFlags.safeParse(input);
  if (!parsed.success) return false;
  return key === 'run_in_background'
    ? runsInBackground(parsed.data)
    : runsInBackground({ run_in_background: parsed.data[key] });
}

/** A command's input without its flag for running outside the sandbox. */
function withoutFlag(input: unknown): unknown {
  const parsed = CommandFlags.safeParse(input);
  if (!parsed.success) return input;
  return Object.fromEntries(
    Object.entries(parsed.data).filter(([key]) => key !== 'dangerouslyDisableSandbox'),
  );
}

/**
 * A command, by the guard a lane's commands meet: what it refuses stays refused, a read-only command
 * runs without asking, and anything else is the builder's call through the broker.
 */
function judgeCommand(call: ShapeCall, access: ShapeAccess): GuardVerdict {
  const { commands } = access;
  if (commands === undefined)
    return deny(
      `${call.toolName} is not available: this planning session has no sandbox to run a command in.`,
    );
  if (!runsCommands(call))
    return deny(
      `${call.toolName} is not available to the ${call.agentType ?? 'this'} agent: only the session, its code researchers and the builder's agents run commands.`,
    );
  const outside = flagged(call.toolInput, 'dangerouslyDisableSandbox');
  if (outside && access.unsandboxed !== 'ask') return deny(UNSANDBOXED_REFUSAL);
  // Only a native judge's session runs a command in the background, under the lanes' process tracking: it
  // stops with the session. On 10db's judge, as on the rules, every command runs in the foreground.
  const native = access.judge === JudgeKind.Native;
  // A judge that runs (auto mode or 10db's) takes the calls the rules would card.
  const judged = native || access.judge === JudgeKind.Tendb;
  const background = outside || !native;
  const backgroundRefusal = outside ? UNSANDBOXED_BACKGROUND_REFUSAL : BACKGROUND_REFUSAL;
  if (background && flagged(call.toolInput, 'run_in_background')) return deny(backgroundRefusal);
  const command = stringField(call.toolInput, 'command');
  if (background && command !== null && startsBackgroundJob(command))
    return deny(backgroundRefusal);
  const tempDir = access.ownSession?.tempDir;
  const verdict = judgePreToolUse({
    judge: JudgeKind.Rules,
    coveredByAllowRule: false,
    toolName: call.toolName,
    toolInput: outside ? withoutFlag(call.toolInput) : call.toolInput,
    repoPath: access.checkout,
    ...(call.cwd === undefined ? {} : { cwd: call.cwd }),
    // Outside the sandbox nothing keeps git to the temp folder, so every git write stays refused there.
    ...(outside || tempDir === undefined ? {} : { tempDir }),
    // A conversation claims nothing and holds no hazard; every command that is not read-only asks.
    areas: [],
    hazards: [],
    claims: [],
    readOnly: false,
    ...(access.gitWriteRefusal === undefined ? {} : { gitWriteRefusal: access.gitWriteRefusal }),
    protectedPaths: commands.protectedPaths,
    fileAccess: commands.fileAccess,
    // A command outside the sandbox has its own card, which names no host, so it brings no list.
    ...(outside || access.hostListed === undefined ? {} : { hostListed: access.hostListed }),
  });
  // A deny stands; anything else about a command outside the sandbox is the builder's call.
  if (outside) return verdict.decision === 'deny' ? verdict : ask(UNSANDBOXED_ASK);
  // A command that is not read-only is the judge's call: auto mode's classifier where it runs, else a card.
  if (verdict.decision === 'allow' && verdict.settled === undefined && !judged)
    return ask(NOT_READ_ONLY);
  return verdict;
}

/**
 * A tool of an MCP server the session runs (a repo's approved one, the builder's own, a claude.ai connector): the
 * conversation's own. On a judge that runs it is a bare allow, which is no decision: 10db's judge or Claude's auto
 * mode reads the call, as for a lane's. Without one the builder is asked on each call.
 */
function judgeProjectTool(call: ShapeCall, access: ShapeAccess): GuardVerdict {
  if (access.commands === undefined)
    return deny(`${call.toolName} is not available: this planning session has 10db's tools only.`);
  if (call.agentId !== undefined)
    return deny(
      `${call.toolName} is the conversation's to call: an agent it launches reaches no MCP server.`,
    );
  if (access.judge === JudgeKind.Tendb || access.judge === JudgeKind.Native) return ALLOW;
  return ask(`${call.toolName} reaches a project MCP server; 10db judges every call.`);
}

function fileAccessContext(access: ShapeAccess): FileAccessContext {
  const setupReads = openedReads(access);
  return {
    checkout: access.checkout,
    home: access.home,
    protectedReads: access.protectedReads,
    ...(access.secretFiles === undefined ? {} : { secretFiles: access.secretFiles }),
    ...(access.openReads === undefined ? {} : { openReads: access.openReads }),
    ...(access.secretPatterns === undefined ? {} : { secretPatterns: access.secretPatterns }),
    readList: [access.filesDir],
    configDir: access.ownSession?.configDir ?? join(NOWHERE, 'no-claude-config'),
    providerSessionId: access.ownSession?.providerSessionId ?? null,
    sandboxTemp: {
      roots: access.sandboxRoots,
      own: access.ownSession?.tempDir ?? join(NOWHERE, 'no-own-temp-dir'),
    },
    ...(setupReads.length === 0 ? {} : { setupReads }),
  };
}

/**
 * The folders opened for reading past the protected paths: the setup's, and the session's plan folder,
 * which lies under the protected data directory. Only a folder named here is opened; the rest of the
 * data directory stays protected.
 */
function openedReads(access: ShapeAccess): string[] {
  const reads = [...(access.setupReads ?? [])];
  if (access.planFilesDir !== undefined) {
    let real = access.planFilesDir;
    try {
      real = realpathSync(access.planFilesDir);
    } catch {
      // A folder that is not there yet is named by its own spelling.
    }
    reads.push(real);
  }
  return reads;
}

/** What a Grep outside the chat's own folders is refused with on the open base. */
const GREP_OUTSIDE =
  "Grep reads file contents outside the sandbox and can't skip every secret file on this Mac. Search outside this project with rg in a command; the sandbox keeps secret files closed to it.";

/**
 * Whether a Grep of `spelled` stays in the chat's own folders on every reading of it: as written, with its
 * links resolved, and as the kernel opens it (a `..` after a link leads elsewhere).
 */
function isGrepScope(spelled: string, access: ShapeAccess): boolean {
  const roots = [access.checkout, access.filesDir, ...openedReads(access)].flatMap((root) => {
    try {
      return [root, realpathSync(root)];
    } catch {
      return [root];
    }
  });
  const expanded = expandHome(spelled, access.home);
  const lexical = resolve(access.checkout, expanded);
  const raw = isAbsolute(expanded) ? expanded : `${access.checkout}${sep}${expanded}`;
  // The native call resolves a link before the `..` after it, as the kernel does; the JS one reads `..` as text.
  const resolved = (path: string): string => {
    try {
      return realpathSync.native(path);
    } catch {
      return resolve(path);
    }
  };
  const readings = [lexical, resolved(lexical), resolved(raw)];
  return readings.every((reading) => roots.some((root) => isEqualOrUnder(reading, root)));
}

function judgeRead(call: ShapeCall, access: ShapeAccess): GuardVerdict {
  const paths = readPathsOf(call.toolName, call.toolInput);
  if (paths.length === 0) return deny(`${call.toolName} named no path 10db could read.`);
  const open = access.openReads !== undefined;
  const lists = call.toolName === 'Glob' || call.toolName === 'LS';
  let current = call.toolName;
  try {
    const ctx = fileAccessContext(access);
    for (current of paths) {
      if (isOverLongPath(current)) return deny(OVER_LONG_PATH_REFUSAL);
      const { access: where } = readAccess(current, ctx, call.toolName !== 'Read');
      // `allowed` is the read list, which holds only the conversation's files directory here, and the
      // session's own saved tool results and background commands' output.
      if (where === 'inside' || where === 'allowed') {
        if (
          open &&
          call.toolName === 'Grep' &&
          !isGrepScope(current, access) &&
          !namesOwnToolResult(current, ctx)
        )
          return deny(GREP_OUTSIDE);
        continue;
      }
      // Names are listed freely on the open base, so a folder that holds a protected path lists.
      if (open && lists && where === 'contains-protected') continue;
      if (open && where === 'ask')
        return deny(`${current} is closed to this chat; ask for it with request_read.`);
      if (open && where === 'protected')
        return deny(
          `${current} is a secret or a protected path; 10db keeps it closed to every session.`,
        );
      return deny(
        where === 'contains-protected'
          ? `${current} holds a protected path, so a search of it is refused. Search a narrower directory.`
          : `${current} is outside this project's checkout and the conversation's files, or is protected; a Shape session reads only those.`,
      );
    }
  } catch {
    return deny(`${current} could not be judged, so it is refused.`);
  }
  return ALLOW;
}

/**
 * A skill is project or builder text, which the session and the agents that read the project hold anyway:
 * the session, a code researcher, a reviewer and the builder's agents may use one. The researcher holds
 * nothing of the project, so it may not.
 */
function judgeSkill(call: ShapeCall): GuardVerdict {
  if (call.agentId === undefined) return ALLOW;
  const type = call.agentType;
  return type === PLAN_CODE_RESEARCHER ||
    isBuilderAgent(type) ||
    (type !== undefined && (PLAN_REVIEWERS as readonly string[]).includes(type))
    ? ALLOW
    : deny(
        type === PLAN_RESEARCHER
          ? 'The researcher uses no skill: it holds nothing of the project, and a skill is project text.'
          : `Only the session, a code researcher, a reviewer and the builder's agents use a skill.`,
      );
}

/**
 * An agent the session launches. It runs in the foreground whatever the call asks, so it ends within
 * the turn that launched it, and only on a model the project's account offers.
 */
function judgeAgent(call: ShapeCall, access: ShapeAccess): ShapeVerdict {
  const verdict = judgeAgentType(call, access);
  if (verdict.decision !== 'allow') return verdict;
  const parsed = CommandFlags.safeParse(call.toolInput);
  return {
    decision: 'allow',
    updatedInput: { ...(parsed.success ? parsed.data : {}), run_in_background: false },
  };
}

/** Why an Agent call's model is refused, or null when the project's account offers it or it names none. */
export function unofferedAgentModel(input: unknown, access: ShapeAccess): string | null {
  const model = stringField(input, 'model');
  const offered: readonly string[] = access.agentModels ?? SHAPE_AGENT_MODELS;
  if (model === null || offered.includes(model)) return null;
  return offered.length === 0
    ? "An agent runs on the session's model on this project's account; name no model."
    : `An agent runs on a model this project's account offers (${offered.join(', ')}), or on the session's model.`;
}

function judgeAgentType(call: ShapeCall, access: ShapeAccess): GuardVerdict {
  if (call.agentId !== undefined) return deny('A subagent cannot launch another agent.');
  // `isolation` makes a git worktree of the checkout (a write) or runs the agent in a cloud
  // environment where this hook never sees its calls; either breaks the confinement below.
  const input = call.toolInput;
  if (
    typeof input === 'object' &&
    input !== null &&
    (input as Record<string, unknown>)['isolation'] !== undefined
  )
    return deny('A Shape session launches its agents in place, with no isolation set.');
  const type = stringField(call.toolInput, 'subagent_type');
  const unoffered = unofferedAgentModel(call.toolInput, access);
  if (unoffered !== null) return deny(unoffered);
  if (type === PLAN_CODE_RESEARCHER || isBuilderAgent(type)) return ALLOW;
  if (type === PLAN_RESEARCHER) {
    // The question is the only thing that reaches the researcher, and the researcher can send
    // requests: bounding it bounds what the session can hand across (§5.2).
    const question = stringField(call.toolInput, 'prompt');
    if (question === null || question.trim() === '')
      return deny('The researcher needs a question in words.');
    if (question.length > RESEARCH_QUESTION_LIMIT)
      return deny(
        `A question for the researcher is at most ${String(RESEARCH_QUESTION_LIMIT)} characters; ask it in words and leave the code out.`,
      );
    return ALLOW;
  }
  return type !== null && (PLAN_REVIEWERS as readonly string[]).includes(type)
    ? ALLOW
    : deny(
        `${type ?? 'This agent'} is not one of Plan's agents: a Shape session launches its reviewers (${PLAN_REVIEWERS.join(', ')}), the researcher, the code researcher and the builder's own agents.`,
      );
}

const isResearcher = (call: ShapeCall): boolean =>
  call.agentId !== undefined && call.agentType === PLAN_RESEARCHER;

/** Hosts that name a machine of the builder's own network, not the public web. */
const LOCAL_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa', '.intranet'];

/**
 * Why a URL names no host on the public web (an address, `localhost`, a `.local` name and the like,
 * which reach this Mac or its network), or null when it names one.
 */
export function privateHostProblem(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return `${raw} is not a URL.`;
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (isIP(host.replace(/^\[|\]$/g, '')) !== 0) return `${host} is an address, not a named host.`;
  if (!host.includes('.') || host === 'localhost' || LOCAL_SUFFIXES.some((s) => host.endsWith(s)))
    return `${host} is not on the public web; the daemon and the builder's network are out of reach.`;
  return null;
}

/** Why a URL is not a public web page the researcher may fetch, or null when it is one. */
function publicPageProblem(raw: string): string | null {
  if (raw.length > RESEARCH_URL_LIMIT)
    return `A URL is at most ${String(RESEARCH_URL_LIMIT)} characters.`;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return `${raw} is not a URL.`;
  }
  if (url.protocol !== 'https:') return 'The researcher fetches https pages only.';
  if (url.username !== '' || url.password !== '') return 'A URL with a login in it is refused.';
  if (url.port !== '' && url.port !== '443') return 'The researcher fetches port 443 only.';
  if (isIP(url.hostname.replace(/^\[|\]$/g, '')) !== 0)
    return 'The researcher fetches a named host, not an address.';
  return privateHostProblem(raw);
}

/** A tool of a project MCP server: `mcp__<server>__<tool>`, any server but 10db's. */
const isProjectTool = (toolName: string): boolean =>
  toolName.startsWith('mcp__') &&
  !toolName.startsWith(MCP_PREFIX) &&
  toolName.split('__').length >= 3;

/**
 * A web call. On a rules judge and on 10db's judge only the researcher touches the web. On a native judge the
 * session and the agents it launches may too, and what passes the checks below goes on to Claude Code's own
 * flow, auto mode's classifier included: a bare allow is no decision (trust line §8). The checks stay 10db's either way, for the
 * classifier makes none of them: a query's length, a page that is https, public and named.
 */
function judgeWeb(call: ShapeCall, judge: JudgeKind | undefined): GuardVerdict {
  if (judge !== JudgeKind.Native && !isResearcher(call))
    return deny(
      `${call.toolName} is not available here: only the researcher touches the web. Launch it with Agent, subagent_type "${PLAN_RESEARCHER}", and ask it in words.`,
    );
  if (call.toolName === 'WebSearch') {
    const query = stringField(call.toolInput, 'query');
    if (query === null || query.trim() === '') return deny('A search needs a query.');
    if (query.length > RESEARCH_QUERY_LIMIT)
      return deny(`A search query is at most ${String(RESEARCH_QUERY_LIMIT)} characters.`);
    return ALLOW;
  }
  const url = stringField(call.toolInput, 'url');
  if (url === null) return deny('A fetch needs a url.');
  const problem = publicPageProblem(url);
  return problem === null ? ALLOW : deny(problem);
}

/**
 * A Plan tool call from a chat's session: allowed, refused, or report_finding with `reviewer` stamped. Only a
 * `tendb-*` subagent reports a finding; the main session never does, on any provider (a session with no
 * subagents has its reviewers run as sessions 10db starts, judged by `judgeReviewerCall`).
 */
export function judgePlanTool(call: ShapeCall): ShapeVerdict {
  const name = call.toolName.slice(MCP_PREFIX.length);
  if (!SHAPE_TOOLS.has(name)) return deny(`${call.toolName} is not a Shape tool.`);
  const isReviewer = call.agentId !== undefined;
  if (name !== REVIEWER_TOOL)
    return isReviewer ? deny(`A reviewer cannot call ${name}; it reports findings only.`) : ALLOW;
  if (!isReviewer) return deny(MAIN_SESSION_REPORT_REFUSAL);
  const reviewer = call.agentType;
  if (reviewer === undefined || !(PLAN_REVIEWERS as readonly string[]).includes(reviewer))
    return deny(`Only a ${PLAN_REVIEWERS.join(', ')} reviewer reports a finding.`);
  // The finding's reviewer is the subagent's type, set here over whatever the model wrote: the MCP
  // handler can't tell a reviewer from the session, since they share a connection.
  const input =
    typeof call.toolInput === 'object' && call.toolInput !== null
      ? (call.toolInput as Record<string, unknown>)
      : {};
  return {
    decision: 'allow',
    updatedInput: { ...input, reviewer: reviewer.slice(AGENT_PREFIX.length) },
  };
}

/** What the main session's report_finding is refused with. */
export const MAIN_SESSION_REPORT_REFUSAL =
  'Only a reviewer reports a finding; the main session cannot.';

/** The one tool of 10db's a reviewer session 10db starts may call. */
const REVIEWER_SESSION_TOOL = `${MCP_PREFIX}${ShapeToolName.ReportFinding}`;

/** Codex's picture tool, which only shows a file to the model. */
const IMAGE_TOOL = 'view_image';

/** Why a reviewer's read-only command line runs without a judge: nothing it runs can write or reach out. */
const REVIEWER_READS =
  "Every part of the reviewer's command only reads, and it runs in a read-only sandbox.";

/** What a reviewer's command that would wait on the builder is refused with: what does run instead. */
const REVIEWER_COMMAND_REFUSAL =
  'A reviewer asks nothing, so it runs only plain read-only commands: ls, cat, grep, rg, find, head, tail, wc, and git log, show, diff, grep, blame or status, joined by &&, ; or a pipe, with no redirection to a file, no variables and no substitutions. Use one of those or the file tools.';

/**
 * Whether a reviewer's command line, which the guard would put to the builder, is one its read-only sandbox
 * runs as is: every part a read-only command (a `cd` among them), in the foreground and in the sandbox. The
 * kernel, not the guard's path check, confines where it reads; a file that never ends (`/dev/zero`) is one
 * the kernel opens, so the line is checked for those here.
 */
function reviewerReads(call: ShapeCall, checkout: string): boolean {
  if (!COMMAND_TOOLS.has(call.toolName)) return false;
  if (flagged(call.toolInput, 'run_in_background')) return false;
  if (flagged(call.toolInput, 'dangerouslyDisableSandbox')) return false;
  const command = stringField(call.toolInput, 'command');
  const segments = command === null ? null : laneReadOnlyWords(command);
  return segments !== null && !readsEndlessFile(segments, call.cwd ?? checkout);
}

/**
 * The PreToolUse answer for a call from a reviewer session 10db started: a Plan reviewer (a session that runs
 * no subagents has its reviewers there) or a second opinion's. It reads the project as the plan's session
 * does, and calls its finishing tool and nothing else of 10db's; no agent, no skill, no web and no project
 * server. Nothing waits on the builder: a command line made only of read-only commands runs settled in the
 * session's read-only sandbox, `cd` included, and anything else that would ask is refused. What the guard
 * refuses stays refused.
 */
export function judgeReviewerCall(
  call: ShapeCall,
  access: ShapeAccess,
  finishTool: string = REVIEWER_SESSION_TOOL,
): ShapeVerdict {
  if (call.toolName === finishTool) return ALLOW;
  if (call.toolName === IMAGE_TOOL) return ALLOW;
  if (READ_TOOLS.has(call.toolName) || COMMAND_TOOLS.has(call.toolName)) {
    const verdict = judgeShapeCall(call, access);
    if (verdict.decision !== 'ask') return verdict;
    if (access.commands !== undefined && reviewerReads(call, access.checkout))
      return { decision: 'allow', settled: REVIEWER_READS };
    return deny(
      COMMAND_TOOLS.has(call.toolName)
        ? REVIEWER_COMMAND_REFUSAL
        : `${call.toolName} would wait on the builder, and a reviewer asks nothing: use a read-only command or the file tools.`,
    );
  }
  return deny(
    `${call.toolName} is not available to a reviewer: it reads the project and reports, nothing else.`,
  );
}

/**
 * The PreToolUse answer for a Shape session's tool call, or its subagent's. Only a command and a
 * project MCP tool may answer `ask`, and only in the sandbox; anything not listed is refused, so a
 * tool a later Claude Code adds is too.
 */
export function judgeShapeCall(call: ShapeCall, access: ShapeAccess): ShapeVerdict {
  if (READ_TOOLS.has(call.toolName))
    return call.agentType === PLAN_RESEARCHER && call.agentId !== undefined
      ? deny(
          'The researcher reads no files: it holds neither the project nor the conversation’s files, and answers from the web.',
        )
      : judgeRead(call, access);
  if (WEB_TOOLS.has(call.toolName)) return judgeWeb(call, access.judge);
  if (call.toolName === 'Skill') return judgeSkill(call);
  if (call.toolName === 'Agent') return judgeAgent(call, access);
  if (call.toolName.startsWith(MCP_PREFIX)) return judgePlanTool(call);
  if (COMMAND_TOOLS.has(call.toolName)) return judgeCommand(call, access);
  // A tool of an MCP server the session runs: judged by the session's judge, a card only without one.
  if (isProjectTool(call.toolName)) return judgeProjectTool(call, access);
  return deny(
    `${call.toolName} is not available: Plan writes no code, so a Shape session is read-only. It reads the project and talks; it changes nothing.`,
  );
}
