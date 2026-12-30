import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import type {
  AccountInfo,
  HookJSONOutput,
  PreToolUseHookInput,
  McpServerConfig,
  Options,
  Query,
  SDKSystemMessage,
  SDKUserMessage,
  SpawnedProcess,
  SpawnOptions,
} from '@anthropic-ai/claude-agent-sdk';
import {
  AccountKind,
  JudgeKind,
  Provider,
  type AccountRefusal,
  type ModelMarkBasis,
} from '@10db/contracts';
import { systemClock, type Clock } from '../clock';
import {
  AUTOUPDATE_OFF,
  mcpSignInWhere,
  McpSignInWhere,
  sessionConfigDir,
  staleNeedsAuthCache,
} from '../environment';
import type { Logger } from '../log';
import { atPriority } from '../priority';
import { ENV_NAME_DENIES, OpenReadsScope } from '../sandbox';
import {
  checkAccount,
  checkInitCredentials,
  credentialProblem,
  missingAccountRefusal,
  modelMatches,
  noAccountWhy,
  seenFrom,
} from './account-check';
import { createChannel } from './channel';
import { readCheckoutText } from './before-text';
import { removeStaleNeedsAuthCache } from './claude-auth-cache';
import {
  CONNECTOR_WAIT_MS,
  connectorsForSession,
  type ClaudeConnector,
  type ConnectorDirectory,
} from './claude-connectors';
import { createClaudeStreamState } from './claude-stream';
import { createMidTurnMessages } from './claude-mid-turn';
import {
  createUnansweredMessages,
  joinReplies,
  owesReply,
  replyNudge,
  withMidTurnNote,
} from './unanswered-messages';
import { createClaudeToolCalls, type ClaudeDenial } from './claude-tool-calls';
import { judgeDenial } from './judge-denial';
import {
  agentCommands,
  interruptReceipt,
  mapSdkMessage,
  modelRefusalOf,
  planUsageOf,
  toSdkMcpServer,
  toShapeHookOutput,
  userMessage,
} from './claude-mapping';
import { ReportedMode } from '../trust';
import { renderClaudeAutoMode } from './claude-auto-mode';
import {
  claudeQueryOptions,
  fullAccessOptions,
  type ClaudeProfileSetup,
} from './claude-query-options';
import { fullAccessEnv } from './full-access';
import { laneToolSearchEnv } from './lane-tool-search';
import { unknownClaudeSettingsKeys } from './claude-settings-keys';
import {
  laneSettingsProblem,
  LOADED_SETTINGS_WAIT_MS,
  openReadsProblem,
  readLoadedSettings,
  SettingsProblemKind,
} from './claude-settings-loaded';
import {
  canUseToolBridge,
  createKeptByCall,
  isClassifierEscalation,
  measurementHooks,
  mergeHooks,
  preToolUseHook,
  replyHooks,
  settingsRecheckHooks,
  subagentReportHooks,
  type HookCall,
  type HookCalls,
  type SettingsSource,
  type ToolGate,
} from './claude-session-hooks';
import { judgedVerdict } from './session-judge';
import { deniedCallOf } from './permission-denied';
import { contextEvent } from './context-event';
import { currentToolNames } from './mcp-tool-names';
import { TENDB_MCP_SERVER } from './project-mcp';
import {
  fullAccessSettingsBillingProblem,
  projectSettingsBillingProblem,
  repoTurnsConnectorsOff,
} from './project-settings';
import { settleWithin } from './settle-within';
import type { SignInCheck, SignInState } from './sign-in-check';
import { StartStep } from './start-steps';
import {
  SessionEndReason,
  type LanePermissionMode,
  type SessionEvent,
  type AgentSessionCore,
  type SessionHandle,
  type ShapeImage,
  type ExploreSessionSpec,
  type LaneSessionSpec,
  type SessionSetupDirs,
  type YourSessionServer,
} from './types';
import type { ClaudeOAuth } from './claude-oauth';
import { endedSession } from './refused-session';

export const CLAUDE_MCP_SERVER = TENDB_MCP_SERVER;
/** How long each start of a lane's Claude Code may take to report its account before the prompt is sent. */
const START_WAITS_MS: readonly number[] = [30_000, 60_000, 120_000];
/** The pause before a lane's second start, and before its third. */
const START_BACKOFF_MS: readonly number[] = [10_000, 30_000];
/** The latest stderr of one start that is kept to say what Claude Code printed. */
const STDERR_KEPT_CHARS = 4_000;
const STOP_GRACE_MS = 5_000;
/** How long a halting hook answer has to reach claude before the process is closed under it. */
const HALT_GRACE_MS = 1_000;
const STDERR_LOG_CHARS = 2_000;
/** What Claude Code's error says when it rejects the settings it was started with, the sandbox among them. */
const SANDBOX_SETTINGS_ERROR = 'Error processing settings';
/** Where the builder fixes a lane whose settings Claude Code refused or skipped. */
const HARNESS_SETTINGS_HINT =
  "Check the project's harness settings (Settings › Harness): one value Claude Code refuses makes it skip them all, the sandbox included.";

export type QueryFn = (params: {
  prompt: AsyncIterable<SDKUserMessage>;
  options: Options;
}) => Query;

/**
 * What a sandboxed lane runs in when neither the adapter nor the session's spec names a mode. The
 * hook asks 10db about the calls the classifier must not settle
 * (docs/architecture/decisions/2026-10-31-lanes-run-in-auto-mode-inside-the-sandbox.md).
 */
const LANE_PERMISSION_MODE: LanePermissionMode = 'auto';

function laneMode(spec: LaneSessionSpec): LanePermissionMode {
  return spec.profile.lanePermissionMode ?? LANE_PERMISSION_MODE;
}

export const UNSANDBOXED_REFUSAL =
  '10db refused to start Claude Code without the lane sandbox. This is a bug in 10db; nothing ran.';

export interface QueryDeps {
  readonly claudePath: string;
  readonly pluginDir: string;
  readonly abortController: AbortController;
  /** Resolves true once the session's credentials match its billing mode; tools wait for it. */
  readonly billingVerified: Promise<boolean>;
  readonly onSpawn: (pid: number | null) => void;
  readonly onStderr: (chunk: string) => void;
  /** Re-checks the project's settings after something may have changed them; its output can halt the agent. */
  readonly recheckSettings: (what: string) => HookJSONOutput;
  /** True once the session has been refused after it started; every tool is denied from then on. */
  readonly isRefused: () => boolean;
  /** Days Claude Code keeps the lane's transcript (`TENDB_LANE_TRANSCRIPT_DAYS`); absent leaves the builder's setting. */
  readonly transcriptDays?: number;
  /** The tool names the session has now, asked for a call to an MCP tool and handed to `canUseTool` with it. */
  readonly listedTools: () => Promise<readonly string[]>;
  /** Where the PreToolUse hook keeps each call it judged, for the session to show it if auto mode denies it. */
  readonly calls: HookCalls;
  /** Sees each call before it is judged: where a written file's previous text is read. */
  readonly beforeCall: (input: PreToolUseHookInput) => void;
  /** Told who denied each call 10db or the builder refused, for its tool call. */
  readonly onDenied: (toolUseId: string, denial: ClaudeDenial) => void;
  /** Asked as a turn would end, for what it still has to reply to. */
  readonly owedReply: (lastWords: string | undefined) => string | null;
}

