/**
 * Measures each piece of a lane's starting context with Claude Code's own counts: the input tokens of a
 * one-turn query's first response, and `getContextUsage({ detail: 'full' })`, which counts each category
 * with the token-count API. Each variant adds one piece to the one before, so a piece is the difference.
 * It writes the table into the research note between its markers. Manual, on the builder's login; never
 * part of the gate.
 *
 *   TENDB_LIVE_CLAUDE=1 pnpm --filter @10db/daemon measure:lane-context [--model m] [--mode auto|default]
 *     [--brief file] [--usage] [--write]
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  query,
  type Options,
  type SDKControlGetContextUsageResponse,
} from '@anthropic-ai/claude-agent-sdk';
import { McpToolInputs, McpToolName, mintId, TRUST_DEFAULTS } from '@10db/contracts';
import { serve } from '@hono/node-server';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { openSandboxRoots, sandboxDepsOf } from '../src/daemon';
import { loadEnv } from '../src/env';
import { AgentTool, ensureAgent } from '../src/environment';
import { createGit } from '../src/git';
import { ALWAYS_LOAD_META, ALWAYS_LOADED_LANE_TOOLS, TOOL_DESCRIPTIONS } from '../src/mcp';
import { resolveHarnessDir, resolveSandboxRuntime } from '../src/paths';
import { claimSandboxRoots, createLaneSandbox, type LaneSession } from '../src/sandbox';
import { leftOutNote, planSessionSetup } from '../src/session-setup';
<<<<<<< 55324bd9b8e74fb4369750058845f4169539e1c6
import { ClaudeAutoModeSettings, claudeQueryOptions, setupPromptText } from '../src/sessions';
import { laneTranscripts, linesOf, textOf } from './lane-transcripts';
||||||| 93c8a84a8
import { ClaudeAutoModeSettings, claudeQueryOptions, setupPromptText } from '../src/sessions';
=======
import {
  ClaudeAutoModeSettings,
  claudeQueryOptions,
  laneToolSearchEnv,
  setupPromptText,
} from '../src/sessions';
>>>>>>> 34cd86cb1594fd80daadc18f1a662c5e8c9772cc

class LaneContextError extends Error {
  override readonly name = 'LaneContextError';
}

const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const NOTE = join(REPO_ROOT, 'docs/architecture/research/2026-11-29-lane-starting-context.md');
const BEGIN = '<!-- lane-context:begin -->';
const END = '<!-- lane-context:end -->';
const PROMPT = 'Reply with OK.';
/** Lane calls a day in the builder's transcripts of the last 24 hours, used until `--usage` counts them. */
const TRANSCRIPT_CALLS_PER_DAY = 5200;

const Whose = { ClaudeCode: 'Claude Code', TenDb: '10db', Builder: "builder's setup" } as const;
type Whose = (typeof Whose)[keyof typeof Whose];

interface Measured {
  /** Input, cache-creation and cache-read tokens of the first response. */
  readonly input: number;
  readonly usage: SDKControlGetContextUsageResponse;
}

interface Row {
  readonly piece: string;
  readonly whose: Whose;
  readonly tokens: number;
}

const { values: args } = parseArgs({
  options: {
    // No default: without it Claude Code picks the login's own model, as it does for the builder.
    model: { type: 'string' },
    mode: { type: 'string', default: 'auto' },
    brief: { type: 'string' },
    usage: { type: 'boolean', default: false },
    write: { type: 'boolean', default: false },
  },
});
const mode = z.enum(['auto', 'default']).parse(args.mode);

function processEnv(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).flatMap(([k, v]) => (v === undefined ? [] : [[k, v]])),
  );
}

const env = loadEnv(process.env);
/** The Claude Code a lane runs: `TENDB_CLAUDE_PATH`, or 10db's pinned copy, fetched if need be. */
let claudePath: Promise<string> | null = null;

