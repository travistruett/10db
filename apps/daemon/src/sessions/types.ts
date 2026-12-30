import type { JudgeKind, Provider } from '@10db/contracts';
import type {
  AccountId,
  ContextParts,
  ConversationId,
  AccountRefusal,
  DeniedBy,
  Effort,
  ModelMarkBasis,
  SessionId,
  SupportedAccountKind,
  ToolCallView,
  TrustPolicy,
  WorkstreamId,
} from '@10db/contracts';
import type { AccountExpectation } from '../environment';
import type { RequiredChecks } from '../github';
import type { WebSearchMode } from './codex-generated/ts/WebSearchMode';
import type { GuardVerdict } from '../guard';
import type {
  LaneSandboxSpec,
  SandboxedMcpServer,
  SkillOverrides,
  YourMcpServer,
} from '../sandbox';
import type { SeenAccount } from './account-check';
import type { ClaudeOAuth } from './claude-oauth';
import type { AgentCapabilities } from './capabilities';
import type { McpAuthState } from './codex-mcp-auth';
import type { RemoteMcpServer } from './project-mcp';
import type { StartStep } from './start-steps';
import type { TakeoverCommand, TakeoverSpec } from './takeover-command';
import type { DeniedCall, PatchHunk, ReportedMode } from '../trust';

export interface ToolRequest {
  readonly toolName: string;
  readonly input: Record<string, unknown>;
  readonly toolUseId: string | null;
  /**
   * Claude Code's auto-mode classifier blocked the call and handed it to a person. No stored grant or
   * carried allowance may answer it.
   */
  readonly escalated: boolean;
  readonly signal: AbortSignal;
  /**
   * The hook's `cwd` for this same call, where a relative path is read from. An earlier Bash call's
   * `cd` moves it off the lane's copy. Absent where no hook ran for the call.
   */
  readonly cwd?: string;
  /**
   * Every tool name the session's init message listed, project MCP tools included. A card for a project
   * MCP tool offers "every tool of this server" over the ones listed here. Absent where the adapter has none.
   */
  readonly listedTools?: readonly string[];
  /**
   * The call waits on its card inside the PreToolUse hook, which Claude Code cancels at its timeout
   * or with the turn: the card is withdrawn with `signal` then, in a lane too.
   */
  readonly cardGoesWithCall?: boolean;
  /**
   * The branch a chat's push or pull request leaves from, which the call's input doesn't say: its card
   * names it. Absent for every other call, and where the folder is on none.
   */
  readonly branch?: string;
  /**
   * The checks of the pull request a chat's merge names, as they stood when it was asked: null when 10db
   * couldn't read them. Its card says them. Absent for every other call.
   */
  readonly checks?: RequiredChecks | null;
}

export type ToolDecision =
  | {
      readonly behavior: 'allow';
      readonly updatedInput?: Record<string, unknown>;
      /**
       * 10db already ran the call for the builder (a pass's allowed commit, push or merge), and
       * `updatedInput` replays it. An agent whose hook can't change a call is told this instead.
       */
      readonly ranForBuilder?: {
        readonly command: string;
        readonly exitCode: number;
        readonly output: string;
      };
    }
  | {
      readonly behavior: 'deny';
      readonly message: string;
      readonly interrupt?: boolean;
      /** The builder, on a card's Deny; 10db for every other refusal. */
      readonly by: DeniedBy;
    };

/** What `~/.codex/config.toml` sets for a server that only Codex applies; null or empty when unset. */
export interface CodexServerExtras {
  readonly enabledTools: readonly string[] | null;
  readonly disabledTools: readonly string[];
  readonly startupTimeoutSec: number | null;
  readonly toolTimeoutSec: number | null;
  /** A remote server's `oauth` client in `config.toml`, as Codex takes it; null where none of its keys is set. */
  readonly oauth: CodexOAuthClient | null;
  readonly scopes: readonly string[] | null;
  readonly oauthResource: string | null;
  /** The `oauth` keys `config.toml` sets that Codex sessions don't get, as `oauth.<key>`; names only, never a value. */
  readonly unused: readonly string[];
}

/** The public keys of a `config.toml` server's `oauth` table that 10db hands Codex. */
export interface CodexOAuthClient {
  readonly clientId?: string;
  readonly callbackPort?: number;
  readonly callbackUrl?: string;
}

/** A repo MCP server as a session takes it: a stdio server only as its launch under the lane sandbox. */
export type SessionMcpServer = SandboxedMcpServer | RemoteMcpServer;

