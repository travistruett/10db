import { Provider, ToolName } from '@10db/contracts';
import type { AgentTool } from '../environment';

/**
 * How a harness behaves, where the difference is data. Code that differs is an exhaustive switch over
 * `Provider`, or a method on the adapter. Every field has a value for each harness; nothing else in the
 * daemon compares a harness with `Provider.Claude` or `Provider.Codex`.
 */
export interface HarnessTraits {
  /** The CLI 10db pins and runs (environment/agent-pins.ts); `ToolName` holds the same two values. */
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
   * Its transcript names write tools, so the pictures' before-rule can count its sessions as writers. A new
   * harness decides whether its transcript reveals writes.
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
  /** MCP sign-ins happen in the agent's own terminal (/mcp), or 10db drives them. */
  readonly mcpSignIn: 'agent_terminal' | 'driven_by_10db';
  /** claude.ai connectors exist on this harness (with a ClaudeSubscription kind). */
  readonly claudeAiConnectors: boolean;
  /** A session with no built-in tools (the Linear reporter) may run with no lane sandbox. False refuses the start. */
  readonly toollessRunsUnsandboxed: boolean;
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
  'OPENROUTER_API_KEY',
];

export const HARNESS_TRAITS: Readonly<Record<Provider, HarnessTraits>> = {
  [Provider.Claude]: {
    tool: ToolName.Claude,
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
    toollessRunsUnsandboxed: true,
  },
  [Provider.Codex]: {
    tool: ToolName.Codex,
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
    toollessRunsUnsandboxed: false,
  },
};
