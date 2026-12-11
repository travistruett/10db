import { AccountKind, harnessesOf, type AccountId } from '@10db/contracts';
import { getAccountRow, listAccountModels, listAccounts } from '@10db/db';
import { fetchToolModels } from '../benchmarks';
import { rememberOpenRouterInputs } from '../conversation';
import { rememberCacheReadPrices, type AccountLists } from '../catalogue';
import type { Clock } from '../clock';
import type { Launcher } from '../environment';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import { checkAccount, type SeenAccount, type AgentAdapter } from '../sessions';
import type { StartGate } from './start-gate';

/** A list read within this long is fresh enough that a session start does not read it again. */
const LIST_FRESH_MS = 24 * 60 * 60 * 1000;

export interface ListRefresh {
  /**
   * Reads accounts' lists again through the identity probe: no prompt and no tokens. An account whose probe
   * fails, or whose check does not pass, keeps its last list, and the others are still read. With `staleOnly`
   * an account read within the last day is skipped. Never rejects.
   */
  readAll(opts?: { readonly staleOnly?: boolean }): Promise<void>;
  /**
   * Reads one account's list now, for a caller whose account just changed: a read already running saw the account
   * before, so this waits for it and reads once more. Never rejects.
   */
  readOne(id: AccountId): Promise<void>;
  /** Reads one account's list unless it was read within the last day. Never rejects. */
  readIfStale(id: AccountId): Promise<void>;
  /** No further account is read, and a Codex still to answer is given up; settles once the reads in flight end. */
  stop(): Promise<void>;
}

export function createListRefresh(deps: {
  readonly state: StateStore;
  readonly clock: Clock;
  readonly adapter: Pick<AgentAdapter, 'probeAccount'>;
  readonly launcher: Pick<Launcher, 'probe'>;
  readonly startGate: StartGate;
  readonly lists: AccountLists;
  readonly dataDir: string;
  readonly fetch: typeof fetch;
  readonly logger: Pick<Logger, 'warn'>;
}): ListRefresh {
  const db = deps.state.db;
  const running = new Map<AccountId, Promise<void>>();
  /** When each account was last read, listed or not: an account that lists nothing stores no rows to date it by. */
  const tried = new Map<AccountId, number>();
  let stopped = false;
  const isStopped = (): boolean => stopped;
  const shutdown = new AbortController();

  /** Whether the account was read, or its newest stored row dated, within the last day. */
  function stale(id: AccountId): boolean {
    const stored = Math.max(...listAccountModels(db, id).map((m) => Date.parse(m.lastSeenAt)));
    const newest = Math.max(
      Number.isFinite(stored) ? stored : -Infinity,
      tried.get(id) ?? -Infinity,
      deps.lists.lastReadAt(id) ?? -Infinity,
    );
    return !Number.isFinite(newest) || deps.clock.now().getTime() - newest >= LIST_FRESH_MS;
  }

  async function probeAndRecord(id: AccountId): Promise<void> {
    const row = getAccountRow(db, id);
    // An account no harness runs has no session to probe.
    if (harnessesOf(row.kind).length === 0) return;
    const launch = deps.launcher.probe(row);
    const release = await deps.startGate.acquire(id);
    let seen: SeenAccount;
    try {
      seen = await deps.adapter.probeAccount({
        kind: row.kind,
        harness: launch.expect.harness,
        cwd: deps.dataDir,
        env: launch.env,
        signal: shutdown.signal,
      });
    } finally {
      release();
    }
    if (checkAccount(launch.expect, seen) !== null) return;
    const account = { id: row.id, kind: row.kind, harness: launch.expect.harness };
    if (row.kind !== AccountKind.OpenRouter) {
      deps.lists.record(account, seen);
      return;
    }
    // Codex lists no models on a custom provider: OpenRouter's own list, with its prices, is the account's.
    const key = launch.env['OPENROUTER_API_KEY'];
    if (key === undefined) return;
    const listed = await fetchToolModels({ fetch: deps.fetch, key });
    if (listed.kind !== 'ok') {
      deps.logger.warn(
        { accountId: id, outcome: listed.kind },
        'could not read the models OpenRouter lists; keeping the last list',
      );
      return;
    }
    rememberOpenRouterInputs(row.id, listed.value);
    rememberCacheReadPrices(row.id, listed.value);
    deps.lists.record(account, {
      ...seen,
      models: listed.value.map((m) => ({
        id: m.id,
        resolvedId: null,
        efforts: [],
        inputPrice: m.inputPrice,
        outputPrice: m.outputPrice,
      })),
    });
  }

  function readOne(id: AccountId): Promise<void> {
    const held = running.get(id);
    if (held) return held;
    tried.set(id, deps.clock.now().getTime());
    const job = probeAndRecord(id)
      .catch((error: unknown) => {
        // A missing secret, a locked Keychain or a probe that timed out says nothing about the list.
        deps.logger.warn(
          { accountId: id, err: error instanceof Error ? error.name : 'error' },
          'could not read the models an account lists; keeping its last list',
        );
      })
      .finally(() => running.delete(id));
    running.set(id, job);
    return job;
  }

  return {
    async readAll({ staleOnly = false } = {}) {
      for (const account of listAccounts(db)) {
        if (stopped) return;
        if (harnessesOf(account.kind).length === 0) continue;
        if (staleOnly && !stale(account.id)) continue;
        await readOne(account.id);
      }
    },
    async readOne(id) {
      if (stopped) return;
      await running.get(id);
      // Stopped while waiting: the flag changed behind the compiler's back.
      if (!isStopped()) await readOne(id);
    },
    readIfStale(id) {
      return stopped || !stale(id) ? Promise.resolve() : readOne(id);
    },
    async stop() {
      stopped = true;
      shutdown.abort();
      await Promise.all([...running.values()]);
    },
  };
}
