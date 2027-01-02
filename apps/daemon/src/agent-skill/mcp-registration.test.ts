import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { AgentServerState, AgentSkillTool } from '@10db/contracts';
import { createTestStore } from '@10db/db';
import { parse, stringify } from 'smol-toml';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tempDir, type TempDir } from '../../test/fixtures';
import { createLauncher, unavailableKeychain } from '../environment';
import { createEventBus, createStateStore } from '../events';
import { silentLogger } from '../log';
import {
  type AgentSkillPlacement,
  appBridge,
  createAgentSkill,
  createMcpRegistration,
} from './index';

const { ClaudeCode, Codex } = AgentSkillTool;
const { Added, NotAdded, LeftAsIs, NotInstalled, Failed, Checking } = AgentServerState;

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
/** What Codex writes in an entry when the builder tells it to always allow a tool. */
const approvals = { tendb_run: { approval_mode: 'approve' } };
const allowed = { ...ours, tools: approvals };
const allowedMoved = { ...moved, tools: approvals };
const theirs = { command: '/Users/me/bin/10db-builder', args: ['--mine'] };

/**
 * `mcp add` and `mcp remove` as each real CLI does them on its own settings file, with every call logged. An add
 * holds while a `.hold` file is beside it.
 */
const FAKE_CLI = `#!/usr/bin/env node
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs');
const toml = require(${JSON.stringify(createRequire(import.meta.url).resolve('smol-toml'))});
const claude = process.argv[1].endsWith('claude');
const file = claude
  ? (process.env.CLAUDE_CONFIG_DIR ?? process.env.HOME) + '/.claude.json'
  : (process.env.CODEX_HOME ?? process.env.HOME + '/.codex') + '/config.toml';
const { parse, stringify } = claude ? JSON : toml;
const args = process.argv.slice(2);
appendFileSync(process.argv[1] + '.calls', args.join(' ') + '\\n');
const fail = (text) => { console.error(text); process.exit(1); };
const settings = existsSync(file) ? parse(readFileSync(file, 'utf8')) : {};
if (settings.broken) fail('Error: the settings are broken\\n  token = "sk-canary"');
const [, verb, ...rest] = claude ? args.filter((a) => a !== '--scope' && a !== 'user') : args;
const [name] = rest;
const servers = (settings[claude ? 'mcpServers' : 'mcp_servers'] ??= {});
if (verb === 'remove') {
  delete servers[name];
} else {
  if (claude && servers[name]) fail('MCP server ' + name + ' already exists in user config');
  const [command, ...tail] = rest.slice(rest.indexOf('--') + 1);
  servers[name] = claude ? { type: 'stdio', command, args: tail, env: {} } : { command, args: tail };
}
const save = () => {
  if (verb === 'add' && existsSync(process.argv[1] + '.hold')) return setTimeout(save, 20);
  writeFileSync(file, stringify(settings));
};
save();
`;

let root: TempDir;
let home: string;
let bin: string;
beforeEach(() => {
  root = tempDir('mcp-registration');
  home = join(root.path, 'home');
  bin = join(root.path, 'bin');
  mkdirSync(join(home, '.codex'), { recursive: true });
  install(bin);
});
afterEach(() => {
  root.cleanup();
});

function install(dir: string): void {
  mkdirSync(dir, { recursive: true });
  for (const name of ['claude', 'codex']) {
    writeFileSync(join(dir, name), FAKE_CLI);
    chmodSync(join(dir, name), 0o755);
  }
}
const claudeFile = (): string => join(home, '.claude.json');
const codexFile = (): string => join(home, '.codex', 'config.toml');
/** A tool's settings as text: a server and a setting of the builder's, beside `entry` under 10db's name. */
const claudeWith = (entry: object | null): string =>
  JSON.stringify({
    theme: 'dark',
    mcpServers: {
      linear: { type: 'http', url: 'https://mcp.linear.app/mcp' },
      ...(entry === null ? {} : { '10db-builder': { type: 'stdio', env: {}, ...entry } }),
    },
  });
const codexWith = (entry: object | null): string =>
  stringify({
    model: 'made-up',
    mcp_servers: {
      linear: { url: 'https://mcp.linear.app/mcp' },
      ...(entry === null ? {} : { '10db-builder': entry }),
    },
  });
