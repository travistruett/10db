import { describe, expect, it } from 'vitest';
import { codexMcpResult } from './codex-tool-calls';
import type { SessionEvent } from './types';
import {
  createTurnState,
  hasKnownShape,
  limitTypeOf,
  mapCodexNotification,
  rateLimitEvents,
  reachedLimit,
} from './codex-mapping';

const AT = Date.parse('2026-11-12T10:00:00.000Z');

const itemCompleted = (item: Record<string, unknown>, completedAtMs = AT + 500) => ({
  method: 'item/completed',
  params: { threadId: 'thr-1', turnId: 'turn-1', item, completedAtMs },
});
const itemStarted = (item: Record<string, unknown>, startedAtMs = AT) => ({
  method: 'item/started',
  params: { threadId: 'thr-1', turnId: 'turn-1', item, startedAtMs },
});
const delta = (method: string, itemId: string, text: string, summaryIndex?: number) => ({
  method,
  params: {
    threadId: 'thr-1',
    turnId: 'turn-1',
    itemId,
    delta: text,
    ...(summaryIndex === undefined ? {} : { summaryIndex }),
  },
});
const lsCommand = (over: Record<string, unknown> = {}) => ({
  type: 'commandExecution',
  id: 'cmd_1',
  command: 'ls',
  cwd: '/repo',
  status: 'inProgress',
  commandActions: [{ type: 'unknown', command: 'ls' }],
  aggregatedOutput: null,
  exitCode: null,
  durationMs: null,
  ...over,
});
/** The tool calls among a list of events, by id and status. */
const callsIn = (events: readonly SessionEvent[]) =>
  events.flatMap((e) => (e.type === 'tool_call' ? [e.call] : []));

interface Counts {
  input: number;
  cached: number;
  cacheWrite?: number;
  output: number;
}

const tokenUsage = (usage: { last: number; window: number | null; total?: Counts }) => ({
  method: 'thread/tokenUsage/updated',
  params: {
    threadId: 'thr-1',
    turnId: 'turn-1',
    tokenUsage: {
      total: {
        totalTokens: usage.last * 10,
        inputTokens: usage.total?.input ?? 0,
        cachedInputTokens: usage.total?.cached ?? 0,
        ...(usage.total?.cacheWrite === undefined
          ? {}
          : { cacheWriteInputTokens: usage.total.cacheWrite }),
        outputTokens: usage.total?.output ?? 0,
      },
      last: { totalTokens: usage.last },
      modelContextWindow: usage.window,
    },
  },
});

/** A session's usage before it has spent anything. */
const NO_USAGE = {
  calls: 0,
  uncachedInputTokens: 0,
  cacheWriteTokens: 0,
  cachedTokens: 0,
  outputTokens: 0,
};

/** A turn's figures when the session has spent nothing. */
const NO_TURN_TOKENS = {
  inputTokens: 0,
  cachedTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 0,
  costUsd: 0,
};

const U1 = 'c0ffee00-0000-4000-8000-000000000001';
const U2 = 'c0ffee00-0000-4000-8000-000000000002';
const userMessage = (clientId: string) => ({
  type: 'userMessage',
  id: `item-${clientId}`,
  clientId,
  content: [{ type: 'text', text: 'Make it blue', text_elements: [] }],
});

const turnStarted = {
  method: 'turn/started',
  params: { threadId: 'thr-1', turn: { id: 'turn-1', status: 'inProgress' } },
};
/** The events other than usage, which each turn's start reports. */
const withoutUsage = (events: readonly SessionEvent[]) => events.filter((e) => e.type !== 'usage');

const turnCompleted = (turn: Record<string, unknown>) => ({
  method: 'turn/completed',
  params: { threadId: 'thr-1', turn: { id: 'turn-1', ...turn } },
});

