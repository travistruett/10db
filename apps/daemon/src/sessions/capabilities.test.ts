import { AccountKind, JudgeKind, requireHarness, type SupportedAccountKind } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { capabilitiesOf } from './capabilities';

// Value: protects=which judge each account kind and model gets, so a Codex harness is judged by 10db whatever model it names; fails_when=a harness or model starts a session in auto mode it can't run, or a model auto mode can't judge loses 10db's judge; why_new=judge floor (core), coverage moved from floor-notice.test.ts; no_claim=that the judge answers or that the floor text is right
describe('capabilitiesOf judge', () => {
  it("is auto mode on a model it supports and 10db's judge otherwise, and always 10db's for Codex", () => {
    const rows: [string, SupportedAccountKind, string | null, JudgeKind][] = [
      ['a plan on a supported model', AccountKind.ClaudeSubscription, 'sonnet', JudgeKind.Native],
      [
        'a plan on an old model',
        AccountKind.ClaudeSubscription,
        'claude-sonnet-4-5',
        JudgeKind.Tendb,
      ],
      ['an API key on an unreadable id', AccountKind.AnthropicApiKey, 'my-model', JudgeKind.Tendb],
      ['Bedrock with no model pin', AccountKind.Bedrock, null, JudgeKind.Tendb],
      [
        'Bedrock on a supported model',
        AccountKind.Bedrock,
        'us.anthropic.claude-sonnet-5-5-v1:0',
        JudgeKind.Native,
      ],
      // Whatever model it names, a Codex harness is judged by 10db: the harness sets the judge, not the kind.
      [
        'OpenRouter on a model auto mode would run',
        AccountKind.OpenRouter,
        'claude-sonnet-5-5',
        JudgeKind.Tendb,
      ],
      ['a ChatGPT plan', AccountKind.CodexSignin, 'gpt-5.5', JudgeKind.Tendb],
    ];
    for (const [name, kind, model, judge] of rows) {
      expect
        .soft(
          capabilitiesOf(
            { kind, harness: requireHarness({ kind, label: name, settings: {} }) },
            model,
          ).judge,
          name,
        )
        .toBe(judge);
    }
  });
});
