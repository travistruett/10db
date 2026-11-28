import { AccountKind, type AccountBalanceDto, type AccountId } from '@10db/contracts';
import {
  accountSpendUsd,
  findAccountRow,
  getAppSetting,
  getJudgeConfig,
  setAppSetting,
  type AccountRow,
} from '@10db/db';
import { z } from 'zod';
import type { Clock, Timer } from '../clock';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import type { JudgeCredential } from './credential';
import { BalanceSource, readOpenRouterBalance } from './credits-read';

/** The Decisions account's balance is asked for at most this often, however often the daemon restarts. */
export const CREDITS_CHECK_EVERY_MS = 60 * 60 * 1000;
/** A balance under this many dollars is low, unless recent spend says it should be more. */
export const LOW_BALANCE_USD = 5;
/** The days of recent spend a balance should cover: it is low under that much, when that is more than the dollars. */
export const LOW_BALANCE_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;
/** The wait before a check that asked nothing looks again (no key yet, another kind of account). */
const IDLE_RECHECK_MS = 5 * 60 * 1000;

const STATE_KEY = 'openrouter.credits';

const Stored = z.object({
  /** When a balance request was last made, whatever it came to: the hourly limit reads it. */
  lastCheckAt: z.iso.datetime().nullable(),
  /** The account the figures below are about. */
  accountId: z.string().nullable(),
  balance: z
    .object({
      remainingUsd: z.number(),
      readAt: z.iso.datetime(),
      source: z.enum([BalanceSource.Credits, BalanceSource.KeyLimit]),
    })
    .nullable(),
  /** Why the provider gave no figure, when it is known not to. */
  unreported: z.string().nullable(),
  /** Why the last read failed. */
  problem: z.string().nullable(),
  /** The low-balance card was raised and the balance has not recovered since: no second card until it does. */
  alerted: z.boolean(),
});
type Stored = z.infer<typeof Stored>;

const NEVER: Stored = {
  lastCheckAt: null,
  accountId: null,
  balance: null,
  unreported: null,
  problem: null,
  alerted: false,
};

/** What a low balance card says. */
export interface CreditsLow {
  readonly accountLabel: string;
  readonly remainingUsd: number;
  /** The balance the account fell under. */
  readonly thresholdUsd: number;
  /** Dollars spent in the last `LOW_BALANCE_DAYS` days. */
  readonly spentRecentUsd: number;
  /** Days the balance lasts at that pace; null when nothing was spent. */
  readonly runwayDays: number | null;
  readonly readAt: string;
}

/** Where a low balance is told: one Inbox card, which closes when the balance recovers. */
export interface CreditsSink {
  /** Whether a card was raised (or one is already open): false when there is nowhere to put it. */
  raise(low: CreditsLow): boolean;
  clear(): void;
}

/** The dollars under which a balance is low: `LOW_BALANCE_USD`, or the last days' spend when that is more. */
export function lowBalanceUsd(spentRecentUsd: number): number {
  return Math.max(LOW_BALANCE_USD, spentRecentUsd);
}

/** How many days a balance lasts at the pace of the last `LOW_BALANCE_DAYS` days; null when nothing was spent. */
export function runwayDaysOf(remainingUsd: number, spentRecentUsd: number): number | null {
  if (spentRecentUsd <= 0) return null;
  return Math.max(0, remainingUsd) / (spentRecentUsd / LOW_BALANCE_DAYS);
}

const NO_BALANCE_REASONS = {
  [AccountKind.AnthropicApiKey]:
    "Anthropic reports no balance for an API key, so 10db can't warn before it runs out. If decisions are refused for credits, an Inbox card says so.",
  [AccountKind.Bedrock]:
    "Bedrock bills through AWS and reports no balance, so 10db can't warn before it runs out. If decisions are refused, an Inbox card says so.",
} as const;

export interface CreditsWatch {
  /** What the account's provider reports as left to spend. */
  balanceOf(account: AccountRow): AccountBalanceDto;
  /** Looks at the clock: asks when the hourly limit allows, and arms the next look. */
  poke(): Promise<void>;
  start(): void;
  stop(): void;
  idle(): Promise<void>;
}

/**
 * Reads how much credit the Decisions account has left, when it is an OpenRouter account, at most once an hour,
 * and warns once when it is low: under `LOW_BALANCE_USD` or `LOW_BALANCE_DAYS` days of the account's recent spend,
 * whichever is more. An Anthropic API key or a Bedrock account reports no balance, so nothing is asked of them and
 * the judge's outage card is what tells the builder it ran dry. One request is made per check: the credits endpoint
 * first, which only a management key may read; once OpenRouter refuses it the key's own spend limit is asked at the
 * next check.
 */