/** One of the builder's own MCP servers as a session takes it: how to connect, and what only Codex applies. */
export interface YourSessionServer {
  /** A stdio server is 10db's launch from the builder's home; a remote one is its url and headers. */
  readonly connect: YourMcpServer | RemoteMcpServer;
  /**
   * The name a Claude session registers it under, when not 10db's: a plugin's remote server, as Claude Code
   * names it, so the builder's own sign-in is found. Codex and every 10db surface use 10db's name.
   */
  readonly claudeName: string | null;
  /** Claude Code's `oauth` block for a remote server, as the approval covered it. */
  readonly claudeOAuth: ClaudeOAuth | null;
  readonly codex: CodexServerExtras;
}

/** The web search modes 10db sends Codex; `cached` and `indexed` are never among them. */
export type CodexWebSearch = Extract<WebSearchMode, 'live' | 'disabled'>;

/** Default: what no allow rule covers asks 10db. Auto: Claude Code's classifier decides first. */
export type LanePermissionMode = 'default' | 'auto';

/** A session's setup as the adapters take it: the plugin dirs Claude loads, the skill roots Codex lists. */
export interface SessionSetupDirs {
  readonly plugins: readonly string[];
  readonly skillRoots: readonly string[];
  /** How Claude lists the setup's skills (`SessionSetup.skillOverrides`); Codex has no such setting. */
  readonly skillOverrides: SkillOverrides;
}

/** Which kind of session an `AgentSessionSpec` opens: a task's lane, or the engine's attended conversation. */
export const AgentProfileKind = { Lane: 'lane', Explore: 'explore' } as const;
export type AgentProfileKind = (typeof AgentProfileKind)[keyof typeof AgentProfileKind];

export interface AgentSessionCore {
  readonly sessionId: SessionId;
  /** The conversation the session runs: Plan's, a task's thread, or null for a lane whose task has none. */
  readonly conversationId: ConversationId | null;
  readonly cwd: string;
  /** The first message; later ones come from `send`. */
  readonly prompt: string;
  /** Pictures that go with the first message as image blocks. */
  readonly images?: readonly ShapeImage[];
  /**
   * The client uuid the prompt carries, when it holds a builder message: the turn that takes it lists
   * it (Claude Code's `user_message_uuids`, the `clientId` of Codex's user message item), the evidence
   * it was consumed (Workbench spec §6.3).
   */
  readonly promptUuid?: string;
  readonly model: string;
  readonly effort: Effort;
  readonly resumeProviderSessionId: string | null;
  /**
   * The session starts as a copy of the one it resumes: it goes on under an id of its own, which `started`
   * reports, and the other is left as it was, a turn it has under way included.
   */
  readonly resumeAsCopy?: boolean;
  readonly env: Readonly<Record<string, string>>;
  /** The account the session must prove it is, before its prompt (accounts spec §5). */
  readonly account: AccountExpectation;
  /**
   * The project's and the builder's instructions, read when the session started (`session-setup`). A
   * lane takes them as its custom system prompt, Plan after its own; Codex as developer instructions.
   */
  readonly instructions?: string | null;
  /**
   * What the lane sandbox kept of the session's setup: Claude's plugin dirs and Codex's skill roots.
   * Absent without a sandbox.
   */
  readonly setup?: SessionSetupDirs;
  /**
   * How long the guard hook waits on 10db for one call, a card's wait on the builder included: the builder's
   * human wait plus five minutes. Absent, the `/mcp` tool wait.
   */
  readonly hookWaitMs?: number;
  /** Told as each step of the start finishes, so the time from Send to the first word can be read. */
  readonly onStartStep?: (step: StartStep) => void;
  readonly mcp: {
    readonly url: string;
    readonly token: string;
    readonly toolTimeoutMs: number;
  };
  /**
   * The lane sandbox: Claude Code runs the session's commands under its profile, loads no settings
   * file and asks before every call no allow rule covers. Null, the session runs unsandboxed (a lane)
   * or has no Bash (an explore session).
   */
  readonly sandbox: LaneSandboxSpec | null;
  /**
   * What the session is held to, whoever judges it (trust line §3): the limits, its environment, the
   * coordination lines of its surface and whether a person is in it. Claude renders it for auto mode.
   */
  readonly policy: TrustPolicy;
  /**
   * Codex's web search for this thread: `live` with the Web switch on, run on OpenAI's servers; its web tool is
   * judged through the hook, a search Codex runs itself is not; `disabled` with it off, as when absent. Claude ignores it: its web is
   * WebSearch and WebFetch, judged through the hook.
   */
  readonly webSearch?: CodexWebSearch;
  /** The repo's approved MCP servers, already expanded; passed next to 10db's server. */
  readonly projectMcpServers: Readonly<Record<string, SessionMcpServer>>;
  /**
   * The repo's hooks the builder approved by hash, as Claude Code's `hooks` setting; a sandboxed Claude
   * session runs them after the builder's own. Absent or null for none. Codex ignores it.
   */
  readonly projectHooks?: Readonly<Record<string, unknown>> | null;
  /**
   * The builder's own approved MCP servers, passed after the project's and before 10db's. They run outside
   * the sandbox with the builder's access, so no allow rule ever names their tools: each call is judged.
   */
  readonly yourMcpServers: Readonly<Record<string, YourSessionServer>>;
  /**
   * Whether a Claude plan session takes the builder's claude.ai connectors: the Your MCP servers switch is
   * on and the account is a plan; absent reads as off. They act outside the sandbox with the builder's access, so each call is
   * judged like the builder's own servers'. Other agents and accounts ignore it.
   */
  readonly claudeConnectors?: boolean;
  /** The connectors, by the name Claude Code reports, off for the project in Settings › MCP Servers or Claude Code: never taken. */
  readonly claudeConnectorsOff?: readonly string[];
  /**
   * Keeps the connectors in a repo whose `.claude/settings.json` turns them off: set only by a job of 10db's
   * own whose connector the builder chose for the project (the Linear reporter). Otherwise a Claude plan
   * session in such a repo takes none and says why.
   */
  readonly claudeConnectorsDespiteRepo?: boolean;
  /**
   * Runs before every tool call, before permission rules. An explore session's call also names the
   * subagent that made it; a lane's guard answers a plain `GuardVerdict`, which is a `ShapeVerdict`.
   */
  preToolUse(req: ShapeToolRequest): ShapeVerdict;
  /**
   * The session's judge, for a call `preToolUse` left open (a bare `allow`): 10db's judge on a `tendb` session.
   * Its answer replaces the guard's; one that throws denies. Absent, the guard's answer stands.
   */
  readonly judgeCall?: (req: JudgedCallRequest) => Promise<GuardVerdict>;
  /**
   * Whether a running command or subagent may be moved to the background, so a message sent behind it is
   * read; asked right before the move. Absent, a lane's may and any other session's may not. Claude only.
   */
  readonly mayBackground?: (req: ShapeToolRequest) => boolean;
  /** Called for questions and for tool calls no allow rule covers. */
  canUseTool(req: ToolRequest): Promise<ToolDecision>;
  /** Runs after a call has returned, with its result: how the daemon measures what a Read added. */
  readonly postToolUse?: (req: ShapeToolResult) => void;
  /** Runs when a call failed: what the daemon counted for a Read that returned nothing comes back. */
  readonly toolFailed?: (req: ShapeToolRequest) => void;
}

