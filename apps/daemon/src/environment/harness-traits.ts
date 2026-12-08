import { AccountKind, Provider } from '@10db/contracts';
import { AgentTool } from './agent-pins';
import { OPENROUTER_KEY_VAR } from './launch-vars';

/**
 * How a harness behaves, where the difference is data. Code that differs is an exhaustive switch over
 * `Provider`, or a method on the adapter. Every field has a value for each harness. The rule: outside the
 * single-harness adapter files, a harness is never compared with `Provider.Claude` or `Provider.Codex`; code
 * reads a trait or switches exhaustively; `10db/no-harness-branch` rejects the comparison.
 */
export interface HarnessTraits {
  /** The CLI 10db pins and runs (environment/agent-pins.ts). */
  readonly tool: AgentTool;
  /** The env var naming the agent's config dir, its default under $HOME, and the folder under an account's dir. */
  readonly home: {
    readonly envVar: string;
    readonly defaultDir: string;
    readonly accountFolder: string;
  };
  /** Login variables dropped from the builder's shell for this harness. */
  readonly loginVars: readonly string[];
  /** How 10db's skills reach a session: the harness plugin dir, or inlined in the prompt. */
  readonly skills: 'plugin' | 'inline';
  /** The session needs its own temp root under the lane sandbox. */
  readonly ownTempRoot: boolean;
  /** Pictures reach the agent as stored files it reads, not bytes in the prompt. */
  readonly picturesAsFiles: boolean;
  /** Images a tool returns are steered into the model as a message. */
  readonly steersToolImages: boolean;
  /** It reads a PDF passed raw. */
  readonly readsRawPdf: boolean;
  /**
   * Its refusal text already explains the rules the prompt would otherwise repeat. A new harness decides
   * whether its refusals name the rules; false keeps every rule in the brief.
   */
  readonly refusalsExplainRules: boolean;
  /**
   * It reports a tool call as it begins, so the pictures' before-rule sees a write before it lands. False: it
   * reports a call only after it ran, so the rule counts a session started by then as a writer. A new harness
   * decides which.
   */
  readonly reportsWriteTools: boolean;
  /**
   * The provider runs web search itself, unjudged, so it needs the Web switch. Separate from web *tool calls*,
   * which are judged on every harness (Codex's are normalised in codex-web-call.ts). A new harness decides
   * whether its search is the provider's or a tool call the judge sees.
   */
  readonly providerSideSearch: boolean;
  /**
   * How a Plan session runs when this Mac has no lane sandbox:
   * - 'deny_all_tools': Claude's canUseTool denies every tool;
   * - 'own_read_only': Codex installs its own read-only permissions for explore;
   * - 'refuse': the session doesn't start.
   */
  readonly planWithoutLaneSandbox: 'deny_all_tools' | 'own_read_only' | 'refuse';
  /**
   * MCP sign-ins happen in the agent's own terminal (/mcp), or 10db drives them. A new harness decides how its
   * servers sign in and where their tokens live.
   */
  readonly mcpSignIn: 'agent_terminal' | 'driven_by_10db';
  /** claude.ai connectors exist on this harness (with a ClaudeSubscription kind). */
  readonly claudeAiConnectors: boolean;
  /**
   * Its usage report counts the session's model calls, so a continuation's re-orientation is the calls before
   * the one that edited. False: 10db counts the tool calls it sees itself. A new harness decides whether its
   * usage carries a call count.
   */
  readonly usageReportsCalls: boolean;
  /** A session with no built-in tools (the Linear reporter) may run with no lane sandbox. False refuses the start. */
  readonly toollessRunsUnsandboxed: boolean;
  /**
   * Its model hands off on its own to checkpoint, to report progress or when a command fails, and each fresh
   * session starts again from less. True: a handoff 10db has not asked for is answered with an instruction to go
   * on and is not kept. A new harness decides whether its model over-hands-off.
   */
  readonly handoffOnlyWhenAsked: boolean;
  /**
   * Its sandbox takes a name glob in a read deny (`/**\/.env*`) and enforces it, so an attended chat's commands
   * may read the whole Mac but secrets. False: the chat reads the registered projects only, with each `.env*` file
   * found at start denied by path. A new harness decides by probing its sandbox with the glob.
   */
  readonly takesNameDenyGlob: boolean;
  /**
   * With the name glob in a read deny, a more specific `read` of an `.env.example` template still opens it to
   * commands. False: the glob wins, so templates are closed to commands and the chat reads them with Read.
   */
  readonly templatesOpenWithNameDenyGlob: boolean;
}

