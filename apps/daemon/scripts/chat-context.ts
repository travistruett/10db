/**
 * Measures what a new chat starts with when every connector is on: runs a Claude Code against a fake model
 * endpoint and fake MCP servers on localhost, once with ToolSearch in the chat's built-in tools and once
 * without it, and prints the tool definitions each request carried and Claude Code's own context categories.
 * It needs no login and costs nothing; the token counts are a quarter of the characters, so read them as
 * shares, not as the model's count. Manual, never part of the gate.
 *
 *   pnpm --filter @10db/daemon exec tsx scripts/chat-context.ts --claude <path to claude> --model <id> \
 *     [--unsearchable-model <id of a model Claude Code gives no tool search>]
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { query, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { chatProfile } from '../src/chat/hooks';

/** Stand-ins for connectors: how many tools each lists. */
const CONNECTORS: Readonly<Record<string, number>> = {
  figma: 50,
  linear: 200,
  gmail: 30,
  calendar: 10,
  drive: 15,
  zoom: 25,
  docs: 8,
};
/** The tool the fake model reaches for, to show a connector's tool can still be found and called. */
const WANTED = 'mcp__figma__figma_tool_3';

const Rpc = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string(),
  params: z
    .looseObject({ protocolVersion: z.string().optional(), name: z.string().optional() })
    .optional(),
});
const ModelRequest = z.looseObject({
  stream: z.boolean().optional(),
  tools: z.array(z.looseObject({ name: z.string() })).optional(),
});
type Tools = NonNullable<z.infer<typeof ModelRequest>['tools']>;

const fakeTools = (server: string, count: number) =>
  Array.from({ length: count }, (_, i) => ({
    name: `${server}_tool_${String(i)}`,
    description: `Does thing ${String(i)} in ${server}. ${'Use it when the message asks about that thing. '.repeat(12)}`,
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', description: 'What to look for.' } },
    },
  }));

function body(req: NodeJS.ReadableStream): Promise<string> {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += String(chunk);
    });
    req.on('end', () => {
      resolve(raw);
    });
    req.on('error', reject);
  });
}

const json = (res: ServerResponse, value: unknown): void => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(value));
};

function listen(server: Server): Promise<string> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      // A listening TCP server's address is always an AddressInfo.
      const { port } = server.address() as AddressInfo;
      resolve(`http://127.0.0.1:${String(port)}`);
    });
  });
}

/** One block of a fake reply: the model's words, or a call of a tool. */
type Block =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'tool_use'; readonly name: string; readonly input: unknown };

function stream(res: ServerResponse, model: string, turn: number, block: Block): void {
  const start =
    block.type === 'text'
      ? { type: 'text', text: '' }
      : { type: 'tool_use', id: `toolu_${String(turn)}`, name: block.name, input: {} };
  const delta =
    block.type === 'text'
      ? { type: 'text_delta', text: block.text }
      : { type: 'input_json_delta', partial_json: JSON.stringify(block.input) };
  const usage = { input_tokens: 1000, output_tokens: 5 };
  const message = {
    id: `msg_${String(turn)}`,
    type: 'message',
    role: 'assistant',
    model,
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage,
  };
  const stopReason = block.type === 'text' ? 'end_turn' : 'tool_use';
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const event of [
    { type: 'message_start', message },
    { type: 'content_block_start', index: 0, content_block: start },
    { type: 'content_block_delta', index: 0, delta },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: stopReason, stop_sequence: null }, usage },
    { type: 'message_stop' },
  ])
    res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  res.end();
}

interface Variant {
  readonly label: string;
  readonly tools: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly model?: string;
}

