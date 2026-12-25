import {
  AccountPauseReason,
  signInHarnessOf,
  type AccountId,
  type AccountRefusal,
  type ProjectId,
} from '@10db/contracts';
import {
  consecutiveUnsentStarts,
  getAccountRow,
  listAccounts,
  listActiveProjects,
  type AccountRow,
} from '@10db/db';
import type { Clock, Timer } from '../clock';
import type { Launcher } from '../environment';
import type { StateStore } from '../events';
import type { InboxService } from '../inbox';
import type { Logger } from '../log';
import { AgentUnavailableError, checkAccount, type AgentAdapter } from '../sessions';
import { refusedCard } from './cards';
import { projectsWithWork } from './moves';
import {
  afterProbe,
  nextProbeAt,
  OUTAGE_ASK_AFTER_MS,
  shouldProbe,
  type BreakerState,
  type ProbeResult,
} from './outage-rule';
import type { AccountPauses } from './pauses';
import type { StartFailures } from './start-failures';
import type { StartGate } from './start-gate';

export interface OutageBreaker {
  noted(account: AccountRow, projectId: ProjectId): void;
  /**
   * A probe is in flight for the account, a first bad probe awaits its second (`badProbes > 0`), or an outage
   * pause holds it: the breaker owns its start-failed card.
   */
  holds(accountId: AccountId): boolean;
  /** The builder's Resume lifted an outage pause: probe once now; a bad result does not pause again by itself. */
  probeNow(account: AccountRow): void;
  restore(): void;
  stop(): void;
}

interface Probed {
  readonly result: ProbeResult;
  /** One line on what the probe saw; empty when it passed. */
  readonly cause: string;
  readonly refusal: AccountRefusal | null;
}

interface Entry {
  state: BreakerState;
  probing: boolean;
  timer: Timer | null;
  /** Probes since the pause, the tripping one included. */
  probes: number;
  /** Starts that ended before this time were judged already: the builder resumed the account then. */
  since: Date | null;
  /** The project whose start failed last, which a card from the breaker is raised in. */
  projectId: ProjectId | null;
  /** Bumped when a pause, resume or replacement changes what a probe in flight would decide. */
  generation: number;
  /** Projects already asked in this outage: a dismissed ask is not raised again. */
  asked: Set<ProjectId>;
}

const LINE_MAX = 160;
const oneLine = (text: string): string => {
  const line = (text.split('\n')[0] ?? '').trim();
  return line.length > LINE_MAX ? `${line.slice(0, LINE_MAX - 1)}…` : line;
};

/**
 * Pauses an account whose sessions keep failing before their prompt, once the account's own probe fails
 * twice, and lifts the pause when a probe passes. A single failed read never pauses it. The probe is the
 * preparer's: the start gate, `probeAccount` and `checkAccount`.
 */