describe('mapCodexNotification', () => {
  it.each([
    [
      'a message',
      itemCompleted({ type: 'agentMessage', text: 'hi' }),
      [{ type: 'activity', kind: 'text', summary: 'hi' }],
    ],
    [
      'a user message recorded under a client uuid, which no model item has followed yet',
      itemCompleted(userMessage(U1)),
      [],
    ],
    [
      'a user message with no client uuid',
      itemCompleted({ type: 'userMessage', id: 'u1', clientId: null, content: [] }),
      [],
    ],
    [
      'a user message from a Codex that names no client uuid',
      itemCompleted({ type: 'userMessage', id: 'u1', content: [] }),
      [],
    ],
    ['reasoning', itemCompleted({ type: 'reasoning' }), []],
    [
      'token use',
      tokenUsage({ last: 136_000, window: 272_000 }),
      [
        { type: 'usage', ...NO_USAGE },
        { type: 'context', percentage: 50, totalTokens: 136_000, maxTokens: 272_000 },
      ],
    ],
    [
      'token use with no window',
      tokenUsage({ last: 10, window: null }),
      [{ type: 'usage', ...NO_USAGE }],
    ],
    [
      'an error Codex retries',
      {
        method: 'error',
        params: {
          error: { message: 'stream disconnected' },
          willRetry: true,
          threadId: 't',
          turnId: 'u',
        },
      },
      [
        {
          type: 'status',
          status: { kind: 'retrying', attempt: null, retryInMs: null, reason: null },
        },
      ],
    ],
    [
      'an error Codex does not retry',
      {
        method: 'error',
        params: { error: { message: 'bad' }, willRetry: false, threadId: 't', turnId: 'u' },
      },
      [],
    ],
    [
      'a compaction starting',
      itemStarted({ type: 'contextCompaction', id: 'c1' }),
      [{ type: 'status', status: { kind: 'compacting' } }],
    ],
    [
      'compaction',
      itemCompleted({ type: 'contextCompaction', id: 'c1' }),
      [{ type: 'compacted', trigger: 'auto' }],
    ],
    [
      'a window',
      {
        method: 'account/rateLimits/updated',
        params: { rateLimits: { primary: { usedPercent: 50, windowDurationMins: 300 } } },
      },
      [
        {
          type: 'rate_limit',
          status: 'allowed',
          utilization: 0.5,
          resetsAt: null,
          limitType: 'five_hour',
        },
      ],
    ],
    ['the deprecated compaction notice', { method: 'thread/compacted', params: {} }, []],
    ['a method 10db does not read', { method: 'turn/diff/updated', params: {} }, []],
    ['a known method with a bad shape', { method: 'turn/completed', params: {} }, []],
    [
      'a token update with a bad shape',
      { method: 'thread/tokenUsage/updated', params: { x: 1 } },
      [],
    ],
    ['an item with a bad shape', { method: 'item/completed', params: 7 }, []],
  ])('maps %s', (_name, notification, expected) => {
    expect(mapCodexNotification(notification, createTurnState())).toEqual(expected);
  });

  it.each([
    ['turn/completed with no turn', { method: 'turn/completed', params: {} }, false],
    [
      'a token update of the wrong shape',
      { method: 'thread/tokenUsage/updated', params: 3 },
      false,
    ],
    [
      'a rate limit update of the wrong shape',
      { method: 'account/rateLimits/updated', params: {} },
      false,
    ],
    ['a well-formed turn/completed', turnCompleted({ status: 'completed' }), true],
    ['an unread method', { method: 'turn/diff/updated', params: 3 }, true],
  ])('says whether %s has the shape 10db reads', (_name, notification, expected) => {
    expect(hasKnownShape(notification)).toBe(expected);
  });

  it.each<[string, Record<string, unknown>, Record<string, unknown>[]]>([
    [
      'a command',
      lsCommand({ status: 'completed', exitCode: 0, aggregatedOutput: 'a.ts\n' }),
      [{ id: 'cmd_1', kind: 'command', status: 'done', outputTail: 'a.ts\n' }],
    ],
    [
      'a patch, one edit per file',
      {
        type: 'fileChange',
        id: 'fc_1',
        status: 'completed',
        changes: [
          { path: '/c/a.ts', kind: { type: 'add' }, diff: 'a\n' },
          { path: '/c/b.ts', kind: { type: 'delete' }, diff: 'b\n' },
        ],
      },
      [
        { id: 'fc_1:0', kind: 'edit', path: '/c/a.ts', change: 'add' },
        { id: 'fc_1:1', kind: 'edit', path: '/c/b.ts', change: 'delete' },
      ],
    ],
    [
      'an MCP call',
      {
        type: 'mcpToolCall',
        id: 'mcp_1',
        server: '10db',
        tool: 'commit',
        status: 'completed',
        arguments: {},
        result: { content: [] },
        error: null,
      },
      [{ id: 'mcp_1', kind: 'mcp', harnessTool: '10db.commit', status: 'done' }],
    ],
  ])('maps a completed %s to its final tool calls and no activity', (_name, item, calls) => {
    const events = mapCodexNotification(itemCompleted(item), createTurnState());
    expect(events.filter((e) => e.type === 'activity')).toEqual([]);
    expect(callsIn(events)).toMatchObject(calls);
  });

  it("hands on an MCP call's whole result, which the view keeps only the tail of, and none for a call that failed", () => {
    const long = JSON.stringify({ uploadRequest: { url: `https://x/${'a'.repeat(6000)}` } });
    const item = {
      type: 'mcpToolCall',
      id: 'exec-1',
      server: 'linear',
      tool: 'prepare_file_upload',
      status: 'completed',
      arguments: { filename: 'a.png', contentType: 'image/png', size: 3 },
      result: { content: [{ type: 'text', text: long }] },
      error: null,
    };
    expect(codexMcpResult(item)).toEqual({
      toolName: 'mcp__linear__prepare_file_upload',
      input: item.arguments,
      response: item.result,
    });
    expect(codexMcpResult({ ...item, status: 'inProgress', result: null })).toBeNull();
    expect(codexMcpResult({ ...item, status: 'failed', result: null })?.response).toBeNull();
    // A server's own error is a completed call whose result says so.
    expect(
      codexMcpResult({ ...item, result: { content: [], isError: true } })?.response,
    ).toBeNull();
    const refused = { content: [{ type: 'text', text: 'No opinion is running.' }], isError: true };
    expect(
      callsIn(mapCodexNotification(itemCompleted({ ...item, result: refused }), createTurnState())),
    ).toMatchObject([{ status: 'failed', error: 'No opinion is running.', resultTail: null }]);
    expect(codexMcpResult({ type: 'agentMessage', id: 'm', text: 'hi' })).toBeNull();
  });

  it("follows a command's whole life: running, each piece of output, then done", () => {
    const state = createTurnState();
    const events = [
      turnStarted,
      itemStarted(lsCommand()),
      delta('item/commandExecution/outputDelta', 'cmd_1', 'a.ts\n'),
      delta('item/commandExecution/outputDelta', 'cmd_1', 'b.ts\n'),
      itemCompleted(lsCommand({ status: 'completed', exitCode: 0 })),
    ].flatMap((n) => mapCodexNotification(n, state));
    expect(callsIn(events).map((c) => c.status)).toEqual(['running', 'running', 'running', 'done']);
    expect(
      events.flatMap((e) =>
        e.type === 'tool_call' && e.appended !== undefined ? [e.appended] : [],
      ),
    ).toEqual(['a.ts\n', 'b.ts\n']);
    // Codex gave no aggregated output, so the call keeps what it streamed.
    expect(callsIn(events).at(-1)).toMatchObject({
      outputTail: 'a.ts\nb.ts\n',
      startedAt: '2026-11-12T10:00:00.000Z',
      durationMs: 500,
    });
  });

  it('keeps a command output longer than the tail whole, and a truncated change as its diff', () => {
    const long = 'z'.repeat(10_000);
    const [command] = mapCodexNotification(
      itemCompleted(lsCommand({ status: 'completed', exitCode: 0, aggregatedOutput: long })),
      createTurnState(),
    );
    expect(command).toMatchObject({ type: 'tool_call', full: { output: long } });
    const [short] = mapCodexNotification(
      itemCompleted(lsCommand({ status: 'completed', exitCode: 0, aggregatedOutput: 'a.ts' })),
      createTurnState(),
    );
    expect(short).not.toHaveProperty('full');
    const diff = 'not a diff the parser reads';
    const [change] = mapCodexNotification(
      itemCompleted({
        type: 'fileChange',
        id: 'fc_1',
        status: 'completed',
        changes: [{ path: 'a.ts', kind: { type: 'update', move_path: null }, diff }],
      }),
      createTurnState(),
    );
    expect(change).toMatchObject({ call: { truncated: true }, full: { patch: diff } });
  });

  it('offsets message deltas by JS length, then gives the message whole', () => {
    const state = createTurnState();
    const events = [
      turnStarted,
      delta('item/agentMessage/delta', 'msg_1', 'é'),
      delta('item/agentMessage/delta', 'msg_1', '😀x'),
      itemCompleted({ type: 'agentMessage', id: 'msg_1', text: 'é😀x' }),
    ].flatMap((n) => mapCodexNotification(n, state));
    expect(events.filter((e) => e.type === 'text_delta' || e.type === 'message')).toEqual([
      { type: 'text_delta', itemId: 'msg_1', offset: 0, text: 'é' },
      { type: 'text_delta', itemId: 'msg_1', offset: 1, text: '😀x' },
      { type: 'message', itemId: 'msg_1', text: 'é😀x' },
    ]);
  });

  it('starts a later reasoning summary part on a new paragraph', () => {
    const state = createTurnState();
    const events = [
      turnStarted,
      delta('item/reasoning/summaryTextDelta', 'r_1', 'First', 0),
      delta('item/reasoning/summaryTextDelta', 'r_1', 'Second', 1),
      delta('item/reasoning/summaryTextDelta', 'r_1', ' part', 1),
    ].flatMap((n) => mapCodexNotification(n, state));
    expect(withoutUsage(events)).toEqual([
      { type: 'reasoning_delta', itemId: 'r_1', offset: 0, text: 'First' },
      { type: 'reasoning_delta', itemId: 'r_1', offset: 5, text: '\n\nSecond' },
      { type: 'reasoning_delta', itemId: 'r_1', offset: 13, text: ' part' },
    ]);
  });

  it("gives the turn's plan as steps", () => {
    expect(
      mapCodexNotification(
        {
          method: 'turn/plan/updated',
          params: {
            threadId: 'thr-1',
            turnId: 'turn-1',
            explanation: null,
            plan: [{ step: 'Read', status: 'inProgress' }],
          },
        },
        createTurnState(),
      ),
    ).toEqual([{ type: 'plan_update', steps: [{ text: 'Read', status: 'in_progress' }] }]);
  });

  it('gives a declined item the denial the hook told for its id, once', () => {
    const state = createTurnState();
    mapCodexNotification(turnStarted, state);
    state.denials.set('cmd_1', {
      by: 'judge',
      reason: 'Skipped: this would read a secret.',
      limit: 'writes_live',
      soft: false,
    });
    expect(
      callsIn(mapCodexNotification(itemCompleted(lsCommand({ status: 'declined' })), state)),
    ).toMatchObject([
      {
        id: 'cmd_1',
        status: 'denied',
        deniedBy: 'judge',
        limit: 'writes_live',
        soft: false,
        refusal: 'Skipped: this would read a secret.',
      },
    ]);
    // A repeat of the item is not given the same refusal again.
    expect(
      callsIn(mapCodexNotification(itemCompleted(lsCommand({ status: 'declined' })), state)),
    ).toMatchObject([{ status: 'denied', deniedBy: null }]);
  });

  it('gives each file of a declined patch the denial of its item', () => {
    const state = createTurnState();
    mapCodexNotification(turnStarted, state);
    state.denials.set('patch_1', { by: '10db', reason: 'no', limit: null, soft: null });
    const calls = callsIn(
      mapCodexNotification(
        itemCompleted({
          type: 'fileChange',
          id: 'patch_1',
          status: 'declined',
          changes: [
            { path: 'a.ts', kind: { type: 'add' }, diff: 'x' },
            { path: 'b.ts', kind: { type: 'add' }, diff: 'y' },
          ],
        }),
        state,
      ),
    );
    expect(calls).toMatchObject([{ deniedBy: '10db' }, { deniedBy: '10db' }]);
  });

  it('leaves a completed call alone, whatever the hook told', () => {
    const state = createTurnState();
    mapCodexNotification(turnStarted, state);
    state.denials.set('cmd_1', { by: '10db', reason: 'no', limit: null, soft: null });
    expect(
      callsIn(
        mapCodexNotification(itemCompleted(lsCommand({ status: 'completed', exitCode: 0 })), state),
      ),
    ).toMatchObject([{ status: 'done', deniedBy: null }]);
  });

  it('gives nothing for output of an item it never saw', () => {
    const state = createTurnState();
    mapCodexNotification(turnStarted, state);
    expect(
      mapCodexNotification(delta('item/commandExecution/outputDelta', 'cmd_9', 'x'), state),
    ).toEqual([]);
  });

  it('ends a turn with the totals above the baseline and the last message', () => {
    const state = createTurnState();
    mapCodexNotification(
      tokenUsage({
        last: 1,
        window: 1,
        total: { input: 100, cached: 10, cacheWrite: 5, output: 20 },
      }),
      state,
    );
    mapCodexNotification(turnStarted, state);
    mapCodexNotification(itemCompleted({ type: 'agentMessage', text: 'working' }), state);
    mapCodexNotification(itemCompleted({ type: 'agentMessage', text: 'done' }), state);
    // Cache writes are part of the input, as cached reads are: they come out of uncached input.
    expect(
      mapCodexNotification(
        tokenUsage({
          last: 1,
          window: 1,
          total: { input: 700, cached: 70, cacheWrite: 25, output: 140 },
        }),
        state,
      )[0],
    ).toEqual({
      type: 'usage',
      calls: 1,
      uncachedInputTokens: 520,
      cacheWriteTokens: 20,
      cachedTokens: 60,
      outputTokens: 120,
    });
    expect(mapCodexNotification(turnCompleted({ status: 'completed' }), state)).toEqual([
      {
        type: 'turn_complete',
        inputTokens: 540,
        cachedTokens: 60,
        cacheWriteTokens: 20,
        calls: 1,
        outputTokens: 120,
        costUsd: 0,
        text: 'done',
      },
    ]);
  });

  it('takes the thread total, not the sum of last, which repeats and estimates', () => {
    const state = createTurnState();
    mapCodexNotification(turnStarted, state);
    // Real trace of last/total: 5000/5000, 5410/5000, 300/5300.
    for (const [last, input] of [
      [5_000, 5_000],
      [5_410, 5_000],
      [300, 5_300],
      [300, 5_300],
    ] as const)
      mapCodexNotification(
        tokenUsage({ last, window: 272_000, total: { input, cached: 0, output: 0 } }),
        state,
      );
    expect(mapCodexNotification(turnCompleted({ status: 'completed' }), state)).toMatchObject([
      { inputTokens: 5_300 },
    ]);
  });

  it('counts nothing for the replay of a resumed thread, which arrives outside a turn', () => {
    const state = createTurnState();
    const total = { input: 9_000, cached: 4_000, output: 500 };
    mapCodexNotification(tokenUsage({ last: 1, window: 1, total }), state);
    mapCodexNotification(turnStarted, state);
    expect(mapCodexNotification(turnCompleted({ status: 'completed' }), state)).toEqual([
      { type: 'turn_complete', ...NO_TURN_TOKENS, calls: 1 },
    ]);
  });

  it('keeps the totals across turns and starts each turn with no message', () => {
    const state = createTurnState();
    const totals = [
      { input: 100, cached: 0, output: 10 },
      { input: 200, cached: 0, output: 20 },
    ];
    totals.forEach((total, index) => {
      mapCodexNotification(turnStarted, state);
      if (index === 0)
        mapCodexNotification(itemCompleted({ type: 'agentMessage', text: 'one' }), state);
      mapCodexNotification(tokenUsage({ last: 1_000, window: 272_000, total }), state);
      const [event] = mapCodexNotification(turnCompleted({ status: 'completed' }), state);
      if (index === 1) {
        expect(event).toMatchObject({ inputTokens: 200, outputTokens: 20 });
        expect(event).not.toHaveProperty('text');
      }
    });
  });

  it('caps the text of a turn as the Claude adapter does', () => {
    const state = createTurnState();
    mapCodexNotification(turnStarted, state);
    mapCodexNotification(
      itemCompleted({ type: 'agentMessage', text: ` ${'x'.repeat(20_000)} ` }),
      state,
    );
    const [event] = mapCodexNotification(turnCompleted({ status: 'completed' }), state);
    expect(event?.type === 'turn_complete' ? event.text?.length : 0).toBeGreaterThan(0);
    expect(event?.type === 'turn_complete' ? event.text?.length : 0).toBeLessThan(20_000);
    expect(event?.type === 'turn_complete' ? event.text?.startsWith('x') : false).toBe(true);
  });

  it.each([
    ['failed', 'error'],
    ['interrupted', 'error'],
  ])('ends a %s turn with result %s', (status, result) => {
    const state = createTurnState();
    mapCodexNotification(turnStarted, state);
    expect(
      mapCodexNotification(turnCompleted({ status, error: { message: 'boom' } }), state),
    ).toMatchObject([{ type: 'turn_complete', result }]);
  });

  // Workbench spec §6.3: a message is consumed, not only received. Codex records a user message as a
  // turn begins to take it, before the model answers, so it counts as taken once a model item follows
  // it in the turn, as Claude Code's first assistant message stamps it, or once the turn completes.
  it.each<[string, readonly { method: string; params: unknown }[], readonly unknown[]]>([
    [
      'a model item after the message: taken, before the item',
      [turnStarted, itemCompleted(userMessage(U1)), itemCompleted({ type: 'reasoning', id: 'r' })],
      [{ type: 'consumed', uuids: [U1] }],
    ],
    [
      'two messages, then a command: both taken at once, then the command',
      [
        turnStarted,
        itemCompleted(userMessage(U1)),
        itemCompleted(userMessage(U2)),
        itemCompleted({ type: 'commandExecution', command: 'ls' }),
      ],
      // A command with no id is no call 10db can follow, so only its consumption shows.
      [{ type: 'consumed', uuids: [U1, U2] }],
    ],
    [
      'a compaction after the message: not a model answer',
      [turnStarted, itemCompleted(userMessage(U1)), itemCompleted({ type: 'contextCompaction' })],
      [{ type: 'compacted', trigger: 'auto' }],
    ],
    [
      'the turn fails before the model answered, on a usage limit: not taken',
      [
        turnStarted,
        itemCompleted(userMessage(U1)),
        turnCompleted({ status: 'failed', error: { message: 'limit' } }),
      ],
      [expect.objectContaining({ type: 'turn_complete', result: 'error' })],
    ],
    [
      'the turn is interrupted before the model answered: not taken',
      [turnStarted, itemCompleted(userMessage(U1)), turnCompleted({ status: 'interrupted' })],
      [expect.objectContaining({ type: 'turn_complete', result: 'error' })],
    ],
    [
      'the turn completes: taken, before its completion',
      [turnStarted, itemCompleted(userMessage(U1)), turnCompleted({ status: 'completed' })],
      [{ type: 'consumed', uuids: [U1] }, expect.objectContaining({ type: 'turn_complete' })],
    ],
    [
      'a message the last turn recorded and dropped is not taken by the next',
      [
        turnStarted,
        itemCompleted(userMessage(U1)),
        turnCompleted({ status: 'interrupted' }),
        turnStarted,
        itemCompleted(userMessage(U2)),
        itemCompleted({ type: 'agentMessage', text: 'done' }),
      ],
      [
        expect.objectContaining({ type: 'turn_complete' }),
        { type: 'consumed', uuids: [U2] },
        expect.objectContaining({ type: 'activity', kind: 'text' }),
      ],
    ],
  ])('takes a message on evidence: %s', (_name, notifications, expected) => {
    const state = createTurnState();
    expect(withoutUsage(notifications.flatMap((n) => mapCodexNotification(n, state)))).toEqual(
      expected,
    );
  });

  it('reports the turn count as each turn starts, before any token report in it', () => {
    const state = createTurnState();
    expect(mapCodexNotification(turnStarted, state)).toEqual([
      { type: 'usage', ...NO_USAGE, calls: 1 },
    ]);
    mapCodexNotification(turnCompleted({ status: 'completed' }), state);
    mapCodexNotification(turnStarted, state);
    mapCodexNotification(turnCompleted({ status: 'completed' }), state);
    expect(mapCodexNotification(turnStarted, state)).toEqual([
      { type: 'usage', ...NO_USAGE, calls: 3 },
    ]);
  });

  it('tracks the active turn from turn/started to turn/completed', () => {
    const state = createTurnState();
    expect(state.turnId).toBeNull();
    mapCodexNotification(turnStarted, state);
    expect(state.turnId).toBe('turn-1');
    mapCodexNotification(turnCompleted({ status: 'completed' }), state);
    expect(state.turnId).toBeNull();
  });

  it('remembers the reset of the window it saw', () => {
    const state = createTurnState();
    mapCodexNotification(
      {
        method: 'account/rateLimits/updated',
        params: {
          rateLimits: {
            primary: { usedPercent: 10, windowDurationMins: 10_080, resetsAt: 1_800_000_000 },
          },
        },
      },
      state,
    );
    expect(reachedLimit(state.limitWindows.values(), new Date(0))).toMatchObject({
      limitType: 'seven_day',
      resetsAt: new Date(1_800_000_000_000),
    });
  });
});

