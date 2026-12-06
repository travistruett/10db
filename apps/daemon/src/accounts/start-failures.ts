import type { AccountId, ProjectId } from '@10db/contracts';
import { findOpenByFoldKey, listProjects, type AccountRow, type DbReader } from '@10db/db';
import type { InboxService } from '../inbox';
import { START_FAILED_DETAIL, startFailedCard, startFailedFoldKey } from './cards';

/** The account's card for sessions that fail before their first prompt. */
export interface StartFailures {
  /**
   * A run on the account waited again after a start that failed before its first prompt: `asks` once a
   * run has waited three times. One card per account and project; an open ask is never made a status.
   */
  failed(
    account: AccountRow,
    projectId: ProjectId,
    input: { readonly cause: string; readonly asks: boolean; readonly outage?: boolean },
  ): void;
  /** A session on the account sent its first prompt: the card closes in every project of the account. */
  clean(account: Pick<AccountRow, 'id'>): void;
  /**
   * Closes each project's card that no run waits for any more (the run was stopped, cancelled or moved to
   * another account): `waiting` says whether a queued run of the project has a start wait on the account.
   * Returns how many it closed.
   */
  closeUnlessWaiting(waiting: (accountId: AccountId, projectId: ProjectId) => boolean): number;
}

export function createStartFailures(deps: {
  readonly db: DbReader;
  readonly inbox: Pick<InboxService, 'flag' | 'withdraw'>;
}): StartFailures {
  const open = (accountId: AccountId, projectId: ProjectId) =>
    findOpenByFoldKey(deps.db, projectId, startFailedFoldKey(accountId));
  const close = (accountId: AccountId, projectId: ProjectId): boolean => {
    const existing = open(accountId, projectId);
    if (existing === undefined) return false;
    deps.inbox.withdraw(existing.id);
    return true;
  };
  const isAsk = (detail: Record<string, unknown> | null | undefined): boolean => {
    const mark = detail?.[START_FAILED_DETAIL];
    return typeof mark === 'object' && mark !== null && 'ask' in mark && mark.ask === true;
  };
  return {
    failed(account, projectId, { cause, asks, outage = false }) {
      const existing = open(account.id, projectId);
      // The ask stands; a later run's first or second wait must not turn it back into a status.
      if (existing !== undefined && (isAsk(existing.detail) || !asks)) return;
      // A raised tier is a new card: a refresh does not change the tier or urgency of the open one.
      if (existing !== undefined) deps.inbox.withdraw(existing.id);
      const card = startFailedCard(account, cause, asks, outage);
      deps.inbox.flag({
        projectId,
        workstreamId: null,
        tier: card.tier,
        urgency: card.urgency,
        closesWhen: card.closesWhen,
        decision: card.decision,
        title: card.title,
        body: card.body,
        detail: card.detail,
        foldKey: card.foldKey,
      });
    },
    clean(account) {
      for (const project of listProjects(deps.db)) close(account.id, project.id);
    },
    closeUnlessWaiting(waiting) {
      let closed = 0;
      for (const project of listProjects(deps.db)) {
        if (!waiting(project.accountId, project.id) && close(project.accountId, project.id))
          closed += 1;
      }
      return closed;
    },
  };
}