async function measure(
  claude: string,
  root: string,
  model: string,
  variant: Variant,
): Promise<void> {
  const requests: Tools[] = [];
  const called: string[] = [];

  const mcp = createServer((req, res) => {
    const server = (req.url ?? '').slice(1);
    void body(req).then((raw) => {
      if (req.method !== 'POST') {
        res.writeHead(405).end();
        return;
      }
      const message = Rpc.parse(JSON.parse(raw));
      if (message.id === undefined) {
        res.writeHead(202).end();
        return;
      }
      const reply = (result: unknown): void => {
        json(res, { jsonrpc: '2.0', id: message.id, result });
      };
      if (message.method === 'initialize')
        reply({
          protocolVersion: message.params?.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: server, version: '1' },
        });
      else if (message.method === 'tools/list')
        reply({ tools: fakeTools(server, CONNECTORS[server] ?? 5) });
      else if (message.method === 'tools/call') {
        called.push(`${server}:${message.params?.name ?? ''}`);
        reply({ content: [{ type: 'text', text: 'found it' }] });
      } else reply({});
    });
  });

  const api = createServer((req, res) => {
    void body(req).then((raw) => {
      if (req.url?.includes('count_tokens') === true) {
        json(res, { input_tokens: Math.ceil(raw.length / 4) });
        return;
      }
      if (req.url?.includes('/v1/messages') !== true) {
        res.writeHead(404).end('{}');
        return;
      }
      const { stream: streamed, tools } = ModelRequest.parse(JSON.parse(raw));
      if (streamed !== true || tools === undefined || tools.length === 0) {
        json(res, {
          id: 'msg_aside',
          type: 'message',
          role: 'assistant',
          model,
          content: [{ type: 'text', text: '{}' }],
          stop_reason: 'end_turn',
          usage: { input_tokens: 1, output_tokens: 1 },
        });
        return;
      }
      requests.push(tools);
      const names = tools.map((t) => t.name);
      const turn = requests.length;
      // Search for the tool where it isn't loaded, call it, then stop.
      if (turn === 1 && !names.includes(WANTED) && names.includes('ToolSearch'))
        stream(res, model, turn, {
          type: 'tool_use',
          name: 'ToolSearch',
          input: { query: `select:${WANTED}` },
        });
      else if (called.length === 0 && turn < 3)
        stream(res, model, turn, { type: 'tool_use', name: WANTED, input: { query: 'x' } });
      else stream(res, model, turn, { type: 'text', text: 'done' });
    });
  });

  const apiUrl = await listen(api);
  const mcpUrl = await listen(mcp);
  const dir = join(root, variant.label.replaceAll(/\W+/g, '-'));
  for (const name of ['home', 'config', 'cwd']) mkdirSync(join(dir, name), { recursive: true });

  let finish = (): void => undefined;
  const finished = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let send = (): void => undefined;
  const ready = new Promise<void>((resolve) => {
    send = resolve;
  });
  async function* input(): AsyncGenerator<SDKUserMessage> {
    await ready;
    yield {
      type: 'user',
      message: { role: 'user', content: 'Use the Figma tool.' },
      parent_tool_use_id: null,
      session_id: '',
    };
    await finished;
  }

  const q = query({
    prompt: input(),
    options: {
      pathToClaudeCodeExecutable: claude,
      cwd: join(dir, 'cwd'),
      model: variant.model ?? model,
      tools: [...variant.tools],
      settingSources: [],
      strictMcpConfig: true,
      systemPrompt: { type: 'preset', preset: 'claude_code' },
      canUseTool: (_name, updatedInput) => Promise.resolve({ behavior: 'allow', updatedInput }),
      // Nothing of the caller's env but what a process needs: no key, token or endpoint of theirs.
      env: {
        PATH: process.env['PATH'],
        TMPDIR: process.env['TMPDIR'],
        // Claude Code's own temp folder, which it otherwise makes under /tmp.
        CLAUDE_CODE_TMPDIR: root,
        HOME: join(dir, 'home'),
        CLAUDE_CONFIG_DIR: join(dir, 'config'),
        ANTHROPIC_API_KEY: 'sk-ant-fake-for-localhost',
        ANTHROPIC_BASE_URL: apiUrl,
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
        DISABLE_AUTOUPDATER: '1',
        ...variant.env,
      },
    },
  });
  // Read to the end: leaving the loop early closes the query before its context can be asked for.
  let replied = (): void => undefined;
  const reply = new Promise<void>((resolve) => {
    replied = resolve;
  });
  const pump = (async () => {
    for await (const message of q) if (message.type === 'result') replied();
  })();
  const servers = Object.fromEntries(
    Object.keys(CONNECTORS).map((name) => [
      name,
      { type: 'http' as const, url: `${mcpUrl}/${name}` },
    ]),
  );
  await q.setMcpServers({
    ...servers,
    '10db': { type: 'http', url: `${mcpUrl}/10db`, alwaysLoad: true },
  });
  send();
  await reply;

  console.log(`\n## ${variant.label}`);
  for (const [i, tools] of requests.entries()) {
    const connector = tools.filter(
      (t) => t.name.startsWith('mcp__') && !t.name.startsWith('mcp__10db__'),
    );
    console.log(
      `request ${String(i + 1)}: ${String(tools.length)} tools, ${String(connector.length)} from connectors, ${String(JSON.stringify(tools).length)} characters of definitions`,
    );
  }
  console.log(`called: ${called.join(' ') || 'nothing'}`);
  for (const detail of ['summary', 'full'] as const) {
    const usage = await q.getContextUsage({ detail });
    console.log(
      `${detail}: ${String(usage.totalTokens)} of ${String(usage.maxTokens)}; ${usage.categories
        .map((c) => `${c.id ?? c.name}(${c.kind})=${String(c.tokens)}`)
        .join(' ')}`,
    );
    const others = usage.mcpTools.filter((t) => t.serverName !== '10db');
    console.log(
      `${detail}: ${String(others.length)} connector tools listed, ${String(others.filter((t) => t.isLoaded !== false).length)} of them loaded`,
    );
  }
  finish();
  q.close();
  await pump.catch(() => undefined);
  api.close();
  mcp.close();
}

const { values } = parseArgs({
  options: {
    claude: { type: 'string' },
    model: { type: 'string' },
    'unsearchable-model': { type: 'string' },
  },
});
if (values.claude === undefined) throw new Error('Name the Claude Code to run with --claude.');
if (values.model === undefined) throw new Error('Name the model to ask for with --model.');
const unsearchable = values['unsearchable-model'];

const without = chatProfile(true).tools.filter((name) => name !== 'ToolSearch');
const withSearch = [...without, 'ToolSearch'];
const root = mkdtempSync(join(tmpdir(), '10db-chat-context-'));
// The SDK's own stack is a minified line thousands of characters long; its message is what says why.
const fail = (error: unknown): void => {
  console.error(error instanceof Error ? error.message.slice(0, 2_000) : String(error));
  process.exit(1);
};
process.on('uncaughtException', fail);
process.on('unhandledRejection', fail);
try {
  for (const variant of [
    { label: 'without ToolSearch', tools: without },
    { label: 'with ToolSearch', tools: withSearch },
    ...(unsearchable === undefined
      ? []
      : [
          {
            label: 'with ToolSearch, a model without tool search',
            tools: withSearch,
            model: unsearchable,
          },
        ]),
    {
      label: 'with ToolSearch, experimental betas off',
      tools: withSearch,
      env: { CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '1' },
    },
    {
      label: 'with ToolSearch, tool search set off',
      tools: withSearch,
      env: { ENABLE_TOOL_SEARCH: 'false' },
    },
  ])
    await measure(values.claude, root, values.model, variant);
} catch (error) {
  fail(error);
} finally {
  rmSync(root, { recursive: true, force: true });
}
