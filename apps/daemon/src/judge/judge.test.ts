import {
  JUDGE_TIMEOUT_MS,
  JUDGE_UNATTENDED_TIMEOUT_MS,
  JudgeBudget,
  JudgeConfig,
  mintId,
  type AccountId,
} from '@10db/contracts';
import {
  createTestStore,
  listJudgeCalls,
  patchJudgeConfig,
  seedAccount,
  seedProject,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ManualClock } from '../clock';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { silentLogger } from '../log';
import {
  createJudge,
  DECISIONS_ACCOUNT_WOULD_SETTLE,
  SESSION_JUDGE_TIMEOUT_MS,
  type JudgeCallHealth,
  type JudgeCredential,
  type JudgeRequest,
  type SessionAsker,
  type SessionScope,
} from './index';

const KEY = 'router-test-key-0123';
const DECISIONS_URL = 'https://openrouter.ai/api/alpha/decisions';
const CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions';

interface Seen {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: Record<string, unknown>;
}

type Handler = (seen: Seen, signal: AbortSignal | undefined) => Promise<Response> | Response;

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const systemOneBody = (probabilities: Record<string, number>, extra: object = {}) => {
  const [choice] = Object.entries(probabilities).sort((a, b) => b[1] - a[1])[0] ?? ['review'];
  return {
    id: 'gen-dec-1',
    model: 'typesafe/jev-1.13-20260917',
    provider: 'TypeSafe',
    answers: {
      decision: { type: 'choice', choice, confidence: 0.5, probabilities },
    },
    usage: { input_tokens: 275, output_tokens: 20, cost: 0.00003 },
    ...extra,
  };
};

const chatBody = (content: string, usage: object = { cost: 0.0004 }) => ({
  id: 'gen-1',
  model: 'anthropic/claude-haiku-5.5',
  choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
  usage,
});

let store: Store;
let close: () => void;
let state: StateStore;
let clock: ManualClock;
let seen: Seen[];
let handler: Handler;
let keyReads: number;
let keyAsked: (AccountId | null)[];
let key: string | null;
let keyError: Error | null;
let keyHangs: boolean;
/** OpenRouter's decision models as the judge's list reads them; null when the list can't be read. */
let decisionModels: ReadonlySet<string> | null;

function build(
  options: {
    off?: boolean;
    sessionJudge?: (scope: SessionScope) => SessionAsker | null;
    onCallHealth?: (health: JudgeCallHealth) => void;
  } = {},
) {
  return createJudge({
    ...(options.sessionJudge === undefined ? {} : { sessionJudge: options.sessionJudge }),
    ...(options.onCallHealth === undefined ? {} : { onCallHealth: options.onCallHealth }),
    state,
    clock,
    fetch: async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const entry: Seen = {
        url,
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        body: JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<
          string,
          unknown
        >,
      };
      seen.push(entry);
      return handler(entry, init?.signal ?? undefined);
    },
    readCredential: (accountId) => {
      keyReads += 1;
      keyAsked.push(accountId);
      if (keyError) return Promise.reject(keyError);
      if (keyHangs) return new Promise<JudgeCredential | null>(() => undefined);
      return Promise.resolve(key === null ? null : { kind: 'openrouter', key });
    },
    decisionModelIds: () => decisionModels,
    off: options.off ?? false,
    logger: silentLogger,
  });
}

const request: JudgeRequest = {
  decision: 'shape_record',
  state: 'Task: add a label. Diff: 3 lines.',
  question: 'Does this change need a review?',
  options: ['review', 'skip'],
};

const logged = () => listJudgeCalls(store.db, 10);

beforeEach(() => {
  ({ store, close } = createTestStore());
  state = createStateStore(store, createEventBus());
  clock = new ManualClock();
  seen = [];
  keyReads = 0;
  keyAsked = [];
  key = KEY;
  keyError = null;
  keyHangs = false;
  decisionModels = new Set(['typesafe/jev-1.13', 'liquid/d1']);
  handler = () => json(systemOneBody({ review: 0.07, skip: 0.93 }));
});
afterEach(() => {
  close();
});

