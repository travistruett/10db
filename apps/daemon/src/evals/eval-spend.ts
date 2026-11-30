import {
  AccountKind,
  EVAL_LIVE_MAX_CAP_USD,
  EvalKeyProvider,
  EvalLiveSpend,
} from '@10db/contracts';

/**
 * The account kinds whose key a suite's command can spend, per provider. Only a key the provider itself takes
 * pays: Bedrock signs with AWS credentials and a plan has no key, so neither pays for any suite's key.
 */
export const PAYS_FOR: Readonly<Record<EvalKeyProvider, readonly AccountKind[]>> = {
  [EvalKeyProvider.OpenRouter]: [AccountKind.OpenRouter],
  [EvalKeyProvider.Anthropic]: [AccountKind.AnthropicApiKey],
  [EvalKeyProvider.OpenAi]: [AccountKind.OpenaiApiKey],
};

/**
 * How a live run's spend is counted on each kind of account. An OpenRouter key reports its own usage, so 10db reads
 * it while the run goes and holds the cap; an API key or Bedrock leaves only the cost the eval's report gives; a plan
 * says nothing 10db can read.
 */
export const SPEND_OF: Readonly<Record<AccountKind, EvalLiveSpend>> = {
  [AccountKind.OpenRouter]: EvalLiveSpend.Live,
  [AccountKind.AnthropicApiKey]: EvalLiveSpend.Reported,
  [AccountKind.OpenaiApiKey]: EvalLiveSpend.Reported,
  [AccountKind.Bedrock]: EvalLiveSpend.Reported,
  [AccountKind.ClaudeSubscription]: EvalLiveSpend.Unmeasured,
  [AccountKind.CodexSignin]: EvalLiveSpend.Unmeasured,
};

/** How often a live-spend run reads its account's key. */
export const SPEND_POLL_MS = 15_000;

/** How long the confirm window waits on the key's limit before it shows none. */
export const KEY_LIMIT_READ_MS = 5_000;

/** The cap the confirm window starts at: half again the last run's cost, rounded up to 50 cents, at least $1. */
export function defaultCapUsd(estimateUsd: number | null): number {
  if (estimateUsd === null) return 1;
  return Math.min(EVAL_LIVE_MAX_CAP_USD, Math.max(1, Math.ceil(estimateUsd * 1.5 * 2) / 2));
}
