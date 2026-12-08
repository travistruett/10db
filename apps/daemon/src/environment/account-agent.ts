import {
  requireProjectHarness,
  signInHarnessOf,
  type Provider,
  type ProjectDto,
  type SupportedAccountKind,
} from '@10db/contracts';
import type { AccountRow } from '@10db/db';

/** What the adapters ask about an account: its kind (the credential) and the harness that runs it. */
export interface AccountAgent {
  readonly kind: SupportedAccountKind;
  readonly harness: Provider;
}

/**
 * Project work: the kind and the harness the project runs on the account; a kind with no harness is refused
 * with `requireProjectHarness`'s message.
 */
export function projectAgentOf(
  project: Pick<ProjectDto, 'harnesses'>,
  account: Pick<AccountRow, 'id' | 'kind' | 'label'>,
): AccountAgent {
  return { kind: account.kind, harness: requireProjectHarness(project, account) };
}

/** Account errands (sign-in, probe, model refresh, cards): the kind's sign-in harness. */
export function signInAgentOf(account: Pick<AccountRow, 'kind'>): AccountAgent {
  return { kind: account.kind, harness: signInHarnessOf(account.kind) };
}