/** A task's session: one workstream's sequence-th run. */
interface LaneProfile {
  readonly kind: typeof AgentProfileKind.Lane;
  readonly workstreamId: WorkstreamId;
  readonly sequence: number;
  readonly allowedTools: readonly string[];
  /** Built-in tools the lane starts without (`laneRefusedTools`). Claude only: Codex ignores them. */
  readonly disallowedTools?: readonly string[];
  /**
   * The permission mode a sandboxed session runs in, read from the app-wide setting when the session
   * starts. Unset means the adapter's default. An unsandboxed session always runs in `default`.
   */
  readonly lanePermissionMode?: LanePermissionMode;
}

/**
 * A Shape conversation's session (Shape spec §5.1, §5.2): it loads no settings or plugins, has no
 * lane, claim or area, and runs in `default` mode. Its commands run in a read-only lane sandbox; a
 * call its PreToolUse hook doesn't settle reaches `canUseTool`, the lanes' permission broker.
 */
export interface ExploreProfile {
  readonly kind: typeof AgentProfileKind.Explore;
  /** Who judges the session's calls (`capabilities.judge`): native runs it in auto mode; rules where absent. */
  readonly judge?: JudgeKind;
  /** Appended to Claude Code's own system prompt. */
  readonly systemPrompt: string;
  /** The built-in tools the session has; every other built-in is left out. */
  readonly tools: readonly string[];
  /** Calls approved without a prompt: the read tools and the Shape tools. */
  readonly allowedTools: readonly string[];
  readonly disallowedTools: readonly string[];
  readonly agents: Readonly<Record<string, ShapeAgentDefinition>>;
  /**
   * Whether the agent keeps each file's earlier versions so the builder can rewind it: a session that edits
   * files (a chat) turns it on; Plan, which edits none, leaves it off. Claude only; Codex keeps none.
   */
  readonly fileCheckpointing?: boolean;
}

/** Everything an adapter needs to open a session: the core every session shares, and what it is for. */
export type LaneSessionSpec = AgentSessionCore & {
  readonly profile: LaneProfile;
  /**
   * The project's harness settings for the session's agent. A Claude lane's are its settings JSON, parsed,
   * passed inline with 10db's own keys kept (`claude-query-options.ts`); a Codex lane's are
   * its `CodexHarnessSettings`, whose feature switches go into the thread's config under 10db's own
   * (`codex-lane-config.ts`). Absent or null for none.
   */
  readonly harnessSettings?: Readonly<Record<string, unknown>> | null;
};
/**
 * How a chat the builder turned Full access on for runs: as Claude Code does in a terminal, outside 10db's
 * sandbox (decision `2026-11-24-a-chat-the-builder-turns-full-access-on-for-runs-as-claude-code-does.md`).
 * Only a chat's spec can carry it: a lane's type has no such field, and the adapter still refuses an
 * unsandboxed lane.
 */
