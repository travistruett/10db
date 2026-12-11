import { describe, expect, it } from 'vitest';
import { NO_EXTRAS, type DeclaredYourServer } from './your-mcp-entry';
import { shownEnvOf, yourMcpConfigHash } from './your-mcp-hash';

const stdio: DeclaredYourServer = {
  transport: 'stdio',
  command: 'npx',
  args: ['-y', 'pkg'],
  env: { PATH: '/usr/bin', TOKEN: 'sk-one', NODE_OPTIONS: '', npm_config_registry: 'a' },
  envVars: [],
  cwd: null,
  codex: NO_EXTRAS,
};

const remote: DeclaredYourServer = {
  transport: 'http',
  url: 'https://mcp.example/mcp',
  headers: { Authorization: 'Bearer one' },
  envHeaders: {},
  bearerTokenVar: null,
  oauth: null,
  codex: NO_EXTRAS,
};

describe('shownEnvOf', () => {
  it('shownEnv holds PATH and not TOKEN', () => {
    expect(shownEnvOf(stdio)).toEqual([
      { name: 'NODE_OPTIONS', value: '' },
      { name: 'PATH', value: '/usr/bin' },
      { name: 'npm_config_registry', value: 'a' },
    ]);
    expect(shownEnvOf(remote)).toEqual([]);
  });
});

describe('yourMcpConfigHash', () => {
  it("keeps an approved remote server's hash, and covers config.toml's sign-in client, scopes and resource", () => {
    // The hash this server's approval was stored under before Codex's sign-in keys were read.
    expect(yourMcpConfigHash('codex_config', remote)).toBe(
      '26c6b5761e702d978cceafe253af8605bfa5a95ec3865dd022d0ae402eacfeff',
    );
    const hashes = [
      { ...NO_EXTRAS, oauthResource: 'https://mcp.example' },
      { ...NO_EXTRAS, scopes: ['read'] },
      { ...NO_EXTRAS, oauth: { clientId: 'client-one' } },
    ].map((codex) => yourMcpConfigHash('codex_config', { ...remote, codex }));
    expect(new Set([yourMcpConfigHash('codex_config', remote), ...hashes]).size).toBe(4);
    expect(
      yourMcpConfigHash('codex_config', {
        ...remote,
        codex: { ...NO_EXTRAS, unused: ['oauth.client_secret'] },
      }),
    ).toBe(yourMcpConfigHash('codex_config', remote));
  });
});