/** One turn on `options`; the first response's input and Claude Code's count of each category. */
async function measure(
  options: Options,
  extraEnv: Readonly<Record<string, string>> = {},
  prompt = PROMPT,
): Promise<Measured> {
  claudePath ??=
    env.TENDB_CLAUDE_PATH === undefined
      ? ensureAgent(AgentTool.Claude)
      : Promise.resolve(env.TENDB_CLAUDE_PATH);
  const q = query({
    prompt,
    options: {
      ...options,
      pathToClaudeCodeExecutable: await claudePath,
      ...(args.model === undefined ? {} : { model: args.model }),
      maxTurns: 1,
      // The tool-search switch a real lane gets (`buildQueryOptions`), so the run defers as a lane does.
      env: {
        ...processEnv(),
        ...laneToolSearchEnv(processEnv(), args.model ?? null),
        ...extraEnv,
      },
      canUseTool: () => Promise.resolve({ behavior: 'deny', message: 'measuring only' }),
    },
  });
  let measured: Measured | null = null;
  // With one turn the model may answer with a tool call, and the query then ends in an error
  // result. The first response has arrived by then, and its usage is all this reads.
  try {
    for await (const message of q) {
      if (message.type !== 'assistant' || measured !== null) continue;
      const u = message.message.usage;
      measured = {
        input:
          u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
        usage: await q.getContextUsage({ detail: 'full' }),
      };
    }
  } catch (error) {
    if (measured === null) throw error;
  }
  if (measured === null) throw new LaneContextError('the query ended with no response');
  return measured;
}

/** 10db's lane tools as the daemon serves them, each answering nothing; `defer` marks all but the six. */
async function serveLaneTools(defer: boolean): Promise<{ url: string; close: () => void }> {
  const handle = async (req: Request): Promise<Response> => {
    const server = new McpServer({ name: '10db', version: '0.1.0' });
    for (const name of Object.values(McpToolName)) {
      server.registerTool(
        name,
        {
          description: TOOL_DESCRIPTIONS[name],
          inputSchema: McpToolInputs[name],
          ...(defer && !ALWAYS_LOADED_LANE_TOOLS.has(name)
            ? { _meta: { [ALWAYS_LOAD_META]: false } }
            : {}),
        },
        () => ({ content: [{ type: 'text' as const, text: 'measuring only' }] }),
      );
    }
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
    await server.connect(transport);
    try {
      return await transport.handleRequest(req);
    } finally {
      void server.close();
    }
  };
  return new Promise((done) => {
    const server = serve({ fetch: handle, hostname: '127.0.0.1', port: 0 }, (info: AddressInfo) => {
      done({ url: `http://127.0.0.1:${String(info.port)}/mcp`, close: () => server.close() });
    });
  });
}

<<<<<<< 55324bd9b8e74fb4369750058845f4169539e1c6
||||||| 93c8a84a8
const TranscriptLine = z.looseObject({
  type: z.string(),
  timestamp: z.string().optional(),
  message: z
    .looseObject({
      id: z.string().optional(),
      content: z.union([
        z.string(),
        z.array(
          z.looseObject({
            type: z.string(),
            text: z.string().optional(),
            name: z.string().optional(),
            input: z.unknown().optional(),
          }),
        ),
      ]),
    })
    .optional(),
});
type TranscriptLine = z.infer<typeof TranscriptLine>;

/** The last day's lane transcripts, newest first: a lane's worktree lives under `~/.10db/worktrees`. */
function laneTranscripts(): string[] {
  const root = join(homedir(), '.claude', 'projects');
  const since = Date.now() - DAY_MS;
  return readdirSync(root)
    .filter((slug) => slug.includes('10db-worktrees'))
    .flatMap((slug) =>
      readdirSync(join(root, slug))
        .filter((f) => f.endsWith('.jsonl'))
        .map((f) => join(root, slug, f)),
    )
    .map((path) => ({ path, mtime: statSync(path).mtimeMs }))
    .filter((t) => t.mtime >= since)
    .sort((a, b) => b.mtime - a.mtime)
    .map((t) => t.path);
}

function linesOf(path: string): TranscriptLine[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .flatMap((line) => {
      if (line.trim() === '') return [];
      try {
        const parsed = TranscriptLine.safeParse(JSON.parse(line));
        return parsed.success ? [parsed.data] : [];
      } catch {
        return [];
      }
    });
}

