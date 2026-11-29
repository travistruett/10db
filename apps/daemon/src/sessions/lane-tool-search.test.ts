import { describe, expect, it } from 'vitest';
import { laneToolSearchEnv } from './lane-tool-search';

describe('laneToolSearchEnv', () => {
  it('forces tool search on for a model that supports it, whatever the account', () => {
    const plan = laneToolSearchEnv({}, 'claude-opus-4-5');
    const bedrock = laneToolSearchEnv(
      { CLAUDE_CODE_USE_BEDROCK: '1' },
      'us.anthropic.claude-sonnet-4-5',
    );
    const keyed = laneToolSearchEnv({ ANTHROPIC_API_KEY: 'k' }, null);
    expect(plan).toEqual({ ENABLE_TOOL_SEARCH: 'true' });
    expect(bedrock).toEqual(plan);
    expect(keyed).toEqual(plan);
  });

  it.each([
    ['a model with no tool search', {}, 'claude-haiku-4-5'],
    ['an older model', {}, 'claude-3-7-sonnet'],
    ['Foundry', { CLAUDE_CODE_USE_FOUNDRY: '1' }, 'claude-opus-4-5'],
    [
      'the experimental betas off',
      { CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '1' },
      'claude-opus-4-5',
    ],
    ['the builder having chosen', { ENABLE_TOOL_SEARCH: 'false' }, 'claude-opus-4-5'],
  ])('leaves it alone for %s', (_why, env, model) => {
    expect(laneToolSearchEnv(env, model)).toEqual({});
  });
});