describe('judge.choose with a TypeSafe model', () => {
  it('asks the decisions endpoint a named choice question and answers with the chosen probability', async () => {
    handler = () => {
      clock.advance(250);
      return json(systemOneBody({ review: 0.07, skip: 0.93 }));
    };
    const answer = await build().choose({
      ...request,
      workstreamId: mintId('Workstream'),
      taskId: mintId('Task'),
    });
    expect(answer).toMatchObject({
      kind: 'answered',
      choice: 'skip',
      confidence: 0.93,
      model: 'typesafe/jev-1.13-20260917',
      latencyMs: 250,
      costUsd: 0.00003,
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.url).toBe(DECISIONS_URL);
    expect(seen[0]?.headers['authorization']).toBe(`Bearer ${KEY}`);
    expect(seen[0]?.body).toEqual({
      model: 'typesafe/jev-1.13',
      state: request.state,
      questions: {
        decision: {
          type: 'choice',
          instructions: request.question,
          criteria: { review: 'review', skip: 'skip' },
        },
      },
    });
  });

  it("sends an option's criteria as the choice criteria and logs them in the question", async () => {
    const criteria = { review: 'The diff touches shared code', skip: 'A rename in one file' };
    await build().choose({ ...request, criteria });
    expect(seen[0]?.body).toMatchObject({
      questions: { decision: { criteria } },
    });
    const [call] = logged();
    expect(call?.question).toBe(
      `${request.question}\nOptions:\n- review: The diff touches shared code\n- skip: A rename in one file`,
    );
  });

  it('logs the call with what was asked and the provisional outcome', async () => {
    const workstreamId = mintId('Workstream');
    const taskId = mintId('Task');
    const answer = await build().choose({ ...request, workstreamId, taskId });
    expect(logged()).toEqual([
      expect.objectContaining({
        id: answer.callId,
        decision: 'shape_record',
        model: 'typesafe/jev-1.13',
        question: request.question,
        answer: 'skip',
        confidence: 0.93,
        outcome: 'acted',
        costUsd: 0.00003,
        workstreamId,
        taskId,
      }),
    ]);
  });

  it('logs an answer under the floor as below the floor', async () => {
    handler = () => json(systemOneBody({ review: 0.4, skip: 0.6 }));
    await build().choose(request);
    expect(logged()[0]).toMatchObject({ answer: 'skip', confidence: 0.6, outcome: 'below_floor' });
  });

  it('reads the key for each call and never keeps it', async () => {
    const judge = build();
    await judge.choose(request);
    await judge.choose(request);
    expect(keyReads).toBe(2);
  });
});

describe('judge.choose with another decision model', () => {
  beforeEach(() => {
    store.write((ctx) =>
      patchJudgeConfig(ctx, { decisions: { shape_record: { model: 'liquid/d1' } } }),
    );
  });

  const decisionsBody = (answer: Record<string, unknown>) => ({
    id: 'gen-dec-2',
    model: 'liquid/d1',
    answers: { decision: { type: 'choice', ...answer } },
    usage: { input_tokens: 80, output_tokens: 1, cost: 0.000002 },
  });

  it('asks the decisions endpoint the same question and answers with the chosen probability', async () => {
    handler = () =>
      json(decisionsBody({ choice: 'skip', probabilities: { review: 0.2, skip: 0.8 } }));
    expect(await build().choose(request)).toMatchObject({
      kind: 'answered',
      choice: 'skip',
      confidence: 0.8,
      model: 'liquid/d1',
      costUsd: 0.000002,
    });
    expect(seen.map((s) => s.url)).toEqual([DECISIONS_URL]);
    expect(seen[0]?.body).toEqual({
      model: 'liquid/d1',
      state: request.state,
      questions: {
        decision: {
          type: 'choice',
          instructions: request.question,
          // Some makers (Parallel, ScaleDown) refuse a null criterion: an option with none is described by its name.
          criteria: { review: 'review', skip: 'skip' },
        },
      },
    });
  });

  it('reads the confidence when the answer has no probabilities', async () => {
    handler = () => json(decisionsBody({ choice: 'review', confidence: 0.6 }));
    expect(await build().choose(request)).toMatchObject({ choice: 'review', confidence: 0.6 });
  });

  it('falls back on an answer with no confidence, which no floor can be checked against', async () => {
    handler = () => json(decisionsBody({ choice: 'skip' }));
    const answer = await build().choose(request);
    expect(answer).toMatchObject({ kind: 'fallback', reason: 'error' });
    expect(answer.kind === 'fallback' && answer.detail).toMatch(/without a confidence/);
  });

  it.each([
    ['a decision model', 'liquid/d1', DECISIONS_URL],
    ['a model the list leaves out', 'anthropic/claude-haiku-5.5', CHAT_URL],
    ['a TypeSafe model the list leaves out', 'typesafe/jev-2', DECISIONS_URL],
  ])('sends %s to its endpoint', async (_name, model, url) => {
    store.write((ctx) => patchJudgeConfig(ctx, { decisions: { shape_record: { model } } }));
    await build().choose(request);
    expect(seen.map((s) => s.url)).toEqual([url]);
  });

  it('takes a model to be a decision model when the list cannot be read', async () => {
    decisionModels = null;
    store.write((ctx) =>
      patchJudgeConfig(ctx, {
        decisions: { shape_record: { model: 'anthropic/claude-haiku-5.5' } },
      }),
    );
    await build().choose(request);
    expect(seen.map((s) => s.url)).toEqual([DECISIONS_URL]);
  });

  it.each([
    ['a TypeSafe model', 'typesafe/jev-1.13', DECISIONS_URL],
    ['any other model', 'liquid/d1', CHAT_URL],
  ])(
    'asks %s yes/no questions on its endpoint while the list is unread',
    async (_name, model, url) => {
      decisionModels = null;
      store.write((ctx) => patchJudgeConfig(ctx, { decisions: { shape_record: { model } } }));
      handler = () => json({});
      await build().assess({
        decision: 'shape_record',
        state: { diff: '3 lines' },
        questions: {
          risky: { instructions: 'Is it risky?', criteria: { true: 'yes', false: 'no' } },
        },
        read: () => ({ answer: 'no', confidence: 1, outcome: 'acted' }),
      });
      expect(seen.map((s) => s.url)).toEqual([url]);
    },
  );
});

describe('judge.choose with a chat model', () => {
  beforeEach(() => {
    store.write((ctx) =>
      patchJudgeConfig(ctx, {
        decisions: { shape_record: { model: 'anthropic/claude-haiku-5.5' } },
      }),
    );
  });

  it("puts an option's criteria in the prompt", async () => {
    handler = () => json(chatBody('{"choice":"skip","confidence":0.9}'));
    await build().choose({
      ...request,
      criteria: { review: 'The diff touches shared code', skip: 'A rename in one file' },
    });
    const messages = (seen[0]?.body['messages'] ?? []) as { content: string }[];
    expect(messages[1]?.content).toContain('- review: The diff touches shared code');
    expect(messages[1]?.content).toContain('- skip: A rename in one file');
  });

  it('asks chat completions for a JSON-schema answer', async () => {
    handler = () => json(chatBody('{"choice":"skip","confidence":0.88}'));
    const answer = await build().choose(request);
    expect(answer).toMatchObject({
      kind: 'answered',
      choice: 'skip',
      confidence: 0.88,
      model: 'anthropic/claude-haiku-5.5',
      costUsd: 0.0004,
    });
    const body = seen[0]?.body;
    expect(seen[0]?.url).toBe(CHAT_URL);
    expect(body).toMatchObject({
      model: 'anthropic/claude-haiku-5.5',
      response_format: {
        type: 'json_schema',
        json_schema: {
          strict: true,
          schema: { properties: { choice: { enum: ['review', 'skip'] } } },
        },
      },
    });
    expect(JSON.stringify(body)).toContain(request.state);
    expect(JSON.stringify(body)).toContain(request.question);
  });

  it('reads a missing cost as null', async () => {
    handler = () => json(chatBody('{"choice":"review","confidence":0.5}', {}));
    expect(await build().choose(request)).toMatchObject({ kind: 'answered', costUsd: null });
  });
});

describe('a stored judge config', () => {
  it("reads a decision it doesn't name at that decision's own default floor", () => {
    // The limits floor is 0.7: at the shared 0.8 a config saved without the key judged limits differently.
    expect(JudgeConfig.parse({ enabled: true, decisions: {} }).decisions.crosses_limit.floor).toBe(
      0.7,
    );
  });
});

describe('judge.off', () => {
  it.each([true, false])('is %s when the daemon was started that way', (off) => {
    expect(build({ off }).off).toBe(off);
  });
});

describe('judge.ready', () => {
  it.each([
    ['off', { off: true }, (): void => undefined],
    [
      'master switch off',
      {},
      (): void => {
        store.write((ctx) => patchJudgeConfig(ctx, { enabled: false }));
      },
    ],
    [
      'decision off',
      {},
      (): void => {
        store.write((ctx) =>
          patchJudgeConfig(ctx, { decisions: { crosses_limit: { enabled: false } } }),
        );
      },
    ],
    [
      'no key',
      {},
      (): void => {
        key = null;
      },
    ],
    [
      'the key read fails',
      {},
      (): void => {
        keyError = new Error('security: item not found');
      },
    ],
  ] as const)('is false with %s, and logs nothing', async (_name, options, arrange) => {
    arrange();
    expect(await build(options).ready('crosses_limit')).toBe(false);
    expect(logged()).toEqual([]);
    expect(seen).toEqual([]);
  });

  it('is false when the key read hangs past the timeout, and logs nothing', async () => {
    keyHangs = true;
    const pending = build().ready('crosses_limit');
    await Promise.resolve();
    clock.advance(4_000);
    expect(await pending).toBe(false);
    // A stop during readiness must finish without advancing to the timeout.
    const stop = new AbortController();
    const interrupted = build().ready('crosses_limit', {}, stop.signal);
    expect(clock.pendingTimers()).toBe(1);
    stop.abort();
    const result = await Promise.race([
      interrupted,
      new Promise((resolve) => setImmediate(resolve)),
    ]);
    expect(result).toBe(false);
    expect(logged()).toEqual([]);
    expect(clock.pendingTimers()).toBe(0);
  });

  it('is true with a key and every switch on, and calls nothing', async () => {
    expect(await build().ready('crosses_limit')).toBe(true);
    expect(logged()).toEqual([]);
    expect(seen).toEqual([]);
    expect(clock.pendingTimers()).toBe(0);
  });
});

describe('judge.choose falls back', () => {
  it('is off when the daemon is, without reading the key or calling out', async () => {
    const answer = await build({ off: true }).choose(request);
    expect(answer).toMatchObject({ kind: 'fallback', reason: 'off' });
    expect(keyReads).toBe(0);
    expect(seen).toEqual([]);
    expect(logged()[0]).toMatchObject({ outcome: 'fallback_off', answer: null, confidence: null });
  });

  it.each([
    ['the master switch is off', { enabled: false }],
    ['the decision is off', { decisions: { shape_record: { enabled: false } } }],
  ])('is off when %s', async (_name, patch) => {
    store.write((ctx) => patchJudgeConfig(ctx, patch));
    const answer = await build().choose(request);
    expect(answer).toMatchObject({ kind: 'fallback', reason: 'off' });
    expect(keyReads).toBe(0);
    expect(seen).toEqual([]);
  });

  it('has no key', async () => {
    key = null;
    const answer = await build().choose(request);
    expect(answer).toMatchObject({ kind: 'fallback', reason: 'no_key' });
    expect(seen).toEqual([]);
    expect(logged()[0]?.outcome).toBe('fallback_no_key');
  });

  it('cannot read the key', async () => {
    keyError = new Error('Reading the Keychain failed (security exit status 36)');
    const answer = await build().choose(request);
    expect(answer).toMatchObject({ kind: 'fallback', reason: 'error' });
    expect(answer.kind === 'fallback' && answer.detail).toContain('status 36');
    expect(seen).toEqual([]);
  });

  it.each([
    ['an HTTP 401', () => json({ error: { message: 'No auth credentials found' } }, 401), /401/],
    ['an HTTP 500', () => json({ error: { message: 'down' } }, 500), /500/],
    ['a body that is not JSON', () => new Response('<html>', { status: 200 }), /JSON/i],
    ['a body of the wrong shape', () => json({ model: 'm', answers: {} }), /answer/i],
    [
      'an answer of another type',
      () => json({ model: 'm', answers: { decision: { type: 'noul', noul: 0.9 } }, usage: {} }),
      /answer/i,
    ],
    [
      'a choice that was not offered',
      () => json(systemOneBody({ maybe: 0.9, review: 0.1 })),
      /maybe/,
    ],
    ['a probability above one', () => json(systemOneBody({ review: 0.1, skip: 1.4 })), /answer/i],
    ['a probability below zero', () => json(systemOneBody({ review: -0.3, skip: 0.9 })), /answer/i],
    [
      'a request that fails',
      () => {
        throw new TypeError('fetch failed');
      },
      /fetch failed/,
    ],
  ])('turns %s into an error', async (_name, respond, detail) => {
    handler = respond;
    const answer = await build().choose(request);
    expect(answer).toMatchObject({ kind: 'fallback', reason: 'error' });
    expect(answer.kind === 'fallback' && answer.detail).toMatch(detail);
    expect(logged()[0]).toMatchObject({ outcome: 'fallback_error', answer: null });
  });

  it('takes a connection that drops while the body is read as one that may clear', async () => {
    handler = () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new TypeError('terminated'));
          },
        }),
      );
    expect(await build().choose(request)).toMatchObject({
      kind: 'fallback',
      reason: 'error',
      transient: true,
    });
  });

  it.each([
    ['content that is not JSON', 'sure, skip it'],
    ['JSON of the wrong shape', '{"choice":"skip"}'],
    ['a confidence above one', '{"choice":"skip","confidence":7}'],
    ['a choice that was not offered', '{"choice":"maybe","confidence":0.9}'],
  ])('turns a chat answer with %s into an error', async (_name, content) => {
    store.write((ctx) =>
      patchJudgeConfig(ctx, { decisions: { shape_record: { model: 'openai/gpt-5-nano' } } }),
    );
    handler = () => json(chatBody(content));
    expect(await build().choose(request)).toMatchObject({ kind: 'fallback', reason: 'error' });
  });

  it('times out after four seconds on the injected clock', async () => {
    handler = (_seen, signal) =>
      new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    const pending = build().choose(request);
    await Promise.resolve();
    clock.advance(3_999);
    clock.advance(1);
    const answer = await pending;
    expect(answer).toMatchObject({ kind: 'fallback', reason: 'timeout' });
    expect(logged()[0]).toMatchObject({
      outcome: 'fallback_timeout',
      latencyMs: 4000,
      attempts: 1,
    });
  });

  it('gives an unattended call a longer budget and one retry on a timeout', async () => {
    const hang = (signal: AbortSignal | undefined) =>
      new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    handler = (_seen, signal) => {
      if (seen.length === 1) return hang(signal);
      clock.advance(300);
      return json(systemOneBody({ review: 0.07, skip: 0.93 }));
    };
    const judge = build();
    const retried = judge.choose({ ...request, budget: JudgeBudget.Unattended });
    await vi.waitFor(
      () => {
        expect(seen).toHaveLength(1);
      },
      { timeout: 20_000 },
    );
    clock.advance(JUDGE_TIMEOUT_MS);
    expect(seen).toHaveLength(1);
    clock.advance(JUDGE_UNATTENDED_TIMEOUT_MS - JUDGE_TIMEOUT_MS);
    expect(await retried).toMatchObject({ kind: 'answered', choice: 'skip' });
    expect(logged()).toEqual([
      expect.objectContaining({ outcome: 'acted', attempts: 2, latencyMs: 12_300 }),
    ]);

    handler = (_seen, signal) => hang(signal);
    const lost = judge.choose({ ...request, budget: JudgeBudget.Unattended });
    await vi.waitFor(
      () => {
        expect(seen).toHaveLength(3);
      },
      { timeout: 20_000 },
    );
    clock.advance(JUDGE_UNATTENDED_TIMEOUT_MS);
    await vi.waitFor(
      () => {
        expect(seen).toHaveLength(4);
      },
      { timeout: 20_000 },
    );
    clock.advance(JUDGE_UNATTENDED_TIMEOUT_MS);
    expect(await lost).toMatchObject({
      kind: 'fallback',
      reason: 'timeout',
      detail: 'No answer within 12 s in 2 tries',
    });
    expect(logged()[0]).toMatchObject({
      outcome: 'fallback_timeout',
      attempts: 2,
      latencyMs: 24_000,
    });
  });

  it('counts a key read that never answers in the four seconds', async () => {
    keyHangs = true;
    const pending = build().choose(request);
    clock.advance(4_000);
    expect(await pending).toMatchObject({ kind: 'fallback', reason: 'timeout' });
    expect(seen).toEqual([]);
    expect(logged()[0]).toMatchObject({ outcome: 'fallback_timeout' });
    expect(clock.pendingTimers()).toBe(0);
  });

  it('stops waiting for the key when the caller aborts', async () => {
    keyHangs = true;
    const controller = new AbortController();
    const pending = build().choose({ ...request, signal: controller.signal });
    controller.abort();
    expect(await pending).toMatchObject({ kind: 'fallback', reason: 'stopped' });
    expect(seen).toEqual([]);
    expect(logged()[0]).toMatchObject({ outcome: 'stopped' });
  });

  it('stops when the caller aborts', async () => {
    const controller = new AbortController();
    handler = (_seen, signal) =>
      new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    const pending = build().choose({ ...request, signal: controller.signal });
    await Promise.resolve();
    controller.abort();
    expect(await pending).toMatchObject({ kind: 'fallback', reason: 'stopped' });
    expect(logged()[0]).toMatchObject({ outcome: 'stopped' });
  });

  it('logs a call whose signal was already aborted as stopped, not as an error', async () => {
    const controller = new AbortController();
    controller.abort();
    expect(await build().choose({ ...request, signal: controller.signal })).toMatchObject({
      kind: 'fallback',
      reason: 'stopped',
    });
    expect(seen).toEqual([]);
    expect(logged()[0]).toMatchObject({ outcome: 'stopped' });
  });

  // main.ts ends the daemon on an unhandled rejection.
  it('takes the rejection of a key read that fails after the caller stopped', async () => {
    const unhandled: unknown[] = [];
    const record = (error: unknown): void => {
      unhandled.push(error);
    };
    process.on('unhandledRejection', record);
    try {
      keyError = new Error('the Keychain is locked');
      const controller = new AbortController();
      controller.abort();
      expect(await build().choose({ ...request, signal: controller.signal })).toMatchObject({
        kind: 'fallback',
        reason: 'stopped',
      });
      // Node reports an unhandled rejection once the microtasks that could have taken it have run.
      await new Promise((resolve) => setImmediate(resolve));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', record);
    }
  });

  it('still logs a timeout as a timeout when a signal was passed and not aborted', async () => {
    const controller = new AbortController();
    handler = (_seen, signal) =>
      new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener('abort', () => {
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    const pending = build().choose({ ...request, signal: controller.signal });
    await Promise.resolve();
    clock.advance(4_000);
    expect(await pending).toMatchObject({ kind: 'fallback', reason: 'timeout' });
  });

  it('cancels its timer when the call finishes', async () => {
    await build().choose(request);
    expect(clock.pendingTimers()).toBe(0);
  });

  it('does not act on a call it cannot log, and does not throw', async () => {
    state = {
      db: state.db,
      now: () => state.now(),
      write: () => {
        throw new Error('disk full');
      },
    };
    const answer = await build().choose(request);
    expect(answer).toMatchObject({ kind: 'fallback', reason: 'error' });
    expect(answer.kind === 'fallback' && answer.detail).toContain('disk full');
  });
});

