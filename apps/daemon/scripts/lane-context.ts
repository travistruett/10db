/**
 * Measures each piece of a lane's starting context with Claude Code's own counts: the input tokens of a
 * one-turn query's first response, and `getContextUsage({ detail: 'full' })`, which counts each category
 * with the token-count API. Each variant adds one piece to the one before, so a piece is the difference.
 * It writes the table into the research note between its markers. Manual, on the builder's login; never
 * part of the gate.
 *
 *   TENDB_LIVE_CLAUDE=1 pnpm --filter @10db/daemon measure:lane-context [--model m] [--mode auto|default]
 *     [--brief file] [--usage] [--days n] [--write]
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
import {
  McpToolInputs,
  McpToolName,
  mintId,
  Provider,
  StepRole,
  TRUST_DEFAULTS,
} from '@10db/contracts';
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
import { laneRefusedTools } from '../src/permissions';
import {
  claimSandboxRoots,
  createLaneSandbox,
  pluginSkillsByName,
  type LaneSession,
  type SkillListing,
} from '../src/sandbox';
import {
  leftOutNote,
  planSessionSetup,
  readInstalledPlugins,
  setupSkillOverrides,
  SWITCHED_OFF_REASON,
} from '../src/session-setup';
import {
  ClaudeAutoModeSettings,
  claudeQueryOptions,
  laneToolSearchEnv,
  setupPromptText,
} from '../src/sessions';
import { laneTranscripts, linesOf, textOf } from './lane-transcripts';

class LaneContextError extends Error {
  override readonly name = 'LaneContextError';
}

const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const NOTE = join(REPO_ROOT, 'docs/architecture/research/2026-11-29-lane-starting-context.md');
/** Claude Code prints a sandbox list's first 50 entries, then "… and N more". */
const PRINTED_ENTRIES = 50;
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
    days: { type: 'string', default: '1' },
    write: { type: 'boolean', default: false },
  },
});
const mode = z.enum(['auto', 'default']).parse(args.mode);
/** How many days of lane transcripts `--usage` reads. */
const days = z.coerce.number().int().positive().parse(args.days);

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

/** The newest lane's brief: its transcript's first user prompt. */
function newestBrief(): string {
  for (const { path } of laneTranscripts(days)) {
    const first = linesOf(path).find((l) => l.type === 'user');
    const text = first === undefined ? null : textOf(first);
    if (text?.includes('You are working on one task')) return text;
  }
  throw new LaneContextError('no lane transcript in the window holds a brief; pass --brief');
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
  if (
    items.some(
      (i) =>
        i.what.startsWith('already loaded under the same name') || i.what === SWITCHED_OFF_REASON,
    )
  )
    return null;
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
  /** Built-in tool calls by the step's role, as the brief names it; a refused call is not a use. */
  readonly builtinsByRole: ReadonlyMap<string, ReadonlyMap<string, number>>;
}

/** The step's role from a lane brief's `Your step: n of m, <role>, as <persona>.` line. */
const STEP_LINE = /Your step: \d+ of \d+, ([a-z_]+), as /;
/** A tool result the guard, the broker or auto mode wrote for a call it refused. */
const REFUSED_RESULT = /denied|refused|blocked|Skipped:|not allowed/i;

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  const blocks = z.array(z.looseObject({ text: z.string().optional() })).safeParse(content);
  return blocks.success ? blocks.data.map((b) => b.text ?? '').join('\n') : '';
}

