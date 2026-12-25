import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { AgentServerState, AgentSkillTool } from '@10db/contracts';
import { createTestStore } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tempDir, type TempDir } from '../../test/fixtures';
import { createEventBus, createStateStore } from '../events';
import { silentLogger } from '../log';
import { appBridge, createAgentSkill, createMcpRegistration } from './index';

const { ClaudeCode, Codex } = AgentSkillTool;
const { Added, NotAdded, NameTaken, NotInstalled, Failed, Checking } = AgentServerState;

const APP = '/Applications/10db.app/Contents';
const bridge = {
  node: `${APP}/MacOS/tendb-node`,
  script: `${APP}/Resources/daemon/builder-mcp.mjs`,
};
const ours = { command: bridge.node, args: [bridge.script] };
const moved = {
  command: '/Users/me/Downloads/10db.app/Contents/MacOS/tendb-node',
  args: ['/Users/me/Downloads/10db.app/Contents/Resources/daemon/builder-mcp.mjs'],
};
const theirs = { command: '/Users/me/bin/10db-builder', args: ['--mine'] };

/** `mcp add`, `get` and `remove` as each real CLI answers them, over one JSON file, with every call logged. */
const FAKE_CLI = `#!${process.execPath}
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
const claude = process.argv[1].endsWith('claude');
const file = claude
  ? (process.env.CLAUDE_CONFIG_DIR ?? process.env.HOME) + '/.claude.json'
  : (process.env.CODEX_HOME ?? process.env.HOME + '/.codex') + '/servers.json';
const args = process.argv.slice(2);
appendFileSync(process.argv[1] + '.calls', args.join(' ') + '\\n');
const fail = (text) => { console.error(text); process.exit(1); };
const settings = JSON.parse(readFileSync(file, 'utf8'));
if (settings.broken) fail('Error: the settings are broken\\n  token = "sk-canary"');
const save = () => writeFileSync(file, JSON.stringify(settings));
const [, verb, ...rest] = claude ? args.filter((a) => a !== '--scope' && a !== 'user') : args;
const [name] = rest;
const servers = (settings.mcpServers ??= {});
if (verb === 'get') {
  if (!servers[name]) fail("Error: No MCP server named '" + name + "' found.");
  console.log(JSON.stringify({ name, transport: { type: 'stdio', ...servers[name] } }));
} else if (verb === 'remove') {
  delete servers[name];
  save();
} else {
  if (claude && servers[name]) fail('MCP server ' + name + ' already exists in user config');
  const [command, ...tail] = rest.slice(rest.indexOf('--') + 1);
  servers[name] = { command, args: tail };
  save();
}
`;

let root: TempDir;
let home: string;
let bin: string;
beforeEach(() => {
  root = tempDir('mcp-registration');
  home = join(root.path, 'home');
  bin = join(root.path, 'bin');
  mkdirSync(join(home, '.codex'), { recursive: true });
  mkdirSync(bin);
  for (const name of ['claude', 'codex']) {
    writeFileSync(join(bin, name), FAKE_CLI);
    chmodSync(join(bin, name), 0o755);
  }
});
afterEach(() => {
  root.cleanup();
});

const claudeFile = (): string => join(home, '.claude.json');
const codexFile = (): string => join(home, '.codex', 'servers.json');
/** Both tools' settings, each holding a server and a setting of the builder's beside `entry`. */
function seed(entry: unknown): void {
  const mcpServers = {
    linear: { type: 'http', url: 'https://mcp.linear.app/mcp' },
    ...(entry === null ? {} : { '10db-builder': entry }),
  };
  for (const file of [claudeFile(), codexFile()])
    writeFileSync(file, JSON.stringify({ theme: 'dark', mcpServers }));
}
const settingsIn = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'));
const withEntry = (entry: unknown): unknown => ({
  theme: 'dark',
  mcpServers: {
    linear: { type: 'http', url: 'https://mcp.linear.app/mcp' },
    ...(entry === null ? {} : { '10db-builder': entry }),
  },
});
const calls = (name: string): string[] =>
  existsSync(join(bin, `${name}.calls`))
    ? readFileSync(join(bin, `${name}.calls`), 'utf8')
        .trim()
        .split('\n')
    : [];

