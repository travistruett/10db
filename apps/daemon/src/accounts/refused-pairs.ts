import { HARNESS_LABEL, harnessRule, harnessesOf, type ProjectDto } from '@10db/contracts';
import { listAccounts, listActiveProjects } from '@10db/db';
import type { StateStore } from '../events';
import { hasRefusedPairCard, raiseRefusedPairCard, withdrawRefusedPairCard } from '../inbox';

/**
 * Brings the project's Inbox card in line with its stored harness choices: one card naming each choice that
 * `harnessRule` refuses, or none once nothing is. A refused choice never stops the project: `projectHarness`
 * runs the account's default harness instead, which the card says. Safe to repeat; the card is keyed by project.
 */
export function reconcileRefusedPairs(state: StateStore, project: ProjectDto): void {
  const lines: string[] = [];
  for (const account of listAccounts(state.db)) {
    const harness = project.harnesses[account.id];
    if (harness === undefined || account.archived) continue;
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
export function reconcileAllRefusedPairs(state: StateStore): void {
  for (const project of listActiveProjects(state.db)) reconcileRefusedPairs(state, project);
}