export interface FullAccessSettings {
  /** Claude Code's own permission mode: 'auto' where auto mode runs and no key is in the env, else 'default'. */
  readonly permissionMode: 'auto' | 'default';
  /** The API-key account's Keychain helper; ANTHROPIC_API_KEY is then left out of the env. */
  readonly apiKeyHelper: string | null;
  /** CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1: a key is in the env (Bedrock key). */
  readonly scrub: boolean;
  /** The account's config folder is the builder's default one, so Claude Code loads the builder's setup itself. */
  readonly ownSetup: boolean;
}

export type ExploreSessionSpec = AgentSessionCore & {
  readonly profile: ExploreProfile;
  /**
   * Set only for a Full access chat; absent, the session runs in 10db's sandbox as Plan's does. A Codex chat's
   * carries it as a flag alone: the mode, helper and scrub are Claude's.
   */
  readonly fullAccess?: FullAccessSettings;
  /**
   * The window, in tokens, past which the agent compacts the session itself; a smaller model window caps it. The
   * agent's own where absent. Only an agent whose capabilities say `raisesContextWindow` reads it.
   */
  readonly contextWindow?: number;
};
export type AgentSessionSpec = LaneSessionSpec | ExploreSessionSpec;

/**
 * A call the session judge sees: the hook's call, its tool use id (null where the agent named none), the
 * hook's signal, and the `apply_patch` hunk a Codex edit came from.
 */
export type JudgedCallRequest = Omit<ShapeToolRequest, 'toolUseId'> & {
  readonly toolUseId: string | null;
  readonly signal: AbortSignal;
  readonly hunk: PatchHunk | null;
};

/** A tool call as a Shape session's PreToolUse hook sees it; `agentId` is set only inside a subagent. */
export interface ShapeToolRequest {
  readonly toolName: string;
  readonly input: unknown;
  readonly agentId?: string | undefined;
  readonly agentType?: string | undefined;
  /** The hook's `cwd`: where the call runs, which an earlier Bash call's `cd` may have moved. */
  readonly cwd?: string | undefined;
  /** The call's id, as the agent's hook names it; what a skip of it is recorded by. */
  readonly toolUseId?: string | undefined;
  /**
   * The permission mode the agent reported with this call: Claude Code's `auto`, or anything else.
   * Absent where the agent reports none (Codex, the fake, a Plan session until it runs in auto mode).
   */
  readonly reportedMode?: ReportedMode;
  /**
   * Every file of the Codex `apply_patch` call this edit is one path of, with what the patch does to it. One
   * refused path refuses the whole patch, so the hook hears of the paths after it only here.
   */
  readonly patch?: readonly PatchedFile[] | undefined;
  /** What that patch does to this edit's own file; null or absent for every other call. */
  readonly hunk?: PatchHunk | null | undefined;
}

/** One run of a file's lines that a patch replaces: the lines it expects there, and the ones it leaves. */
export interface PatchChunk {
  readonly old: readonly string[];
  readonly new: readonly string[];
}

/** What a patch does to one file, as text: the whole of a file it adds, or the runs of lines it replaces. */
export type PatchChange =
  | { readonly kind: 'write'; readonly content: string }
  | { readonly kind: 'lines'; readonly chunks: readonly PatchChunk[] };

/** One file of a patch, by the path its edit is judged on. `change` is null for a delete, a move or a body 10db can't read. */
export interface PatchedFile {
  readonly path: string;
  readonly change: PatchChange | null;
}

/** A tool call that has run, as a Shape session's PostToolUse hook sees it, with what it returned. */
export interface ShapeToolResult extends ShapeToolRequest {
  readonly response: unknown;
}

/**
 * What a Shape session's PreToolUse hook answers. An allowed call may run with `updatedInput` instead
 * of what the model wrote: how 10db stamps a reviewer's report with the subagent's type.
 */
export type ShapeVerdict =
  | GuardVerdict
  | { readonly decision: 'allow'; readonly updatedInput: Record<string, unknown> };

/**
 * A subagent, passed to Claude Code as a programmatic agent. With no `model` it runs on the session's
 * own; the session may still name one per call (the Agent tool's `model`).
 */
export interface ShapeAgentDefinition {
  readonly description: string;
  readonly prompt: string;
  readonly tools: readonly string[];
  /** A model alias or full ID; absent means the session's own. */
  readonly model?: string;
}