export function createCreditsWatch(deps: {
  readonly state: StateStore;
  readonly clock: Clock;
  readonly fetch: typeof fetch;
  readonly readCredential: (accountId: AccountId) => Promise<JudgeCredential | null>;
  readonly sink: CreditsSink;
  readonly logger: Logger;
}): CreditsWatch {
  const { state, clock } = deps;
  let timer: Timer | null = null;
  let stopped = true;
  let running: Promise<void> | null = null;
  let controller = new AbortController();
  /** The endpoint each account's key may read, once OpenRouter has refused the first. */
  const sources = new Map<AccountId, BalanceSource>();

  const stored = (): Stored => {
    const parsed = Stored.safeParse(getAppSetting(state.db, STATE_KEY));
    return parsed.success ? parsed.data : NEVER;
  };
  const save = (next: Partial<Stored>): Stored => {
    const merged = { ...stored(), ...next };
    state.write((ctx) => {
      setAppSetting(ctx, STATE_KEY, merged);
    });
    return merged;
  };

  const waitMs = (): number => {
    const last = stored().lastCheckAt;
    if (last === null) return 0;
    return Math.max(0, Date.parse(last) + CREDITS_CHECK_EVERY_MS - clock.now().getTime());
  };

  const arm = (): void => {
    timer?.cancel();
    timer = null;
    if (stopped) return;
    timer = clock.setTimeout(
      () => {
        void poke();
      },
      Math.max(waitMs(), IDLE_RECHECK_MS),
    );
  };

  /** Warns when the balance is under the threshold; closes the warning once it is not. */
  const judge = (account: AccountRow, remainingUsd: number, readAt: string): void => {
    const now = clock.now().getTime();
    const start = new Date(now - LOW_BALANCE_DAYS * DAY_MS).toISOString();
    const spentRecentUsd = accountSpendUsd(state.db, account.id, {
      month: start.slice(0, 7),
      start,
      end: new Date(now).toISOString(),
    });
    const thresholdUsd = lowBalanceUsd(spentRecentUsd);
    const { alerted } = stored();
    if (remainingUsd >= thresholdUsd) {
      if (!alerted) return;
      deps.sink.clear();
      save({ alerted: false });
      return;
    }
    if (alerted) return;
    const raised = deps.sink.raise({
      accountLabel: account.label,
      remainingUsd,
      thresholdUsd,
      spentRecentUsd,
      runwayDays: runwayDaysOf(remainingUsd, spentRecentUsd),
      readAt,
    });
    if (raised) save({ alerted: true });
  };

  async function attempt(): Promise<void> {
    const { accountId } = getJudgeConfig(state.db);
    const account = accountId === null ? undefined : findAccountRow(state.db, accountId);
    if (!account || account.archived || account.kind !== AccountKind.OpenRouter) {
      // Nothing is asked of another kind of account, and a card about one that is no longer the Decisions account closes.
      if (stored().alerted) {
        deps.sink.clear();
        save({ alerted: false });
      }
      return;
    }
    const credential = await deps.readCredential(account.id);
    if (credential?.kind !== AccountKind.OpenRouter) {
      save({ accountId: account.id, problem: 'The account has no key to read its balance with' });
      return;
    }
    const startedAt = clock.now().toISOString();
    // Recorded before the request, so a restart or a failure never makes a second request inside the hour.
    save({ lastCheckAt: startedAt });
    const source = sources.get(account.id) ?? BalanceSource.Credits;
    const read = await readOpenRouterBalance({
      source,
      key: credential.key,
      fetch: deps.fetch,
      signal: controller.signal,
    });
    if (stopped) return;
    const sameAccount = stored().accountId === account.id;
    // A card about the account decisions ran on before closes once decisions run on another.
    if (!sameAccount && stored().alerted) deps.sink.clear();
    const fresh = { accountId: account.id, ...(sameAccount ? {} : { alerted: false }) };
    switch (read.kind) {
      case 'balance': {
        save({
          ...fresh,
          balance: { remainingUsd: read.remainingUsd, readAt: startedAt, source },
          unreported: null,
          problem: null,
        });
        judge(account, read.remainingUsd, startedAt);
        return;
      }
      case 'no_limit':
        save({
          ...fresh,
          balance: null,
          unreported:
            "This key has no spend limit, and OpenRouter shows an account's credits only to a management key",
          problem: null,
        });
        return;
      case 'forbidden':
        if (source === BalanceSource.Credits) {
          sources.set(account.id, BalanceSource.KeyLimit);
          save({
            ...fresh,
            problem:
              "OpenRouter shows an account's credits only to a management key; the key's own spend limit is read at the next check",
          });
          return;
        }
        save({ ...fresh, problem: 'OpenRouter refused the key' });
        return;
      case 'failed':
        save({ ...fresh, problem: read.message });
        return;
    }
  }

  async function run(): Promise<void> {
    try {
      if (waitMs() === 0) await attempt();
    } catch (error) {
      deps.logger.warn(
        { err: error instanceof Error ? error.name : 'error' },
        'openrouter balance not read',
      );
    } finally {
      arm();
    }
  }

  function poke(): Promise<void> {
    if (stopped) return Promise.resolve();
    running ??= run().finally(() => {
      running = null;
    });
    return running;
  }

  return {
    balanceOf(account) {
      switch (account.kind) {
        case AccountKind.OpenRouter: {
          const s = stored();
          if (s.accountId !== account.id) return { state: 'unread', problem: null };
          if (s.balance !== null) return { state: 'reported', ...s.balance };
          if (s.unreported !== null) return { state: 'unreported', reason: s.unreported };
          return { state: 'unread', problem: s.problem };
        }
        case AccountKind.AnthropicApiKey:
        case AccountKind.Bedrock:
          return { state: 'unreported', reason: NO_BALANCE_REASONS[account.kind] };
        case AccountKind.ClaudeSubscription:
        case AccountKind.CodexSignin:
          return { state: 'unreported', reason: 'A plan login has no balance to read.' };
      }
    },
    poke,
    start() {
      stopped = false;
      void poke();
    },
    stop() {
      stopped = true;
      controller.abort();
      controller = new AbortController();
      timer?.cancel();
      timer = null;
    },
    async idle() {
      await running;
    },
  };
}