function textOf(line: TranscriptLine): string | null {
  const content = line.message?.content;
  if (content === undefined) return null;
  if (typeof content === 'string') return content;
  const texts = content.flatMap((b) => (b.type === 'text' && b.text ? [b.text] : []));
  return texts.length > 0 ? texts.join('\n') : null;
}

=======
const TranscriptLine = z.looseObject({
  type: z.string(),
  timestamp: z.string().optional(),
  message: z
    .looseObject({
      id: z.string().optional(),
      model: z.string().optional(),
      usage: z
        .looseObject({
          input_tokens: z.number().optional(),
          cache_creation_input_tokens: z.number().optional(),
          cache_read_input_tokens: z.number().optional(),
        })
        .optional(),
      content: z.union([
        z.string(),
        z.array(
          z.looseObject({
            type: z.string(),
            text: z.string().optional(),
            name: z.string().optional(),
            input: z.unknown().optional(),
          }),
        ),
      ]),
    })
    .optional(),
});
type TranscriptLine = z.infer<typeof TranscriptLine>;

/** The last day's lane transcripts, newest first: a lane's worktree lives under `~/.10db/worktrees`. */
function laneTranscripts(): string[] {
  const root = join(homedir(), '.claude', 'projects');
  const since = Date.now() - DAY_MS;
  return readdirSync(root)
    .filter((slug) => slug.includes('10db-worktrees'))
    .flatMap((slug) =>
      readdirSync(join(root, slug))
        .filter((f) => f.endsWith('.jsonl'))
        .map((f) => join(root, slug, f)),
    )
    .map((path) => ({ path, mtime: statSync(path).mtimeMs }))
    .filter((t) => t.mtime >= since)
    .sort((a, b) => b.mtime - a.mtime)
    .map((t) => t.path);
}

function linesOf(path: string): TranscriptLine[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .flatMap((line) => {
      if (line.trim() === '') return [];
      try {
        const parsed = TranscriptLine.safeParse(JSON.parse(line));
        return parsed.success ? [parsed.data] : [];
      } catch {
        return [];
      }
    });
}

function textOf(line: TranscriptLine): string | null {
  const content = line.message?.content;
  if (content === undefined) return null;
  if (typeof content === 'string') return content;
  const texts = content.flatMap((b) => (b.type === 'text' && b.text ? [b.text] : []));
  return texts.length > 0 ? texts.join('\n') : null;
}

>>>>>>> 34cd86cb1594fd80daadc18f1a662c5e8c9772cc
/** The newest lane's brief: its transcript's first user prompt. */
function newestBrief(): string {
  for (const { path } of laneTranscripts(1)) {
    const first = linesOf(path).find((l) => l.type === 'user');
    const text = first === undefined ? null : textOf(first);
    if (text?.includes('You are working on one task')) return text;
  }
  throw new LaneContextError('no lane transcript of the last day holds a brief; pass --brief');
}

const NOTE_HEAD = 'Note from 10db: left out of this session:';
const LOADED_LIST = /Left out: (.+?), see the note at the end\./;

/**
 * A brief with its left-out text in both forms: every path named in the loaded line and one note line
 * each (`before`), or the count and the expected ones folded (`after`). Null when its note is already folded.
 */
function leftOutForms(brief: string): { before: string; after: string } | null {
  const start = brief.indexOf(NOTE_HEAD);
  if (start < 0) return null;
  const tail = brief.slice(start + NOTE_HEAD.length).split('\n');
  const itemLines: string[] = [];
  for (const line of tail.slice(1)) {
    if (!line.startsWith('- ')) break;
    itemLines.push(line);
  }
  const items = itemLines.map((line) => {
    const at = line.indexOf(': ', 2);
    return { what: line.slice(2, at), why: line.slice(at + 2) };
  });
  if (items.some((i) => i.what.startsWith('already loaded under the same name'))) return null;
  const noteEnd = start + NOTE_HEAD.length + 1 + itemLines.join('\n').length;
  const head = brief.slice(0, start);
  const rest = brief.slice(noteEnd);
  const after = `${head.replace(LOADED_LIST, `Left out: ${String(items.length)} items, see the note at the end.`)}${leftOutNote(items) ?? ''}${rest}`;
  return { before: brief, after };
}