export const SessionEndReason = {
  Completed: 'completed',
  Stopped: 'stopped',
  Error: 'error',
  RateLimited: 'rate_limited',
  /** The credentials or the repo's settings failed a billing check; trying again cannot change that. */
  BillingRefused: 'billing_refused',
  /** Claude Code is not the account it should be, or its credentials failed; the account is paused. */
  AccountRefused: 'account_refused',
  /** Claude Code could not start the session's sandbox; trying again cannot change that. */
  SandboxRefused: 'sandbox_refused',
  /** The account cannot run the model the session asked for; another model on the same account can. */
  ModelRefused: 'model_refused',
} as const;
export type SessionEndReason = (typeof SessionEndReason)[keyof typeof SessionEndReason];

export const PlanStepStatus = {
  Pending: 'pending',
  InProgress: 'in_progress',
  Completed: 'completed',
} as const;
export type PlanStepStatus = (typeof PlanStepStatus)[keyof typeof PlanStepStatus];

/** One step of the plan an agent keeps for its turn: Claude's todo list, Codex's turn plan. */
export interface PlanStep {
  readonly text: string;
  readonly status: PlanStepStatus;
}

/** A slash command the agent offers in the session. */
export interface AgentCommand {
  readonly name: string;
  readonly description: string;
  readonly argumentHint?: string;
}

/** How a turn ended: normally, at the session's turn limit, or with an error (including a spent budget). */
export type TurnResult = 'success' | 'max_turns' | 'error';

