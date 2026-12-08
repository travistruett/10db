import {
  harnessChoices,
  harnessRule,
  projectHarness,
  SUPPORTED_ACCOUNT_KINDS,
  type AccountDto,
  type AccountId,
  type HarnessChoice,
  type ProjectDto,
  type ProjectPatch,
} from '@10db/contracts';
import { ACCOUNT_KIND_LABEL } from './account-kind-label';

export type HarnessId = HarnessChoice['harness'];

/** What the Harness section's two pairs hold while they are edited. */
export interface PairDraft {
  /** Null while the harness was changed to one the account can't run, until another account is picked. */
  readonly accountId: AccountId | null;
  readonly harness: HarnessId;
  readonly fallbackAccountId: AccountId | null;
  /** Null when there is no backup. */
  readonly fallbackHarness: HarnessId | null;
  /** The account and backup the draft began on: what a save says it was drafted on. */
  readonly base: {
    readonly accountId: AccountId;
    readonly fallbackAccountId: AccountId | null;
  };
}

type Accounts = readonly Pick<AccountDto, 'id' | 'kind' | 'label' | 'archived'>[];

function runs(accounts: Accounts, accountId: AccountId | null, harness: HarnessId): boolean {
  const account = accounts.find((a) => a.id === accountId);
  return account !== undefined && harnessRule(account.kind, harness).allowed;
}

/** The harness the project runs on an account: its entry, else the kind's first. */
function harnessOn(
  project: Pick<ProjectDto, 'harnesses'>,
  accounts: Accounts,
  accountId: AccountId,
): HarnessId | null {
  const account = accounts.find((a) => a.id === accountId);
  return account === undefined ? null : projectHarness(project, account);
}

/** The draft's starting point: the project as saved. Null while an account the project names is unread. */
export function savedPair(project: ProjectDto, accounts: Accounts): PairDraft | null {
  const harness = harnessOn(project, accounts, project.accountId);
  if (harness === null) return null;
  const fallbackHarness =
    project.fallbackAccountId === null
      ? null
      : harnessOn(project, accounts, project.fallbackAccountId);
  return {
    accountId: project.accountId,
    harness,
    fallbackAccountId: project.fallbackAccountId,
    fallbackHarness,
    base: { accountId: project.accountId, fallbackAccountId: project.fallbackAccountId },
  };
}

/** Whether two drafts hold the same pairs; the base is where a draft began, not something the builder edits. */
export function samePair(a: PairDraft, b: PairDraft): boolean {
  return (
    a.accountId === b.accountId &&
    a.harness === b.harness &&
    a.fallbackAccountId === b.fallbackAccountId &&
    a.fallbackHarness === b.fallbackHarness
  );
}

/**
 * After a usage-limit move the account and its backup can be one account. Its harness is then one choice,
 * so the backup's follows the main one's and can't be changed on its own.
 */
export function backupMirrorsMain(draft: PairDraft): boolean {
  return draft.accountId !== null && draft.fallbackAccountId === draft.accountId;
}

/** The main harness changed: an account that can't run it is cleared until another is picked. */
export function withHarness(draft: PairDraft, accounts: Accounts, harness: HarnessId): PairDraft {
  const kept = runs(accounts, draft.accountId, harness);
  return {
    ...draft,
    harness,
    accountId: kept ? draft.accountId : null,
    fallbackHarness: kept && backupMirrorsMain(draft) ? harness : draft.fallbackHarness,
  };
}

/** The main account changed. It can't also be its own backup, so a backup naming it is cleared. */
export function withAccount(draft: PairDraft, accountId: AccountId): PairDraft {
  const cleared = draft.fallbackAccountId === accountId;
  return {
    ...draft,
    accountId,
    fallbackAccountId: cleared ? null : draft.fallbackAccountId,
    fallbackHarness: cleared ? null : draft.fallbackHarness,
  };
}