/**
 * Codex takes its credential from its own CODEX_HOME (a ChatGPT sign-in) or its account's Keychain secret
 * (an OpenRouter key), never from the login shell.
 */
const CODEX_LOGIN_VARS: readonly string[] = [
  'OPENAI_API_KEY',
  'CODEX_API_KEY',
  'OPENAI_BASE_URL',
  'CODEX_ACCESS_TOKEN',
  'CODEX_HOME',
  OPENROUTER_KEY_VAR,
];

export const HARNESS_TRAITS: Readonly<Record<Provider, HarnessTraits>> = {
  [Provider.Claude]: {
    tool: AgentTool.Claude,
    home: { envVar: 'CLAUDE_CONFIG_DIR', defaultDir: '.claude', accountFolder: 'claude' },
    loginVars: [],
    skills: 'plugin',
    ownTempRoot: false,
    picturesAsFiles: false,
    steersToolImages: false,
    readsRawPdf: true,
    refusalsExplainRules: true,
    reportsWriteTools: true,
    providerSideSearch: false,
    planWithoutLaneSandbox: 'deny_all_tools',
    mcpSignIn: 'agent_terminal',
    claudeAiConnectors: true,
    usageReportsCalls: true,
    toollessRunsUnsandboxed: true,
    handoffOnlyWhenAsked: false,
    takesNameDenyGlob: true,
    templatesOpenWithNameDenyGlob: true,
  },
  [Provider.Codex]: {
    tool: AgentTool.Codex,
    home: { envVar: 'CODEX_HOME', defaultDir: '.codex', accountFolder: 'codex' },
    loginVars: CODEX_LOGIN_VARS,
    skills: 'inline',
    ownTempRoot: true,
    picturesAsFiles: true,
    steersToolImages: true,
    readsRawPdf: false,
    refusalsExplainRules: false,
    reportsWriteTools: false,
    providerSideSearch: true,
    planWithoutLaneSandbox: 'own_read_only',
    mcpSignIn: 'driven_by_10db',
    claudeAiConnectors: false,
    usageReportsCalls: false,
    toollessRunsUnsandboxed: false,
    handoffOnlyWhenAsked: true,
    takesNameDenyGlob: true,
    templatesOpenWithNameDenyGlob: false,
  },
};

/**
 * The traits of the harness a stored row names, or null for a value this build doesn't know (a downgrade
 * leaves one behind). A row's provider column is typed, not parsed, so a read of stored rows goes through here.
 */
export function storedHarnessTraits(stored: string): HarnessTraits | null {
  const known = Object.values(Provider).find((harness) => harness === stored);
  return known === undefined ? null : HARNESS_TRAITS[known];
}

/** Whether 10db starts and finishes the harness's MCP sign-ins itself, rather than the agent's own terminal. */
export function drivenBy10db(harness: Provider): boolean {
  return HARNESS_TRAITS[harness].mcpSignIn === 'driven_by_10db';
}

/** A claude.ai connector account: a claude.ai login on a harness that has connectors. */
export function usesClaudeAiConnectors(harness: Provider, kind: AccountKind): boolean {
  return HARNESS_TRAITS[harness].claudeAiConnectors && kind === AccountKind.ClaudeSubscription;
}
