import {
  AccountPauseReason,
  type AccountId,
  type AccountRefusal,
  type InboxItemId,
  type ProjectDto,
  type ProjectId,
} from '@10db/contracts';
import {
  findOpenByFoldKey,
  getAccountRow,
  getProject,
  listActiveProjects,
  listProjects,
  type AccountRow,
} from '@10db/db';
import type { Clock } from '../clock';
import type { StateStore } from '../events';
import { storedBody, type InboxService } from '../inbox';
import { capStatus } from './cap';
import {
  accountFoldKey,
  capCard,
  cardFields,
  refusedCard,
  rewordedDetail,
  usageLimitCard,
} from './cards';
import { moveTargets, projectsWithWork } from './moves';
import { usageLimitEnd, type AccountPause, type AccountPauses, type PauseRequest } from './pauses';
import { unready } from './readiness';
import { closeSettledCards } from './stale-cards';
import type { OutageBreaker } from './outage-breaker';
import type { StartFailures } from './start-failures';

/** What the scheduler and the runner ask about an account before and after a session. */
export interface AccountRuntime {
  /** Why no session may start on it now: a pause, or its monthly cap (which this call pauses it for). */
  blocked(account: AccountRow, projectId: ProjectId): AccountPause | null;
  /** A usage limit: pauses it until the reset (or the default length) and stops its running lanes. */
  rateLimited(accountId: AccountId, resetsAt: Date | null, projectId: ProjectId): void;
  /** A session on it was refused for its identity or credentials: pauses it until it is saved. */
  refused(account: AccountRow, projectId: ProjectId, refusal: AccountRefusal): void;
  /** A session on it ended: an open cap card shows the spend so far. */
  sessionEnded(account: AccountRow, projectId: ProjectId): void;
  /** A session on it ended before its first prompt, on a cause that may pass: its card says so. */
  startFailed(
    account: AccountRow,
    projectId: ProjectId,
    input: { readonly cause: string; readonly asks: boolean },
  ): void;
  /** A session on it sent its first prompt: the card about failed starts closes. */
  startedClean(account: AccountRow): void;
  /**
   * Closes the failed-start cards no queued run waits for any more (stopped, cancelled or moved away);
   * `waiting` says whether a queued run of the project waits to start on the account.
   */
  closeIdleStartCards(waiting: (accountId: AccountId, projectId: ProjectId) => boolean): number;
  isPaused(accountId: AccountId): boolean;
  /** The pause that holds the account now, whatever its reason; null when none does. */
  pauseOf(accountId: AccountId): AccountPause | null;
  /** It was saved: a cap or refusal pause ends (never an outage pause), and the next check decides again. */
  saved(accountId: AccountId, answering?: InboxItemId): void;
}

