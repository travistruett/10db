import { AccountPauseReason, EventType, WorkstreamState } from '@10db/contracts';
import {
  createTestStore,
  endSession,
  getAccountRow,
  getWorkstream,
  insertSession,
  insertTask,
  insertWorkstream,
  listEventsAfter,
  seedProject,
  transitionWorkstream,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ManualClock } from '../clock';
import type { Launcher } from '../environment';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { createInboxService } from '../inbox';
import { silentLogger } from '../log';
import type { AgentAdapter, SeenAccount } from '../sessions';
import { createOutageBreaker, type OutageBreaker } from './outage-breaker';
import { createAccountPauses, type AccountPauses } from './pauses';
import { createAccountRuntime } from './runtime';
import { createStartFailures } from './start-failures';
import { createStartGate } from './start-gate';

const MINUTE = 60_000;

const reachable: SeenAccount = {
  email: 'builder@example.com',
  organization: undefined,
  subscriptionType: 'max',
  tokenSource: undefined,
  apiKeySource: 'none',
  apiProvider: 'firstParty',
};

let clock: ManualClock;
let store: Store;
let close: () => void;
let state: StateStore;
let pauses: AccountPauses;
let breaker: OutageBreaker;
/** What the provider CLI answers to the account probe: the one thing that is not 10db's own code. */
let answer: 'down' | 'up';
let probes: number;

/** While set, the next probe answers only once this is called: a probe still out. */
let holdNext: ((release: () => void) => void) | null;

const adapter: Pick<AgentAdapter, 'probeAccount'> = {
  probeAccount: async () => {
    probes += 1;
    const outcome = answer;
    const hold = holdNext;
    holdNext = null;
    if (hold)
      await new Promise<void>((resolve) => {
        hold(resolve);
      });
    if (outcome === 'up') return reachable;
    throw new Error('Claude Code reported no account within 30 s');
  },
};

function build(): OutageBreaker {
  const inbox = createInboxService({ state, onParkedAnswer: () => undefined });
  const launcher: Pick<Launcher, 'probe'> = {
    probe: (account) => ({
      env: {},
      expect: {
        accountId: account.id,
        label: account.label,
        kind: account.kind,
        harness: 'claude',
        identity: account.expectedIdentity,
      },
    }),
  };
  return createOutageBreaker({
    state,
    clock,
    pauses,
    inbox,
    startFailures: createStartFailures({ db: store.db, inbox }),
    adapter,
    launcher,
    startGate: createStartGate(),
    dataDir: '/tmp',
    loadHeld: () => false,
    logger: silentLogger,
  });
}

beforeEach(() => {
  clock = new ManualClock(new Date(2026, 11, 5, 12));
  ({ store, close } = createTestStore(() => clock.now()));
  state = createStateStore(store, createEventBus());
  const inbox = createInboxService({ state, onParkedAnswer: () => undefined });
  pauses = createAccountPauses({
    state,
    clock,
    inbox,
    stopAccount: () => Promise.resolve(),
    onResume: () => undefined,
  });
  answer = 'down';
  probes = 0;
  holdNext = null;
  breaker = build();
});

afterEach(() => {
  breaker.stop();
  pauses.stop();
  close();
});

const project = () => seedProject(store);

/** A session that ended before its prompt, a minute after the last. */
function unsent(projectId: ReturnType<typeof project>, exit = 'crashed:unsent'): void {
  clock.advance(MINUTE);
  state.write((ctx) => {
    const task = insertTask(ctx, projectId.id, {
      title: 't',
      acceptanceCriteria: ['x'],
      areas: ['api'],
    });
    const ws = insertWorkstream(ctx, task.id, {
      first: { model: 'claude-sonnet-5-5', effort: 'medium' },
    });
    const session = insertSession(ctx, {
      workstreamId: ws.id,
      provider: 'claude',
      model: 'sonnet',
      effort: 'medium',
      mode: 'managed',
      mcpTokenHash: `h-${String(Math.random())}`,
    });
    endSession(ctx, session.id, exit);
  });
}

/** A run held on the account, as a usage limit would leave it. */
function heldRun(p: ReturnType<typeof project>) {
  return state.write((ctx) => {
    const task = insertTask(ctx, p.id, {
      title: 'held',
      acceptanceCriteria: ['x'],
      areas: ['api'],
    });
    const ws = insertWorkstream(ctx, task.id, {
      first: { model: 'claude-sonnet-5-5', effort: 'medium' },
    });
    for (const to of [
      WorkstreamState.Starting,
      WorkstreamState.Running,
      WorkstreamState.PausedLimit,
    ])
      transitionWorkstream(ctx, ws.id, { to, fence: null });
    return ws;
  });
}

