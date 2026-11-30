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
<<<<<<< ca059c179863122ce67edf9a709cb13eed7a67a0
  setup: { instructions: 'inlined project instructions', plugins: [] },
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
  askRules: ['Read(//secret/**)'],
||||||| 32a12de81
  setup: { instructions: 'inlined project instructions', plugins: [] },
=======
  setup: { instructions: 'inlined project instructions', plugins: [], skillOverrides: {} },
>>>>>>> c6a6d37f871045496bb7ea03f03e20cb34a30657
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

  it("keeps every other key the builder set, over 10db's defaults", () => {
    expect(settings['notAKey']).toBe(1);
    expect(settings.autoMemoryEnabled).toBe(true);
    expect(settings.disableBundledSkills).toBe(true);
  });
});
