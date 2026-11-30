import { describe, expect, it } from 'vitest';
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
};

describe('an unsandboxed lane', () => {
  it('loads the project settings but not CLAUDE.md or the rules, which 10db already inlines', () => {
    const options = claudeQueryOptions(lane, null);
    expect(options.settingSources).toEqual(['project']);
    expect(options.sandboxEnv).toMatchObject({ CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1' });
  });
});