const notices = (): string[] =>
  listEventsAfter(store.db, 0, 10_000)
    .filter((e) => e.type === EventType.NoticePosted)
    .map((e) => String((e.data as { line?: string }).line));

/** Lets a probe that was started finish: the stand-in answers on a microtask. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 100; i += 1) await Promise.resolve();
};

describe('the outage breaker', () => {
  it('pauses after two bad probes, lifts on a good one, and survives a restart', async () => {
    const p = project();
    const account = getAccountRow(store.db, p.accountId);
    const held = heldRun(p);

    unsent(p);
    unsent(p);
    breaker.noted(account, p.id);
    await settle();
    expect(probes).toBe(0);

    unsent(p);
    breaker.noted(account, p.id);
    await settle();
    expect(probes).toBe(1);
    expect(pauses.pausedFor(account.id)).toBeNull();
    expect(breaker.holds(account.id)).toBe(true);

    clock.advance(MINUTE);
    await settle();
    expect(probes).toBe(2);
    expect(pauses.pausedFor(account.id)?.reason).toBe(AccountPauseReason.Outage);
    expect(notices()).toHaveLength(1);
    expect(getWorkstream(store.db, held.id).state).toBe(WorkstreamState.PausedLimit);

    answer = 'up';
    clock.advance(2 * MINUTE);
    await settle();
    expect(pauses.pausedFor(account.id)).toBeNull();
    expect(getWorkstream(store.db, held.id).state).toBe(WorkstreamState.Queued);
    expect(notices()).toHaveLength(2);

    // A restart: a new breaker on the same database, with an outage pause stored, probes at once.
    const outage = { reason: AccountPauseReason.Outage, until: null } as const;
    const at = { projectId: p.id, card: null };
    pauses.pause(account.id, outage, at);
    breaker.stop();
    pauses.stop();
    const inbox = createInboxService({ state, onParkedAnswer: () => undefined });
    pauses = createAccountPauses({
      state,
      clock,
      inbox,
      stopAccount: () => Promise.resolve(),
      onResume: () => undefined,
    });
    pauses.restore();
    breaker = build();
    breaker.restore();
    await settle();
    expect(pauses.pausedFor(account.id)).toBeNull();

    // Ranking: a credential save leaves an outage in place, a cap replaces one, and an outage never
    // replaces a cap.
    const runtime = createAccountRuntime({
      state,
      clock,
      inbox,
      pauses,
      defaultPauseMs: 30 * MINUTE,
      startFailures: createStartFailures({ db: store.db, inbox }),
      outages: breaker,
    });
    pauses.pause(account.id, outage, at);
    runtime.saved(account.id);
    expect(pauses.pausedFor(account.id)?.reason).toBe(AccountPauseReason.Outage);
    const cap = {
      reason: AccountPauseReason.MonthlyCap,
      until: new Date(clock.now().getTime() + 1e9),
    };
    pauses.pause(account.id, cap, at);
    expect(pauses.pausedFor(account.id)?.reason).toBe(AccountPauseReason.MonthlyCap);
    pauses.pause(account.id, outage, at);
    expect(pauses.pausedFor(account.id)?.reason).toBe(AccountPauseReason.MonthlyCap);
  });

  it('drops the answer of a probe that was out when the builder resumed the account', async () => {
    const p = project();
    const account = getAccountRow(store.db, p.accountId);
    unsent(p);
    unsent(p);
    unsent(p);
    breaker.noted(account, p.id);
    await settle();
    clock.advance(MINUTE);
    await settle();
    expect(pauses.pausedFor(account.id)?.reason).toBe(AccountPauseReason.Outage);

    // The next scheduled probe is out, and will answer bad, when the builder resumes.
    let release: () => void = () => undefined;
    holdNext = (resolve) => {
      release = resolve;
    };
    clock.advance(MINUTE);
    await settle();
    answer = 'up';
    pauses.resume(account.id, { only: AccountPauseReason.Outage });
    breaker.probeNow(account);
    // The builder's own probe waits for the one out at the start gate, then passes.
    release();
    await settle();
    expect(probes).toBe(4);
    answer = 'down';
    clock.advance(30 * MINUTE);
    await settle();
    expect(pauses.pausedFor(account.id)).toBeNull();
    expect(probes).toBe(4);
  });
});
