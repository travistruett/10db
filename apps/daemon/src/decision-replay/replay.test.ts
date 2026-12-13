import {
  AccountKind,
  Answerer,
  InboxKind,
  InboxState,
  JudgeOutcome,
  QuestionCategory,
  ReplayDecision,
  Urgency,
  type AccountId,
  type DecisionModelDto,
} from '@10db/contracts';
import {
  clearJudgeCallInputsBefore,
  createTestStore,
  insertAccount,
  insertInboxItem,
  insertJudgeCall,
  patchJudgeConfig,
  seedProject,
  updateInboxItem,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ManualClock } from '../clock';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { inputKeptSince } from '../judge';
import { silentLogger } from '../log';
import { createDecisionReplay } from './replay';

// Value: protects=a replay sends logged text only to ticked makers, only on the Decisions account, only for calls with a known outcome, and never past the shown estimate; fails_when=another account or an unticked maker receives task text, an unscorable call is sent, or the run outspends its cap; why_new=core: it sends task text out and bills the builder; no_claim=OpenRouter answers these requests

const WAIT_MS = 20_000;
const DAY_MS = 24 * 60 * 60 * 1000;

let store: Store;
let close: () => void;
let state: StateStore;
let sent: { readonly model: string; readonly state: string; readonly auth: string }[];
let reportsCost: boolean;
let onSend: () => void;

const model = (id: string, maker: string): DecisionModelDto => ({
  id,
  name: id,
  maker,
  latest: id.startsWith('~'),
  inputUsdPerMillion: 1,
  outputUsdPerMillion: 1,
  cantCall: null,
  costPerMillionUsd: null,
  secondsPerDecision: null,
  costSource: null,
  timeSource: null,
});

function account(
  kind: typeof AccountKind.OpenRouter | typeof AccountKind.AnthropicApiKey,
  label: string,
): AccountId {
  return state.write((ctx) =>
    insertAccount(ctx, { kind, label }, { configDirFor: () => '/tmp/10db-test-account' }),
  ).id;
}

/** A routing call about its own card: rerouted by the builder, answered by them, or still open. */
function routed(text: string, then: 'rerouted' | 'answered' | 'open'): void {
  const project = seedProject(store);
  state.write((ctx) => {
    const card = insertInboxItem(ctx, {
      projectId: project.id,
      kind: InboxKind.Question,
      title: text,
      body: '',
      options: [{ label: 'A', description: '' }],
      recommendation: null,
      category: QuestionCategory.Product,
      urgency: Urgency.Normal,
      detail: null,
      foldKey: null,
      targets: [],
    });
    if (then === 'answered')
      updateInboxItem(ctx, card.id, {
        state: InboxState.Answered,
        answer: { choice: 'A', answerer: Answerer.Builder },
      });
    insertJudgeCall(ctx, {
      decision: ReplayDecision.QuestionRoute,
      model: 'typesafe/jev',
      state: text,
      question: 'Which route?',
      answer: 'nobody',
      confidence: 0.9,
      outcome: then === 'rerouted' ? JudgeOutcome.Overridden : JudgeOutcome.Acted,
      latencyMs: 10,
      costUsd: null,
      workstreamId: null,
      taskId: null,
      asked: { question: 'Which route?', options: ['category:product', 'nobody'] },
      subject: card.id,
    });
  });
}

function replay(clock = new ManualClock()) {
  return createDecisionReplay({
    state,
    clock,
    off: false,
    logger: silentLogger,
    models: {
      list: () =>
        Promise.resolve({
          models: [
            model('typesafe/jev', 'TypeSafe'),
            model('~typesafe/jev-latest', 'TypeSafe'),
            model('other/one', 'Other'),
            model('~other/one-latest', 'Other'),
          ],
          fetchedAt: new Date(0).toISOString(),
        }),
    },
    readCredential: (id) =>
      Promise.resolve({ kind: AccountKind.OpenRouter, key: `key-of-${String(id)}` }),
    fetch: (_url, init) => {
      const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
        model: string;
        state: string;
      };
      const auth = new Headers(init?.headers).get('Authorization') ?? '';
      sent.push({ model: body.model, state: body.state, auth });
      onSend();
      return Promise.resolve(
        Response.json({
          model: body.model,
          answers: { decision: { type: 'choice', choice: 'nobody', confidence: 0.9 } },
          ...(reportsCost ? { usage: { cost: 0.000001 } } : {}),
        }),
      );
    },
  });
}

beforeEach(() => {
  ({ store, close } = createTestStore());
  state = createStateStore(store, createEventBus());
  sent = [];
  reportsCost = true;
  onSend = () => undefined;
});
afterEach(() => {
  close();
});