export type SessionEvent =
  | { readonly type: 'started'; readonly providerSessionId: string; readonly pid: number | null }
  /** What the session is saying, for the live line; a tool call's activity comes from its `tool_call`. */
  | { readonly type: 'activity'; readonly kind: 'text'; readonly summary: string }
  /** Text the agent is writing; `offset` is the item's JS string length before this piece. */
  | {
      readonly type: 'text_delta';
      readonly itemId: string;
      readonly offset: number;
      readonly text: string;
    }
  /** Reasoning the agent shows as it thinks, offset as a text delta is. */
  | {
      readonly type: 'reasoning_delta';
      readonly itemId: string;
      readonly offset: number;
      readonly text: string;
    }
  /** A finished message: the whole text its deltas built. */
  | { readonly type: 'message'; readonly itemId: string; readonly text: string }
  /**
   * A tool call as it starts, changes and finishes, each time whole. `appended` is the output this
   * update added, when it came from a stream of output.
   */
  | {
      readonly type: 'tool_call';
      readonly call: ToolCallView;
      readonly appended?: string;
      /**
       * News of a call that may have returned long ago, in a turn since ended: a subagent's run. It
       * is stored over the call's item, and is no output of the running turn.
       */
      readonly later?: boolean;
      /**
       * A call shown while its input still streams, or ended before its use came: the runner records
       * it but never counts it as the call's first sighting.
       */
      readonly provisional?: true;
      /** On a finished call, what its view cut off: the whole output, or the edit's whole patch. */
      readonly full?: ToolCallFull;
    }
  /** The slash commands the session offers, replacing the last list. */
  | { readonly type: 'commands'; readonly commands: readonly AgentCommand[] }
  /** The agent's plan for its turn, replacing the last one. */
  | { readonly type: 'plan_update'; readonly steps: readonly PlanStep[] }
  | {
      readonly type: 'context';
      readonly percentage: number;
      readonly totalTokens: number;
      readonly maxTokens: number;
      /** What the window holds; absent from an agent that doesn't say. */
      readonly parts?: ContextParts;
      /** The session loaded every connected tool at its start, not as each is needed. */
      readonly toolsUpFront?: true;
    }
  | {
      readonly type: 'turn_complete';
      /** How the turn ended; absent counts as `success`. */
      readonly result?: TurnResult;
      /** What the model wrote in the turn's last message, when it wrote any (capped by the adapter). */
      readonly text?: string;
      /**
       * The client uuids of the messages the turn was handed and ended without taking, which the agent
       * dropped and will never run (Codex). Absent when there are none, or when the turn ended for the
       * handle's own `interrupt`, whose caller pushes again what its receipt does not name.
       */
      readonly dropped?: readonly string[];
      /**
       * The agent began the turn itself, on a notice that background work ended, and took no message in it: what
       * it was sent waits for a turn of its own. A resumed session runs such a turn ahead of its first message
       * when its last process was closed with work still running. Claude Code only.
       */
      readonly own?: true;
      /** Input tokens, cache writes among them; cache reads are `cachedTokens`. */
      readonly inputTokens: number;
      readonly outputTokens: number;
      readonly cachedTokens: number;
      /** The part of `inputTokens` written to the cache. */
      readonly cacheWriteTokens: number;
      /** The model calls the session made so far (see `usage`). */
      readonly calls: number;
      readonly costUsd: number;
    }
  /**
   * The session's usage so far, as its model calls report it: on Claude its own assistant messages,
   * on Codex its turns. Sent as the figures rise, before the context reading they lead to.
   */
  | {
      readonly type: 'usage';
      readonly calls: number;
      readonly uncachedInputTokens: number;
      readonly cacheWriteTokens: number;
      readonly cachedTokens: number;
      readonly outputTokens: number;
    }
  | {
      readonly type: 'rate_limit';
      readonly status: 'allowed' | 'allowed_warning' | 'rejected';
      readonly resetsAt: Date | null;
      /** The share of the limit used, 0 to 1; null when Claude Code didn't report one. */
      readonly utilization: number | null;
      /** Which limit: `five_hour`, `seven_day` and the rest; null when Claude Code didn't say. */
      readonly limitType: string | null;
    }
  | {
      /**
       * The plan's own meter, read from Claude Code when asked (before the prompt and at each turn's
       * end): the share of each window used, 0 to 1. Only a Claude plan account reports it.
       */
      readonly type: 'plan_usage';
      readonly windows: readonly {
        readonly limitType: string;
        readonly utilization: number;
        readonly resetsAt: Date | null;
      }[];
    }
  | { readonly type: 'compacted'; readonly trigger: 'manual' | 'auto' }
  | {
      /**
       * What the agent is doing besides working: waiting to retry a failed API call, or compacting
       * the conversation. `null` says it is over. Any later text, call or turn end clears it too.
       */
      readonly type: 'status';
      readonly status:
        | {
            readonly kind: 'retrying';
            /** Which try is next; null when the provider doesn't count. */
            readonly attempt: number | null;
            /** How long until it, in ms; null when the provider doesn't say. */
            readonly retryInMs: number | null;
            /** A short, safe word for why; null when there is none. */
            readonly reason: string | null;
          }
        | { readonly kind: 'compacting' }
        | null;
    }
  | {
      /**
       * Auto mode refused a call (Claude Code's classifier, or one of its own safety checks). Only a
       * Claude lane reports it; the run goes on, the agent having been told.
       */
      readonly type: 'judge_denied';
      readonly call: DeniedCall;
    }
  | {
      /**
       * The client uuids of the user messages the running turn has taken in so far, as an assistant
       * message stamps them (Claude Code) or a user message item records one (Codex): the evidence a
       * message was consumed, not only received.
       */
      readonly type: 'consumed';
      readonly uuids: readonly string[];
    }
  | {
      /**
       * The commands the session started in the background that are still running, replacing the
       * last report (an empty list: none is). A watcher the session did not start is left out.
       */
      readonly type: 'background_tasks';
      readonly tasks: readonly {
        readonly id: string;
        readonly description: string;
        /** What Claude Code calls the task's type (`local_bash`, `local_agent`, a monitor, a workflow). */
        readonly kind?: string;
        /** A subagent's type, such as `general-purpose` or a custom agent's name. */
        readonly agent?: string;
        /** 10db moved it there so a message was read; the turn had been waiting for it. */
        readonly moved?: true;
      }[];
    }
  | {
      readonly type: 'ended';
      readonly reason: SessionEndReason;
      readonly message: string | null;
      readonly refusal?: AccountRefusal;
      /**
       * What a `model_refused` end rests on. Absent counts as `error`: final until the account's list changes.
       * `wording` is an error's text alone, which a later session settles.
       */
      readonly refusalBasis?: ModelMarkBasis;
      /**
       * The session ended on a cause that may pass by itself (an unanswered account read, a start that
       * died) before any prompt was handed to the agent, so nothing was run and a retry costs nothing.
       * Set only by an adapter that knows both; absent means the session is charged as a crash.
       */
      readonly beforeFirstTurn?: true;
      /** No prompt was handed to the agent before the session ended, whatever the cause. */
      readonly noPrompt?: true;
    };

/**
 * What an interrupt reports: the uuids of the messages still queued, which will run unless cancelled,
 * or null when the agent gives no receipt (a Claude Code without `interrupt_receipt_v1`). Codex's
 * queue is 10db's own: the messages its session has not yet handed over.
 */
export type InterruptReceipt = { readonly stillQueued: readonly string[] } | null;

/** What a finished call's view left out, kept on disk for the card to expand. */
export interface ToolCallFull {
  /** A command's whole output, or an MCP call's whole result, when it is longer than the tail. */
  readonly output?: string;
  /** An edit's whole unified patch, when its hunks were cut. */
  readonly patch?: string;
}