/** The backup's harness changed (null removes the backup): an account that can't run it is cleared. */
export function withBackupHarness(
  draft: PairDraft,
  accounts: Accounts,
  harness: HarnessId | null,
): PairDraft {
  if (harness === null) return { ...draft, fallbackAccountId: null, fallbackHarness: null };
  const kept = runs(accounts, draft.fallbackAccountId, harness);
  return {
    ...draft,
    fallbackHarness: harness,
    fallbackAccountId: kept ? draft.fallbackAccountId : null,
  };
}

/** The backup account changed; with no harness chosen for it yet, it takes the one the project runs on it. */
export function withBackupAccount(
  draft: PairDraft,
  project: Pick<ProjectDto, 'harnesses'>,
  accounts: Accounts,
  accountId: AccountId | null,
): PairDraft {
  if (accountId === null) return { ...draft, fallbackAccountId: null, fallbackHarness: null };
  const harness = draft.fallbackHarness ?? harnessOn(project, accounts, accountId);
  return { ...draft, fallbackAccountId: accountId, fallbackHarness: harness };
}

/** Why the draft can't be saved yet, or null. */
export function pairProblem(draft: PairDraft, choices: readonly HarnessChoice[]): string | null {
  const label = (harness: HarnessId): string =>
    choices.find((c) => c.harness === harness)?.label ?? harness;
  if (draft.accountId === null) return `Pick the account that runs ${label(draft.harness)}`;
  if (draft.fallbackHarness !== null && draft.fallbackAccountId === null)
    return `Pick the backup account that runs ${label(draft.fallbackHarness)}`;
  return null;
}

/**
 * The patch that saves `draft` over `saved`: only what changed, each harness with the account it applies to,
 * and always the account and backup the draft began on, so a save drafted before a move is refused.
 */
export function pairPatch(draft: PairDraft, saved: PairDraft): ProjectPatch {
  const mainChanged = draft.accountId !== saved.accountId || draft.harness !== saved.harness;
  const backupChanged =
    draft.fallbackAccountId !== saved.fallbackAccountId ||
    (!backupMirrorsMain(draft) && draft.fallbackHarness !== saved.fallbackHarness);
  return {
    expectedAccountId: draft.base.accountId,
    expectedFallbackAccountId: draft.base.fallbackAccountId,
    ...(mainChanged && draft.accountId !== null
      ? { accountId: draft.accountId, harness: draft.harness }
      : {}),
    ...(backupChanged
      ? {
          fallbackAccountId: draft.fallbackAccountId,
          ...(draft.fallbackAccountId !== null &&
          draft.fallbackHarness !== null &&
          !backupMirrorsMain(draft)
            ? { fallbackHarness: draft.fallbackHarness }
            : {}),
        }
      : {}),
  };
}

/** The Runs On option for each harness, and why one is disabled. */
export interface HarnessOption {
  readonly value: HarnessId;
  readonly label: string;
  /** Null when some account can run it. */
  readonly refusal: string | null;
}

/** "No account can run Codex: add a ChatGPT plan or OpenRouter key in Accounts", the kinds read off the table. */
function noAccountLine(choice: HarnessChoice): string {
  const names = SUPPORTED_ACCOUNT_KINDS.filter(
    (kind) => harnessRule(kind, choice.harness).allowed,
  ).map((kind) => ACCOUNT_KIND_LABEL[kind]);
  const last = names.pop();
  const list = names.length === 0 ? (last ?? '') : `${names.join(', ')} or ${last ?? ''}`;
  return `No account can run ${choice.label}: add a ${list} in Accounts.`;
}

/** One option per harness, disabled with its reason when no live account can run it. */
export function harnessOptions(accounts: Accounts): readonly HarnessOption[] {
  return harnessChoices(accounts).map((choice) => ({
    value: choice.harness,
    label: choice.label,
    refusal: choice.accounts.some((a) => a.rule.allowed) ? null : noAccountLine(choice),
  }));
}
