import { AccountKind, type AccountDto } from '@10db/contracts';

/** Who has claude.ai connectors, and when the list shows. */
export const CONNECTORS_LINE =
  'Only Claude plan accounts have claude.ai connectors. The list shows once a Claude plan session has read it.';

/** How any account reaches a service whose connector it can't have. */
const CONNECTORS_INSTEAD = "Use the service's MCP server instead (All Projects › MCP Servers).";

/** Why a repo's own setting leaves the switches with nothing to do. */
export const CONNECTORS_OFF_BY_REPO =
  'Off in this project: its .claude/settings.json sets disableClaudeAiConnectors, so sessions here take no claude.ai connectors. Linear updates still use your Linear connector.';

/** What the project's account kind changes in this section. Unknown while the accounts load. */
export function trustFactsOf(kind: AccountDto['kind'] | undefined): {
  /** Its web search is live and absent from the transcript. */
  readonly webSearchUnlogged: boolean;
  /** Its sessions can use the builder's claude.ai connectors. */
  readonly claudeAiConnectors: boolean;
  /** The connectors card's line: when the list shows, or why the account has none. */
  readonly connectorsLine: string;
} {
  const none = (why: string) => ({
    webSearchUnlogged: false,
    claudeAiConnectors: false,
    connectorsLine: `${why} ${CONNECTORS_INSTEAD}`,
  });
  const unknown = {
    webSearchUnlogged: false,
    claudeAiConnectors: false,
    connectorsLine: CONNECTORS_LINE,
  };
  if (kind === undefined) return unknown;
  switch (kind) {
    case AccountKind.ClaudeSubscription:
      return { ...unknown, claudeAiConnectors: true };
    case AccountKind.AnthropicApiKey:
      return none(
        'None on an Anthropic API key: claude.ai connectors belong to a claude.ai login, and a key has none.',
      );
    case AccountKind.Bedrock:
      return none(
        'None on Bedrock: Claude Code offers claude.ai connectors only with a claude.ai login, never through another provider.',
      );
    case AccountKind.CodexSignin:
      return none(
        'None on Codex: claude.ai connectors belong to a Claude plan, and 10db keeps your ChatGPT apps off until it knows its judge sees every call they make.',
      );
    case AccountKind.OpenRouter:
      return {
        ...none(
          'None on OpenRouter: claude.ai connectors and ChatGPT apps come with those logins, and this is an API key.',
        ),
        webSearchUnlogged: true,
      };
  }
}