describe('the key never leaves the judge', () => {
  it('is scrubbed from an error body that echoes it, in the answer and the log', async () => {
    handler = () => json({ error: { message: `Invalid key ${KEY}` } }, 401);
    const answer = await build().choose(request);
    const everything = JSON.stringify([answer, listJudgeCalls(store.db, 10)]);
    expect(everything).not.toContain(KEY);
    expect(answer.kind === 'fallback' && answer.detail).toContain('401');
  });

  it('is not in the stored state, question or config', async () => {
    await build().choose(request);
    const rows = store.db.$client.prepare('SELECT * FROM judge_calls').all();
    expect(JSON.stringify(rows)).not.toContain(KEY);
  });
});

describe('the account a decision reads its key from', () => {
  it('asks for the key of the account decisions run on, and for none when no account is picked', async () => {
    await build().choose(request);
    expect(keyAsked).toEqual([null]);
    const account = seedAccount(store, { kind: 'openrouter', label: 'OpenRouter' });
    store.write((ctx) => patchJudgeConfig(ctx, { accountId: account.id }));
    await build().choose(request);
    expect(keyAsked).toEqual([null, account.id]);
  });

  it('tests the account it is given, not the one decisions run on', async () => {
    const other = mintId('Account');
    expect((await build().test(other)).ok).toBe(true);
    expect(keyAsked).toEqual([other]);
  });
});

