import { AccountKind, type AccountDto } from '@10db/contracts';

/**
 * Whether the account signs in through a ChatGPT page (Codex's own login) rather than Claude Code's: the page
 * calls back to the Mac running the daemon, so a window showing another Mac says where to finish it, and
 * the sign-in asks which workspace pays.
 */
export function signsInThroughChatGpt(kind: AccountDto['kind']): boolean {
  switch (kind) {
    case AccountKind.CodexSignin:
      return true;
    case AccountKind.ClaudeSubscription:
    case AccountKind.AnthropicApiKey:
    case AccountKind.Bedrock:
    case AccountKind.OpenRouter:
      return false;
  }
}
