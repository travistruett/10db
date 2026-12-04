/**
 * Lists the tools in the `init` message of the Claude Code release `CLAUDE_TOOLS_REVIEWED` names and of
 * the pinned one, writes the listing a repo test asks a bump for, and prints the names new and gone.
 * Both releases run with the same options on the same login, so what the account changes cancels out.
 * Each is fetched into the live tests' folder, never over the app's copy. Manual, on a Mac with a
 * signed-in login; never part of the gate. It never edits `reviewed-tools.ts`.
 *
 *   TENDB_LIVE_CLAUDE=1 pnpm --filter @10db/daemon review:claude-tools
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { loadEnv } from '../src/env';
import {
  AGENT_PINS,
  AgentTool,
  agentRelease,
  AUTOUPDATE_OFF,
  CLAUDE_CODE_VERIFIED_ON,
  ensureRelease,
  fetchRegistryIntegrity,
  NESTED_SESSION_VARS,
  type AgentPin,
} from '../src/environment';
import { CLASSIFIER_TOOLS, CLAUDE_TOOLS_REVIEWED } from '../src/guard';
import { LANE_DISALLOWED_TOOLS } from '../src/sandbox';
import { laneToolSearchEnv } from '../src/sessions';
import { CLAUDE_TOOLS_LISTING_FILE, toolsListing, type ReleaseTools } from './claude-tools-listing';

class ClaudeToolsReviewError extends Error {
  override readonly name = 'ClaudeToolsReviewError';
}

const REPO_ROOT = resolve(import.meta.dirname, '../../..');

const InitMessage = z.object({
  type: z.literal('system'),
  subtype: z.literal('init'),
  claude_code_version: z.string(),
  apiKeySource: z.string(),
  tools: z.array(z.string()),
});

/** This process's environment as a lane's session gets it, less what marks it as inside a session. */
function sessionEnv(): Record<string, string> {
  const nested: readonly string[] = NESTED_SESSION_VARS;
  const inherited: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env))
    if (value !== undefined && !nested.includes(name)) inherited[name] = value;
  return { ...inherited, ...laneToolSearchEnv(inherited, null), ...AUTOUPDATE_OFF };
}

/** The `init` message of one session on `release`, started in `cwd`; no setup of the builder's loads. */
async function listed(
  release: AgentPin,
  cwd: string,
): Promise<ReleaseTools & { readonly apiKeySource: string }> {
  const session = query({
    prompt: 'Reply with OK.',
    options: {
      pathToClaudeCodeExecutable: await ensureRelease(release),
      cwd,
      env: sessionEnv(),
      settingSources: [],
      strictMcpConfig: true,
      maxTurns: 1,
      persistSession: false,
      canUseTool: () => Promise.resolve({ behavior: 'deny', message: 'listing tools only' }),
    },
  });
  try {
    for await (const message of session) {
      const init = InitMessage.safeParse(message);
      if (!init.success) continue;
      const { claude_code_version: ran, tools, apiKeySource } = init.data;
      if (ran !== release.version)
        throw new ClaudeToolsReviewError(`ran Claude Code ${ran}, not ${release.version}`);
      return { version: release.version, sha512: release.sha512, tools, apiKeySource };
    }
  } finally {
    session.close();
  }
  throw new ClaudeToolsReviewError(`Claude Code ${release.version} sent no init message`);
}

/** A name, with what 10db already does with it. */
function marked(name: string): string {
  const known = [
    CLASSIFIER_TOOLS.has(name) ? 'the classifier decides it' : null,
    LANE_DISALLOWED_TOOLS.includes(name) ? 'a lane never gets it' : null,
    CLAUDE_TOOLS_REVIEWED.tools.has(name) ? 'in `tools`' : null,
  ].filter((mark) => mark !== null);
  return known.length === 0 ? `  ${name}` : `  ${name} (${known.join(', ')})`;
}

const namesOr = (names: readonly string[]): string =>
  names.length === 0 ? '  none' : names.map(marked).join('\n');

async function main(): Promise<void> {
  if (process.platform !== 'darwin')
    throw new ClaudeToolsReviewError(
      `runs only on a Mac: the pinned Claude Code ${CLAUDE_CODE_VERIFIED_ON} is the darwin-arm64 build`,
    );
  if (loadEnv(process.env).TENDB_LIVE_CLAUDE !== '1')
    throw new ClaudeToolsReviewError('runs real Claude sessions: set TENDB_LIVE_CLAUDE=1');
  const reviewed = CLAUDE_TOOLS_REVIEWED.version;
  const pin = AGENT_PINS[AgentTool.Claude];
  if (reviewed === pin.version)
    throw new ClaudeToolsReviewError(
      `reviewed-tools.ts already says ${reviewed} was reviewed: to list it again, set \`version\` back to the release reviewed before it`,
    );
  const before = agentRelease(
    AgentTool.Claude,
    reviewed,
    await fetchRegistryIntegrity(AgentTool.Claude, reviewed),
  );

  const cwd = mkdtempSync(join(tmpdir(), '10db-claude-tools-'));
  try {
    const from = await listed(before, cwd);
    const to = await listed(pin, cwd);
    const listing = toolsListing(from, to);
    writeFileSync(CLAUDE_TOOLS_LISTING_FILE, `${JSON.stringify(listing, null, 2)}\n`);
    console.log(
      [
        `Claude Code ${from.version} to ${to.version} (apiKeySource: ${to.apiKeySource}).`,
        'New tools:',
        namesOr(listing.added),
        'Gone tools:',
        namesOr(listing.removed),
        '',
        `Wrote ${relative(REPO_ROOT, CLAUDE_TOOLS_LISTING_FILE)}. Now read what each new tool does. In`,
        'apps/daemon/src/guard/reviewed-tools.ts, add to `tools` only one that acts inside the session',
        `(a name left out keeps asking), then set \`version\` to '${to.version}'. Commit both files.`,
      ].join('\n'),
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

await main();