/** The window's lane calls: responses, MCP calls by server, Skill calls by skill, built-ins by role. */
function laneUsage(): Usage {
  const byServer = new Map<string, number>();
  const bySkill = new Map<string, number>();
  const builtinsByRole = new Map<string, Map<string, number>>();
  const bump = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);
  let calls = 0;
  for (const { path } of laneTranscripts(days)) {
    const ids = new Set<string>();
    const lines = linesOf(path);
    const first = lines.find((l) => l.type === 'user');
    const role = STEP_LINE.exec((first && textOf(first)) ?? '')?.[1] ?? 'unknown';
    const refused = new Set<string>();
    for (const line of lines) {
      const content = line.message?.content;
      if (line.type !== 'user' || content === undefined || typeof content === 'string') continue;
      for (const block of content)
        if (block.type === 'tool_result' && block.is_error === true && block.tool_use_id)
          if (REFUSED_RESULT.test(resultText(block.content))) refused.add(block.tool_use_id);
    }
    const builtins = builtinsByRole.get(role) ?? new Map<string, number>();
    builtinsByRole.set(role, builtins);
    for (const line of lines) {
      if (line.type !== 'assistant' || line.message === undefined) continue;
      if (line.message.id !== undefined) ids.add(line.message.id);
      const content = line.message.content;
      if (typeof content === 'string') continue;
      for (const block of content) {
        if (block.type !== 'tool_use' || block.name === undefined) continue;
        const [prefix, server] = block.name.split('__');
        if (prefix === 'mcp' && server !== undefined) bump(byServer, server);
        else if (block.id === undefined || !refused.has(block.id)) bump(builtins, block.name);
        const skill = z.object({ skill: z.string() }).safeParse(block.input);
        // A lane calls a skill by a prefixed name (`yours:debugging`, `figma:figma-use`) that
        // differs from the listing's, so calls are counted under the skill's bare name.
        if (block.name === 'Skill' && skill.success)
          bump(bySkill, skill.data.skill.split(':').at(-1) ?? skill.data.skill);
      }
    }
    calls += ids.size;
  }
  return { calls, byServer, bySkill, builtinsByRole };
}

interface Refusal {
  readonly what: string;
  /** Tokens the first response's input drops by, against the sandboxed lane. */
  readonly saving: number;
  /** Whether a refused name is still listed as a built-in tool; null for a setting. */
  readonly loaded: boolean | null;
}

/** Whether Claude Code still lists the built-in, loaded or deferred, in the request. */
function stillLoaded(m: Measured, name: string): boolean {
  const listed = [...(m.usage.systemTools ?? []), ...(m.usage.deferredBuiltinTools ?? [])];
  return listed.some((t) => t.name === name);
}

/** Read-only roles: every one but implement, which is the default team's only edit step. */
const EDIT_ROLES: ReadonlySet<string> = new Set([StepRole.Implement]);

/** A lane nobody watches, with no skipped call approved: the start these numbers measure. */
const LANE = { attended: false, approvedTools: [] } as const;

/** When a built-in is refused, in the words of the usage table; null when it never is. */
function refusedWhen(name: string): string | null {
  if (laneRefusedTools({ readOnly: false, webOn: true, ...LANE }).includes(name))
    return 'every step';
  if (laneRefusedTools({ readOnly: false, webOn: false, ...LANE }).includes(name)) return 'Web off';
  if (laneRefusedTools({ readOnly: true, webOn: true, ...LANE }).includes(name))
    return 'read-only steps';
  return null;
}

