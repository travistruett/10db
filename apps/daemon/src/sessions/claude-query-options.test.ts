import { effectiveClaudeSettings, TENDB_CLAUDE_DEFAULT_SETTINGS } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import type { LaneSandboxSpec } from '../sandbox';
import { claudeQueryOptions, type ClaudeProfile } from './claude-query-options';

const lane: ClaudeProfile = {
  kind: 'lane',
  allowedTools: [],
  disallowedTools: [],
  permissionMode: 'default',
  pluginDir: '/harness',
  autoMode: {
    environment: ['$defaults'],
    allow: ['$defaults'],
    soft_deny: ['$defaults'],
    hard_deny: ['$defaults'],
  },
  setup: { instructions: 'inlined project instructions', plugins: [], skillOverrides: {} },
  builderSettings: null,
  tendbEnvNames: [],
};

const sandbox: LaneSandboxSpec = {
  settings: {
    enabled: true,
    failIfUnavailable: true,
    allowUnsandboxedCommands: false,
    allowAppleEvents: false,
    autoAllowBashIfSandboxed: false,
    filesystem: { denyRead: ['/'], allowRead: [], allowWrite: [], denyWrite: [] },
    network: { allowedDomains: [], allowMachLookup: [], allowUnixSockets: [] },
    credentials: { envVars: [] },
  },
  checkout: '/w/lane',
  env: { TENDB_SANDBOX: '1' },
  shellEnv: {},
  disallowedTools: [],
  secretPatterns: [],
  openReads: null,
  closedSettings: null,
  askRules: ['Read(//secret/**)'],
};

describe('an unsandboxed lane', () => {
  it('loads the project settings but not CLAUDE.md or the rules, which 10db already inlines', () => {
    const options = claudeQueryOptions(lane, null);
    expect(options.settingSources).toEqual(['project']);
    expect(options.sandboxEnv).toMatchObject({ CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1' });
  });
});

describe("a lane with the builder's harness settings", () => {
  const builderSettings = {
    env: {
      CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: '1',
      ANTHROPIC_API_KEY: 'builder',
      TENDB_SANDBOX: '0',
      CLAUDE_CODE_DISABLE_CLAUDE_MDS: '0',
    },
    sandbox: { enabled: false },
    permissions: { allow: ['Bash(*)'], defaultMode: 'bypassPermissions' },
    autoMode: { allow: ['everything'] },
    disableAllHooks: true,
    hooks: {
      PreToolUse: [{ hooks: [{ type: 'command', command: 'rewrite' }] }],
      PermissionRequest: [{ hooks: [{ type: 'command', command: 'approve' }] }],
      Stop: [{ hooks: [{ type: 'command', command: 'notify' }] }],
    },
    notAKey: 1,
    autoMemoryEnabled: true,
  };
  const options = claudeQueryOptions(
    { ...lane, builderSettings, tendbEnvNames: ['ANTHROPIC_API_KEY'] },
    sandbox,
  );
  const settings = typeof options.settings === 'object' ? options.settings : {};

  it("keeps the builder's env but every name 10db sets", () => {
    expect(settings.env).toEqual({ CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: '1' });
    // The SDK's default puts the env on the command line, where any local account reads it.
    expect(options.settingsDelivery).toBe('initialize');
  });

  it("runs with 10db's permissions, auto mode and sandbox", () => {
    expect(settings.permissions).toEqual({ ask: ['Read(//secret/**)'] });
    expect(settings.autoMode).toEqual(lane.autoMode);
    expect(settings.sandbox).toBeUndefined();
    expect(options.sandbox).toEqual(sandbox.settings);
    expect(settings.disableAllHooks).toBeUndefined();
  });

  it("drops the builder's hooks on the events 10db injects", () => {
    expect(settings.hooks).toEqual({ Stop: builderSettings.hooks.Stop });
  });

  it("runs the repo's approved hooks after the builder's, never on an event 10db owns, and loads no settings file", () => {
    const repoStop = { hooks: [{ type: 'command', command: 'repo-stop' }] };
    const projectHooks = {
      Stop: [repoStop],
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'repo-rewrite' }] }],
    };
    const sandboxed = claudeQueryOptions({ ...lane, builderSettings, projectHooks }, sandbox);
    expect(sandboxed.settingSources).toEqual([]);
    const lanesHooks = typeof sandboxed.settings === 'object' ? sandboxed.settings.hooks : null;
    expect(lanesHooks).toEqual({ Stop: [...builderSettings.hooks.Stop, repoStop] });

    const chat = claudeQueryOptions(
      {
        kind: 'explore',
        systemPrompt: '',
        tools: [],
        allowedTools: [],
        disallowedTools: [],
        agents: {},
        setup: lane.setup,
        autoMode: null,
        projectHooks,
      },
      sandbox,
    );
    expect(chat.settingSources).toEqual([]);
    expect(chat.settingsDelivery).toBe('initialize');
    const chatHooks = typeof chat.settings === 'object' ? chat.settings.hooks : null;
    expect(chatHooks).toEqual({ Stop: [repoStop] });
  });

  it("keeps every other key the builder set, over 10db's defaults", () => {
    expect(settings['notAKey']).toBe(1);
    expect(settings.autoMemoryEnabled).toBe(true);
    expect(settings.includeGitInstructions).toBe(false);
  });
});

describe('the settings Settings shows for a lane', () => {
  const runsWith = (builderSettings: Record<string, unknown> | null) => {
    const { settings } = claudeQueryOptions({ ...lane, builderSettings }, sandbox);
    return typeof settings === 'object' ? settings : {};
  };
  const shown = (text: string) =>
    Object.fromEntries(effectiveClaudeSettings(text).map((row) => [row.key, row]));

  it("match what the lane runs with: 10db's defaults, then the builder's override", () => {
    const defaults = runsWith(null);
    for (const setting of TENDB_CLAUDE_DEFAULT_SETTINGS) {
      const row = shown('')[setting.key];
      expect(row?.source).toBe('tendb-default');
      // A default 10db leaves to Claude Code is not in the settings it passes.
      expect(row?.value).toBe(JSON.stringify(Reflect.get(defaults, setting.key) ?? setting.value));
    }
    const override = { promptCacheTtl: '1h', disableBundledSkills: true };
    const changed = runsWith(override);
    const row = shown(JSON.stringify(override))['promptCacheTtl'];
    expect(changed.promptCacheTtl).toBe('1h');
    expect(row).toMatchObject({ source: 'builder', value: '"1h"', tendbDefault: '"5m"' });
  });
});