function seed(entry: object | null): void {
  writeFileSync(claudeFile(), claudeWith(entry));
  writeFileSync(codexFile(), codexWith(entry));
}
function expectLeft(entry: object | null): void {
  expect(JSON.parse(readFileSync(claudeFile(), 'utf8'))).toEqual(JSON.parse(claudeWith(entry)));
  expect(parse(readFileSync(codexFile(), 'utf8'))).toEqual(parse(codexWith(entry)));
}
const calls = (name: string, dir = bin): string[] =>
  existsSync(join(dir, `${name}.calls`))
    ? readFileSync(join(dir, `${name}.calls`), 'utf8')
        .trim()
        .split('\n')
    : [];

const registration = (login: Readonly<Record<string, string>> = {}) =>
  createMcpRegistration({
    bridge,
    home,
    closedRoots: () => [join(root.path, 'closed')],
    launcher: createLauncher({
      base: () => ({ ...login, PATH: `${login['PATH'] ?? bin}:${dirname(process.execPath)}` }),
      clientApp: 'test/0',
      keychain: unavailableKeychain,
    }),
    logger: silentLogger,
  });

/** Each tool's state and reason, once none is still being looked at. */
async function settled(servers: Pick<ReturnType<typeof registration>, 'servers'>) {
  await vi.waitFor(
    () => {
      expect(servers.servers().map((s) => s.state)).not.toContain(Checking);
    },
    { timeout: 15_000 },
  );
  return Object.fromEntries(servers.servers().map((s) => [s.tool, s]));
}
function applied(enabled: boolean, login?: Readonly<Record<string, string>>) {
  const servers = registration(login);
  servers.apply(enabled);
  return settled(servers);
}