/** Usage rows, and the calls that break the rule that a refused tool goes unused in its role. */
function usageRows(usage: Usage): { rows: string[]; conflicts: string[] } {
  const roles = [...usage.builtinsByRole.keys()].sort();
  const names = [
    ...new Set(roles.flatMap((r) => [...(usage.builtinsByRole.get(r)?.keys() ?? [])])),
  ];
  for (const name of laneRefusedTools({ readOnly: true, webOn: false, ...LANE }))
    if (!names.includes(name)) names.push(name);
  names.sort();
  const conflicts: string[] = [];
  const rows = names.map((name) => {
    const when = refusedWhen(name);
    const counts = roles.map((role) => {
      const n = usage.builtinsByRole.get(role)?.get(name) ?? 0;
      const refusedHere =
        when === 'every step' || (when === 'read-only steps' && !EDIT_ROLES.has(role));
      if (n > 0 && refusedHere) conflicts.push(`${name} in ${role} (${String(n)})`);
      return String(n);
    });
    return `| ${name} | ${counts.join(' | ')} | ${when ?? '-'} |`;
  });
  return {
    rows: [
      `| Built-in | ${roles.join(' | ')} | Refused on |`,
      `| --- | ${roles.map(() => '---:').join(' | ')} | --- |`,
      ...rows,
    ],
    conflicts,
  };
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
 * The first response's tokens of each lane transcript of the last `--days`. A Bedrock model id carries the
 * `anthropic.` vendor prefix (`us.anthropic.claude-…`); the plan's and an API key's do not, so those two
 * are not told apart.
 */
function firstCalls(): FirstCalls {
  const all: number[] = [];
  const bedrock: number[] = [];
  for (const { path } of laneTranscripts(days)) {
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
          `| Median first call, ${String(calls.lanes)} lane transcripts of the last ${String(days)} day(s) |${String(calls.median)} |`,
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
  const refusals: Refusal[] = [];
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
      provider: Provider.Claude,
      resumeProviderSessionId: null,
      configDir: join(home, '.claude'),
      // Every worktree of this repo, as a real lane on it sees them, so denyWrite counts as it would there.
      checkouts: [REPO_ROOT, ...(await createGit().listWorktrees(REPO_ROOT)).map((e) => e.path)],
      mcpServers: {},
    });
    const { spec } = lane;
    const laneOf = (disallowedTools: readonly string[]) =>
      claudeQueryOptions(
        {
          kind: 'lane',
          allowedTools: [],
          disallowedTools,
          permissionMode: mode,
          pluginDir: resolveHarnessDir(),
          autoMode: ClaudeAutoModeSettings.parse({
            environment: ['$defaults'],
            allow: ['$defaults'],
            soft_deny: ['$defaults'],
            hard_deny: ['$defaults'],
          }),
          setup: { instructions: null, plugins: [], skillOverrides: {} },
          builderSettings: null,
          tendbEnvNames: [],
        },
        spec,
      );
    const { sandboxEnv, ...lanes } = laneOf([]);
    // The lane as it ran before it was trimmed: Claude Code's git guidance and bundled skills in.
    const settings = z.looseObject({}).parse(lanes.settings ?? {});
    const untrimmed = Object.fromEntries(
      Object.entries(settings).filter(
        ([key]) => key !== 'includeGitInstructions' && key !== 'disableBundledSkills',
      ),
    );
    // The sandbox text and the permission mode, without the sandbox's disallowed tools, then those on top:
    // a disallowed tool leaves its schema out of the start, so the two rows pull in opposite directions.
    const sandboxText: Options = {
      ...base,
      settings: untrimmed,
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
    // Claude Code prints the first 50 entries of each list, so each list's length shows what it cuts.
    const fs = lane.spec.settings.filesystem;
    const counted = (list: readonly string[]): string =>
      `${String(list.length)}${list.length > PRINTED_ENTRIES ? ` (over ${String(PRINTED_ENTRIES)}: Claude Code cuts it)` : ''}`;
    console.info(
      `sandbox lists: denyRead ${counted(fs.denyRead)}, allowRead ${counted(fs.allowRead)}, allowWrite ${counted(fs.allowWrite)}, denyWrite ${counted(fs.denyWrite)}`,
    );

    // Each refused tool and each trimmed setting on its own, then the read-only set with both.
    const refusedSet = laneRefusedTools({ readOnly: true, webOn: false, ...LANE });
    const variants: {
      readonly what: string;
      readonly name: string | null;
      readonly options: Options;
    }[] = [
      ...refusedSet.map((name) => ({
        what: name,
        name,
        options: { ...sandboxed, disallowedTools: [...(lanes.disallowedTools ?? []), name] },
      })),
      {
        what: 'includeGitInstructions: false',
        name: null,
        options: { ...sandboxed, settings: { ...untrimmed, includeGitInstructions: false } },
      },
      {
        what: 'disableBundledSkills: true',
        name: null,
        options: { ...sandboxed, settings: { ...untrimmed, disableBundledSkills: true } },
      },
    ];
    for (const v of variants) {
      const m = await measure(v.options, sandboxEnv);
      refusals.push({
        what: v.what,
        saving: sandbox.input - m.input,
        loaded: v.name === null ? null : stillLoaded(m, v.name),
      });
    }
    const trimmed = laneOf(refusedSet);
    const refusedAll = await measure(
      {
        ...sandboxed,
        ...(trimmed.settings === undefined ? {} : { settings: trimmed.settings }),
        ...(trimmed.disallowedTools === undefined
          ? {}
          : { disallowedTools: trimmed.disallowedTools }),
      },
      sandboxEnv,
    );
    const left = refusedSet.filter((name) => stillLoaded(refusedAll, name));
    refusals.push({
      what: 'refused set (after), read-only step, Web off',
      saving: sandbox.input - refusedAll.input,
      loaded: left.length > 0,
    });
    if (left.length > 0) console.info(`still loaded after the refused set: ${left.join(', ')}`);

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
      scope: null,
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

  // The builder's own setup from their home, as Claude Code loads it and as a 10db session lists it: each
  // item counted on its own. A lane gets the memory files through the instructions snapshot, counted there.
  const memoryOf = (m: Measured) => m.usage.memoryFiles.reduce((sum, f) => sum + f.tokens, 0);
  const asLoaded = await measure({
    settingSources: ['user'],
    settings: { autoMemoryEnabled: false },
  });
  rows.push({
    piece: "Builder's setup as Claude Code loads it, every skill described (before)",
    whose: Whose.Builder,
    tokens: asLoaded.input - builtins.input - memoryOf(asLoaded),
  });
  const listed: Options = {
    settingSources: ['user'],
    settings: { autoMemoryEnabled: false, skillOverrides: sessionListings(home) },
  };
  const setup = await measure(listed);
  rows.push({
    piece:
      "Builder's setup (skills, plugins, servers, connectors; plugin and synced skills by name; memory files left out)",
    whose: Whose.Builder,
    tokens: setup.input - builtins.input - memoryOf(setup),
  });
  const savings = await serverSavings(setup, listed);
  const usage = args.usage ? laneUsage() : null;
  const perDay = usage === null ? TRANSCRIPT_CALLS_PER_DAY : Math.round(usage.calls / days);
  writeOut(rows, refusals, setup, savings, usage, perDay);
  writeStart(fullLane, args.usage ? firstCalls() : null);
}

/**
 * The skill listings a 10db session gives the builder's setup: each plugin's skills, installed or synced, by
 * name only, the claude.ai-synced skills too, and the builder's own overrides kept (`createSetupDir`).
 */
function sessionListings(home: string): Record<string, SkillListing> {
  const plugins = readInstalledPlugins(home).filter((p) => p.enabledInClaude);
  const listings: Record<string, SkillListing> = {};
  for (const p of plugins)
    Object.assign(listings, pluginSkillsByName(p.name, join(p.installPath, 'skills')));
  return { ...listings, ...setupSkillOverrides(home) };
}

const MCP_TOOL_PREFIX = 'mcp__';

/**
 * What turning each builder MCP server or connector off saves a call: the setup run against one with that
 * server's tools disallowed, so its deferred tool names and instructions drop out as they do in a lane.
 */
async function serverSavings(
  setup: Measured,
  options: Options,
): Promise<ReadonlyMap<string, number>> {
  const savings = new Map<string, number>();
  for (const name of new Set(setup.usage.mcpTools.map((t) => t.serverName))) {
    const without = await measure({ ...options, disallowedTools: [`${MCP_TOOL_PREFIX}${name}`] });
    savings.set(name, setup.input - without.input);
  }
  return savings;
}

/** A rough token count for text the token-count API doesn't see on its own; labelled "est." wherever shown. */
const CHARS_PER_TOKEN = 4;

/**
 * What listing a server's deferred tool names costs a call, by character count. The listing spells each name
 * in full (`mcp__<server>__<tool>`), so a bare name from the usage report is counted with its prefix.
 */
function nameListEstimate(m: Measured, serverName: string): number {
  return m.usage.mcpTools
    .filter((t) => t.serverName === serverName && t.isLoaded === false)
    .map((t) =>
      t.name.startsWith(MCP_TOOL_PREFIX) ? t.name : `${MCP_TOOL_PREFIX}${serverName}__${t.name}`,
    )
    .reduce((sum, name) => sum + Math.ceil(name.length / CHARS_PER_TOKEN), 0);
}

/**
 * A server's saving is the measured delta when it is positive. A run that reads 0 or less saw no difference
 * (Claude Code lists connector and deferred names after the first response, and the disallow rule has a fixed
 * cost of its own), so it is not a saving; the name-list estimate stands beside it either way.
 */
function serverSavingText(m: Measured, serverName: string, delta: number | undefined): string {
  const measured = delta !== undefined && delta > 0 ? String(delta) : 'below noise';
  return `${measured} (name list est. ${String(nameListEstimate(m, serverName))})`;
}

function setupItems(
  m: Measured,
  savings: ReadonlyMap<string, number>,
  usage: Usage | null,
): string[] {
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
        `| MCP server ${name} | ${String(s.loaded)} loaded, ${String(s.deferred)} deferred | ${String(instructions.get(name) ?? 0)} | ${serverSavingText(m, name, savings.get(name))} | ${used(usage?.byServer, name)} |`,
    ),
    // A skill's listing is all it costs a call until it is called, so turning it off saves that.
    ...(m.usage.skills?.skillFrontmatter ?? []).map(
      (s) =>
        `| Skill ${s.pluginName === undefined ? s.name : `${s.pluginName}:${s.name}`} (${s.source}) | ${String(s.tokens)} | 0 | ${String(s.tokens)} | ${used(usage?.bySkill, s.name.split(':').at(-1) ?? s.name)} |`,
    ),
    ...m.usage.agents.map(
      (a) => `| Agent ${a.agentType} (${a.source}) | ${String(a.tokens)} | 0 | - | - |`,
    ),
    ...m.usage.memoryFiles.map(
      (f) => `| Memory file ${underHome(f.path)} | ${String(f.tokens)} | 0 | - | - |`,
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
  refusals: readonly Refusal[],
  setup: Measured,
  savings: ReadonlyMap<string, number>,
  usage: Usage | null,
  perDay: number,
): void {
  const callsNote =
    usage === null
      ? `${String(perDay)} calls a day (the builder's transcript figure)`
      : `${String(perDay)} calls a day over the last ${String(days)} day(s) of lane transcripts`;
  const status = (r: Refusal) =>
    r.loaded === null ? 'setting' : r.loaded ? 'still loaded' : 'schema removed';
  const used = usage === null ? null : usageRows(usage);
  if (used !== null && used.conflicts.length > 0)
    console.info(`refused but used: ${used.conflicts.join(', ')}`);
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
    '| Builder setup item | Tokens (schemas or listing) | Instructions | Saving per call | Lane calls (24 h) |',
    '| --- | ---: | ---: | ---: | ---: |',
    ...setupItems(setup, savings, usage),
    '',
    '| Left out of a lane | Saving a call | Saving a day | Schema |',
    '| --- | ---: | ---: | --- |',
    ...refusals.map(
      (r) => `| ${r.what} | ${String(r.saving)} | ${String(r.saving * perDay)} | ${status(r)} |`,
    ),
    ...(used === null
      ? []
      : [
          '',
          `Built-in calls by role, last ${String(days)} day(s); a refused call is not counted. Refused but used: ${used.conflicts.join(', ') || 'none'}.`,
          '',
          ...used.rows,
        ]),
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