export function createOutageBreaker(deps: {
  readonly state: StateStore;
  readonly clock: Clock;
  readonly pauses: AccountPauses;
  readonly inbox: Pick<InboxService, 'notice'>;
  readonly startFailures: Pick<StartFailures, 'failed' | 'clean'>;
  readonly adapter: Pick<AgentAdapter, 'probeAccount'>;
  readonly launcher: Pick<Launcher, 'probe'>;
  readonly startGate: StartGate;
  readonly dataDir: string;
  /** The Mac's load guard holds new work: a probe now says nothing about the account. */
  loadHeld(): boolean;
  readonly logger: Logger;
}): OutageBreaker {
  const db = deps.state.db;
  const entries = new Map<AccountId, Entry>();
  let stoppedFlag = false;
  const isStopped = (): boolean => stoppedFlag;

  const entryOf = (id: AccountId): Entry => {
    const existing = entries.get(id);
    if (existing) return existing;
    const fresh: Entry = {
      state: { paused: false, badProbes: 0, lastGoodAt: null },
      probing: false,
      timer: null,
      probes: 0,
      since: null,
      projectId: null,
      generation: 0,
      asked: new Set(),
    };
    entries.set(id, fresh);
    return fresh;
  };

  const outagePause = (id: AccountId) => {
    const held = deps.pauses.pausedFor(id);
    return held?.reason === AccountPauseReason.Outage ? held : null;
  };

  /** Runs a probe whose tail nobody awaits: a failure there is logged, never thrown into the daemon. */
  const run = (account: AccountRow, scheduled: boolean): void => {
    probe(account, scheduled).catch((error: unknown) => {
      deps.logger.warn({ accountId: account.id, err: String(error) }, 'the outage probe failed');
    });
  };

  const cancelTimer = (entry: Entry): void => {
    entry.timer?.cancel();
    entry.timer = null;
  };

  const probeAt = (account: AccountRow, entry: Entry, at: Date): void => {
    cancelTimer(entry);
    const ms = Math.max(0, at.getTime() - deps.clock.now().getTime());
    entry.timer = deps.clock.setTimeout(() => {
      entry.timer = null;
      let fresh: AccountRow;
      try {
        fresh = getAccountRow(db, account.id);
      } catch {
        entries.delete(account.id);
        return;
      }
      run(fresh, true);
    }, ms);
  };

  async function runProbe(account: AccountRow): Promise<Probed> {
    if (deps.loadHeld()) return { result: 'inconclusive', cause: '', refusal: null };
    let spec;
    try {
      const harness = signInHarnessOf(account.kind);
      const launch = deps.launcher.probe(account);
      spec = { harness, launch };
    } catch (error) {
      deps.logger.warn({ accountId: account.id, err: String(error) }, 'could not set up a probe');
      return { result: 'inconclusive', cause: '', refusal: null };
    }
    try {
      const release = await deps.startGate.acquire(account.id);
      try {
        const seen = await deps.adapter.probeAccount({
          kind: account.kind,
          harness: spec.harness,
          cwd: deps.dataDir,
          env: spec.launch.env,
        });
        const refusal = checkAccount(spec.launch.expect, seen);
        return refusal
          ? { result: 'refused', cause: oneLine(refusal.message), refusal }
          : { result: 'good', cause: '', refusal: null };
      } finally {
        release();
      }
    } catch (error) {
      if (error instanceof AgentUnavailableError)
        return { result: 'inconclusive', cause: '', refusal: null };
      return {
        result: 'bad',
        cause: oneLine(error instanceof Error ? error.message : String(error)),
        refusal: null,
      };
    }
  }

  const projectOf = (account: AccountRow, entry: Entry): ProjectId | null =>
    entry.projectId ?? listActiveProjects(db).find((p) => p.accountId === account.id)?.id ?? null;

  const notify = (
    account: AccountRow,
    tone: 'warning' | 'info',
    line: string,
    body: string,
  ): void => {
    deps.inbox.notice({
      projectId: null,
      taskId: null,
      key: `account-outage:${account.id}`,
      tone,
      line,
      body,
    });
  };

  /** One probe, then what the rule says to do about it. `scheduled` probes may pause; the builder's may not. */
  async function probe(account: AccountRow, scheduled: boolean): Promise<void> {
    const entry = entryOf(account.id);
    if (entry.probing || isStopped()) return;
    entry.probing = true;
    const generation = entry.generation;
    let found: Probed;
    try {
      found = await runProbe(account);
    } finally {
      if (entry.generation === generation) entry.probing = false;
    }
    // A pause, resume or replacement since the probe began: its answer is about an older state.
    if (isStopped() || entry.generation !== generation) return;
    // The pause may have changed while the probe was out: act on the one in force now.
    const held = deps.pauses.pausedFor(account.id);
    if (held !== null && held.reason !== AccountPauseReason.Outage) {
      // Another pause replaced the outage; the breaker notices it again from the unsent starts.
      cancelTimer(entry);
      entry.generation += 1;
      entry.asked.clear();
      entry.state = { paused: false, badProbes: 0, lastGoodAt: entry.state.lastGoodAt };
      return;
    }
    const state: BreakerState = { ...entry.state, paused: held !== null };
    const now = deps.clock.now();
    if (!scheduled && found.result === 'bad') {
      // Resume was the builder's word: one bad probe does not pause the account again.
      entry.state = { ...state, badProbes: 0 };
      return;
    }
    const { move, state: next } = afterProbe(found.result, state, now);
    entry.state = next;
    switch (move) {
      case 'none':
        cancelTimer(entry);
        return;
      case 'probe_later':
        if (found.result === 'bad' && state.paused) entry.probes += 1;
        if (found.result === 'bad') askAfterTwoHours(account, entry, found.cause);
        if (next.paused) probeAt(account, entry, nextProbeAt(now, entry.probes));
        else if (next.badProbes > 0) probeAt(account, entry, nextProbeAt(now, 1));
        return;
      case 'pause': {
        const projectId = projectOf(account, entry);
        if (projectId === null) {
          entry.state = { ...state, badProbes: 0 };
          return;
        }
        deps.pauses.pause(
          account.id,
          { reason: AccountPauseReason.Outage, until: null },
          { projectId, card: null },
        );
        deps.startFailures.clean(account);
        entry.probes = 1;
        entry.generation += 1;
        entry.asked.clear();
        notify(
          account,
          'warning',
          `${account.label} can't be reached`,
          `${account.label} can't be reached (${found.cause}). 10db paused it and checks it again in a minute; queued work waits.`,
        );
        probeAt(account, entry, nextProbeAt(now, 1));
        return;
      }
      case 'resume':
        cancelTimer(entry);
        entry.since = now;
        entry.probes = 0;
        entry.generation += 1;
        entry.asked.clear();
        deps.pauses.resume(account.id, { only: AccountPauseReason.Outage });
        deps.startFailures.clean(account);
        notify(
          account,
          'info',
          `${account.label} is reachable again`,
          `${account.label} is reachable again; its queued work starts.`,
        );
        return;
      case 'refuse': {
        const refusal = found.refusal;
        const projectId = projectOf(account, entry);
        if (refusal === null || projectId === null) {
          // No project to card the refusal in: the outage pause stays, so keep probing it.
          entry.state = state;
          if (state.paused) {
            entry.probes += 1;
            probeAt(account, entry, nextProbeAt(now, entry.probes));
          }
          return;
        }
        cancelTimer(entry);
        entry.probes = 0;
        entry.generation += 1;
        entry.asked.clear();
        deps.pauses.pause(
          account.id,
          { reason: AccountPauseReason.Refused, until: null },
          { projectId, card: refusedCard(account, refusal), data: { problem: refusal.problem } },
        );
        deps.startFailures.clean(account);
        return;
      }
    }
  }

  /** A probe still failing two hours into the outage asks the builder, once per project with work. */
  function askAfterTwoHours(account: AccountRow, entry: Entry, cause: string): void {
    const pause = outagePause(account.id);
    if (pause === null || deps.clock.now().getTime() - pause.since.getTime() < OUTAGE_ASK_AFTER_MS)
      return;
    const projects = projectsWithWork(db, account.id);
    const ids = projects.length > 0 ? projects.map((p) => p.id) : [projectOf(account, entry)];
    for (const projectId of ids) {
      if (projectId === null || entry.asked.has(projectId)) continue;
      entry.asked.add(projectId);
      deps.startFailures.failed(account, projectId, { cause, asks: true, outage: true });
    }
  }

  return {
    noted(account, projectId) {
      try {
        const entry = entryOf(account.id);
        entry.projectId = projectId;
        const held = deps.pauses.pausedFor(account.id);
        if (held !== null && held.reason !== AccountPauseReason.Outage) {
          cancelTimer(entry);
          entry.state = { paused: false, badProbes: 0, lastGoodAt: entry.state.lastGoodAt };
          return;
        }
        if (entry.probing || entry.timer !== null || held !== null) return;
        const judged = [entry.state.lastGoodAt, entry.since].reduce<Date | null>(
          (latest, at) => (at !== null && (latest === null || at > latest) ? at : latest),
          null,
        );
        const count = consecutiveUnsentStarts(db, account.id, judged?.toISOString() ?? null);
        const state: BreakerState = { ...entry.state, paused: false };
        if (shouldProbe(count, state, deps.clock.now())) run(account, true);
      } catch (error) {
        deps.logger.warn({ accountId: account.id, err: String(error) }, 'the outage check failed');
      }
    },
    holds(accountId) {
      const entry = entries.get(accountId);
      return (
        (entry?.probing ?? false) ||
        (entry?.state.badProbes ?? 0) > 0 ||
        outagePause(accountId) !== null
      );
    },
    probeNow(account) {
      const entry = entryOf(account.id);
      cancelTimer(entry);
      // A probe still out was the pause's, and would pause the account again: its answer is dropped.
      entry.generation += 1;
      entry.probing = false;
      entry.asked.clear();
      entry.since = deps.clock.now();
      entry.probes = 0;
      entry.state = { paused: false, badProbes: 0, lastGoodAt: entry.state.lastGoodAt };
      // The outage's ask closes on Resume; a probe that fails again in two hours raises it again.
      deps.startFailures.clean(account);
      run(account, false);
    },
    restore() {
      for (const { id } of listAccounts(db)) {
        if (outagePause(id) === null) continue;
        const entry = entryOf(id);
        entry.state = { ...entry.state, paused: true };
        entry.probes = 0;
        run(getAccountRow(db, id), true);
      }
    },
    stop() {
      stoppedFlag = true;
      for (const entry of entries.values()) cancelTimer(entry);
    },
  };
}
