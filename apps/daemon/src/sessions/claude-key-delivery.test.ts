import type { Options } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { BEDROCK_KEY_PLACEHOLDER, keyOffProcessEnv } from './claude-key-delivery';

describe("an account's key on its way to Claude Code", () => {
  const rows: readonly [string, Record<string, string>, Record<string, string>, string][] = [
    ['an Anthropic key', { ANTHROPIC_API_KEY: 'made-up-anthropic' }, {}, 'ANTHROPIC_API_KEY'],
    [
      'a Bedrock key',
      { AWS_BEARER_TOKEN_BEDROCK: 'made-up-bedrock' },
      { AWS_BEARER_TOKEN_BEDROCK: BEDROCK_KEY_PLACEHOLDER },
      'AWS_BEARER_TOKEN_BEDROCK',
    ],
  ];

  it.each(rows)('sends %s over stdin, never in the env', (_name, keyed, stand, variable) => {
    for (const settingsDelivery of ['argv', 'initialize'] as const) {
      const options: Options = {
        env: { PATH: '/usr/bin', ...keyed },
        settingsDelivery,
        settings: { env: { [variable]: 'from-a-settings-file', OTHER: '1' } },
      };
      expect(keyOffProcessEnv(options)).toEqual({
        env: { PATH: '/usr/bin', ...stand },
        settingsDelivery: 'initialize',
        settings: { env: { OTHER: '1', ...keyed } },
      });
    }
  });

  it("leaves a plan's options as they were", () => {
    const options: Options = { env: { PATH: '/usr/bin' }, settingsDelivery: 'argv' };
    expect(keyOffProcessEnv(options)).toBe(options);
  });
});