export interface SessionHandle {
  /** Ends with exactly one `ended` event. */
  readonly events: AsyncIterable<SessionEvent>;
  /**
   * Queues a user message; the agent sees it at its next opportunity. `images` go with it as content
   * blocks, and `uuid` is the client uuid a turn that takes it lists in `consumed`. `steerOnly` is for
   * what only means something inside the turn that is open (a tool's pictures): Codex's session drops
   * it, and logs that it did, rather than start a turn of its own for it.
   */
  send(
    text: string,
    images?: readonly ShapeImage[],
    uuid?: string,
    options?: { readonly steerOnly?: boolean },
  ): void;
  /** Interrupts the turn that is running; the session stays open for the next message. */
  interrupt(): Promise<InterruptReceipt>;
  /**
   * Stops one running subagent, named by its run's task id, and nothing else; its end comes as events.
   * Absent where the agent can't stop one.
   */
  stopTask?(taskId: string): Promise<void>;
  /** Ends the session cleanly; resolves once `ended` has been emitted. */
  stop(): Promise<void>;
  /**
   * Runs the session's next turn on `model`, the account's launch id for it. Between turns only: a
   * caller never sends it while a turn runs.
   */
  setModel(model: string): Promise<void>;
}

/** A picture as Claude sees it: an image content block, base64 (Shape spec §5.4). */
export interface ShapeImage {
  readonly mediaType: 'image/png' | 'image/jpeg' | 'image/webp';
  /** Base64 of the file's bytes. */
  readonly data: string;
  /**
   * The stored file the bytes were read from, when there is one: Codex takes a picture as a local
   * image it reads itself, and Claude Code takes the bytes.
   */
  readonly path?: string;
}

export interface AccountProbeSpec {
  /** The account's kind, which says what credential it holds. */
  readonly kind: SupportedAccountKind;
  /** The harness that reports who the account is. */
  readonly harness: Provider;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  /**
   * Aborting it gives up on an agent that has not answered: Codex is stopped and the probe, or the sign-in's
   * start, rejects. Claude Code's sign-in answers at once, and its probe runs on to its own deadline.
   */
  readonly signal?: AbortSignal;
}

/** The agent reported no account in time. */
export class AccountProbeError extends Error {
  override readonly name: string = 'AccountProbeError';
}

/**
 * The agent's CLI is not there to ask (not installed, still being fetched): the probe says nothing
 * about the account.
 */
export class AgentUnavailableError extends AccountProbeError {
  override readonly name = 'AgentUnavailableError';
}

/** An agent could not start a browser sign-in; the message is safe to show the builder. */
export class AccountLoginError extends Error {
  override readonly name = 'AccountLoginError';
}

/** An MCP server's sign-in could not start or be read; the message is safe to show the builder. */
export class McpSignInError extends Error {
  override readonly name = 'McpSignInError';
}

/** The agent has no way for 10db to start an MCP server's sign-in. */
export class McpSignInUnsupportedError extends Error {
  override readonly name = 'McpSignInUnsupportedError';
}

/** How a browser sign-in ended. The message never holds what the agent printed. */
export type AccountLoginOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string };

/** How long the builder has to finish a browser sign-in before the agent is stopped. */
export const LOGIN_MS = 10 * 60_000;

/** A browser sign-in the agent is waiting on. The agent writes the login; 10db only opens the page. */
export interface AccountLogin {
  /**
   * The page the builder signs in on, for an agent that names one for 10db to open; null for one that
   * opens the browser itself. Never logged.
   */
  readonly authUrl: string | null;
  /** Settles once, when the sign-in ends in any way, and never rejects. */
  readonly outcome: Promise<AccountLoginOutcome>;
  /**
   * Abandons the sign-in and frees the agent. `outcome` then settles as a failure, unless the agent
   * reported the sign-in finished first: its login is written, so that is a success.
   */
  cancel(): Promise<void>;
}

/** One question to a model: no tool, no settings, no project files. */
export interface CompletionSpec {
  /** An empty folder of 10db's own: Claude Code starts here and finds nothing to read. */
  readonly cwd: string;
  readonly prompt: string;
  readonly model: string;
  readonly env: Readonly<Record<string, string>>;
  /** The account the model must be, checked before the prompt is sent. */
  readonly account: AccountExpectation;
  /** Aborting it ends the question at once: Claude Code is stopped and the call rejects. */
  readonly signal?: AbortSignal;
  /** How long the answer may take before it is given up on; 2 minutes unless given. */
  readonly timeoutMs?: number;
  /** How hard the model thinks, as a step's effort; the model's own default unless given. */
  readonly effort?: Effort;
}

/** A conversation to read back, on the account and in the checkout it ran in. */
export interface ConversationReadSpec {
  readonly account: AccountExpectation;
  readonly env: Readonly<Record<string, string>>;
  readonly cwd: string;
  /** The conversation, as the agent names it: a Codex thread's id. */
  readonly providerSessionId: string;
  /** The client uuids looked for: those of the messages pushed and never seen taken. */
  readonly wanted: readonly string[];
  /** When the oldest of those messages was written (ISO): a turn that ended before holds none. */
  readonly since: string;
  /** Ends the read at once, as a stop of the lane does. */
  readonly signal?: AbortSignal;
}