export function createAccountRuntime(opts: {
  readonly state: StateStore;
  readonly clock: Clock;
  readonly inbox: InboxService;
  readonly pauses: AccountPauses;
  readonly defaultPauseMs: number;
  /** The account's card for starts that failed before their prompt; the breaker closes it when it pauses. */
  readonly startFailures: Pick<StartFailures, 'failed' | 'clean' | 'closeUnlessWaiting'>;
  readonly outages: Pick<OutageBreaker, 'noted' | 'holds'>;
}): AccountRuntime {
  const db = opts.state.db;
  // Projects already given the cap card of the account's current cap pause, so a card the builder
  // dismissed is not raised again while the pause lasts.
  const capCarded = new Map<AccountId, Set<ProjectId>>();
  const { startFailures, outages } = opts;

  /** A cap pause holds every project on the account; each gets its own card (accounts spec §6). */
  function ensureCapCard(account: AccountRow, projectId: ProjectId, pause: PauseRequest): void {
    const seen = capCarded.get(account.id) ?? new Set<ProjectId>();
    capCarded.set(account.id, seen);
    if (seen.has(projectId)) return;
    seen.add(projectId);
    const foldKey = accountFoldKey(account.id, AccountPauseReason.MonthlyCap);
    if (findOpenByFoldKey(db, projectId, foldKey)) return;
    const cap = capStatus(db, account, opts.clock.now());
    if (!cap) return;
    opts.pauses.pause(account.id, pause, {
      projectId,
      card: capCard(account, cap),
      data: { month: cap.window.month, spentUsd: cap.spentUsd, capUsd: cap.capUsd },
    });
  }

  /**
   * The usage-limit card in one project, offering the accounts that project could move to now. `until`
   * is when the pause in force ends, null for a refusal that ends when the account is fixed.
   */
  function raiseLimitCard(account: AccountRow, until: Date | null, project: ProjectDto): void {
    const isPaused = (id: AccountId): boolean => opts.pauses.pausedFor(id) !== null;
    const card = usageLimitCard(account, until, project, moveTargets(db, project, isPaused));
    const item = opts.inbox.flag({
      projectId: project.id,
      workstreamId: null,
      ...cardFields(card),
    });
    // A card still open folds this one in. The cards of one account's projects all show the pause in
    // force and the accounts free now, so one raised earlier is rewritten.
    const options = card.options ?? [];
    if (
      item.body !== storedBody(card.body, card.detail) ||
      JSON.stringify(item.options) !== JSON.stringify(options) ||
      item.title !== card.title ||
      JSON.stringify(item.detail) !== JSON.stringify(rewordedDetail(card))
    )
      opts.inbox.reword(item.id, card.body, {
        title: card.title,
        options,
        detail: rewordedDetail(card),
      });
  }

  return {
    blocked(account, projectId) {
      const paused = opts.pauses.pausedFor(account.id);
      if (paused) {
        // Work that queued while the account was paused for its usage limit: its project hears once per pause.
        const limitEnd = usageLimitEnd(paused);
        if (limitEnd !== null && opts.pauses.firstCard(account.id, projectId))
          raiseLimitCard(account, limitEnd, getProject(db, projectId));
        switch (paused.reason) {
          case AccountPauseReason.MonthlyCap:
            ensureCapCard(account, projectId, paused);
            break;
          case AccountPauseReason.UsageLimit:
          case AccountPauseReason.Refused:
          case AccountPauseReason.Outage:
            break;
        }
        return paused;
      }
      capCarded.delete(account.id);
      const cap = capStatus(db, account, opts.clock.now());
      if (!cap || cap.spentUsd < cap.capUsd) return null;
      const pause: PauseRequest = { reason: AccountPauseReason.MonthlyCap, until: cap.window.end };
      opts.pauses.pause(account.id, pause, {
        projectId,
        card: capCard(account, cap),
        data: { month: cap.window.month, spentUsd: cap.spentUsd, capUsd: cap.capUsd },
      });
      capCarded.set(account.id, new Set([projectId]));
      return opts.pauses.pausedFor(account.id) ?? { ...pause, since: opts.clock.now() };
    },
    rateLimited(accountId, resetsAt, projectId) {
      const now = opts.clock.now();
      const until =
        resetsAt && resetsAt > now ? resetsAt : new Date(now.getTime() + opts.defaultPauseMs);
      opts.pauses.pause(
        accountId,
        { reason: AccountPauseReason.UsageLimit, until },
        { projectId, card: null },
      );
      // One card per project with work on the account (accounts spec §6), not only the one that reported.
      const account = getAccountRow(db, accountId);
      // The pause in force: a cap or refusal pause that outlasts the usage limit keeps the account.
      const held = opts.pauses.pausedFor(accountId);
      const ends = held ? held.until : until;
      const foldKey = accountFoldKey(accountId, AccountPauseReason.UsageLimit);
      const carded = listActiveProjects(db).filter(
        (p) => p.accountId === accountId && findOpenByFoldKey(db, p.id, foldKey),
      );
      const projects = new Map(
        [...projectsWithWork(db, accountId), ...carded].map((p) => [p.id, p]),
      );
      for (const project of projects.values()) {
        // Recorded, so the scheduler's blocked check doesn't card the project again during this pause.
        opts.pauses.firstCard(accountId, project.id);
        raiseLimitCard(account, ends, project);
      }
    },
    refused(account, projectId, refusal) {
      opts.pauses.pause(
        account.id,
        { reason: AccountPauseReason.Refused, until: null },
        { projectId, card: refusedCard(account, refusal), data: { problem: refusal.problem } },
      );
    },
    sessionEnded(account) {
      const held = opts.pauses.pausedFor(account.id);
      if (!held) return;
      switch (held.reason) {
        case AccountPauseReason.MonthlyCap: {
          // Spend is account-wide, so every project's cap card shows the same running total.
          const cap = capStatus(db, account, opts.clock.now());
          if (!cap) return;
          // The raise it offers follows the spend too, so the option and detail are rewritten with the body.
          const card = capCard(account, cap);
          const foldKey = accountFoldKey(account.id, AccountPauseReason.MonthlyCap);
          for (const project of listProjects(db)) {
            if (project.accountId !== account.id) continue;
            const open = findOpenByFoldKey(db, project.id, foldKey);
            if (open)
              opts.inbox.reword(open.id, card.body, {
                title: card.title,
                options: card.options ?? [],
                detail: rewordedDetail(card),
              });
          }
          return;
        }
        case AccountPauseReason.UsageLimit:
        case AccountPauseReason.Refused:
        case AccountPauseReason.Outage:
          return;
      }
    },
    startFailed: (account, projectId, input) => {
      outages.noted(account, projectId);
      // While the breaker probes or holds the account, it owns the card: an ask would be withdrawn again.
      startFailures.failed(account, projectId, {
        cause: input.cause,
        asks: input.asks && !outages.holds(account.id),
      });
    },
    startedClean: (account) => {
      startFailures.clean(account);
    },
    closeIdleStartCards: (waiting) => startFailures.closeUnlessWaiting(waiting),
    isPaused: (accountId) => opts.pauses.pausedFor(accountId) !== null,
    pauseOf: (accountId) => opts.pauses.pausedFor(accountId),
    saved(accountId, answering) {
      // A ready account no longer needs the cards that asked the builder to make it ready.
      if (!unready(getAccountRow(db, accountId)))
        closeSettledCards(opts.state, accountId, answering);
      const paused = opts.pauses.pausedFor(accountId);
      if (!paused) return;
      switch (paused.reason) {
        case AccountPauseReason.MonthlyCap:
        case AccountPauseReason.Refused:
          opts.pauses.resume(accountId, answering === undefined ? {} : { answering });
          return;
        case AccountPauseReason.UsageLimit:
        case AccountPauseReason.Outage:
          // A saved credential does not end an outage: only a good probe or Resume does.
          return;
      }
    },
  };
}
