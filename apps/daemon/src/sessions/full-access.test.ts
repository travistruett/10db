import { AccountKind } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { fullAccessSettings, fullAccessEnv } from './full-access';
import { claudeQueryOptions, fullAccessOptions } from './claude-query-options';

const profile = {
  kind: 'explore',
  systemPrompt: 'prompt',
  tools: [],
  allowedTools: [],
  disallowedTools: [],
  agents: {},
  setup: { instructions: null, plugins: [], skillOverrides: {} },
  autoMode: null,
} as const;
const base = { autoModeRuns: true, apiKeyHelper: null, defaultConfigDir: true, keyInEnv: false };

describe('a Full access chat on each kind of account', () => {
  it('runs in auto mode unless a key is in the env, reads an API key by helper and relays on a second folder', () => {
    expect(fullAccessSettings({ ...base, kind: AccountKind.ClaudeSubscription })).toEqual({
      permissionMode: 'auto',
      apiKeyHelper: null,
      scrub: false,
      ownSetup: true,
    });
    const keyed = fullAccessSettings({
      ...base,
      kind: AccountKind.AnthropicApiKey,
      apiKeyHelper: '/usr/bin/security find-generic-password -s 10db-dev -a x -w',
    });
    expect(keyed).toMatchObject({ permissionMode: 'auto', scrub: false });
    expect(fullAccessEnv({ ANTHROPIC_API_KEY: 'sk-secret', PATH: '/bin' }, keyed)).toEqual({
      PATH: '/bin',
    });
    // Over stdin the account check would not see the key helper, and refuse the chat.
    expect(fullAccessOptions(profile, keyed)).toMatchObject({
      settingsDelivery: 'argv',
      settings: { apiKeyHelper: keyed.apiKeyHelper },
    });
    const bedrockKey = fullAccessSettings({ ...base, kind: AccountKind.Bedrock, keyInEnv: true });
    expect(bedrockKey).toMatchObject({ permissionMode: 'default', scrub: true });
    expect(fullAccessOptions(profile, bedrockKey)).toMatchObject({
      permissionMode: 'default',
      sandboxEnv: { CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: '1' },
    });
    expect(
      fullAccessSettings({
        ...base,
        kind: AccountKind.ClaudeSubscription,
        defaultConfigDir: false,
      }),
    ).toMatchObject({ ownSetup: false });
  });

  it("never loads the server and the rules 10db adds to the builder's Claude Code, which this chat reads itself", () => {
    const own = fullAccessSettings({ ...base, kind: AccountKind.ClaudeSubscription });
    expect(fullAccessOptions(profile, own)).toMatchObject({
      settingSources: ['user', 'project', 'local'],
      settings: {
        deniedMcpServers: [{ serverName: '10db-builder' }],
        claudeMdExcludes: ['**/.10db/rules/all-projects.md', '**/.claude/rules/10db.md'],
      },
    });
    // The compaction window is the builder's own unless the chat asks for a longer one, sandboxed or not.
    const longer = { ...profile, contextWindow: 1_000_000 };
    expect(fullAccessOptions(profile, own).settings).not.toHaveProperty('autoCompactWindow');
    expect(claudeQueryOptions(profile, null).settings).not.toHaveProperty('autoCompactWindow');
    expect(fullAccessOptions(longer, own).settings).toHaveProperty('autoCompactWindow', 1_000_000);
    expect(claudeQueryOptions(longer, null).settings).toHaveProperty(
      'autoCompactWindow',
      1_000_000,
    );
  });
});