// Value: protects=the commands a Codex session reports as still running after its turn, which hold a lane's step and a
// Full access chat's folder; fails_when=a command that outlives its turn is left out, or one that ended stays listed;
// why_new=recovery and the folder hold read this list (core), and Codex reported none before; no_claim=that a real
// app-server completes the item when the process exits.
describe('background commands', () => {
  const server = (over: Record<string, unknown> = {}) =>
    lsCommand({ id: 'srv', command: 'npm run dev', processId: '4242', ...over });
  const reports = (events: readonly SessionEvent[]) =>
    events.flatMap((e) => (e.type === 'background_tasks' ? [e.tasks] : []));

  it('lists a command still running when its turn ends, and drops it when it completes', () => {
    const state = createTurnState();
    const events = [
      turnStarted,
      itemStarted(server()),
      // Running inside the turn, it is an ordinary tool call, not yet a background one.
      turnCompleted({ status: 'completed' }),
    ].flatMap((n) => mapCodexNotification(n, state));
    expect(reports(events)).toEqual([[{ id: 'srv', description: 'npm run dev', kind: 'shell' }]]);
    // It exits between turns, which Codex reports as the item completing.
    const exited = mapCodexNotification(
      itemCompleted(server({ status: 'completed', exitCode: 0 })),
      state,
    );
    expect(reports(exited)).toEqual([[]]);
  });

  it('reports nothing for a command that finishes in its turn, or one with no process', () => {
    const state = createTurnState();
    const events = [
      turnStarted,
      itemStarted(server({ id: 'quick' })),
      itemCompleted(server({ id: 'quick', status: 'completed', exitCode: 0 })),
      itemStarted(lsCommand({ id: 'plain', processId: null })),
      itemStarted(server({ id: 'user', source: 'userShell' })),
      turnCompleted({ status: 'completed' }),
    ].flatMap((n) => mapCodexNotification(n, state));
    expect(reports(events)).toEqual([]);
  });

  it('keeps the rest listed when one of several background commands exits', () => {
    const state = createTurnState();
    const events = [
      turnStarted,
      itemStarted(server()),
      turnCompleted({ status: 'completed' }),
      turnStarted,
      itemStarted(server({ id: 'tail', command: 'tail -f log' })),
      turnCompleted({ status: 'interrupted' }),
      itemCompleted(server({ status: 'failed', exitCode: 130 })),
    ].flatMap((n) => mapCodexNotification(n, state));
    expect(reports(events)).toEqual([
      [{ id: 'srv', description: 'npm run dev', kind: 'shell' }],
      [
        { id: 'srv', description: 'npm run dev', kind: 'shell' },
        { id: 'tail', description: 'tail -f log', kind: 'shell' },
      ],
      [{ id: 'tail', description: 'tail -f log', kind: 'shell' }],
    ]);
  });
});

