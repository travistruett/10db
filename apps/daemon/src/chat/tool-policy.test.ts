import { ChatToolName } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { chatProfile } from './hooks';

const JUDGED: string[] = [
  ChatToolName.PushBranch,
  ChatToolName.OpenPullRequest,
  ChatToolName.MergePullRequest,
];

describe('the chat tool policy', () => {
  it('puts every tool but the three that reach GitHub in allowedTools', () => {
    const allowed = chatProfile(true).allowedTools;
    for (const name of Object.values(ChatToolName))
      expect(allowed.includes(`mcp__10db__${name}`)).toBe(!JUDGED.includes(name));
  });
});