const registration = () =>
  createMcpRegistration({
    bridge,
    cliOf: (tool) =>
      Promise.resolve({ ready: true, path: join(bin, tool === ClaudeCode ? 'claude' : 'codex') }),
    home,
    env: { PATH: '/usr/bin:/bin' },
    logger: silentLogger,
  });

/** Applies the switch once and answers each tool's state and reason when both are settled. */
async function settled(enabled: boolean) {
  const servers = registration();
  servers.apply(enabled);
  await vi.waitFor(
    () => {
      expect(servers.servers().map((s) => s.state)).not.toContain(Checking);
    },
    { timeout: 15_000 },
  );
  return Object.fromEntries(servers.servers().map((s) => [s.tool, s]));
}

describe("10db's MCP server in the builder's agent tools", () => {
  it.each([
    { found: 'nothing', entry: null, enabled: true, state: Added, left: ours },
    { found: 'its own', entry: ours, enabled: true, state: Added, left: ours },
    { found: 'its own, of a moved app', entry: moved, enabled: true, state: Added, left: ours },
    { found: "another's", entry: theirs, enabled: true, state: NameTaken, left: theirs },
    { found: 'nothing', entry: null, enabled: false, state: NotAdded, left: null },
    { found: 'its own', entry: moved, enabled: false, state: NotAdded, left: null },
    { found: "another's", entry: theirs, enabled: false, state: NotAdded, left: theirs },
  ])(
    'with $found there and the switch $enabled, ends $state and leaves the rest alone',
    async ({ entry, enabled, state, left }) => {
      seed(entry);
      const servers = await settled(enabled);
      expect(servers).toMatchObject({ [ClaudeCode]: { state }, [Codex]: { state } });
      expect(settingsIn(claudeFile())).toEqual(withEntry(left));
      expect(settingsIn(codexFile())).toEqual(withEntry(left));
    },
  );

  it('skips a tool never used here, and says why another could not be read', async () => {
    writeFileSync(codexFile(), JSON.stringify({ broken: true }));
    const servers = await settled(true);
    expect(servers[ClaudeCode]?.state).toBe(NotInstalled);
    expect(calls('claude')).toEqual([]);
    expect(existsSync(claudeFile())).toBe(false);
    // An entry the read missed would be replaced by an add, so none is tried; the settings are never quoted.
    expect(servers[Codex]).toMatchObject({
      state: Failed,
      reason: 'the settings are broken',
    });
    expect(calls('codex')).toEqual(['mcp get 10db-builder --json']);
  });

  it('is named only by the installed app, and registered only on its own data folder', () => {
    expect(appBridge(bridge.node, `${APP}/Resources/daemon`)).toEqual(bridge);
    expect(appBridge(process.execPath, join(root.path, 'dist'))).toBeNull();
    expect(
      appBridge(
        '/Applications/10db Dev.app/Contents/MacOS/tendb-node',
        '/Applications/10db Dev.app/Contents/Resources/daemon',
      ),
    ).toBeNull();

    const { store, close } = createTestStore();
    const servers = registration();
    const apply = vi.spyOn(servers, 'apply');
    const skill = createAgentSkill({
      state: createStateStore(store, createEventBus()),
      placement: { kind: 'not_installable', reason: 'other_data_dir', shippedDir: null },
      home,
      servers,
      logger: silentLogger,
    });
    skill.atStart();
    skill.onceServing();
    expect(skill.setEnabled(true).servers).toEqual([]);
    expect(apply).not.toHaveBeenCalled();
    expect(readdirSync(home)).toEqual(['.codex']);
    close();
  });
});