describe('judge.test', () => {
  it('reports the model, latency and cost of a tiny call, and logs nothing', async () => {
    handler = () => {
      clock.advance(180);
      return json(systemOneBody({ review: 0.1, skip: 0.9 }));
    };
    expect(await build().test(mintId('Account'))).toEqual({
      ok: true,
      model: 'typesafe/jev-1.13-20260917',
      latencyMs: 180,
      costUsd: 0.00003,
    });
    expect(logged()).toEqual([]);
  });

  it.each([
    ['the daemon is off', () => build({ off: true }), /TENDB_JUDGE=off/],
    [
      'there is no key',
      () => {
        key = null;
        return build();
      },
      /key/i,
    ],
  ])('says why when %s', async (_name, make, error) => {
    const result = await make().test(mintId('Account'));
    expect(result).toMatchObject({ ok: false });
    expect(!result.ok && result.error).toMatch(error);
    expect(seen).toEqual([]);
  });

  it('says what OpenRouter answered when the call fails', async () => {
    handler = () => json({ error: { message: 'No auth credentials found' } }, 401);
    const result = await build().test(mintId('Account'));
    expect(!result.ok && result.error).toMatch(/401/);
  });

  it('tests the model it is given instead of the review model', async () => {
    handler = () =>
      json({
        model: 'liquid/d1',
        answers: { decision: { type: 'choice', choice: 'review', confidence: 0.7 } },
        usage: {},
      });
    expect(await build().test(mintId('Account'), 'liquid/d1')).toMatchObject({
      ok: true,
      model: 'liquid/d1',
    });
    expect(seen.map((s) => [s.url, s.body['model']])).toEqual([[DECISIONS_URL, 'liquid/d1']]);
  });

  it('still tests with the decision switched off', async () => {
    store.write((ctx) =>
      patchJudgeConfig(ctx, { decisions: { shape_record: { enabled: false } } }),
    );
    expect((await build().test(mintId('Account'))).ok).toBe(true);
  });
});

