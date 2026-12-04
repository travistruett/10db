/** The variable Claude Code reads to turn tool search on or off. */
export const TOOL_SEARCH_VAR = 'ENABLE_TOOL_SEARCH';

/** Session variables that mean tool search is the builder's call, or does not run, on that account. */
const LEAVES_TOOL_SEARCH_ALONE = [
  TOOL_SEARCH_VAR,
  'CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS',
  'CLAUDE_CODE_USE_FOUNDRY',
] as const;

/** Models Claude Code gives no tool search: the small family, and every generation before the fourth. */
const NO_TOOL_SEARCH_MODEL = /haiku|claude-(?:[123](?:[.-]|$)|instant)/i;

/**
 * What a Claude lane's env adds so its MCP tools wait behind tool search whatever the account. Claude Code
 * defaults tool search on for a plan, an API key and Bedrock, but only from 2.1.304 behind an
 * `ANTHROPIC_BASE_URL` gateway, so a lane says it outright whichever release it runs. A model without tool
 * search, an account where it does not run, and a builder's own `ENABLE_TOOL_SEARCH` keep Claude Code's own
 * answer: forcing it there would load nothing less and could fail the call.
 */
export function laneToolSearchEnv(
  env: Readonly<Record<string, string>>,
  model: string | null,
): Readonly<Record<string, string>> {
  if (LEAVES_TOOL_SEARCH_ALONE.some((name) => env[name] !== undefined)) return {};
  if (model !== null && NO_TOOL_SEARCH_MODEL.test(model)) return {};
  return { [TOOL_SEARCH_VAR]: 'true' };
}
