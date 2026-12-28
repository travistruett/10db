import { describe, expect, it } from 'vitest';
import { contextEvent } from './context-event';

type Rows = NonNullable<Parameters<typeof contextEvent>[0]['categories']>;

const usage = (categories: Rows) => ({
  totalTokens: 80_000,
  maxTokens: 200_000,
  percentage: 40,
  categories,
  mcpTools: [{ serverName: '10db' }, { serverName: 'figma' }],
});

const used = (id: string, tokens: number) => ({ id, tokens, kind: 'used' as const });

describe('contextEvent', () => {
  it('splits the window into tools, instructions and what is left, the conversation', () => {
    const event = contextEvent(
      usage([
        used('system_prompt', 6_000),
        used('system_tools', 8_000),
        used('mcp_tools', 2_000),
        used('skills', 1_000),
        used('memory_files', 3_000),
        { id: 'mcp_tools_deferred', tokens: 60_000, kind: 'deferred' },
        { id: 'free_space', tokens: 120_000, kind: 'free' },
      ]),
      '10db',
    );
    expect(event.parts).toEqual({ tools: 5, instructions: 5, conversation: 30 });
    expect(event.toolsUpFront).toBeUndefined();
  });

  it('says connected tools loaded up front when none waits to be loaded', () => {
    const event = contextEvent(
      usage([used('system_prompt', 6_000), used('mcp_tools', 64_000)]),
      '10db',
    );
    expect(event.toolsUpFront).toBe(true);
  });
});