/** Spawns claude as our own child, so recovery knows its pid and the log gets its stderr. */
export function spawnClaude(
  options: SpawnOptions,
  deps: Pick<QueryDeps, 'onSpawn' | 'onStderr'>,
  priority: 'lane' | 'interactive' = 'lane',
): SpawnedProcess {
  // The SDK's forwarded signal fires after its graceful stdin-close path, so it is not handed to spawn().
  // Background priority for a lane and everything it starts: its commands, its repo MCP servers. A Plan
  // conversation is the builder's to wait on, so it runs at the priority the daemon does.
  const launch =
    priority === 'lane'
      ? atPriority('lane', options.command, options.args)
      : { file: options.command, args: options.args };
  const child = spawn(launch.file, [...launch.args], {
    cwd: options.cwd,
    env: options.env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  deps.onSpawn(child.pid ?? null);
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => {
    deps.onStderr(chunk);
  });
  options.signal.addEventListener(
    'abort',
    () => {
      if (child.exitCode === null) child.kill('SIGTERM');
    },
    { once: true },
  );
  return child;
}

/**
 * One of the builder's servers as the SDK takes it, with the `oauth` block its entry declared. The SDK's
 * http and sse types lack that field but the CLI reads it, so it rides on a typed variable, not a literal.
 */
export function toYourSdkServer(server: YourSessionServer): McpServerConfig {
  const base = toSdkMcpServer(server.connect);
  if (server.claudeOAuth === null || (base.type !== 'http' && base.type !== 'sse')) return base;
  const withOAuth: typeof base & { readonly oauth: ClaudeOAuth } = {
    ...base,
    oauth: server.claudeOAuth,
  };
  return withOAuth;
}

/**
 * A claude.ai connector as the CLI takes it over `mcp_set_servers`. The SDK's `McpServerConfig` omits
 * `McpClaudeAIProxyServerConfig`, but Claude Code 2.1.302 accepts it (verified); the value was parsed by
 * the connector probe's `readStatus`, so the cast only names the one shape the type lacks.
 */
function toSdkConnector(connector: ClaudeConnector): McpServerConfig {
  const entry: unknown = { type: 'claudeai-proxy', url: connector.url, id: connector.id };
  return entry as McpServerConfig;
}

/** The builder's servers by the name Claude registers each under, to 10db's name for it. */
function registeredYourNames(
  servers: Readonly<Record<string, YourSessionServer>>,
): Map<string, string> {
  return new Map(
    Object.entries(servers).map(([name, server]) => [server.claudeName ?? name, name]),
  );
}

/**
 * The repo's approved servers, then the builder's own, then the claude.ai connectors, then 10db's, keyed by
 * name. 10db's is written last, so it keeps its name. `connectors` is what `connectorsForSession` kept.
 */
export function buildMcpServers(
  spec: Pick<AgentSessionCore, 'projectMcpServers' | 'yourMcpServers' | 'mcp'>,
  connectors: readonly ClaudeConnector[] = [],
): Record<string, McpServerConfig> {
  return {
    ...Object.fromEntries(
      Object.entries(spec.projectMcpServers).map(([name, server]) => [
        name,
        toSdkMcpServer(server),
      ]),
    ),
    ...Object.fromEntries(
      Object.entries(spec.yourMcpServers).map(([name, server]) => [
        server.claudeName ?? name,
        toYourSdkServer(server),
      ]),
    ),
    ...Object.fromEntries(
      connectors.map((connector) => [connector.name, toSdkConnector(connector)]),
    ),
    [CLAUDE_MCP_SERVER]: {
      type: 'http',
      url: spec.mcp.url,
      headers: { Authorization: `Bearer ${spec.mcp.token}` },
      timeout: spec.mcp.toolTimeoutMs,
      // Loads every tool up front and waits for the server before the first turn, so the tools a lane always
      // calls (write_handoff among them, needed the moment the context hook asks) are there from the start. A
      // lane's other tools list `_meta` alwaysLoad false (`mcp/server.ts`), so tool search loads them when used.
      alwaysLoad: true,
    },
  };
}

/** What the builder's setup adds to a Claude session: its instructions, plugin dirs and skill listings. */
function claudeSetup(spec: {
  readonly instructions?: string | null;
  readonly setup?: SessionSetupDirs;
}): ClaudeProfileSetup {
  return {
    instructions: spec.instructions ?? null,
    plugins: spec.setup?.plugins ?? [],
    skillOverrides: spec.setup?.skillOverrides ?? {},
  };
}

/** The Claude Code session this one goes on from, itself or as a copy of it; nothing for a fresh one. */
const claudeResume = (
  spec: Pick<LaneSessionSpec, 'resumeProviderSessionId' | 'resumeAsCopy'>,
): Pick<Options, 'resume' | 'forkSession'> =>
  spec.resumeProviderSessionId === null
    ? {}
    : {
        resume: spec.resumeProviderSessionId,
        ...(spec.resumeAsCopy === true ? { forkSession: true } : {}),
      };

export function buildQueryOptions(spec: LaneSessionSpec, deps: QueryDeps): Options {
  const { sandboxEnv, ...profileOptions } = claudeQueryOptions(
    {
      kind: 'lane',
      allowedTools: spec.profile.allowedTools,
      disallowedTools: spec.profile.disallowedTools ?? [],
      permissionMode: laneMode(spec),
      pluginDir: deps.pluginDir,
      autoMode: renderClaudeAutoMode(spec.policy),
      setup: claudeSetup(spec),
      ...(deps.transcriptDays === undefined ? {} : { transcriptDays: deps.transcriptDays }),
      builderSettings: spec.harnessSettings ?? null,
      projectHooks: spec.projectHooks ?? null,
      tendbEnvNames: Object.keys({
        ...spec.env,
        ...laneToolSearchEnv(spec.env, spec.model),
        ...AUTOUPDATE_OFF,
      }),
    },
    spec.sandbox ?? null,
  );
  const sandbox = spec.sandbox ?? null;
  const gate: ToolGate = { verified: deps.billingVerified, refused: deps.isRefused };
  const cwds = createKeptByCall<string>();
  return {
    cwd: spec.cwd,
    model: spec.model,
    effort: spec.effort,
    ...claudeResume(spec),
    env: {
      ...spec.env,
      ...laneToolSearchEnv(spec.env, spec.model),
      ...sandboxEnv,
      ...AUTOUPDATE_OFF,
    },
    pathToClaudeCodeExecutable: deps.claudePath,
    ...profileOptions,
    canUseTool: canUseToolBridge({
      gate,
      cwds,
      canUseTool: (req) => spec.canUseTool(req),
      escalated: isClassifierEscalation,
      listedTools: deps.listedTools,
      onDenied: deps.onDenied,
    }),
    hooks: {
      PreToolUse: [
        preToolUseHook({
          gate,
          cwds,
          beforeCall: deps.beforeCall,
          onDenied: deps.onDenied,
          // A Read the guard asks about may be of a secret, which a deny rule keeps from canUseTool
          // (Grep honours only that rule): the broker answers it here, pointing it at a copy.
          settleAsk: (hookInput, input, signal) =>
            hookInput.tool_name === 'Read'
              ? spec.canUseTool({
                  toolName: hookInput.tool_name,
                  input,
                  toolUseId: hookInput.tool_use_id,
                  escalated: false,
                  signal,
                  cwd: hookInput.cwd,
                  cardGoesWithCall: true,
                })
              : null,
          judge: async (hookInput, signal) => {
            const req = {
              toolName: hookInput.tool_name,
              input: hookInput.tool_input,
              cwd: hookInput.cwd,
              // Each call carries the mode Claude Code reports with it; none is not auto mode.
              reportedMode:
                hookInput.permission_mode === 'auto' ? ReportedMode.Auto : ReportedMode.Other,
            };
            const verdict = await judgedVerdict(
              spec,
              spec.preToolUse({ ...req, toolUseId: hookInput.tool_use_id }),
              { ...req, toolUseId: hookInput.tool_use_id, signal, hunk: null },
            );
            // The call as it will run: an input the guard rewrote is the one auto mode may deny.
            deps.calls.remember(hookInput.tool_use_id, {
              toolName: hookInput.tool_name,
              input:
                verdict.decision === 'allow' && 'updatedInput' in verdict
                  ? verdict.updatedInput
                  : hookInput.tool_input,
            });
            const output = toShapeHookOutput(verdict);
            return verdict.decision === 'deny' && verdict.judged !== undefined
              ? { output, judged: verdict.judged }
              : output;
          },
        }),
      ],
      ...(sandbox ? {} : settingsRecheckHooks(deps.recheckSettings)),
      ...replyHooks(deps.owedReply),
    },
    abortController: deps.abortController,
    spawnClaudeCodeProcess: (options) => spawnClaude(options, deps),
  };
}

/** The settings files a Full access chat loads, each checked again when one changes mid-session. */
const FULL_ACCESS_SOURCES: readonly SettingsSource[] = [
  'user_settings',
  'project_settings',
  'local_settings',
];

/**
 * Plan's SDK options (Shape spec §5.2): the profile's options, the project's approved MCP servers over
 * the control channel, and a PreToolUse hook that judges the session's calls and its subagents' alike.
 */
function exploreQueryOptions(
  spec: ExploreSessionSpec,
  deps: {
    readonly claudePath: string;
    readonly logger: Logger;
    readonly gate: ToolGate;
    readonly abortController: AbortController;
    readonly onSpawn: (pid: number | null) => void;
    readonly listedTools: () => Promise<readonly string[]>;
    readonly spawn: ExploreSpawn | undefined;
    readonly beforeCall: (input: PreToolUseHookInput) => void;
    readonly onDenied: (toolUseId: string, denial: ClaudeDenial) => void;
    /** A Full access session's settings files are read again after a tool changed one. */
    readonly recheckSettings: (what: string) => HookJSONOutput;
    readonly onSubagentReport: (agentId: string, text: string) => void;
    readonly owedReply: QueryDeps['owedReply'];
  },
): Options {
  const { spawn, gate } = deps;
  const full = spec.fullAccess;
  const exploreProfile = {
    kind: 'explore',
    systemPrompt: spec.profile.systemPrompt,
    tools: spec.profile.tools,
    allowedTools: spec.profile.allowedTools,
    disallowedTools: spec.profile.disallowedTools,
    agents: spec.profile.agents,
    ...(spec.profile.fileCheckpointing === undefined
      ? {}
      : { fileCheckpointing: spec.profile.fileCheckpointing }),
    ...(spec.contextWindow === undefined ? {} : { contextWindow: spec.contextWindow }),
    setup: claudeSetup(spec),
    autoMode: spec.profile.judge === JudgeKind.Native ? renderClaudeAutoMode(spec.policy) : null,
    projectHooks: spec.projectHooks ?? null,
  } as const;
  const { sandboxEnv, ...profileOptions } =
    full === undefined
      ? claudeQueryOptions(exploreProfile, spec.sandbox)
      : fullAccessOptions(exploreProfile, full);
  // `canUseTool` hears nothing of where a call runs; the hook does, by the same tool use id.
  const cwds = createKeptByCall<string>();
  return {
    cwd: spec.cwd,
    model: spec.model,
    effort: spec.effort,
    ...claudeResume(spec),
    // The updater switch comes last, so neither env moves the pinned copy.
    env: {
      ...(full === undefined ? spec.env : fullAccessEnv(spec.env, full)),
      ...sandboxEnv,
      ...AUTOUPDATE_OFF,
    },
    pathToClaudeCodeExecutable: deps.claudePath,
    ...profileOptions,
    canUseTool: canUseToolBridge({
      gate,
      cwds,
      canUseTool: (req) => spec.canUseTool(req),
      escalated: () => false,
      listedTools: deps.listedTools,
      onDenied: deps.onDenied,
    }),
    hooks: {
      PreToolUse: [
        preToolUseHook({
          gate,
          cwds,
          beforeCall: deps.beforeCall,
          onDenied: deps.onDenied,
          judge: async (hookInput, signal) => {
            const req = {
              toolName: hookInput.tool_name,
              input: hookInput.tool_input,
              agentId: hookInput.agent_id,
              agentType: hookInput.agent_type,
              toolUseId: hookInput.tool_use_id,
              cwd: hookInput.cwd,
              // Each call carries the mode Claude Code reports with it; none is not auto mode.
              reportedMode:
                hookInput.permission_mode === 'auto' ? ReportedMode.Auto : ReportedMode.Other,
            };
            return toShapeHookOutput(
              await judgedVerdict(spec, spec.preToolUse(req), { ...req, signal, hunk: null }),
            );
          },
        }),
      ],
      ...mergeHooks(
        measurementHooks(spec, deps.logger),
        // A tool or a background command can rewrite a settings file this session loads mid-session.
        full === undefined ? {} : settingsRecheckHooks(deps.recheckSettings, FULL_ACCESS_SOURCES),
      ),
      ...subagentReportHooks(deps.onSubagentReport),
      ...replyHooks(deps.owedReply),
    },
    abortController: deps.abortController,
    ...(spawn === undefined
      ? {}
      : { spawnClaudeCodeProcess: (options: SpawnOptions) => spawn(options, deps.onSpawn) }),
  };
}

/** Starts Claude Code as the daemon's own child and tells its pid, so the session's commands can be watched. */
type ExploreSpawn = (
  options: SpawnOptions,
  onSpawn: (pid: number | null) => void,
) => SpawnedProcess;

export interface ClaudeSessionDeps {
  /** 10db's pinned Claude Code (`startPinnedTools`), or `TENDB_CLAUDE_PATH` in its place. */
  readonly claudePath: string;
  readonly logger: Logger;
  /** How long stop() waits for interrupt, then for exit after abort. */
  readonly stopGraceMs?: number;
  /** Times the preflight and the stop grace periods; tests pass a ManualClock. */
  readonly clock?: Clock;
  /** The login shell's absolute `CLAUDE_CONFIG_DIR` (`Launcher.loginConfigDir`); null or absent for the default folder. */
  readonly loginConfigDir?: () => string | null;
  /** Reads a plan account's claude.ai connectors; absent, a session takes none. */
  readonly connectors?: ConnectorDirectory;
}

/** One Claude session and what it is for: a lane's task, or one turn of Plan's conversation. */
export type ClaudeSession =
  | {
      readonly profile: 'lane';
      readonly spec: LaneSessionSpec;
      /** The injected harness plugin directory. */
      readonly pluginDir: string;
      /** Days Claude Code keeps the transcript, over the builder's own setting. */
      readonly transcriptDays?: number;
      /** Asks whether the account is signed in, when a start gets no account. */
      readonly signInCheck: SignInCheck;
    }
  | {
      readonly profile: 'explore';
      readonly spec: ExploreSessionSpec;
      readonly spawn?: ExploreSpawn;
    };

/** One wait per start; how many waits is how many starts (spec §5.4's `attempts`). */
export interface StartPlan {
  readonly waitsMs: readonly number[];
  readonly backoffMs: readonly number[];
}

/**
 * A lane runs at background priority, so on a busy Mac a start can be slow: the wait grows with each
 * start, and there are as many starts as waits (`START_ATTEMPTS = START_WAITS_MS.length`). A start that
 * gets no account makes the session ask `claude auth status`; only "not signed in" refuses the account
 * at once, anything else starts again after a pause.
 */
export const LANE_STARTS: StartPlan = {
  waitsMs: START_WAITS_MS,
  backoffMs: START_BACKOFF_MS,
};
/** Plan's conversation is the builder's to wait on: one start, which waits 30 s. */
export const EXPLORE_STARTS: StartPlan = { waitsMs: [30_000], backoffMs: [] };

/** How long the preflight waits for the status of the builder's own servers. */
const MCP_STATUS_WAIT_MS = 5_000;

/** How long a read of the plan's usage meter may take before the session goes on without it. */
const PLAN_USAGE_WAIT_MS = 5_000;

/** A line for the prompt naming repo servers that didn't connect, so the agent doesn't hunt for their tools. */
function laneFailedServersNote(names: readonly string[]): string {
  return (
    `Note from 10db: these MCP servers from the repo's .mcp.json failed to connect and are not in this session: ${names.join(', ')}. ` +
    "Don't look for their tools. Work without them, or say in your handoff that the task needs one."
  );
}

/** A line for the first message naming project servers that didn't connect, so the session doesn't hunt for their tools. */
function exploreFailedServersNote(names: readonly string[]): string {
  return (
    `Note from 10db: these MCP servers of the project failed to connect and are not in this session: ${names.join(', ')}. ` +
    "Don't look for their tools; tell the builder when the plan needs one."
  );
}

const NOT_HERE = "It is not in this session; don't look for its tools.";

/** Why a server that signs in with OAuth isn't connected, and where its sign-in is done. */
function signedOutText(name: string, where: McpSignInWhere): string {
  switch (where) {
    case McpSignInWhere.BuildersClaudeCode:
      return `${name} isn't signed in. Sign in to it in Claude Code: run \`claude\`, then \`/mcp\`.`;
    case McpSignInWhere.ThisAccount:
      // The card is on All Projects' MCP Servers page, not a project's, even when only the project's override turns
      // the server on. An account in its own config folder has no Sign In button on the server's row: the
      // card shows the command once, below its rows.
      return `${name} isn't signed in for this account. Settings › All Projects › MCP Servers shows the command that signs it in.`;
  }
}

const CONNECTORS_OFF_BY_REPO_NOTE =
  "Note from 10db: your claude.ai connectors are off in this session: this repo's .claude/settings.json sets disableClaudeAiConnectors. Don't look for their tools.";

/**
 * Whether the repo turns off the connectors this session would have had: those 10db relays, or in Full
 * access those Claude Code reads itself. Claude Code reads the repo's file only in some profiles, so 10db
 * reads it for every one.
 */
function connectorsOffByRepo(spec: ClaudeSession['spec'], fullAccess: boolean): boolean {
  if (spec.account.kind !== AccountKind.ClaudeSubscription) return false;
  if (spec.claudeConnectors !== true && !fullAccess) return false;
  return spec.claudeConnectorsDespiteRepo !== true && repoTurnsConnectorsOff(spec.cwd);
}

/**
 * A line saying the claude.ai connectors didn't load, naming those that need a sign-in on claude.ai, and those
 * the builder turned off for the project, said as the setup's own note says it.
 */
function connectorsNote(
  missing: boolean,
  needAuth: readonly string[],
  refusedPath: string | null,
  turnedOff: readonly string[],
): string {
  const missingLine =
    refusedPath === null
      ? "Note from 10db: your claude.ai connectors didn't load in this session."
      : `Note from 10db: your claude.ai connectors didn't load: ${refusedPath} is an MCP config 10db won't run beside your sign-in. Move it, and they come back.`;
  return [
    ...(missing ? [missingLine] : []),
    ...needAuth.map(
      (name) => `Note from 10db: ${name} needs you to sign in to it on claude.ai. ${NOT_HERE}`,
    ),
    ...(turnedOff.length > 0
      ? [
          `Note from 10db: claude.ai connectors turned off in Settings › MCP Servers or Claude Code: ${turnedOff.join(', ')}. They are not in this session; don't look for their tools.`,
        ]
      : []),
  ].join('\n');
}

/** A line naming the builder's own servers that didn't start, apart from the repo's, so the agent doesn't hunt for them. */
function yourServersNote(
  failed: readonly string[],
  needAuth: readonly string[],
  where: McpSignInWhere,
): string {
  const lines: string[] = [];
  if (failed.length > 0)
    lines.push(
      `Note from 10db: these of your own MCP servers failed to connect and are not in this session: ${failed.join(', ')}. Don't look for their tools.`,
    );
  for (const name of needAuth)
    lines.push(`Note from 10db: ${signedOutText(name, where)} ${NOT_HERE}`);
  return lines.join('\n');
}

/**
 * Where a lane and Plan's conversation differ in one session's run; each rule is one row of the
 * difference table in the plan that merged the two loops. Everything else in the core is shared.
 */
const PROFILE_RULES = {
  lane: {
    /** What every refusal before the prompt ends with. */
    unsent: 'No prompt was sent.',
    mcpUnregistered: 'Claude Code could not register the MCP servers. No prompt was sent.',
    failedServersNote: laneFailedServersNote,
    /** The warning for servers that failed to connect, and whether 10db's own is among the names. */
    failedServersLog: 'claude mcp servers failed to connect',
    failedServersLogTendb: true,
    modelCheckTail:
      "The session stopped at its first turn, before any tool ran; that turn's first request may have been billed.",
    /** A stop during the account wait still lets the account be checked, then releases the pump. */
    stopEndsAccountWait: false,
    /** A rejected rate limit, unless a later turn ends, ends the session as rate limited. */
    rejectedLimitEnds: true,
    /** An assistant rate_limit error carries no reset time: the latest rate_limit_event's fills it. */
    fillsResetsAt: true,
    /** A later init (after a compaction or restart) is skipped, so `started` comes once. */
    skipsLaterInit: true,
    /** Only the first reply this process sees can show the model was refused, a resumed session's too. */
    resumeHasReplied: false,
    /** An interrupt before the prompt went in leaves claude alone. */
    interruptsBeforePrompt: false,
    refusedLog: 'claude session refused',
  },
  explore: {
    unsent: 'No message was sent.',
    mcpUnregistered: 'Claude Code could not register 10db’s tools. No message was sent.',
    failedServersNote: exploreFailedServersNote,
    failedServersLog: 'project mcp servers failed to connect',
    failedServersLogTendb: false,
    modelCheckTail: 'The session stopped at its first turn, before any tool ran.',
    stopEndsAccountWait: true,
    rejectedLimitEnds: false,
    // Plan's notice wording rests on a null reset time (`shape/service.ts`).
    fillsResetsAt: false,
    // `shape/service.ts` takes the new session id from a later `started`.
    skipsLaterInit: false,
    // A resumed conversation has had its first reply, whatever this process has seen.
    resumeHasReplied: true,
    interruptsBeforePrompt: true,
    refusedLog: 'shape session refused',
  },
} as const;

/** What a session's log lines carry: the session and its workstream, or its conversation. */
function logFields(session: ClaudeSession): Record<string, string> {
  switch (session.profile) {
    case 'lane':
      return { sessionId: session.spec.sessionId, workstreamId: session.spec.profile.workstreamId };
    case 'explore':
      return {
        sessionId: session.spec.sessionId,
        ...(session.spec.conversationId === null
          ? {}
          : { conversationId: session.spec.conversationId }),
      };
  }
}

/** A message sent before the prompt went in, held until it can follow the prompt. */
interface HeldMessage {
  readonly text: string;
  readonly images: readonly ShapeImage[];
  readonly uuid: string | undefined;
}

/** Where one start of Claude Code stands among the starts a session may make. */
interface StartAttempt {
  /** What each earlier start printed on stderr; one entry per earlier start that got no account. */
  readonly earlier: readonly string[];
  /** How long this start and each before it waited for the account. */
  readonly waitedMs: readonly number[];
  /** How long this start waits for the account. */
  readonly waitMs: number;
  /** No start follows this one. */
  readonly last: boolean;
  /**
   * This start got no account and is closed without an `ended` event, so the session starts again:
   * what it printed, and the messages sent to it that never reached claude.
   */
  readonly unanswered: (printed: string, unsent: readonly HeldMessage[]) => void;
  /**
   * Set on the start that follows a fallback: why the open read profile was dropped. This start runs on the
   * closed twin of the same sandbox and tells the chat so in its first message.
   */
  readonly closedBecause?: string;
  /**
   * An open chat's start found Claude Code not running its open read profile (nothing was sent): this start is
   * closed without an `ended` event, so the session starts again on the closed twin. The problem, and the messages
   * sent to it that never reached claude.
   */
  readonly fellBack: (problem: string, unsent: readonly HeldMessage[]) => void;
}

/**
 * Why the settings a session loads must not be: a lane with no sandbox loads the repo's, and a Full access chat
 * loads the project's, its local one and the user's from the account's config folder. A sandboxed session loads
 * none. The repo's committed settings can re-point the endpoint or credentials, which no account check would show.
 */
function settingsBillingProblem(session: ClaudeSession): string | null {
  if (session.profile === 'explore') {
    if (session.spec.fullAccess === undefined) return null;
    return fullAccessSettingsBillingProblem(
      session.spec.cwd,
      sessionConfigDir(Provider.Claude, session.spec.env, homedir()),
    );
  }
  if ((session.spec.sandbox ?? null) !== null) return null;
  return projectSettingsBillingProblem(session.spec.cwd);
}

/** The repo's committed settings can re-point the endpoint or credentials, which no account check would show. */
function settingsRefusal(
  session: ClaudeSession,
  fixHint: string,
): Extract<SessionEvent, { type: 'ended' }> | null {
  const problem = settingsBillingProblem(session);
  if (!problem) return null;
  return {
    type: 'ended',
    reason: SessionEndReason.BillingRefused,
    message: `Billing check failed: ${problem}. No prompt was sent. ${fixHint}`,
  };
}

function startSession(
  session: ClaudeSession,
  opts: ClaudeSessionDeps,
  runQuery: QueryFn,
  attempt: StartAttempt,
): SessionHandle {
  const { spec } = session;
  const rules = PROFILE_RULES[session.profile];
  const graceMs = opts.stopGraceMs ?? STOP_GRACE_MS;
  const clock = opts.clock ?? systemClock;
  const log = opts.logger.child(logFields(session));
  if (session.profile === 'lane') {
    const unknownKeys = unknownClaudeSettingsKeys(session.spec.harnessSettings ?? null);
    if (unknownKeys.length > 0)
      log.warn({ keys: unknownKeys }, 'harness settings name keys Claude Code does not list');
  }
  const sandboxed = (spec.sandbox ?? null) !== null;
  const fullAccess = session.profile === 'explore' && session.spec.fullAccess !== undefined;
  // A Full access session on an API key reads it through Claude Code's `apiKeyHelper`, never the environment.
  const viaKeyHelper =
    session.profile === 'explore' && session.spec.fullAccess?.apiKeyHelper != null;
  const harnessSettings =
    session.profile === 'lane' && (session.spec.harnessSettings ?? null) !== null;
  // A sandboxed session loads no settings file, so only the account, or the env of the project's harness
  // settings, can be at fault.
  const harnessEnv =
    session.profile === 'lane' && session.spec.harnessSettings?.['env'] !== undefined;
  const fixHint = sandboxed
    ? harnessEnv
      ? "Check the project's account and the env block of its harness settings (Settings › Harness)."
      : "Check the project's account."
    : fullAccess
      ? "Check the project's account and any env block in the settings files Claude Code loads."
      : "Check the project's account and any env block in the repo's .claude/settings.json.";
  const events = createChannel<SessionEvent>();
  const input = createChannel<SDKUserMessage>();
  const calls = createKeptByCall<HookCall>();
  // What the session streams and the tool calls it makes, from each use to its result (§5.1, §5.2).
  const stream = createClaudeStreamState();
  // A written file's previous text is read in the hook, before the tool runs and writes it.
  const toolCalls = createClaudeToolCalls({
    now: () => clock.now(),
    read: (cwd, path) => readCheckoutText(spec.cwd, resolve(cwd, path)),
    cwd: spec.cwd,
  });
  /** The messages sent into a running turn that it has not answered. */
  const replies = createUnansweredMessages();
  /** What the model wrote before it was held to reply: the turn's last message keeps it. */
  let beforeNudge: string | undefined;
  const owedReply = (lastWords: string | undefined): string | null => {
    const texts = replies.takeUnanswered(lastWords);
    if (texts.length === 0) return null;
    beforeNudge = joinReplies(beforeNudge, lastWords);
    return replyNudge(texts);
  };
  // A message sent behind a long command or a subagent: the call is moved to the background so it is read.
  const midTurn = createMidTurnMessages({
    clock,
    replies,
    background: (toolUseId) => q.backgroundTasks(toolUseId),
    mayMove: (request) => spec.mayBackground?.(request) ?? session.profile === 'lane',
    moving: (toolUseId, moved) => {
      toolCalls.backgrounded(toolUseId, moved);
    },
    failed: (error) => {
      log.warn({ err: String(error) }, 'claude session could not move a call to the background');
    },
  });
  const beforeCall = (hookInput: PreToolUseHookInput): void => {
    midTurn.calling(hookInput);
    for (const event of toolCalls.capture(
      hookInput.tool_use_id,
      hookInput.tool_name,
      hookInput.tool_input,
      hookInput.cwd,
    ))
      emit(event);
  };
  // Claude Code names a subagent's run by its agent id.
  const onSubagentReport = (agentId: string, report: string): void => {
    for (const event of toolCalls.run({ taskId: agentId, report })) emit(event);
  };
  const abortController = new AbortController();
  const totals = { inputTokens: 0, outputTokens: 0, cachedTokens: 0, cacheWriteTokens: 0 };
  let account: AccountInfo | undefined;
  // The preflight gates the prompt; billingVerified (preflight plus the init check) gates every tool.
  let resolvePreflight: (ok: boolean) => void = () => undefined;
  const preflightOk = new Promise<boolean>((resolve) => {
    resolvePreflight = resolve;
  });
  // Settles once the preflight knows whether claude reported an account and, if it did not, has retried or
  // refused the start. A claude that exits before reporting one ends the event stream while the sign-in
  // check runs; the lane's pump waits here so that exit is a start with no account, not a finished session.
  let settleAccountStep: () => void = () => undefined;
  const accountStep = new Promise<void>((resolve) => {
    settleAccountStep = resolve;
  });
  let resolveVerified: (ok: boolean) => void = () => undefined;
  const billingVerified = new Promise<boolean>((resolve) => {
    resolveVerified = resolve;
  });
  let pid: number | null = null;
  let started = false;
  /** The permission mode the first init reported; a later init that reports another is logged. */
  let firstInitMode: SDKSystemMessage['permissionMode'];
  /** The tool names the latest init message listed. Repo MCP servers arrive after init, so they are asked for later. */
  let initTools: readonly string[] = [];
  let ended = false;
  let stopRequested = false;
  let promptSent = false;
  let limitRejected = false;
  let lastResetsAt: Date | null = null;
  let failure: string | null = null;
  /** How the session ends once `failure` is set: a billing refusal is final, anything else may be retried. */
  let failureReason: SessionEndReason = SessionEndReason.Error;
  /** The account refusal behind `failure`, when it is the account's. */
  let failureRefusal: AccountRefusal | null = null;
  /** What a model refusal behind `failure` rests on. */
  let failureBasis: ModelMarkBasis | null = null;
  /** The answer a failed re-check gave; every later re-check gives it again. */
  let haltOutput: HookJSONOutput | null = null;
  let markFinished: () => void = () => undefined;
  const finished = new Promise<void>((resolve) => {
    markFinished = resolve;
  });
  /** The latest of what claude printed on stderr, for the refusal when it reports no account. */
  let stderrTail = '';
  /** Closed without an `ended` event: the session starts claude again. */
  let closedForRetry = false;
  /** Messages sent before the prompt, which wait for the preflight and are lost if it fails. */
  const unsent: HeldMessage[] = [];

  const emit = (event: SessionEvent): void => {
    if (!ended) events.push(event);
  };
  /** A denial of a call whose result already came corrects the call at once. */
  const onDenied = (toolUseId: string, denial: ClaudeDenial): void => {
    for (const event of toolCalls.deny(toolUseId, denial)) emit(event);
  };
  const end = (reason: SessionEndReason, message: string | null, transientStart = false): void => {
    if (ended) return;
    for (const event of toolCalls.stopRuns()) emit(event);
    ended = true;
    toolCalls.clear();
    midTurn.stop();
    resolvePreflight(false);
    resolveVerified(false);
    input.end();
    if (!closedForRetry)
      events.push({
        type: 'ended',
        reason,
        message,
        // Claude Code died before the prompt went in: nothing ran, so the runner waits and tries again.
        ...(transientStart && !promptSent ? { beforeFirstTurn: true as const } : {}),
        ...(!promptSent ? { noPrompt: true as const } : {}),
        ...(failureRefusal && reason === SessionEndReason.AccountRefused
          ? { refusal: failureRefusal }
          : {}),
        ...(failureBasis && reason === SessionEndReason.ModelRefused
          ? { refusalBasis: failureBasis }
          : {}),
      });
    events.end();
    markFinished();
  };
  // Read through a function: TypeScript would otherwise keep the narrowing from before the awaits.
  // A recorded failure halts too: nothing more reaches claude while its halting answer is delivered.
  const halted = (): boolean => ended || stopRequested || failure !== null;
  /** The session ended or was refused while an await was pending. */
  const over = (): boolean => ended || failure !== null;
  const endReason = (): SessionEndReason => {
    if (failure) return failureReason;
    if (stopRequested) return 'stopped';
    return limitRejected ? 'rate_limited' : 'completed';
  };

  const settingsProblem = settingsRefusal(session, fixHint);
  if (settingsProblem) {
    log.error({ reason: settingsProblem.message }, rules.refusedLog);
    return endedSession(settingsProblem);
  }

  const listedTools = (): Promise<readonly string[]> =>
    currentToolNames(
      () => q.mcpServerStatus(),
      initTools,
      (error) => {
        log.debug({ err: String(error) }, 'mcp server tool list unavailable');
      },
    );
  const onSpawn = (p: number | null): void => {
    pid = p;
  };
  const recheckSettings = (what: string): HookJSONOutput => {
    if (haltOutput) return haltOutput;
    if (halted()) return {};
    const problem = settingsBillingProblem(session);
    if (!problem) return {};
    const message = `Billing check failed: ${problem}. ${what} ${fullAccess ? 'the settings' : "the project's settings"} during the session, which was stopped. ${fixHint}`;
    // Record the failure so every tool is denied and no prompt goes in now, answer the hook, and only
    // then close the process.
    failure = message;
    failureReason = SessionEndReason.BillingRefused;
    resolvePreflight(false);
    log.error({ reason: message }, rules.refusedLog);
    clock.setTimeout(() => {
      input.end();
      void settleWithin(clock, q.interrupt(), graceMs);
      abortController.abort();
    }, HALT_GRACE_MS);
    haltOutput = { continue: false, stopReason: message, decision: 'block', reason: message };
    return haltOutput;
  };
  // The prompt is not pushed yet: it goes in only after the billing preflight passes.
  const q = runQuery({
    prompt: input,
    options:
      session.profile === 'lane'
        ? buildQueryOptions(session.spec, {
            claudePath: opts.claudePath,
            pluginDir: session.pluginDir,
            abortController,
            billingVerified,
            listedTools,
            calls,
            beforeCall,
            onDenied,
            ...(session.transcriptDays === undefined
              ? {}
              : { transcriptDays: session.transcriptDays }),
            onSpawn,
            owedReply,
            isRefused: () => failure !== null,
            recheckSettings,
            onStderr: (chunk) => {
              stderrTail = (stderrTail + chunk).slice(-STDERR_KEPT_CHARS);
              log.debug({ stderr: chunk.slice(0, STDERR_LOG_CHARS) }, 'claude stderr');
            },
          })
        : exploreQueryOptions(session.spec, {
            claudePath: opts.claudePath,
            logger: opts.logger,
            gate: { verified: billingVerified, refused: () => failure !== null },
            abortController,
            onSpawn,
            listedTools,
            spawn: session.spawn,
            beforeCall,
            onDenied,
            recheckSettings,
            onSubagentReport,
            owedReply,
          }),
  });

  const refuse = (
    reason: SessionEndReason,
    message: string,
    refusal?: AccountRefusal,
    basis?: ModelMarkBasis,
  ): void => {
    failure = message;
    failureReason = reason;
    failureRefusal = refusal ?? null;
    failureBasis = basis ?? null;
    resolvePreflight(false);
    resolveVerified(false);
    log.error({ reason: message }, rules.refusedLog);
    input.end();
    void settleWithin(clock, q.interrupt(), graceMs);
    abortController.abort();
  };
  /**
   * A start that got no account. Plan refuses at once. A lane asks whether the account is signed in:
   * silence is not a sign-out, since a start under load can take minutes, so a start that is not the
   * last closes and the session starts another.
   */
  const noAccount = async (): Promise<void> => {
    if (session.profile === 'explore') {
      refuse(
        SessionEndReason.BillingRefused,
        `Claude Code reported no account within ${String(attempt.waitMs / 1_000)} s. ${rules.unsent}`,
      );
      return;
    }
    // The SDK errors the stream and rejects accountInfo() about the same tick, in either order. Let the pump
    // see how the stream ended before this decides to start again: a sandbox that cannot start is final
    // (the pump ends the session), and a keyed account has no await below to give the pump that turn.
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
    if (over()) return;
    // Only `claude auth status`, asked of the account's own config directory, says the account is
    // signed out. A keyed account has no sign-in to check, and a stop in the meantime wants no answer.
    const checkable = spec.account.kind === AccountKind.ClaudeSubscription && !stopRequested;
    const signIn: SignInState = checkable ? await session.signInCheck(spec.env) : 'unknown';
    if (over()) return;
    if (!attempt.last && !stopRequested && signIn !== 'signed_out') {
      // One slow start says nothing about the account: close this claude and let the session start another.
      // Nothing is logged of what it printed beyond its length; the refusal, if it comes, says it.
      log.warn(
        { printedChars: stderrTail.length, signIn },
        'claude reported no account; starting it again',
      );
      closedForRetry = true;
      end(SessionEndReason.Error, null);
      void settleWithin(clock, q.interrupt(), graceMs);
      abortController.abort();
      attempt.unanswered(stderrTail, unsent);
      return;
    }
    const { why, printed } = noAccountWhy(
      attempt.waitedMs,
      [...attempt.earlier, stderrTail],
      spec.account.harness,
    );
    // A signed-out subscription may answer nothing: the account waits for its sign-in, the lane doesn't fail.
    const signedOut = missingAccountRefusal(spec.account, why, printed, signIn);
    if (signedOut)
      refuse(SessionEndReason.AccountRefused, `${signedOut.message}. ${rules.unsent}`, signedOut);
    else {
      // An account that could not be read says nothing of the account: the start fails before the
      // prompt, and the runner waits and starts again without charging the run.
      log.error({ reason: why }, rules.refusedLog);
      end(
        SessionEndReason.Error,
        `Account check failed: ${why}. ${printed}. ${rules.unsent} ${fixHint}`,
        true,
      );
      input.end();
      void settleWithin(clock, q.interrupt(), graceMs);
      abortController.abort();
    }
  };
  /** Only a lane on a Claude plan has a usage meter to read; a keyed or cloud account has none. */
  const readsPlan =
    session.profile === 'lane' && spec.account.kind === AccountKind.ClaudeSubscription;
  /**
   * Reads the plan's own meter and emits it. The read is experimental in the SDK and may be slow or
   * missing, so a failure is logged and the session goes on without a reading.
   */
  const readPlan = async (): Promise<void> => {
    try {
      const answer = await settleWithin(
        clock,
        q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
        PLAN_USAGE_WAIT_MS,
      );
      const event = answer === undefined ? null : planUsageOf(answer);
      if (event !== null) emit(event);
    } catch (error) {
      log.debug({ err: String(error) }, 'plan usage unavailable');
    }
  };
  /**
   * Before the prompt: the account Claude Code loaded must match the project's billing mode. A named
   * function, not an IIFE: TypeScript reads an IIFE as running inline, and would narrow `ended` to false.
   */
  const preflightSteps = async (): Promise<void> => {
    account = await settleWithin(clock, q.accountInfo(), attempt.waitMs);
    // An account is what the event pump waits for; a start with none is decided below, after the sign-in check.
    if (account) settleAccountStep();
    if (rules.stopEndsAccountWait ? halted() : over()) return;
    if (!account) {
      await noAccount();
      return;
    }
    spec.onStartStep?.(StartStep.Agent);
    const refusal = checkAccount(spec.account, seenFrom(account), viaKeyHelper);
    if (refusal) {
      refuse(SessionEndReason.AccountRefused, `${refusal.message}. ${rules.unsent}`, refusal);
      return;
    }
    if (stopRequested) {
      // Stopped during the preflight: release the event pump, which waits on this before the first init.
      resolvePreflight(false);
      return;
    }
    // The builder's harness settings share one settings object with 10db's sandbox and ask rules, and a
    // value Claude Code refuses makes it skip the object whole. With none, 10db wrote every value itself.
    const laneSandbox = spec.sandbox ?? null;
    // An open chat's read profile is checked whatever else it carries, and so is the closed twin it falls back to.
    const openReads = laneSandbox?.openReads ?? null;
    if (
      laneSandbox !== null &&
      (harnessSettings || openReads !== null || attempt.closedBecause !== undefined)
    ) {
      const loaded = await settleWithin(clock, readLoadedSettings(q), LOADED_SETTINGS_WAIT_MS);
      const problem =
        openReads === null
          ? laneSettingsProblem(loaded, laneSandbox.askRules)
          : openReadsProblem(
              loaded,
              laneSandbox.askRules,
              openReads.scope === OpenReadsScope.Machine ? ENV_NAME_DENIES : [],
            );
      if (halted()) {
        resolvePreflight(false);
        return;
      }
      if (problem !== null && openReads !== null && laneSandbox.closedSettings !== null) {
        // Nothing has been sent: start again on today's closed profile, with the same resume id.
        log.warn(
          { reason: problem.text },
          'claude did not take the open read profile; starting again on the closed profile',
        );
        closedForRetry = true;
        end(SessionEndReason.Error, null);
        void settleWithin(clock, q.interrupt(), graceMs);
        abortController.abort();
        attempt.fellBack(problem.text, unsent);
        return;
      }
      if (problem !== null) {
        // A slow or unreadable answer says nothing about the builder's harness settings, so it doesn't point there.
        const said =
          problem.kind === SettingsProblemKind.Unanswered
            ? `10db could not confirm this session's sandbox: ${problem.text}. ${rules.unsent}`
            : `The lane's settings, which carry its sandbox and ask rules, are not in force: ${problem.text}. ${rules.unsent}`;
        refuse(
          SessionEndReason.SandboxRefused,
          harnessSettings && problem.kind === SettingsProblemKind.Skipped
            ? `${said} ${HARNESS_SETTINGS_HINT}`
            : said,
        );
        return;
      }
      spec.onStartStep?.(StartStep.Checks);
    }
    // A server an earlier run found signed out stays skipped from this cache, which is stale against the
    // builder's entry a keyed session reads. The file is deleted unread, before any server connects.
    const staleCache = staleNeedsAuthCache(spec.env);
    if (staleCache !== null) {
      try {
        await removeStaleNeedsAuthCache(staleCache);
      } catch (error) {
        log.warn(
          { errName: error instanceof Error ? error.name : 'unknown' },
          'claude needs-auth cache could not be removed',
        );
      }
    }
    // A plan session's connectors are read (cached) by a probe of their own; a read that fails or runs long
    // leaves them out and says so, never ending the session.
    let connectors: readonly ClaudeConnector[] = [];
    let connectorsMissing = false;
    let connectorsRefusedPath: string | null = null;
    let connectorsTurnedOff: string[] = [];
    // A repo that turns them off needs no read: the session takes none.
    const offByRepo = connectorsOffByRepo(spec, fullAccess);
    // Only a plan account has a claude.ai login; a keyed one never reads connectors, whatever the flag says.
    if (
      !offByRepo &&
      spec.claudeConnectors === true &&
      spec.account.kind === AccountKind.ClaudeSubscription &&
      opts.connectors !== undefined
    ) {
      const read = await settleWithin(
        clock,
        opts.connectors.list(spec.account.accountId, spec.env),
        CONNECTOR_WAIT_MS,
      );
      if (read === undefined || read === null) {
        connectorsMissing = true;
        connectorsRefusedPath = opts.connectors.refusedPath(spec.account.accountId);
        log.warn({}, 'claude.ai connectors were not read for this session');
      } else {
        const off = spec.claudeConnectorsOff ?? [];
        connectors = connectorsForSession(
          read,
          [
            ...Object.keys(spec.projectMcpServers),
            ...registeredYourNames(spec.yourMcpServers).keys(),
            CLAUDE_MCP_SERVER,
          ],
          off,
        );
        connectorsTurnedOff = read.filter((c) => off.includes(c.name)).map((c) => c.name);
      }
      spec.onStartStep?.(StartStep.Connectors);
      if (halted()) {
        resolvePreflight(false);
        return;
      }
    }
    const connectorNames = connectors.map((connector) => connector.name);
    let leftOut: string[];
    try {
      leftOut = Object.keys((await q.setMcpServers(buildMcpServers(spec, connectors))).errors);
    } catch (error) {
      // The error can quote the rejected config, which holds credentials; only its class is logged.
      log.error(
        { errName: error instanceof Error ? error.name : 'unknown' },
        'claude mcp servers could not be registered',
      );
      refuse(SessionEndReason.Error, rules.mcpUnregistered);
      return;
    }
    if (halted()) {
      resolvePreflight(false);
      return;
    }
    // Claude names the builder's servers as they were registered; notes and logs use 10db's names.
    const registered = registeredYourNames(spec.yourMcpServers);
    const yourNames = [...registered.values()];
    const repoLeftOut = leftOut.filter(
      (name) =>
        name !== CLAUDE_MCP_SERVER && !registered.has(name) && !connectorNames.includes(name),
    );
    const yourFailed = [...registered]
      .filter(([claudeName]) => leftOut.includes(claudeName))
      .map(([, name]) => name);
    const yourNeedAuth: string[] = [];
    const connectorsNeedAuth: string[] = [];
    if (yourNames.length > 0 || connectorNames.length > 0) {
      // Startup doesn't block, so a server that signs in with OAuth shows as `needs-auth` here, once.
      const status = await settleWithin(clock, q.mcpServerStatus(), MCP_STATUS_WAIT_MS);
      for (const server of status ?? []) {
        if (connectorNames.includes(server.name)) {
          if (server.status === 'needs-auth') connectorsNeedAuth.push(server.name);
          continue;
        }
        const name = registered.get(server.name);
        if (name === undefined || yourFailed.includes(name)) continue;
        if (server.status === 'needs-auth') yourNeedAuth.push(name);
        else if (server.status === 'failed') yourFailed.push(name);
      }
      if (halted()) {
        resolvePreflight(false);
        return;
      }
    }
    const logged = rules.failedServersLogTendb ? leftOut : [...repoLeftOut, ...yourFailed];
    if (logged.length > 0) log.warn({ servers: logged }, rules.failedServersLog);
    if (yourNeedAuth.length > 0) log.warn({ servers: yourNeedAuth }, 'your mcp servers need OAuth');
    const notes = [
      ...(attempt.closedBecause === undefined
        ? []
        : [
            `Note from 10db: This session's commands read only the project: Claude Code didn't take 10db's read settings (${attempt.closedBecause}).`,
          ]),
      ...(repoLeftOut.length > 0 ? [rules.failedServersNote(repoLeftOut)] : []),
      ...(offByRepo ? [CONNECTORS_OFF_BY_REPO_NOTE] : []),
      ...(connectorsMissing || connectorsNeedAuth.length > 0 || connectorsTurnedOff.length > 0
        ? [
            connectorsNote(
              connectorsMissing,
              connectorsNeedAuth,
              connectorsRefusedPath,
              connectorsTurnedOff,
            ),
          ]
        : []),
      ...(yourFailed.length + yourNeedAuth.length > 0
        ? [
            yourServersNote(
              yourFailed,
              yourNeedAuth,
              mcpSignInWhere(spec.env, opts.loginConfigDir?.() ?? null),
            ),
          ]
        : []),
    ];
    spec.onStartStep?.(StartStep.McpServers);
    // The plan's meter before the prompt is the baseline the turn's rise is measured from.
    if (readsPlan) {
      await readPlan();
      if (halted()) {
        resolvePreflight(false);
        return;
      }
    }
    input.push(
      userMessage(
        notes.length > 0 ? `${spec.prompt}\n\n${notes.join('\n')}` : spec.prompt,
        undefined,
        spec.images ?? [],
        // A lane's prompt always carries one: a turn that takes it lists it, so a prompt folded into a turn
        // Claude Code began itself never reads as one that took nothing (`own`).
        session.profile === 'lane' ? (session.spec.promptUuid ?? randomUUID()) : undefined,
      ),
    );
    promptSent = true;
    midTurn.sent(false);
    spec.onStartStep?.(StartStep.Prompt);
    resolvePreflight(true);
  };
  const preflight = async (): Promise<void> => {
    try {
      await preflightSteps();
    } finally {
      settleAccountStep();
    }
  };
  void preflight();

  /** On the first init: the credentials the CLI actually uses, after the repo's settings were applied. */
  function checkInit(init: SDKSystemMessage): void {
    if (session.profile === 'lane') logInit(log, init, account);
    // init has no plan field, so the preflight's account supplies apiProvider and subscriptionType.
    const credentials = checkInitCredentials(
      spec.account,
      init.apiKeySource,
      seenFrom(account ?? {}),
      viaKeyHelper,
    );
    if (credentials) {
      refuse(
        SessionEndReason.AccountRefused,
        `${credentials.message}. The session stopped at its first turn, before any tool ran.`,
        credentials,
      );
      return;
    }
    if (!modelMatches(spec.model, init.model)) {
      refuse(
        SessionEndReason.BillingRefused,
        `Model check failed: 10db asked for ${spec.model} but Claude Code runs ${init.model}. ${rules.modelCheckTail}`,
      );
      return;
    }
    resolveVerified(true);
  }

  let mcpStatusLogged = false;
  /**
   * Once, after a lane's first turn: MCP startup doesn't block init, so init often still says `pending`
   * for a server `npx` is downloading. Names and status only; the status's `config` holds header values.
   */
  const logMcpStatus = (): void => {
    if (session.profile !== 'lane' || mcpStatusLogged) return;
    mcpStatusLogged = true;
    q.mcpServerStatus().then(
      (servers) => {
        log.info(
          { mcpServers: servers.map((s) => ({ name: s.name, status: s.status })) },
          'claude session mcp status',
        );
      },
      (error: unknown) => {
        log.debug({ err: String(error) }, 'mcp server status unavailable');
      },
    );
  };

  const readContext = (): void => {
    q.getContextUsage({ detail: 'summary' }).then(
      (usage) => {
        emit(contextEvent(usage, CLAUDE_MCP_SERVER));
      },
      (error: unknown) => {
        log.debug({ err: String(error) }, 'context usage unavailable');
      },
    );
  };

  /** The commands the session offers, once it has started; a Claude Code that won't list them gives none. */
  const reportCommands = (): void => {
    Promise.resolve()
      .then(() => q.supportedCommands())
      .then(
        (commands) => {
          emit({ type: 'commands', commands: agentCommands(commands) });
        },
        (error: unknown) => {
          log.debug({ err: String(error) }, 'slash commands unavailable');
        },
      );
  };

  /**
   * Whether an assistant message has come yet: only the first can show the model was refused. A copy may run on
   * another model than the session it was made from, so what that one replied shows nothing.
   */
  let repliedYet =
    rules.resumeHasReplied && spec.resumeProviderSessionId !== null && spec.resumeAsCopy !== true;
  const pump = async (): Promise<void> => {
    try {
      for await (const msg of q) {
        if (failure) continue;
        midTurn.heard(msg);
        if (msg.type === 'assistant') {
          const firstReply = !repliedYet;
          repliedYet = true;
          const refusal = modelRefusalOf(msg, spec.model, firstReply);
          if (refusal) {
            // `init.model` echoes even a made-up ID, so only the first reply shows the account cannot run it.
            refuse(
              SessionEndReason.ModelRefused,
              `Claude Code reported that account "${spec.account.label}" cannot run the model ${spec.model}.`,
              undefined,
              refusal,
            );
            continue;
          }
          const problem = credentialProblem(msg.error);
          if (problem) {
            const refusal = {
              problem,
              message: `Claude Code reported ${String(msg.error)} for account "${spec.account.label}"`,
              seenIdentity: null,
            };
            refuse(SessionEndReason.AccountRefused, `${refusal.message}.`, refusal);
            continue;
          }
        }
        if (msg.type === 'system' && msg.subtype === 'init') {
          initTools = msg.tools;
          if (started) {
            // A later init (after a compaction or restart) is not checked again, but a lane logs a mode
            // other than the first init's, so a lane that left auto mode shows up.
            if (session.profile === 'lane' && msg.permissionMode !== firstInitMode) {
              log.info({ permissionMode: msg.permissionMode }, 'claude session permission mode');
            }
            if (rules.skipsLaterInit) continue;
          } else {
            if (!(await preflightOk)) continue;
            checkInit(msg);
            if (failure) continue;
            firstInitMode = msg.permissionMode;
            spec.onStartStep?.(StartStep.Init);
            started = true;
            reportCommands();
          }
        }
        // Claude Code can change mode mid-session, for example leaving auto mode after repeated classifier refusals.
        if (
          session.profile === 'lane' &&
          msg.type === 'system' &&
          msg.subtype === 'status' &&
          msg.permissionMode !== undefined
        ) {
          log.info({ permissionMode: msg.permissionMode }, 'claude session permission mode');
        }
        // Auto mode's refusals reach the lane's owner as an event; the run goes on, the agent told.
        if (
          session.profile === 'lane' &&
          msg.type === 'system' &&
          msg.subtype === 'permission_denied'
        ) {
          const call = deniedCallOf(msg, calls);
          if (call !== null) {
            emit({ type: 'judge_denied', call });
            onDenied(call.toolUseId, judgeDenial(call, spec.policy.attended));
          }
          continue;
        }
        for (const event of mapSdkMessage(msg, { pid, stream, calls: toolCalls })) {
          if (event.type === 'turn_complete') {
            totals.inputTokens += event.inputTokens;
            totals.outputTokens += event.outputTokens;
            totals.cachedTokens += event.cachedTokens;
            totals.cacheWriteTokens += event.cacheWriteTokens;
            limitRejected = false;
            // Read before the event goes out: the runner may stop the session on it, closing the query.
            if (readsPlan) await readPlan();
            const text = joinReplies(beforeNudge, event.text);
            beforeNudge = undefined;
            // A turn's result is that turn's tokens, summed here; its calls are the session's already.
            emit({
              ...event,
              ...(text === '' ? {} : { text }),
              inputTokens: totals.inputTokens,
              outputTokens: totals.outputTokens,
              cachedTokens: totals.cachedTokens,
              cacheWriteTokens: totals.cacheWriteTokens,
            });
            logMcpStatus();
          } else if (event.type === 'rate_limit') {
            if (rules.rejectedLimitEnds && event.status === 'rejected') limitRejected = true;
            if (event.resetsAt) lastResetsAt = event.resetsAt;
            emit(
              event.resetsAt || !rules.fillsResetsAt ? event : { ...event, resetsAt: lastResetsAt },
            );
          } else if (event.type === 'background_tasks') {
            emit({
              ...event,
              tasks: event.tasks.map((task) =>
                midTurn.movedTask(task.id) ? { ...task, moved: true as const } : task,
              ),
            });
          } else {
            emit(event);
          }
        }
        if (msg.type === 'assistant') readContext();
      }
      if (session.profile === 'lane' && !started) await accountStep;
      end(endReason(), failure);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (
        session.profile === 'lane' &&
        sandboxed &&
        !started &&
        !failure &&
        !stopRequested &&
        message.includes(SANDBOX_SETTINGS_ERROR)
      ) {
        // Final, whatever the account says: a start again would meet the same sandbox.
        log.error({ reason: message }, 'claude session sandbox refused');
        const said = `The lane sandbox could not start: ${message.split('\n')[0] ?? message}`;
        // The builder's harness settings are in the settings Claude Code refused, and are the part they can change.
        end(
          SessionEndReason.SandboxRefused,
          harnessSettings ? `${said}. ${HARNESS_SETTINGS_HINT}` : said,
        );
        return;
      }
      if (session.profile === 'lane' && !started) await accountStep;
      if (failure) end(failureReason, failure);
      else if (stopRequested) end('stopped', null);
      else end('error', message, true);
    }
  };
  void pump();

  const push = (text: string, images: readonly ShapeImage[], uuid: string | undefined): void => {
    // Only a message somebody sent carries a uuid; 10db's own nudges wait for the turn's next round.
    const midway = midTurn.sent(uuid !== undefined);
    if (!midway || uuid === undefined || !owesReply(text)) {
      input.push(userMessage(text, 'next', images, uuid));
      return;
    }
    replies.sent(uuid, text);
    input.push(userMessage(withMidTurnNote(text), 'next', images, uuid));
  };

  return {
    events,
    send(text, images = [], uuid) {
      if (halted()) return;
      // Never ahead of the prompt: a message sent during the preflight waits for it, and is dropped if it fails.
      if (promptSent) {
        push(text, images, uuid);
        return;
      }
      unsent.push({ text, images, uuid });
      void preflightOk.then((ok) => {
        if (ok && !halted()) push(text, images, uuid);
      });
    },
    async interrupt() {
      if (halted() || (!rules.interruptsBeforePrompt && !promptSent)) return null;
      // Read before it goes out: the report of what it ended may come before it settles.
      toolCalls.interrupting();
      // The turn ends now, so nothing is moved to the background for it.
      midTurn.interrupted();
      return interruptReceipt(await settleWithin(clock, q.interrupt(), graceMs));
    },
    async stopTask(taskId) {
      if (halted()) return;
      await settleWithin(clock, q.stopTask(taskId), graceMs);
    },
    async stop() {
      if (ended) return;
      stopRequested = true;
      midTurn.stop();
      // A stop wants no retry or refusal: release the event pump if it waits for the account check.
      settleAccountStep();
      input.end();
      await settleWithin(clock, q.interrupt(), graceMs);
      const abortTimer = clock.setTimeout(() => {
        abortController.abort();
      }, graceMs);
      const forceTimer = clock.setTimeout(() => {
        end('stopped', 'claude did not exit after it was aborted');
      }, graceMs * 2);
      await finished;
      abortTimer.cancel();
      forceTimer.cancel();
    },
    async setModel(model) {
      if (halted()) return;
      await q.setModel(model);
    },
  };
}

/** A lane's first init, logged: the billing it runs on. Never email or organization. */
function logInit(log: Logger, init: SDKSystemMessage, account: AccountInfo | undefined): void {
  log.info(
    {
      apiKeySource: init.apiKeySource,
      apiProvider: account?.apiProvider,
      subscriptionType: account?.subscriptionType,
      claudeCodeVersion: init.claude_code_version,
      model: init.model,
      // The mode in effect, which is `default` where auto mode is unavailable whatever was asked for.
      permissionMode: init.permissionMode,
    },
    'claude session billing',
  );
}

/**
 * The session on the closed twin of its sandbox profile: what an open chat falls back to when Claude Code
 * doesn't report the open one in force. A session with no twin is returned as it is.
 */
function onClosedProfile(session: ClaudeSession): ClaudeSession {
  const sandbox = session.spec.sandbox;
  if (sandbox === null || sandbox.closedSettings === null) return session;
  const closed = {
    ...sandbox,
    settings: sandbox.closedSettings,
    openReads: null,
    closedSettings: null,
  };
  return session.profile === 'lane'
    ? { ...session, spec: { ...session.spec, sandbox: closed } }
    : { ...session, spec: { ...session.spec, sandbox: closed } };
}

/**
 * A session that starts Claude Code again when a start gets no account from it, up to one start per
 * wait in `starts`. A slow start (a lane runs at background priority) is not a signed-out account: only
 * the last start's silence is refused. A start that closes for another emits no event, so the caller
 * sees one session; messages sent meanwhile go to the next start, and a stop in between ends it as
 * stopped.
 */
export function startClaudeSession(
  session: ClaudeSession,
  deps: ClaudeSessionDeps,
  runQuery: QueryFn,
  starts: StartPlan,
): SessionHandle {
  const attempts = starts.waitsMs.length;
  const log = deps.logger.child(logFields(session));
  const events = createChannel<SessionEvent>();
  /** What each start that got no account printed. */
  const printed: string[] = [];
  /** Why the open read profile was dropped, once a start found Claude Code not running it; later starts are closed. */
  let closedBecause: string | undefined;
  /** Set by a start that closed for another; its unsent messages grow while the next one is made. */
  let pending: { readonly unsent: HeldMessage[] } | null = null;
  let stopRequested = false;
  let current: SessionHandle | null = null;
  // Read through a function: TypeScript would otherwise keep the narrowing from the assignments.
  const closedStart = (): { readonly unsent: HeldMessage[] } | null => pending;
  const stopAsked = (): boolean => stopRequested;
  const clock = deps.clock ?? systemClock;
  /** Wakes the pause between two starts early; a stop does. */
  let wake: () => void = () => undefined;
  const pause = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      const timer = clock.setTimeout(resolve, ms);
      wake = () => {
        timer.cancel();
        resolve();
      };
    });
  const settled = (async () => {
    let carried: readonly HeldMessage[] = [];
    let closedStarts = 0;
    for (let number = 1; number <= attempts; number += 1) {
      pending = null;
      const handle = startSession(
        closedBecause === undefined ? session : onClosedProfile(session),
        deps,
        runQuery,
        {
          ...(closedBecause === undefined ? {} : { closedBecause }),
          fellBack: (problem, unsent) => {
            closedBecause = problem;
            pending = { unsent: [...unsent] };
          },
          earlier: [...printed],
          waitedMs: starts.waitsMs.slice(0, number),
          waitMs: starts.waitsMs[number - 1] ?? 0,
          last: number === attempts,
          unanswered: (text, unsent) => {
            printed.push(text);
            pending = { unsent: [...unsent] };
          },
        },
      );
      current = handle;
      for (const held of carried) handle.send(held.text, held.images, held.uuid);
      for await (const event of handle.events) events.push(event);
      const closed = closedStart();
      if (!closed) break;
      if (closedBecause !== undefined && closedStarts === 0) {
        // The fallback is one more start, not a retry: nothing waited on an account, so no pause and no count.
        closedStarts += 1;
        number -= 1;
        if (stopAsked()) {
          events.push({ type: 'ended', reason: SessionEndReason.Stopped, message: null });
          break;
        }
        carried = closed.unsent;
        continue;
      }
      if (!stopAsked()) {
        // Back off before the next start: a Mac that is too loaded to start Claude Code in time needs a moment.
        log.info({ starts: number }, 'claude session starts again');
        await pause(starts.backoffMs[number - 1] ?? 0);
      }
      if (stopAsked()) {
        events.push({ type: 'ended', reason: SessionEndReason.Stopped, message: null });
        break;
      }
      // Read after the pause: a message sent during it waits in the same list.
      carried = closed.unsent;
    }
    events.end();
  })();
  return {
    events,
    send(text, images = [], uuid) {
      const waiting = closedStart();
      if (waiting) waiting.unsent.push({ text, images, uuid });
      else current?.send(text, images, uuid);
    },
    // Between two starts no turn runs, so there is nothing to interrupt.
    interrupt: () => (closedStart() || !current ? Promise.resolve(null) : current.interrupt()),
    // Between two starts nothing runs, so there is no run to stop.
    stopTask: (taskId) =>
      closedStart() ? Promise.resolve() : (current?.stopTask?.(taskId) ?? Promise.resolve()),
    async stop() {
      stopRequested = true;
      wake();
      await current?.stop();
      await settled;
    },
    // Between two starts the next start is made from the session, so the pick waits for it.
    setModel: (model) => (closedStart() || !current ? Promise.resolve() : current.setModel(model)),
  };
}

export interface ShapeSessionDeps extends ClaudeSessionDeps {
  readonly query: QueryFn;
  /** Starts Claude Code as the daemon's own child and tells its pid, so the session's commands can be watched. */
  readonly spawn?: ExploreSpawn;
}

/**
 * One conversation's Claude Code session. It proves the account before the first message, as a lane
 * does, and reports the same events; `interrupt` ends the running turn and leaves the session open.
 */
export function startShapeSession(spec: ExploreSessionSpec, deps: ShapeSessionDeps): SessionHandle {
  return startClaudeSession(
    { profile: 'explore', spec, ...(deps.spawn === undefined ? {} : { spawn: deps.spawn }) },
    deps,
    deps.query,
    EXPLORE_STARTS,
  );
}