it('asks only the ticked makers on the Decisions account, about calls with a known outcome, within the estimate', async () => {
  account(AccountKind.OpenRouter, 'spare');
  const decisions = account(AccountKind.OpenRouter, 'decisions');
  state.write((ctx) => patchJudgeConfig(ctx, { accountId: decisions }));
  routed('rerouted card', 'rerouted');
  routed('answered card', 'answered');
  routed('open card', 'open');
  const service = replay();
  const asked = { decision: ReplayDecision.QuestionRoute, limit: 50 } as const;

  const preview = await service.preview(asked);
  expect(preview).toMatchObject({ logged: 3, known: 2, calls: 2, account: 'decisions' });
  const maxUsd = preview.models.find((m) => m.maker === 'TypeSafe')?.maxUsd ?? 0;

  await service.start({ ...asked, makers: ['TypeSafe'], maxUsd });
  await vi.waitFor(() => {
    expect(service.list().running).toBeNull();
  }, WAIT_MS);
  expect(sent.map((s) => [s.model, s.state, s.auth])).toEqual([
    ['typesafe/jev', 'answered card', `Bearer key-of-${decisions}`],
    ['typesafe/jev', 'rerouted card', `Bearer key-of-${decisions}`],
  ]);
  // It repeats both logged answers: the one that stood and the one the builder overrode.
  expect(service.list().results).toMatchObject([
    { model: 'typesafe/jev', sent: 2, answered: 2, scored: 2, agreed: 1, costPerMillionUsd: 1 },
  ]);

  // A call that reports no cost counts its whole bound, so there is no room left for the second.
  sent = [];
  reportsCost = false;
  await service.start({ ...asked, makers: ['TypeSafe'], maxUsd: maxUsd * 0.6 });
  await vi.waitFor(() => {
    expect(service.list().running).toBeNull();
  }, WAIT_MS);
  expect(sent).toHaveLength(1);

  // A decision set to a maker's newest still replays it, and no other alias.
  state.write((ctx) =>
    patchJudgeConfig(ctx, {
      decisions: { [ReplayDecision.QuestionRoute]: { model: '~typesafe/jev-latest' } },
    }),
  );
  sent = [];
  reportsCost = true;
  const aliased = await service.preview(asked);
  expect(aliased.models.map((m) => m.id)).toEqual([
    'typesafe/jev',
    '~typesafe/jev-latest',
    'other/one',
  ]);
  await service.start({ ...asked, makers: ['TypeSafe'], maxUsd: 1 });
  await vi.waitFor(() => {
    expect(service.list().running).toBeNull();
  }, WAIT_MS);
  expect(new Set(sent.map((s) => s.model))).toEqual(
    new Set(['typesafe/jev', '~typesafe/jev-latest']),
  );
});

it('sends nothing when Decisions run on another kind of account, though an OpenRouter account exists, and says why', async () => {
  account(AccountKind.OpenRouter, 'spare');
  const anthropic = account(AccountKind.AnthropicApiKey, 'my key');
  state.write((ctx) => patchJudgeConfig(ctx, { accountId: anthropic }));
  routed('answered card', 'answered');
  const service = replay();
  const asked = { decision: ReplayDecision.QuestionRoute, limit: 50 } as const;

  const preview = await service.preview(asked);
  expect(preview.account).toBeNull();
  expect(preview.unavailable).toContain('my key');
  await expect(service.start({ ...asked, makers: ['TypeSafe'], maxUsd: 1 })).rejects.toMatchObject({
    name: 'ConflictError',
  });
  expect(sent).toEqual([]);
});

it('previews, picks and sends only input from the last seven days at each read, whenever the log was last pruned', async () => {
  close();
  const clock = new ManualClock(new Date('2026-10-06T10:00:00.000Z'));
  ({ store, close } = createTestStore(() => clock.now()));
  state = createStateStore(store, createEventBus());
  const decisions = account(AccountKind.OpenRouter, 'decisions');
  state.write((ctx) => patchJudgeConfig(ctx, { accountId: decisions }));
  routed('edge card', 'answered');
  clock.advance(60_000);
  routed('old card', 'answered');
  clock.advance(6 * DAY_MS - 60_000);
  routed('fresh card', 'answered');
  const service = replay(clock);
  const asked = { decision: ReplayDecision.QuestionRoute, limit: 50 } as const;

  // The sweep clears what is older than seven days; a call made exactly seven days ago stays, on both sides.
  clock.advance(DAY_MS);
  state.write((ctx) => clearJudgeCallInputsBefore(ctx, inputKeptSince(clock.now()), 50));
  expect(await service.preview(asked)).toMatchObject({ known: 3 });

  // Past seven days but not yet pruned: not counted.
  clock.advance(55_000);
  expect(await service.preview(asked)).toMatchObject({ known: 2 });

  // The old card is picked, then ages out while the first call is answered: no model is sent it.
  let first = true;
  onSend = () => {
    if (first) clock.advance(10_000);
    first = false;
  };
  await service.start({ ...asked, makers: ['TypeSafe', 'Other'], maxUsd: 1 });
  await vi.waitFor(() => {
    expect(service.list().running).toBeNull();
  }, WAIT_MS);
  expect(sent.map((s) => [s.model, s.state]).toSorted()).toEqual([
    ['other/one', 'fresh card'],
    ['typesafe/jev', 'fresh card'],
  ]);
  expect(service.list().results).toMatchObject([
    { sent: 1, answered: 1 },
    { sent: 1, answered: 1 },
  ]);

  // Half a day later the daily sweep hasn't run again, and the old card is still out.
  clock.advance(12 * 60 * 60 * 1000 - 65_000);
  expect(await service.preview(asked)).toMatchObject({ known: 1 });
});
