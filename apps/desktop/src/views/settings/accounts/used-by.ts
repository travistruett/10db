import {
  decidesInSession,
  harnessOf,
  PLAN_LOGIN_DECIDES_IN_SESSION,
  powersDecisions,
  runsDecisions,
  type AccountDto,
  type AccountId,
  type ProjectDto,
} from '@10db/contracts';

/** The account's harness as a card and a drawer say it; a kind with none says no harness runs it yet. */
export function harnessLine(account: Pick<AccountDto, 'kind' | 'label' | 'settings'>): string {
  switch (harnessOf(account)) {
    case 'claude':
      return 'Runs Claude Code';
    case 'codex':
      return 'Runs Codex';
    case null:
      return `No harness runs ${account.label} yet`;
  }
}

/** "Renewals'" for a name ending in s, "Billing's" for any other. */
const possessive = (name: string): string => (name.endsWith('s') ? `${name}'` : `${name}'s`);

/**
 * What an account is used by: the projects whose account or backup it is, and decisions when the judge runs on
 * it. Empty when nothing uses it.
 */
export function accountUsedBy(
  account: Pick<AccountDto, 'id'>,
  projects: readonly Pick<ProjectDto, 'name' | 'accountId' | 'fallbackAccountId'>[],
  judge: { readonly config: { readonly accountId: AccountId | null } } | undefined,
): readonly string[] {
  const used: string[] = [];
  for (const project of projects) {
    if (project.accountId === account.id) used.push(`${possessive(project.name)} agents`);
    if (project.fallbackAccountId === account.id) used.push(`${possessive(project.name)} backup`);
  }
  if (judge?.config.accountId === account.id) used.push('decisions');
  return used;
}

/** The line a row or drawer shows for `accountUsedBy`. */
export function usedByText(used: readonly string[]): string {
  return used.length === 0 ? 'Used by nothing' : `Used by: ${used.join(', ')}`;
}

/** The short form a table cell shows for `accountUsedBy`; the full list goes in a tooltip. */
export function usedByCount(used: readonly string[]): string {
  return used.length === 0 ? '—' : `${String(used.length)} ${used.length === 1 ? 'use' : 'uses'}`;
}

/** Billing's rule for an account select: a project's account must have a harness to run its sessions. */
export function cantRunAgents(
  account: Pick<AccountDto, 'kind' | 'label' | 'settings'>,
): string | null {
  return harnessOf(account) === null ? harnessLine(account) : null;
}

/** Decisions' rule for its select: an account with an API answers them, and so does a plan login, in a session. */
export function cantRunDecisions(account: Pick<AccountDto, 'kind'>): string | null {
  return runsDecisions(account.kind) ? null : "Can't power decisions";
}

/** How an account answers decisions, as the Accounts table's Decisions cell and its tooltip say it. */
export function decisionsLine(account: Pick<AccountDto, 'kind'>): {
  readonly cell: string;
  readonly tooltip: string;
} {
  if (powersDecisions(account.kind))
    return { cell: 'Yes', tooltip: 'Can answer decisions through its API' };
  if (decidesInSession(account.kind))
    return { cell: 'In a session', tooltip: sentence(PLAN_LOGIN_DECIDES_IN_SESSION) };
  return { cell: 'No', tooltip: "Can't answer decisions" };
}

const sentence = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
