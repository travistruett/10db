import { describe, expect, it } from 'vitest';
import {
  AccountInput,
  AccountKind,
  HARNESS_RULES,
  harnessesOf,
  harnessOf,
  parseAccountSettings,
  Provider,
  requireHarness,
  signInHarnessOf,
  SUPPORTED_ACCOUNT_KINDS,
} from './index';

describe('the harness an account kind runs', () => {
  it('allows exactly the five pairs, the first being the kind default', () => {
    const allowed = SUPPORTED_ACCOUNT_KINDS.flatMap((kind) =>
      harnessesOf(kind).map((harness) => `${kind}:${harness}`),
    );
    expect(allowed).toEqual([
      'claude_subscription:claude',
      'anthropic_api_key:claude',
      'bedrock:claude',
      'codex_signin:codex',
      'openrouter:codex',
    ]);
    for (const kind of SUPPORTED_ACCOUNT_KINDS) {
      expect(signInHarnessOf(kind)).toBe(harnessesOf(kind)[0]);
      expect(Object.keys(HARNESS_RULES[kind]).sort()).toEqual(Object.values(Provider).sort());
    }
    expect(harnessOf({ kind: AccountKind.OpenRouter })).toBe(Provider.Codex);
    expect(requireHarness({ kind: AccountKind.OpenRouter, label: 'OpenRouter' })).toBe(
      Provider.Codex,
    );
  });

  it('keeps a harness out of account settings', () => {
    expect(() =>
      parseAccountSettings(AccountKind.ClaudeSubscription, { harness: Provider.Claude }),
    ).toThrow();
    expect(
      AccountInput.safeParse({
        kind: AccountKind.ClaudeSubscription,
        label: 'Plan',
        settings: { harness: Provider.Codex },
      }).success,
    ).toBe(false);
  });
});
