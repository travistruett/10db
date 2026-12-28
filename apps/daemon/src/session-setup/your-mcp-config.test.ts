import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTestStore, seedProject } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tempDir, type TempDir } from '../../test/fixtures';
import { setProjectTrustOverrides } from '../permissions';
import { readYourMcpConfig } from './your-mcp-config';
import { yourMcpForSession } from './your-mcp-for-session';

let root: TempDir;
let home: string;
let checkout: string;

beforeEach(() => {
  root = tempDir('your-mcp-config');
  const base = realpathSync(root.path);
  home = join(base, 'home');
  checkout = join(base, 'checkout');
  mkdirSync(join(home, '.codex'), { recursive: true });
  mkdirSync(checkout);
});

afterEach(() => {
  root.cleanup();
});

const read = (): ReturnType<typeof readYourMcpConfig> =>
  readYourMcpConfig({ home, laneWritable: [checkout], plugins: [] });

function claudeJson(content: unknown): void {
  writeFileSync(
    join(home, '.claude.json'),
    typeof content === 'string' ? content : JSON.stringify(content),
  );
}

describe('readYourMcpConfig', () => {
  it('${TOKEN} in an argument is refused, naming argument 2 and no text', () => {
    claudeJson({ mcpServers: { s: { command: 'npx', args: ['-y', '--key=${TOKEN}sk-canary'] } } });
    const refusal = read().entries[0]?.refusal ?? '';
    expect(refusal).toBe(
      'Its argument 2 uses ${…}, which would put a value on a command line. Set it in its env block instead.',
    );
    expect(refusal).not.toContain('sk-canary');
    expect(refusal).not.toContain('${TOKEN}');
  });

  it("carries config.toml's oauth client, scopes and resource, and names the secret without its value", () => {
    writeFileSync(
      join(home, '.codex', 'config.toml'),
      [
        '[mcp_servers.docs]',
        'url = "https://mcp.example/mcp"',
        'scopes = ["read", "write"]',
        'oauth_resource = "https://mcp.example"',
        '[mcp_servers.docs.oauth]',
        'client_id = "client-one"',
        'callback_port = 4567',
        'callback_url = "http://127.0.0.1:4567/callback"',
        'client_secret = "sk-canary"',
      ].join('\n'),
    );
    const entry = read().entries[0];
    expect(entry?.refusal).toBeNull();
    expect(entry?.declared?.codex).toMatchObject({
      oauth: {
        clientId: 'client-one',
        callbackPort: 4567,
        callbackUrl: 'http://127.0.0.1:4567/callback',
      },
      scopes: ['read', 'write'],
      oauthResource: 'https://mcp.example',
      unused: ['oauth.client_secret'],
    });
    expect(JSON.stringify(entry)).not.toContain('sk-canary');
  });
});

describe('what a session leaves out', () => {
  it("never loads the server 10db adds to the builder's Claude Code and Codex, and says so quietly", () => {
    const test = createTestStore();
    const project = seedProject(test.store, { repoPath: checkout });
    const command = '/Applications/10db.app/Contents/MacOS/tendb-node';
    const script = '/Applications/10db.app/Contents/Resources/daemon/builder-mcp.mjs';
    claudeJson({ mcpServers: { '10db-builder': { type: 'stdio', command, args: [script] } } });
    writeFileSync(
      join(home, '.codex', 'config.toml'),
      `[mcp_servers.10db-builder]\ncommand = "${command}"\nargs = ["${script}"]\n`,
    );
    // One plan serves a Claude and a Codex session alike, a Full access chat on Codex included. On Claude that chat
    // reads the builder's settings itself: `sessions/full-access.test.ts`.
    const plan = yourMcpForSession({
      db: test.store.db,
      home,
      projectId: project.id,
      projectServerNames: [],
      loginEnv: {},
      laneWritable: [checkout],
      localBinding: false,
      plugins: [],
      onInvalid: () => undefined,
    });
    expect([plan.stdio, plan.remote]).toEqual([{}, {}]);
    expect(plan.leftOut.map((item) => item.expected)).toEqual([true, true]);
    test.close();
  });

  it("holds those Claude Code has off for the project, unless 10db's switch turns one on", () => {
    const test = createTestStore();
    const project = seedProject(test.store, { repoPath: checkout });
    claudeJson({
      projects: {
        [checkout]: { disabledMcpServers: ['claude.ai Gmail', 'claude.ai Linear'] },
        [`${checkout}-other`]: { disabledMcpServers: ['claude.ai Drive'] },
      },
    });
    test.store.write((ctx) => {
      setProjectTrustOverrides(ctx, project.id, {
        connectors: { 'claude.ai Linear': true, 'claude.ai Slack': false },
      });
    });
    const plan = yourMcpForSession({
      db: test.store.db,
      home,
      projectId: project.id,
      projectServerNames: [],
      loginEnv: {},
      laneWritable: [checkout],
      localBinding: false,
      plugins: [],
      onInvalid: () => undefined,
    });
    expect([...plan.connectorsOff].sort()).toEqual(['claude.ai Gmail', 'claude.ai Slack']);
    test.close();
  });
});
