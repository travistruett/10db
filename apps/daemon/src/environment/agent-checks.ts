import { z } from 'zod';
import { outboundFetch } from '../outbound';
import { AgentTool } from './agent-pins';

/**
 * What 10db's CI made of each agent CLI release it tried. A scheduled workflow
 * (`.github/workflows/agent-cli-check.yml`) runs the live tests on npm's newest Claude Code and Codex
 * and publishes one verdict per release here. The daemon holds back a release CI failed until a later
 * run passes it; a release CI has not tried yet is adopted as before (the feed fails open).
 */
export const AGENT_CHECKS_URL =
  'https://github.com/travistruett/10db/releases/download/agent-checks/verdicts.json' as const;

/** The most failed test names one verdict carries; the run it links to has the rest. */
export const MAX_FAILED_NAMES = 50;
const CHECKS_TIMEOUT_MS = 15_000;

const Verdict = z.object({
  ok: z.boolean(),
  failed: z.array(z.string()).max(MAX_FAILED_NAMES),
  run: z.url(),
  at: z.string(),
});
export type AgentCheckVerdict = z.infer<typeof Verdict>;

export const AgentChecks = z.object({
  version: z.literal(1),
  tools: z.partialRecord(z.enum(AgentTool), z.record(z.string(), Verdict)),
});
export type AgentChecks = z.infer<typeof AgentChecks>;

export type FetchChecks = () => Promise<AgentChecks | null>;

/** The feed, or null when it can't be read or parsed; the caller keeps the last good answer. */
export function fetchAgentChecks(
  fetchImpl: typeof fetch = outboundFetch,
): Promise<AgentChecks | null> {
  return fetchImpl(AGENT_CHECKS_URL, {
    headers: { accept: 'application/json, application/octet-stream' },
    signal: AbortSignal.timeout(CHECKS_TIMEOUT_MS),
  })
    .then(async (response) => {
      if (!response.ok) return null;
      const parsed = AgentChecks.safeParse(await response.json());
      return parsed.success ? parsed.data : null;
    })
    .catch(() => null);
}

/** The verdict CI gave `version` of `tool`, when it gave one. */
export function verdictOf(
  checks: AgentChecks | null,
  tool: AgentTool,
  version: string | null,
): AgentCheckVerdict | null {
  if (checks === null || version === null) return null;
  return checks.tools[tool]?.[version] ?? null;
}