interface Usage {
  readonly calls: number;
  readonly byServer: ReadonlyMap<string, number>;
  readonly bySkill: ReadonlyMap<string, number>;
}

/** The last day's lane calls: responses, MCP calls by server and Skill calls by skill. */
function laneUsage(): Usage {
  const byServer = new Map<string, number>();
  const bySkill = new Map<string, number>();
  const bump = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);
  let calls = 0;
  for (const { path } of laneTranscripts(1)) {
    const ids = new Set<string>();
    for (const line of linesOf(path)) {
      if (line.type !== 'assistant' || line.message === undefined) continue;
      if (line.message.id !== undefined) ids.add(line.message.id);
      const content = line.message.content;
      if (typeof content === 'string') continue;
      for (const block of content) {
        if (block.type !== 'tool_use' || block.name === undefined) continue;
        const [prefix, server] = block.name.split('__');
        if (prefix === 'mcp' && server !== undefined) bump(byServer, server);
        const skill = z.object({ skill: z.string() }).safeParse(block.input);
        // A lane calls a skill by a prefixed name (`yours:debugging`, `figma:figma-use`) that
        // differs from the listing's, so calls are counted under the skill's bare name.
        if (block.name === 'Skill' && skill.success)
          bump(bySkill, skill.data.skill.split(':').at(-1) ?? skill.data.skill);
      }
    }
    calls += ids.size;
  }
  return { calls, byServer, bySkill };
}

const Account = { Plan: 'plan', ApiKey: 'api-key', Bedrock: 'bedrock' } as const;
type Account = (typeof Account)[keyof typeof Account];

/** Which account this run's login is, from the variables its launch sets. */
function accountOfEnv(): Account {
  if (process.env['CLAUDE_CODE_USE_BEDROCK'] !== undefined) return Account.Bedrock;
  if (process.env['ANTHROPIC_API_KEY'] !== undefined) return Account.ApiKey;
  return Account.Plan;
}

interface FirstCalls {
  readonly lanes: number;
  /** Median input, cache-creation and cache-read tokens of a lane's first response. */
  readonly median: number;
  readonly bedrockLanes: number;
  readonly bedrockMedian: number;
}

