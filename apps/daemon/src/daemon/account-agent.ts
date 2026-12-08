import {
  AccountGroupWord,
  AccountKind,
  AccountSignInPage,
  type AccountDto,
  type Provider,
  type SupportedAccountKind,
} from '@10db/contracts';
import { capabilitiesOf } from '../sessions';

type AccountAgent = NonNullable<AccountDto['agent']>;

/** What follows from how the account signs in, whichever harness runs it. */
const SIGN_IN_WORDS: Readonly<Record<SupportedAccountKind, Omit<AccountAgent, 'label'>>> = {
  [AccountKind.ClaudeSubscription]: {
    groupWord: AccountGroupWord.Organization,
    signInPage: AccountSignInPage.AgentOpens,
  },
  [AccountKind.CodexSignin]: {
    groupWord: AccountGroupWord.Workspace,
    signInPage: AccountSignInPage.AppOpens,
  },
  [AccountKind.AnthropicApiKey]: { groupWord: AccountGroupWord.Organization, signInPage: null },
  [AccountKind.Bedrock]: { groupWord: AccountGroupWord.Organization, signInPage: null },
  [AccountKind.OpenRouter]: { groupWord: AccountGroupWord.Organization, signInPage: null },
};

/** The words the account list sends for an account that `harness` signs in. */
export function accountAgent(kind: SupportedAccountKind, harness: Provider): AccountAgent {
  return { label: capabilitiesOf({ kind, harness }, null).label, ...SIGN_IN_WORDS[kind] };
}