/**
 * A conversation could not be read back, so what it holds is not known. The message names the
 * conversation and how the read failed, never what the agent printed.
 */
export class ConversationUnreadError extends Error {
  override readonly name = 'ConversationUnreadError';
}

/** What a one-shot question says when no account can be asked it. */
export const NO_DEFAULT_ACCOUNT = 'There is no default account to ask.';

/** The model gave no answer: it was refused, it failed, or it did not answer in time. */
export class CompletionError extends Error {
  override readonly name = 'CompletionError';
}

/** One OAuth server of the builder's to sign in, on the account whose env this is. */
export interface McpSignInSpec {
  readonly kind: SupportedAccountKind;
  readonly harness: Provider;
  readonly env: Readonly<Record<string, string>>;
  readonly name: string;
  readonly server: YourSessionServer;
  /** Aborting it gives up on a start that has not answered: the agent is stopped and the call rejects. */
  readonly signal?: AbortSignal;
}

/** Whether each of these servers is signed in on the account whose env this is. */
export interface McpAuthSpec {
  readonly kind: SupportedAccountKind;
  readonly harness: Provider;
  readonly env: Readonly<Record<string, string>>;
  readonly servers: Readonly<Record<string, YourSessionServer>>;
}

/** An MCP server's browser sign-in the agent is waiting on. The agent writes the token; 10db only opens the page. */
export interface McpSignIn {
  /** Settles once, when the sign-in ends in any way, and never rejects. The agent's process is gone by then. */
  readonly outcome: Promise<AccountLoginOutcome>;
  /** Opens the sign-in page again. */
  reopen(): Promise<void>;
  /** Abandons the sign-in and frees the agent; `outcome` then settles as a failure. */
  cancel(): Promise<void>;
}

export interface AgentAdapter {
  /**
   * The names of the claude.ai connectors an account's last probe read, without starting one: undefined when it
   * was never read (or the agent has no connectors), null when the read failed.
   */
  cachedConnectorNames?(
    account: Pick<AccountExpectation, 'kind' | 'harness'> & { readonly id: AccountId },
  ): readonly string[] | null | undefined;
  /** Closes what the adapter started on its own, such as a connector probe in flight; the daemon calls it as it shuts down. */
  stop?(): Promise<void>;
  /**
   * What this agent can do on the account, and for the model a session opens with (null: none yet).
   * Answers from a table, so it works while the agent's copy is still downloading.
   */
  capabilities(
    account: Pick<AccountExpectation, 'kind' | 'harness'>,
    model: string | null,
  ): AgentCapabilities;
  /** Sends `prompt` to the model once and resolves with its text; rejects with a `CompletionError`. */
  complete(spec: CompletionSpec): Promise<string>;
  /** Opens a session of the spec's profile: a task's lane, or a Shape conversation (Shape spec §5.1). */
  open(spec: AgentSessionSpec): SessionHandle;
  /** Starts the account's agent with no prompt only to read who it is. */
  probeAccount(probe: AccountProbeSpec): Promise<SeenAccount>;
  /**
   * Which of the `wanted` client uuids the conversation's turns took, read back without running a
   * turn: how a message pushed and never seen taken is told taken or not before the conversation is
   * resumed (Workbench spec §12). Rejects with a `ConversationUnreadError` when it can't tell for
   * every one, or is stopped; an agent with no such read always does.
   */
  readClientUuids(spec: ConversationReadSpec): Promise<readonly string[]>;
  /**
   * Starts the account's browser sign-in with its own agent; rejects with an `AccountLoginError` when it
   * cannot start. Only a kind that signs in with a login has one.
   */
  startLogin(login: AccountProbeSpec): Promise<AccountLogin>;
  /**
   * Starts an OAuth MCP server's browser sign-in with the account's own agent and opens its page; rejects
   * with an `McpSignInError` when it cannot start, or an `McpSignInUnsupportedError` for an agent with none.
   */
  startMcpSignIn(spec: McpSignInSpec): Promise<McpSignIn>;
  /** Whether each server is signed in on the account; an agent with no such read answers none. */
  mcpAuthStatus(spec: McpAuthSpec): Promise<Readonly<Record<string, McpAuthState>>>;
  /**
   * What the builder's own terminal runs to continue a chat in this agent, on its pinned binary. Throws a
   * `TakeoverRefusedError`, with the reason in words, when the agent's copy is not ready.
   */
  takeoverCommand(spec: Omit<TakeoverSpec, 'binary'>): TakeoverCommand;
  /** What the builder is told about the agent in their terminal, as text the daemon wrote: first screens and gaps. */
  takeoverNotes(account: Pick<AccountExpectation, 'kind' | 'harness'>): string[];
}
