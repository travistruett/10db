import {
  HARNESS_LABEL,
  harnessRule,
  harnessesOf,
  type AccountDto,
  type ProjectDto,
} from '@10db/contracts';
import { listAccounts, listActiveProjects } from '@10db/db';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import { hasRefusedPairCard, raiseRefusedPairCard, withdrawRefusedPairCard } from '../inbox';

/**
 * Brings the project's Inbox card in line with its stored harness choices: one card naming each choice that
 * `harnessRule` refuses, or none once nothing is. A refused choice never stops the project: `projectHarness`
 * runs the account's default harness instead, which the card says. Safe to repeat; the card is keyed by project.
 */
export function reconcileRefusedPairs(
  state: StateStore,
  project: ProjectDto,
  log: Pick<Logger, 'warn'>,
  accounts?: readonly AccountDto[],
): void {
  try {
    reconcile(state, project, accounts ?? listAccounts(state.db));
  } catch (error) {
    // A status card never stops a launch, a save or the daemon's start.
    log.warn(
      { projectId: project.id, err: error instanceof Error ? error.message : String(error) },
      'the refused harness choices of a project were not reconciled',
    );
  }
}

function reconcile(state: StateStore, project: ProjectDto, accounts: readonly AccountDto[]): void {
  const lines: string[] = [];
  // Only the main and backup accounts: the Harness section edits no other entry, so none is raised for.
  const named = new Set([project.accountId, project.fallbackAccountId]);
  for (const account of accounts) {
    const harness = project.harnesses[account.id];
    if (harness === undefined || !named.has(account.id)) continue;
    const rule = harnessRule(account.kind, harness);
    if (rule.allowed) continue;
    const instead = harnessesOf(account.kind)[0];
    lines.push(
      `${project.name} is set to run ${HARNESS_LABEL[harness]} on ${account.label}. ${rule.why}` +
        (instead === undefined ? '' : ` It runs ${HARNESS_LABEL[instead]} there instead.`),
    );
  }
  if (lines.length === 0 && !hasRefusedPairCard(state.db, project.id)) return;
  state.write((ctx) => {
    if (lines.length === 0) withdrawRefusedPairCard(ctx, project.id);
    else raiseRefusedPairCard(ctx, { projectId: project.id, projectName: project.name, lines });
  });
}

/** `reconcileRefusedPairs` for every active project: the daemon's start, which covers a project that only chats or reports. */
export function reconcileAllRefusedPairs(state: StateStore, log: Pick<Logger, 'warn'>): void {
  try {
    const accounts = listAccounts(state.db);
    for (const project of listActiveProjects(state.db))
      reconcileRefusedPairs(state, project, log, accounts);
  } catch (error) {
    log.warn(
      { err: error instanceof Error ? error.message : String(error) },
      'the refused harness choices were not reconciled',
    );
  }
}
