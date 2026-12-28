import type { ContextParts } from '@10db/contracts';
import type { SessionEvent } from './types';

/** Claude Code's `summary` reading; an agent that reports only the counts leaves the rest out. */
interface ContextUsage {
  readonly totalTokens: number;
  readonly maxTokens: number;
  readonly percentage: number;
  readonly categories?: readonly {
    readonly id?: string;
    /** `deferred` rows are tool definitions that wait outside the window. */
    readonly kind: 'used' | 'free' | 'buffer' | 'deferred';
    readonly tokens: number;
  }[];
  readonly mcpTools?: readonly { readonly serverName: string }[];
}

const TOOL_ROWS: ReadonlySet<string> = new Set(['system_tools', 'mcp_tools']);
const INSTRUCTION_ROWS: ReadonlySet<string> = new Set([
  'system_prompt',
  'skills',
  'memory_files',
  'mcp_instructions',
  'custom_agents',
]);

const tenths = (value: number): number => Math.round(value * 10) / 10;

/**
 * The window as tools, instructions and conversation. The conversation is whatever the other two are not, so
 * the three add up to the total Claude Code reports whether or not it itemizes the messages. Nothing where no
 * row says which it is.
 */
function partsOf(usage: ContextUsage): ContextParts | undefined {
  const rows = (usage.categories ?? []).filter((row) => row.kind === 'used');
  if (usage.maxTokens <= 0 || !rows.some((row) => row.id !== undefined)) return undefined;
  const sum = (ids: ReadonlySet<string>): number =>
    rows.reduce((total, row) => total + (ids.has(row.id ?? '') ? row.tokens : 0), 0);
  const tools = sum(TOOL_ROWS);
  const instructions = sum(INSTRUCTION_ROWS);
  const share = (tokens: number): number => tenths((100 * tokens) / usage.maxTokens);
  return {
    tools: share(tools),
    instructions: share(instructions),
    conversation: share(Math.max(0, usage.totalTokens - tools - instructions)),
  };
}

/** Whether a server other than `ownServer` has its tools in the window from the start: none waits to be loaded. */
function loadedUpFront(usage: ContextUsage, ownServer: string): boolean {
  if (usage.categories === undefined) return false;
  if (usage.categories.some((row) => row.kind === 'deferred')) return false;
  return (usage.mcpTools ?? []).some((tool) => tool.serverName !== ownServer);
}

/**
 * Context used, as 0–100. Computed from the token counts so it never depends on whether the SDK's
 * own `percentage` is a fraction or a percent; that field is only the fallback when no window is known.
 * `ownServer` is 10db's own MCP server, whose tools a session always holds.
 */
export function contextEvent(
  usage: ContextUsage,
  ownServer = '',
): Extract<SessionEvent, { type: 'context' }> {
  const raw =
    usage.maxTokens > 0
      ? (100 * usage.totalTokens) / usage.maxTokens
      : usage.percentage <= 1
        ? usage.percentage * 100
        : usage.percentage;
  const parts = partsOf(usage);
  return {
    type: 'context',
    percentage: tenths(raw),
    totalTokens: usage.totalTokens,
    maxTokens: usage.maxTokens,
    ...(parts === undefined ? {} : { parts }),
    ...(loadedUpFront(usage, ownServer) ? { toolsUpFront: true as const } : {}),
  };
}