describe("10db's MCP server in the builder's agent tools", () => {
  it.each([
    { found: 'nothing', entry: null, enabled: true, state: Added, left: ours },
    { found: 'its own', entry: ours, enabled: true, state: Added, left: ours },
    { found: 'its own, of a moved app', entry: moved, enabled: true, state: Added, left: ours },
    { found: "another's", entry: theirs, enabled: true, state: LeftAsIs, left: theirs },
    { found: 'nothing', entry: null, enabled: false, state: NotAdded, left: null },
    { found: 'its own', entry: moved, enabled: false, state: NotAdded, left: null },
    { found: "another's", entry: theirs, enabled: false, state: LeftAsIs, left: theirs },
    { found: 'its own, allowed', entry: allowed, enabled: true, state: Added, left: allowed },
    { found: 'a moved one, allowed', entry: allowedMoved, enabled: true, state: Added, left: ours },
    { found: 'its own, allowed', entry: allowed, enabled: false, state: NotAdded, left: null },
    ...[
      { env: { A: 'b' } },
      { enabled: false },
      { tools: { ...approvals, tendb_read: { approval_mode: 'prompt' } } },
      { tools: { ...approvals, tendb_read: { output_token_limit: 9 } } },
    ].flatMap((change) =>
      [true, false].map((enabled) => {
        const changed = { ...moved, ...change };
        const [key = ''] = Object.keys(change);
        const found = `its own, with ${key} changed`;
        return { found, entry: changed, enabled, state: LeftAsIs, left: changed };
      }),
    ),
  ])(
    'with $found there and the switch $enabled, ends $state and leaves the rest alone',
    async ({ entry, enabled, state, left }) => {
      seed(entry);
      expect(await applied(enabled)).toMatchObject({ [ClaudeCode]: { state }, [Codex]: { state } });
      expectLeft(left);
    },
  );

  it('runs the first command on the login PATH, and nothing from a folder 10db or a lane writes', async () => {
    const folder = (name: string) => join(root.path, name);
    const link = (from: string, to: string) => {
      mkdirSync(from);
      for (const name of ['claude', 'codex']) symlinkSync(join(to, name), join(from, name));
    };
    install(folder('closed'));
    link(folder('into-closed'), folder('closed'));
    link(folder('linked'), bin);
    // What a command starts comes from the same folders: this node would fail it.
    writeFileSync(join(folder('closed'), 'node'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    seed(null);
    const closed = [folder('closed'), folder('into-closed'), 'closed', ''].join(':');
    expect(await applied(true, { PATH: closed })).toMatchObject({
      [ClaudeCode]: { state: NotInstalled },
      [Codex]: { state: NotInstalled },
    });
    expectLeft(null);

    expect(await applied(true, { PATH: `${closed}:${folder('linked')}:${bin}` })).toMatchObject({
      [ClaudeCode]: { state: Added },
      [Codex]: { state: Added },
    });
    const ran = ['closed', 'into-closed', 'linked', 'bin'].filter(
      (name) => calls('claude', folder(name)).length + calls('codex', folder(name)).length > 0,
    );
    expect(ran).toEqual(['linked']);
  });

  it('changes the settings the terminal uses, and none for a tool never used', async () => {
    const [claude, codex] = [join(root.path, 'claude'), join(root.path, 'codex')];
    const login = { CLAUDE_CONFIG_DIR: claude, CODEX_HOME: codex };
    seed(null);
    expect(await applied(true, login)).toMatchObject({
      [ClaudeCode]: { state: NotInstalled },
      [Codex]: { state: NotInstalled },
    });
    expect([existsSync(claude), existsSync(codex), calls('claude'), calls('codex')]).toEqual([
      false,
      false,
      [],
      [],
    ]);

    mkdirSync(claude);
    mkdirSync(codex);
    writeFileSync(join(claude, '.claude.json'), claudeWith(null));
    expect(await applied(true, login)).toMatchObject({
      [ClaudeCode]: { state: Added },
      [Codex]: { state: Added },
    });
    expect(readFileSync(join(claude, '.claude.json'), 'utf8')).toContain(bridge.script);
    expect(readFileSync(join(codex, 'config.toml'), 'utf8')).toContain(bridge.script);
    expectLeft(null);
  });

  it('says why settings could not be read or changed, and never quotes them', async () => {
    writeFileSync(claudeFile(), JSON.stringify({ broken: true }));
    writeFileSync(codexFile(), 'token = "sk-canary');
    const servers = await applied(true);
    expect(servers[ClaudeCode]).toMatchObject({ state: Failed, reason: 'the settings are broken' });
    expect(servers[Codex]).toMatchObject({
      state: Failed,
      reason: `${codexFile()} can't be read as Codex writes it`,
    });
    // An entry the read missed would be replaced by an add, so none is tried.
    expect(calls('codex')).toEqual([]);
  });

  it('lets a change under way finish when it stops, and starts no other', async () => {
    seed(moved);
    const hold = join(bin, 'claude.hold');
    writeFileSync(hold, '');
    const servers = registration();
    servers.apply(true);
    await vi.waitFor(
      () => {
        expect(calls('claude')).toHaveLength(2);
      },
      { timeout: 15_000 },
    );
    const stopped = servers.stop();
    rmSync(hold);
    await stopped;
    expect(JSON.parse(readFileSync(claudeFile(), 'utf8'))).toEqual(JSON.parse(claudeWith(ours)));
    expect(calls('codex')).toEqual([]);
  });

  it('is named only by the installed app, and registered only on its own data folder', async () => {
    expect(appBridge(bridge.node, `${APP}/Resources/daemon`)).toEqual(bridge);
    expect(appBridge(process.execPath, join(root.path, 'dist'))).toBeNull();
    expect(
      appBridge(
        '/Applications/10db Dev.app/Contents/MacOS/tendb-node',
        '/Applications/10db Dev.app/Contents/Resources/daemon',
      ),
    ).toBeNull();
    const translocated = '/private/var/folders/x/T/AppTranslocation/0A1B/d/10db.app/Contents';
    expect(
      appBridge(`${translocated}/MacOS/tendb-node`, `${translocated}/Resources/daemon`),
    ).toBeNull();

    const { store, close } = createTestStore();
    seed(null);
    const start = (placement: AgentSkillPlacement) => {
      const skill = createAgentSkill({
        state: createStateStore(store, createEventBus()),
        placement,
        home,
        servers: registration(),
        rules: () => null,
        logger: silentLogger,
      });
      skill.onceServing();
      return skill;
    };
    const shippedDir = join(root.path, 'shipped');
    const elsewhere = start({ kind: 'not_installable', reason: 'other_data_dir', shippedDir });
    expect(elsewhere.setEnabled(true).servers).toEqual([]);
    // The app's own, started after it, settles last: every call by then is this one's.
    const installed = start({ kind: 'installable', shippedDir });
    await settled({ servers: () => installed.status().servers });
    expect([calls('claude').length, calls('codex').length]).toEqual([1, 1]);
    close();
  });
});
