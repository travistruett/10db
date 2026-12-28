import { AGENT_CLIENT_HEADER, AgentClient } from '@10db/contracts';
import type { Exchange } from './connection';

/**
 * The tool that runs the skill, by what it sets for the commands it runs; null when neither did. Codex is asked
 * first: one that Claude Code started has both.
 */
export function clientFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): AgentClient | null {
  if ((env['CODEX_THREAD_ID'] ?? '') !== '') return AgentClient.Codex;
  return (env['CLAUDECODE'] ?? '') === '' ? null : AgentClient.ClaudeCode;
}

/** The tool behind an MCP client, by the name it gives itself; null when it gives none. */
export function clientFromMcp(name: string | undefined): AgentClient | null {
  if (name === undefined) return null;
  if (name.startsWith('claude-code')) return AgentClient.ClaudeCode;
  return name.startsWith('codex') ? AgentClient.Codex : AgentClient.Other;
}

/** Has every call say which tool made it, which Activity shows as the agent's own word. */
export const sentFrom = (client: AgentClient | null, exchange: Exchange): Exchange =>
  client === null
    ? exchange
    : (call) => exchange({ ...call, headers: { ...call.headers, [AGENT_CLIENT_HEADER]: client } });