function medianOf(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

/**
 * The first response's tokens of each lane transcript of the last day. A Bedrock model id carries the
 * `anthropic.` vendor prefix (`us.anthropic.claude-…`); the plan's and an API key's do not, so those two
 * are not told apart.
 */
function firstCalls(): FirstCalls {
  const all: number[] = [];
  const bedrock: number[] = [];
  for (const path of laneTranscripts()) {
    const first = linesOf(path).find(
      (l) => l.type === 'assistant' && l.message?.usage !== undefined,
    );
    const usage = first?.message?.usage;
    if (usage === undefined) continue;
    const tokens =
      (usage.input_tokens ?? 0) +
      (usage.cache_creation_input_tokens ?? 0) +
      (usage.cache_read_input_tokens ?? 0);
    all.push(tokens);
    if (first?.message?.model?.includes('anthropic.') === true) bedrock.push(tokens);
  }
  return {
    lanes: all.length,
    median: medianOf(all),
    bedrockLanes: bedrock.length,
    bedrockMedian: medianOf(bedrock),
  };
}

/**
 * One account's lane start between its own markers in the note: the full lane variant's first call, Claude
 * Code's count of each category it holds, and what the count leaves out. A lane's MCP tools count as
 * deferred when tool search held them back, which is what the account has to show.
 */
function writeStart(full: Measured | null, calls: FirstCalls | null): void {
  if (full === null) return;
  const account = accountOfEnv();
  const begin = `<!-- lane-start:${account}:begin -->`;
  const end = `<!-- lane-start:${account}:end -->`;
  const held = full.usage.categories.filter((c) => c.kind === 'used');
  const counted = held.reduce((sum, c) => sum + c.tokens, 0);
  const loaded = full.usage.mcpTools.filter((t) => t.isLoaded === true).length;
  const deferred = full.usage.mcpTools.filter((t) => t.isLoaded === false).length;
  const table = [
    begin,
    `Measured on ${args.model ?? full.usage.model} (${account} login), ${mode} mode, ${new Date().toISOString().slice(0, 10)}. MCP tools: ${String(loaded)} loaded, ${String(deferred)} deferred.`,
    '',
    "| Category (Claude Code's count) | Tokens |",
    '| --- | ---: |',
    ...held.map((c) => `| ${c.name} | ${String(c.tokens)} |`),
    `| **Counted by category** | **${String(counted)}** |`,
    `| **First response's input** | **${String(full.input)}** |`,
    `| **Not in any category** | **${String(full.input - counted)}** |`,
    ...(calls === null
      ? []
      : [
          `| Median first call, ${String(calls.lanes)} lane transcripts of the last 24 h | ${String(calls.median)} |`,
          `| Median first call, ${String(calls.bedrockLanes)} of them on Bedrock model ids | ${String(calls.bedrockMedian)} |`,
        ]),
    end,
  ].join('\n');
  console.info(table);
  if (!args.write) return;
  const text = readFileSync(NOTE, 'utf8');
  const from = text.indexOf(begin);
  const to = text.indexOf(end);
  if (from < 0 || to < from) throw new LaneContextError(`${NOTE} has no ${begin} … ${end} markers`);
  writeFileSync(NOTE, `${text.slice(0, from)}${table}${text.slice(to + end.length)}`);
}

function delta(piece: string, whose: Whose, with_: Measured, without: Measured): Row {
  return { piece, whose, tokens: with_.input - without.input };
}

function categoryLines(m: Measured): string {
  return m.usage.categories
    .filter((c) => c.kind === 'used' || c.kind === 'deferred')
    .map((c) => `${c.name}${c.kind === 'deferred' ? ' (deferred)' : ''} ${String(c.tokens)}`)
    .join('; ');
}

async function main(): Promise<void> {
  if (env.TENDB_LIVE_CLAUDE !== '1')
    throw new LaneContextError('runs real Claude sessions: set TENDB_LIVE_CLAUDE=1');
  const home = homedir();
  const rows: Row[] = [];
  // Auto memory loads whatever `settingSources` says, and a lane turns it off, so every variant does.
  const base: Options = {
    settingSources: [],
    strictMcpConfig: true,
    plugins: [],
    settings: { autoMemoryEnabled: false },
  };

  const floor = await measure({ ...base, tools: [] });
  rows.push({
    piece: 'Claude Code floor (no tools, empty prompt)',
    whose: Whose.ClaudeCode,
    tokens: floor.input,
  });
  const builtins = await measure(base);
  rows.push(delta('Built-in tool schemas', Whose.ClaudeCode, builtins, floor));
  // What a lane would carry with auto memory left on, in the builder's own memory directory.
  const remembering = await measure({ ...base, settings: { autoMemoryEnabled: true } });
  rows.push(delta('Auto memory (lanes run with it off)', Whose.Builder, remembering, builtins));

  const roots = openSandboxRoots({}, home);
  if (roots.refusal !== null) throw roots.refusal;
  const claim = claimSandboxRoots({ temps: [roots.temp, roots.codexLanes], files: roots.files });
  const dataDir = mkdtempSync(join(tmpdir(), 'lane-context-'));
  let lane: LaneSession | null = null;
  let fullLane: Measured | null = null;
  const tools = { before: await serveLaneTools(false), after: await serveLaneTools(true) };
  try {
    lane = await createLaneSandbox({
      home,
      dataDir,
      loginConfigDir: join(home, '.claude'),
      ...sandboxDepsOf(roots),
      gitDirs: (repo) => createGit().gitDirs(repo),
      runtime: resolveSandboxRuntime(),
      worktreeRoot: join(dataDir, 'worktrees'),
    }).forSession({
      project: {
        id: mintId('Project'),
        repoPath: REPO_ROOT,
        sandboxLoopback: false,
        gateCommand: null,
      },
      env: processEnv(),
      rules: [],
      resumeProviderSessionId: null,
      configDir: join(home, '.claude'),
      checkouts: [REPO_ROOT],
      mcpServers: {},
    });
    const { sandboxEnv, ...lanes } = claudeQueryOptions(
      {
        kind: 'lane',
        allowedTools: [],
        permissionMode: mode,
        pluginDir: resolveHarnessDir(),
        autoMode: ClaudeAutoModeSettings.parse({
          environment: ['$defaults'],
          allow: ['$defaults'],
          soft_deny: ['$defaults'],
          hard_deny: ['$defaults'],
        }),
        setup: { instructions: null, plugins: [] },
      },
      lane.spec,
    );
    // The sandbox text and the permission mode, without the sandbox's disallowed tools, then those on top:
    // a disallowed tool leaves its schema out of the start, so the two rows pull in opposite directions.
    const sandboxText: Options = {
      ...base,
      ...(lanes.settings === undefined ? {} : { settings: lanes.settings }),
      ...(lanes.sandbox === undefined ? {} : { sandbox: lanes.sandbox }),
      ...(lanes.permissionMode === undefined ? {} : { permissionMode: lanes.permissionMode }),
    };
    const sandboxedText = await measure(sandboxText, sandboxEnv);
    rows.push(
      delta(`Sandbox instructions and ${mode} mode`, Whose.ClaudeCode, sandboxedText, builtins),
    );
    const sandboxed: Options = {
      ...sandboxText,
      ...(lanes.disallowedTools === undefined ? {} : { disallowedTools: lanes.disallowedTools }),
    };
    const sandbox = await measure(sandboxed, sandboxEnv);
    rows.push(
      delta(
        `Sandbox disallowed tools (${String(lanes.disallowedTools?.length ?? 0)} names)`,
        Whose.ClaudeCode,
        sandbox,
        sandboxedText,
      ),
    );

    const harnessed: Options = { ...sandboxed, plugins: lanes.plugins ?? [] };
    const harness = await measure(harnessed, sandboxEnv);
    rows.push(delta('Harness plugin (skills, personas)', Whose.TenDb, harness, sandbox));

    const withTools = (url: string): Options => ({
      ...harnessed,
      mcpServers: { '10db': { type: 'http', url, alwaysLoad: true } },
    });
    const before = await measure(withTools(tools.before.url), sandboxEnv);
    const after = await measure(withTools(tools.after.url), sandboxEnv);
    rows.push(delta('10db MCP tools, all loaded (before)', Whose.TenDb, before, harness));
    rows.push(delta('10db MCP tools, six loaded (after)', Whose.TenDb, after, harness));
    const loaded = after.usage.mcpTools.filter((t) => t.isLoaded === true).map((t) => t.name);
    console.info(`10db tools loaded after the cut: ${loaded.join(', ') || 'none'}`);

    const brief = args.brief === undefined ? newestBrief() : readFileSync(args.brief, 'utf8');
    const forms = leftOutForms(brief);
    const briefed = await measure(withTools(tools.after.url), sandboxEnv, forms?.before ?? brief);
    rows.push(delta('Brief (first user prompt)', Whose.TenDb, briefed, after));
    if (forms !== null) {
      const folded = await measure(withTools(tools.after.url), sandboxEnv, forms.after);
      rows.push(delta('Brief, left-out text folded (after)', Whose.TenDb, folded, after));
    }

    const plan = planSessionSetup({
      home,
      checkout: REPO_ROOT,
      switches: TRUST_DEFAULTS,
      laneWritable: [],
    });
    const prompt = setupPromptText(plan.instructions.text, []);
    if (prompt !== null) {
      // The lane as it starts: tools deferred, the instructions snapshot and the real brief together.
      fullLane = await measure(
        { ...withTools(tools.after.url), systemPrompt: { type: 'custom', prompt } },
        sandboxEnv,
        forms?.after ?? brief,
      );
      const instructed = await measure(
        { ...withTools(tools.after.url), systemPrompt: { type: 'custom', prompt } },
        sandboxEnv,
      );
      rows.push(
        delta("Instructions snapshot (builder's and repo's)", Whose.Builder, instructed, after),
      );
    }
    console.info(`lane categories: ${categoryLines(after)}`);
  } finally {
    tools.before.close();
    tools.after.close();
    await lane?.dispose();
    claim.release();
    rmSync(dataDir, { recursive: true, force: true });
  }

  // The builder's own setup as Claude Code loads it from their home: each item counted on its own.
  const setup = await measure({ settingSources: ['user'], settings: { autoMemoryEnabled: false } });
  // A lane gets the memory files through the instructions snapshot, so they are counted there, once.
  const memoryTokens = setup.usage.memoryFiles.reduce((sum, f) => sum + f.tokens, 0);
  rows.push({
    piece: "Builder's setup (skills, plugins, servers, connectors; memory files left out)",
    whose: Whose.Builder,
    tokens: setup.input - builtins.input - memoryTokens,
  });
  const usage = args.usage ? laneUsage() : null;
  const perDay = usage?.calls ?? TRANSCRIPT_CALLS_PER_DAY;
  writeOut(rows, setup, usage, perDay);
  writeStart(fullLane, args.usage ? firstCalls() : null);
}

function setupItems(m: Measured, usage: Usage | null): string[] {
  const used = (map: ReadonlyMap<string, number> | undefined, key: string) =>
    usage === null ? 'not counted' : String(map?.get(key) ?? 0);
  const servers = new Map<string, { loaded: number; deferred: number }>();
  for (const t of m.usage.mcpTools) {
    const s = servers.get(t.serverName) ?? { loaded: 0, deferred: 0 };
    if (t.isLoaded === false) s.deferred += t.tokens;
    else s.loaded += t.tokens;
    servers.set(t.serverName, s);
  }
  const instructions = new Map(
    (m.usage.mcpInstructions ?? []).map((i) => [i.serverName, i.tokens]),
  );
  return [
    ...[...servers].map(
      ([name, s]) =>
        `| MCP server ${name} | ${String(s.loaded)} loaded, ${String(s.deferred)} deferred | ${String(instructions.get(name) ?? 0)} | ${used(usage?.byServer, name)} |`,
    ),
    ...(m.usage.skills?.skillFrontmatter ?? []).map(
      (s) =>
        `| Skill ${s.pluginName === undefined ? s.name : `${s.pluginName}:${s.name}`} (${s.source}) | ${String(s.tokens)} | 0 | ${used(usage?.bySkill, s.name.split(':').at(-1) ?? s.name)} |`,
    ),
    ...m.usage.agents.map(
      (a) => `| Agent ${a.agentType} (${a.source}) | ${String(a.tokens)} | 0 | - |`,
    ),
    ...m.usage.memoryFiles.map(
      (f) => `| Memory file ${underHome(f.path)} | ${String(f.tokens)} | 0 | - |`,
    ),
  ];
}

/** The note is public, so a path under the builder's home is written from `~`. */
function underHome(path: string): string {
  const home = homedir();
  return path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

function writeOut(
  rows: readonly Row[],
  setup: Measured,
  usage: Usage | null,
  perDay: number,
): void {
  const callsNote =
    usage === null
      ? `${String(perDay)} calls a day (the builder's transcript figure)`
      : `${String(perDay)} calls in the last 24 h of lane transcripts`;
  const table = [
    BEGIN,
    `Measured on ${args.model ?? "the login's default model"}, ${mode} mode, ${new Date().toISOString().slice(0, 10)}; per day at ${callsNote}.`,
    '',
    '| Piece | Whose | Tokens | Tokens a day |',
    '| --- | --- | ---: | ---: |',
    ...rows.map(
      (r) => `| ${r.piece} | ${r.whose} | ${String(r.tokens)} | ${String(r.tokens * perDay)} |`,
    ),
    '',
    '| Builder setup item | Tokens (schemas or listing) | Instructions | Lane calls (24 h) |',
    '| --- | ---: | ---: | ---: |',
    ...setupItems(setup, usage),
    END,
  ].join('\n');
  console.info(table);
  if (!args.write) return;
  const text = readFileSync(NOTE, 'utf8');
  const from = text.indexOf(BEGIN);
  const to = text.indexOf(END);
  if (from < 0 || to < from) throw new LaneContextError(`${NOTE} has no ${BEGIN} … ${END} markers`);
  writeFileSync(NOTE, `${text.slice(0, from)}${table}${text.slice(to + END.length)}`);
}

await main();
