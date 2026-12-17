import { AccountKind } from '@10db/contracts';

// What each item 10db writes is called in Keychain Access. Lookups use the service and the account only, so a
// label can change without anything moving. The `security -i` line quotes a label with double quotes, so no
// label holds `"` or `\`; names are wrapped in parentheses rather than quotes for the same reason.

/** The comment on every item 10db writes. */
export const KEYCHAIN_COMMENT = 'Managed by 10db; remove it in 10db Settings.';

/** The labels of the items that hold one fixed thing. */
export const KeychainLabel = {
  ArtificialAnalysisKey: '10db: Artificial Analysis API key',
  ReviewControlToken: '10db: review router control token',
  ReviewTunnelToken: '10db: review tunnel token',
  ReviewDoorKey: '10db: review door key',
  PushKey: '10db: push notification key',
} as const;
export type KeychainLabel = (typeof KeychainLabel)[keyof typeof KeychainLabel];

const NAME_LIMIT = 60;

/** A name the builder typed (or Slack gave), as text a label can hold. */
function labelText(name: string): string {
  const kept = name.replace(/["\\\p{Cc}]/gu, '').trim();
  return kept.length > NAME_LIMIT ? `${kept.slice(0, NAME_LIMIT - 3)}...` : kept;
}

/** The label of one Slack workspace's bot token. */
export const slackBotLabel = (workspaceName: string): string =>
  `10db: Slack bot (${labelText(workspaceName)})`;

/** The label of an immutable Linear read key and the identity it was verified for. */
export const linearReadKeyLabel = (workspaceName: string, viewerName: string): string =>
  `10db: Linear read key (${labelText(workspaceName).slice(0, 40)} / ${labelText(viewerName).slice(0, 40)})`;

function kindWords(kind: AccountKind): string {
  switch (kind) {
    case AccountKind.ClaudeSubscription:
      return 'Claude account';
    case AccountKind.AnthropicApiKey:
      return 'Anthropic API key';
    case AccountKind.Bedrock:
      return 'Bedrock key';
    case AccountKind.OpenaiApiKey:
      return 'OpenAI API key';
    case AccountKind.CodexSignin:
      return 'Codex account';
    case AccountKind.OpenRouter:
      return 'OpenRouter key';
  }
}

/** The label of an account's secret: its kind and the name the builder gave it. */
export const accountItemLabel = (kind: AccountKind, name: string): string =>
  `10db: ${kindWords(kind)} (${labelText(name)})`;

/** The label of an item 10db wrote that no account or workspace of this install holds any more. */
export const leftoverLabel = (account: string): string => `10db: leftover (${account})`;