describe('a session on the project account, with no Decisions account', () => {
  const SESSION_MODEL = 'claude-haiku-5-5';
  let prompts: string[];
  let scopes: SessionScope[];
  let reply: (prompt: string) => Promise<string>;
  const sessionJudge = (scope: SessionScope): SessionAsker => {
    scopes.push(scope);
    return {
      model: SESSION_MODEL,
      ask: (prompt) => {
        prompts.push(prompt);
        return reply(prompt);
      },
    };
  };

  beforeEach(() => {
    prompts = [];
    scopes = [];
    reply = () => Promise.resolve('```json\n{"choice":"skip","confidence":0.9}\n```');
  });

  it('answers through the session, logs it like a direct call, and marks a low confidence below the floor', async () => {
    const projectId = mintId('Project');
    const judge = build({ sessionJudge });
    expect(await judge.ready('shape_record', { projectId })).toBe(true);
    const answer = await judge.choose({ ...request, projectId });
    expect(answer).toMatchObject({
      kind: 'answered',
      choice: 'skip',
      confidence: 0.9,
      model: SESSION_MODEL,
      costUsd: null,
    });
    expect(seen).toEqual([]);
    expect(scopes[0]).toMatchObject({ projectId });
    expect(prompts[0]).toContain('Question: Does this change need a review?');
    expect(logged()[0]).toMatchObject({
      decision: 'shape_record',
      model: SESSION_MODEL,
      outcome: 'acted',
      answer: 'skip',
      confidence: 0.9,
      costUsd: null,
      attempts: 1,
    });

    reply = () => Promise.resolve('{"choice":"review","confidence":0.2}');
    expect(await judge.choose(request)).toMatchObject({ kind: 'answered', confidence: 0.2 });
    expect(logged()[0]).toMatchObject({ outcome: 'below_floor', model: SESSION_MODEL });
  });

  it('falls back with the Decisions account note when the session fails or never answers', async () => {
    reply = () => Promise.reject(new Error('Claude Code exited.'));
    const failed = await build({ sessionJudge }).choose(request);
    expect(failed).toMatchObject({ kind: 'fallback', reason: 'error' });
    expect(failed.kind === 'fallback' ? failed.detail : '').toBe(
      `Claude Code exited. ${DECISIONS_ACCOUNT_WOULD_SETTLE}`,
    );
    expect(logged()[0]).toMatchObject({ outcome: 'fallback_error', model: SESSION_MODEL });

    reply = () => new Promise<string>(() => undefined);
    const pending = build({ sessionJudge }).choose(request);
    clock.advance(SESSION_JUDGE_TIMEOUT_MS);
    expect(await pending).toMatchObject({ kind: 'fallback', reason: 'timeout' });
    expect(logged()[0]).toMatchObject({ outcome: 'fallback_timeout', model: SESSION_MODEL });
    expect(clock.pendingTimers()).toBe(0);
    expect(seen).toEqual([]);
  });

  it("says the project's plan login can't be asked, not that no key is set", async () => {
    const project = seedProject(store);
    const answer = await build({ sessionJudge: () => null }).choose({
      ...request,
      projectId: project.id,
    });
    expect(answer).toMatchObject({ kind: 'fallback', reason: 'no_key' });
    expect(answer.kind === 'fallback' ? answer.detail : '').toMatch(/plan login can't take/);
    expect(logged()[0]).toMatchObject({ outcome: 'fallback_no_key' });
    expect(keyReads).toBe(0);
    // Without a project there is no plan to blame: the plain no-key fallback stands.
    key = null;
    const plain = await build({ sessionJudge: () => null }).choose(request);
    expect(plain.kind === 'fallback' ? plain.detail : '').not.toMatch(/plan login/);
  });

  it('is never asked with a Decisions account set, or for a limits decision', async () => {
    const account = seedAccount(store, { kind: 'openrouter', label: 'OpenRouter' });
    store.write((ctx) => patchJudgeConfig(ctx, { accountId: account.id }));
    expect(await build({ sessionJudge }).choose(request)).toMatchObject({
      kind: 'answered',
      model: 'typesafe/jev-1.13-20260917',
    });
    store.write((ctx) => patchJudgeConfig(ctx, { accountId: null }));
    key = null;
    const limits = await build({ sessionJudge }).assess({
      decision: 'crosses_limit',
      state: { command: 'rm -rf build' },
      questions: {
        crosses: { instructions: 'Does it cross a limit?', criteria: { true: 'yes', false: 'no' } },
      },
      read: () => ({ answer: 'no', confidence: 1, outcome: 'acted' }),
    });
    expect(limits).toMatchObject({ kind: 'fallback', reason: 'no_key' });
    expect(await build({ sessionJudge }).ready('crosses_limit')).toBe(false);
    expect(prompts).toEqual([]);
    expect(seen).toHaveLength(1);
  });

  it('asks on a plan login picked as the Decisions account, and leaves the limits to their rules', async () => {
    const plan = seedAccount(store, { kind: 'claude_subscription', label: 'Claude plan' });
    store.write((ctx) => patchJudgeConfig(ctx, { accountId: plan.id }));
    key = null;
    const health: unknown[] = [];
    const judge = build({ sessionJudge, onCallHealth: (h) => health.push(h) });

    expect(await judge.ready('task_rigor')).toBe(true);
    expect(await judge.choose({ ...request, decision: 'task_rigor' })).toMatchObject({
      kind: 'answered',
      choice: 'skip',
      model: SESSION_MODEL,
    });
    expect(scopes.at(-1)).toMatchObject({
      account: { id: plan.id, model: 'typesafe/jev-1.13' },
    });
    expect((await judge.test(plan.id, 'claude-haiku-5-5')).ok).toBe(true);

    const promptsBefore = prompts.length;
    expect(await judge.ready('crosses_limit')).toBe(false);
    const limits = await judge.assess({
      decision: 'crosses_limit',
      state: { command: 'rm -rf build' },
      questions: {
        crosses: { instructions: 'Does it cross a limit?', criteria: { true: 'yes', false: 'no' } },
      },
      read: () => ({ answer: 'no', confidence: 1, outcome: 'acted' }),
    });
    expect(limits).toMatchObject({ kind: 'fallback', reason: 'no_key' });
    expect(prompts).toHaveLength(promptsBefore);
    expect(health).toEqual([]);
    expect(seen).toEqual([]);
    expect(keyReads).toBe(0);
  });
});