describe('a usage limit', () => {
  it('takes its reset from the window reached, not the weekly one listed after it', () => {
    const state = createTurnState();
    mapCodexNotification(
      {
        method: 'account/rateLimits/updated',
        params: {
          rateLimits: {
            primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 1_800_000_000 },
            secondary: { usedPercent: 40, windowDurationMins: 10_080, resetsAt: 1_800_400_000 },
          },
        },
      },
      state,
    );
    // A later update is sparse: the window it leaves out keeps its numbers.
    const secondary = { usedPercent: 41, windowDurationMins: 10_080, resetsAt: 1_800_400_000 };
    mapCodexNotification(
      { method: 'account/rateLimits/updated', params: { rateLimits: { secondary } } },
      state,
    );
    const at = (seconds: number): string | null | undefined =>
      reachedLimit(state.limitWindows.values(), new Date(seconds * 1_000))?.limitType;
    expect(at(1_799_999_999)).toBe('five_hour');
    // Once it has reset it can't be what stopped the session.
    expect(at(1_800_000_001)).toBe('seven_day');
  });
});

describe('rateLimitEvents', () => {
  it('turns the real plan window into one seven_day event', () => {
    expect(
      rateLimitEvents({
        primary: { usedPercent: 96.5, windowDurationMins: 10_080, resetsAt: 1_800_000_000 },
        secondary: null,
      }),
    ).toEqual([
      {
        type: 'rate_limit',
        status: 'allowed',
        utilization: 0.965,
        resetsAt: new Date(1_800_000_000_000),
        limitType: 'seven_day',
      },
    ]);
  });

  it('gives one event per window, primary first', () => {
    const events = rateLimitEvents({
      primary: { usedPercent: 10, windowDurationMins: 300 },
      secondary: { usedPercent: 20, windowDurationMins: 10_080 },
    });
    expect(events.map((e) => e.limitType)).toEqual(['five_hour', 'seven_day']);
  });

  it('gives none for a snapshot with no window', () => {
    expect(rateLimitEvents({})).toEqual([]);
  });
});

describe('limitTypeOf', () => {
  it.each([
    [300, 'five_hour'],
    [10_080, 'seven_day'],
    [null, null],
    [60, '60_minutes'],
  ])('%s is %s', (minutes, expected) => {
    expect(limitTypeOf(minutes)).toBe(expected);
  });
});
