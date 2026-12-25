import { AccountKind, InboxState } from '@10db/contracts';
import {
  createTestStore,
  getAccountRow,
  listInbox,
  patchJudgeConfig,
  seedAccount,
  seedProject,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ManualClock } from '../clock';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { createCreditsCard, createInboxService } from '../inbox';
import { silentLogger } from '../log';
import { CREDITS_CHECK_EVERY_MS, createCreditsWatch, lowBalanceUsd } from './credits-watch';

const HOUR = CREDITS_CHECK_EVERY_MS;

let store: Store;
let close: () => void;
let state: StateStore;
let clock: ManualClock;
let urls: string[];
/** What each endpoint answers: the credits one as a status and its bytes. */
let credits: { status: number; total: number; used: number };
let keyLimit: { remaining: number | null };

function build() {
  const inbox = createInboxService({ state, onParkedAnswer: () => undefined });
  return createCreditsWatch({
    state,
    clock,
    fetch: (url) => {
      const path = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
      urls.push(path);
      if (path.endsWith('/credits'))
        return Promise.resolve(
          credits.status === 200
            ? Response.json({ data: { total_credits: credits.total, total_usage: credits.used } })
            : new Response('{}', { status: credits.status }),
        );
      return Promise.resolve(
        Response.json({ data: { limit: 10, limit_remaining: keyLimit.remaining } }),
      );
    },
    readCredential: () =>
      Promise.resolve({ kind: AccountKind.OpenRouter, key: 'router-test-key-0123' }),
    sink: createCreditsCard({ state, inbox }),
    logger: silentLogger,
  });
}

const cards = () =>
  listInbox(state.db, { states: [InboxState.Open] }).filter((c) =>
    c.title.startsWith('OpenRouter credits are low'),
  );

beforeEach(() => {
  ({ store, close } = createTestStore());
  state = createStateStore(store, createEventBus());
  clock = new ManualClock();
  urls = [];
  credits = { status: 200, total: 20, used: 17.5 };
  keyLimit = { remaining: 40 };
  seedProject(store);
});
afterEach(() => {
  close();
});

function decisionsOn(kind: 'openrouter' | 'anthropic_api_key') {
  const account = seedAccount(
    store,
    kind === 'openrouter'
      ? { kind, label: 'Router' }
      : { kind, label: 'Anthropic key', settings: {} },
  );
  state.write((ctx) => patchJudgeConfig(ctx, { accountId: account.id }));
  return account;
}

describe('the Decisions account credit watch', () => {
  it('raises one card for a low balance, asks at most once an hour, and closes the card when credit returns', async () => {
    const account = decisionsOn('openrouter');
    const watch = build();
    watch.start();
    await watch.idle();
    expect(urls).toHaveLength(1);
    expect(cards()).toHaveLength(1);
    expect(cards()[0]?.title).toBe('OpenRouter credits are low: $2.50 left');
    expect(watch.balanceOf(getAccountRow(state.db, account.id))).toEqual({
      state: 'reported',
      remainingUsd: 2.5,
      readAt: '2026-10-13T12:00:00.000Z',
      source: 'credits',
    });

    // Pokes inside the hour ask nothing; the hour's end asks once more and, still low, raises no second card.
    clock.advance(HOUR / 2);
    await watch.poke();
    expect(urls).toHaveLength(1);
    clock.advance(HOUR / 2);
    await watch.idle();
    expect(urls).toHaveLength(2);
    expect(cards()).toHaveLength(1);

    credits = { status: 200, total: 100, used: 17.5 };
    clock.advance(HOUR);
    await watch.idle();
    expect(urls).toHaveLength(3);
    expect(cards()).toHaveLength(0);
    watch.stop();
  });

  it('reads the key limit after OpenRouter refuses the credits endpoint, and asks nothing of an Anthropic key', async () => {
    const account = decisionsOn('openrouter');
    credits = { status: 403, total: 0, used: 0 };
    keyLimit = { remaining: 1.25 };
    const watch = build();
    watch.start();
    await watch.idle();
    expect(urls).toHaveLength(1);
    expect(watch.balanceOf(getAccountRow(state.db, account.id))).toMatchObject({ state: 'unread' });
    clock.advance(HOUR);
    await watch.idle();
    expect(urls.map((u) => u.split('/').pop())).toEqual(['credits', 'key']);
    expect(cards()).toHaveLength(1);
    watch.stop();

    const other = decisionsOn('anthropic_api_key');
    urls = [];
    const second = build();
    second.start();
    await second.idle();
    clock.advance(HOUR);
    await second.idle();
    expect(urls).toHaveLength(0);
    expect(cards()).toHaveLength(0);
    expect(second.balanceOf(getAccountRow(state.db, other.id))).toMatchObject({
      state: 'unreported',
    });
    second.stop();
  });

  it('shows none of the old account’s balance once decisions run on another', async () => {
    decisionsOn('openrouter');
    const watch = build();
    watch.start();
    await watch.idle();
    const next = seedAccount(store, { kind: 'openrouter', label: 'Second router' });
    state.write((ctx) => patchJudgeConfig(ctx, { accountId: next.id }));
    credits = { status: 403, total: 0, used: 0 };
    clock.advance(HOUR);
    await watch.idle();
    expect(watch.balanceOf(getAccountRow(state.db, next.id))).toMatchObject({ state: 'unread' });
    expect(cards()).toHaveLength(0);
    watch.stop();
  });

  it('is low under five dollars or the last three days of spend, whichever is more', () => {
    expect(lowBalanceUsd(0)).toBe(5);
    expect(lowBalanceUsd(4.99)).toBe(5);
    expect(lowBalanceUsd(12)).toBe(12);
  });
});
