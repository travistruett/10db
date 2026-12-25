import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AGENT_SKILL_TOKEN_FILE,
  BUILDER_INSTRUCTIONS,
  BuilderToolName,
  builderToolList,
  McpToolName,
} from '@10db/contracts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AGENT_SKILL_REFUSAL } from '../src/api';
import type { RunningDaemon } from '../src/daemon';
import { FakeAdapter } from '../src/sessions';
import { createTempRepo, tempDir } from './fixtures';
import { startDaemonWithProfiles } from './daemon-with-profiles';

let data: { path: string; cleanup(): void };
let repo: { path: string; cleanup(): void };
let daemon: RunningDaemon;
let client: Client;
/** Starts a daemon and connects the builder's client to it, as the bridge does: with the agents' token. */
async function boot() {
  daemon = await startDaemonWithProfiles({
    sandbox: null,
    dataDir: data.path,
    port: 0,
    adapter: new FakeAdapter({}),
    logLevel: 'debug',
    caffeinate: () => null,
    watch: false,
  });
  const token = readFileSync(join(data.path, AGENT_SKILL_TOKEN_FILE), 'utf8');
  client = new Client({ name: 'test', version: '0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${daemon.url}/builder/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
}
beforeEach(async () => {
  data = tempDir('builder mcp');
  repo = createTempRepo();
  await boot();
});
afterEach(async () => {
  await client.close();
  await daemon.stop();
  repo.cleanup();
  data.cleanup();
});

describe('the builder MCP endpoint', () => {
  it('lists exactly the builder tools, none of them a lane tool', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(builderToolList().map((t) => t.name));
    const lane = new Set<string>(Object.values(McpToolName));
    expect(tools.filter((t) => lane.has(t.name))).toEqual([]);
    expect(tools.map((t) => t.name).sort()).toEqual(Object.values(BuilderToolName).sort());
    // Each stands for a route the agents' token reaches; most refuse this empty call for its input instead.
    for (const { name } of tools) {
      const answer = await client.callTool({ name, arguments: {} });
      expect(JSON.stringify(answer.content), name).not.toContain(AGENT_SKILL_REFUSAL.message);
    }
  });

  it('sends the drafting instructions', () => {
    expect(client.getInstructions()).toBe(BUILDER_INSTRUCTIONS);
  });
});
