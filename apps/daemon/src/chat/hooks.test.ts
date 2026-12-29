import { BrowserToolName, ChatToolName } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { chatProfile } from './hooks';

const JUDGED: string[] = [
  ChatToolName.PushBranch,
  ChatToolName.OpenPullRequest,
  ChatToolName.MergePullRequest,
];

describe('chatProfile', () => {
  it('puts every tool but the three that reach GitHub in allowedTools', () => {
    const allowed = chatProfile(true).allowedTools;
    for (const name of Object.values(ChatToolName))
      expect(allowed.includes(`mcp__10db__${name}`)).toBe(!JUDGED.includes(name));
  });

  // An allow rule approves a call before auto mode's classifier reads it; with no judge there is none to.
  it('leaves what auto mode should read out of allowedTools only where auto mode runs', () => {
    const read: string[] = [
      ChatToolName.CancelRun,
      ChatToolName.CloseTask,
      ChatToolName.ShipBatch,
      ChatToolName.AbandonBatch,
      ChatToolName.AnswerCard,
    ];
    const autoMode = chatProfile(true, false, true).allowedTools;
    const otherwise = chatProfile(true, false, false).allowedTools;
    for (const name of read) {
      expect(autoMode).not.toContain(`mcp__10db__${name}`);
      expect(otherwise).toContain(`mcp__10db__${name}`);
    }
  });

  // Claude Code defers MCP tools only where ToolSearch is one of the session's built-ins.
  it('gives every chat ToolSearch, so a connector tool loads when a message needs it', () => {
    expect(chatProfile(true).tools).toContain('ToolSearch');
    expect(chatProfile(false).tools).toContain('ToolSearch');
  });

  it('leaves opening and acting out of allowedTools when the browser reaches any server', () => {
    const contained = chatProfile(true).allowedTools;
    const fullAccess = chatProfile(true, true).allowedTools;
    for (const name of Object.values(BrowserToolName)) {
      const judged = name === BrowserToolName.Open || name === BrowserToolName.Act;
      expect(contained).toContain(`mcp__10db__${name}`);
      expect(fullAccess.includes(`mcp__10db__${name}`)).toBe(!judged);
    }
  });

  it('never gives a chat Monitor, and without a sandbox neither Bash nor a file tool', () => {
    expect(chatProfile(false).disallowedTools).toEqual([
      'Monitor',
      'Bash',
      'Edit',
      'Write',
      'NotebookEdit',
    ]);
    expect(chatProfile(true).disallowedTools).toEqual(['Monitor']);
  });
});
