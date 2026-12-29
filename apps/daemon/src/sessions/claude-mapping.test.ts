import type { SDKAPIRetryMessage, SDKStatusMessage } from '@anthropic-ai/claude-agent-sdk';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FAKE_SRT, SANDBOXED } from '../../test/fixtures';
import { sandboxedMcpServer } from '../../test/sandboxed-mcp';
import {
  interruptReceipt,
  mapSdkMessage,
  planUsageOf,
  resetsAtToDate,
  SUMMARY_CHARS,
  toHookOutput,
  toPermissionResult,
  toSdkMcpServer,
  userMessage,
} from './claude-mapping';
import { createClaudeStreamState } from './claude-stream';
import {
  assistantMessage,
  backgroundTasksChanged,
  blockStart,
  blockStop,
  commandsChanged,
  compactBoundary,
  initMessage,
  inputJsonDelta,
  messageStart,
  PROVIDER_SESSION,
  rateLimitEvent,
  resultMessage,
  streamEvent,
  taskMessage,
  textBlock,
  textDelta,
  toolResultMessage,
  toolUseBlock,
  toolUseStart,
} from './claude-test-support';
import { claudeToolCall, createClaudeToolCalls } from './claude-tool-calls';
import type { SessionMcpServer } from './types';

/** A session's mapping state; `streamed` names messages that came as partial frames first. */
function mapping(streamed: readonly string[] = []) {
  const stream = createClaudeStreamState();
  for (const id of streamed) stream.streamed.add(id);
  return {
    pid: 4242,
    stream,
    calls: createClaudeToolCalls({
      now: () => new Date('2026-11-12T10:00:00.000Z'),
      read: () => ({ kind: 'unread' }),
    }),
  };
}

// The rows below that only read activity run as if `msg_1` had streamed, so it brings no message.
const ctx = mapping(['msg_1']);
const TOOK_FIRST = '01a1b2c3-0000-7000-8000-000000000001';
const TOOK_SECOND = '01a1b2c3-0000-7000-8000-000000000002';

/** A frame's events but its usage, for the rows about what else it maps to. */
const notUsage = (events: ReturnType<typeof mapSdkMessage>) =>
  events.filter((e) => e.type !== 'usage');

describe('mapSdkMessage', () => {
  it('maps init to started with the provider session id and pid', () => {
    expect(mapSdkMessage(initMessage(), ctx)).toEqual([
      { type: 'started', providerSessionId: PROVIDER_SESSION, pid: 4242 },
    ]);
  });

  it('maps each text block to activity, skipping empty text, and each tool use to a running tool call', () => {
    const msg = assistantMessage([
      textBlock('  Reading the task.  '),
      textBlock('   '),
      toolUseBlock('Bash', { command: 'pnpm test' }),
    ]);
    expect(notUsage(mapSdkMessage(msg, mapping(['msg_1'])))).toMatchObject([
      { type: 'activity', kind: 'text', summary: 'Reading the task.' },
      {
        type: 'tool_call',
        call: { id: 'toolu_1', kind: 'command', command: 'pnpm test', status: 'running' },
      },
    ]);
  });

  it('routes a stream event to the stream', () => {
    const state = mapping();
    mapSdkMessage(streamEvent(messageStart('msg_5')), state);
    mapSdkMessage(streamEvent(blockStart(0)), state);
    expect(mapSdkMessage(streamEvent(textDelta(0, 'Hi')), state)).toEqual([
      { type: 'text_delta', itemId: 'msg_5:0', offset: 0, text: 'Hi' },
    ]);
  });

  describe('a tool use that is still streaming', () => {
    /** A mapping whose clock the row moves, since provisional updates are throttled by it. */
    function ticking() {
      let at = Date.parse('2026-11-12T10:00:00.000Z');
      const state = mapping(['msg_7']);
      const calls = createClaudeToolCalls({
        now: () => new Date(at),
        read: () => ({ kind: 'unread' }),
      });
      return {
        state: { ...state, calls },
        tick: (ms: number) => {
          at += ms;
        },
      };
    }
    const calls = (events: ReturnType<typeof mapSdkMessage>) =>
      events.flatMap((e) => (e.type === 'tool_call' ? [e.call] : []));

    it('shows a running call at its start, names its file once streamed, then the real call under the same id', () => {
      const { state, tick } = ticking();
      mapSdkMessage(streamEvent(messageStart('msg_7')), state);
      const started = calls(mapSdkMessage(streamEvent(toolUseStart(0, 'toolu_w', 'Write')), state));
      expect(started).toMatchObject([
        { id: 'toolu_w', kind: 'other', title: 'Write', status: 'running' },
      ]);
      tick(150);
      expect(
        calls(mapSdkMessage(streamEvent(inputJsonDelta(0, '{"file_path":"src/fo')), state)),
      ).toEqual([]);
      tick(150);
      const named = calls(
        mapSdkMessage(streamEvent(inputJsonDelta(0, 'o.ts","content":"const a')), state),
      );
      expect(named).toMatchObject([
        { id: 'toolu_w', kind: 'edit', path: 'src/foo.ts', status: 'running' },
      ]);
      // A burst of deltas inside one window sends nothing more.
      tick(10);
      expect(calls(mapSdkMessage(streamEvent(inputJsonDelta(0, ' = 1;"}')), state))).toEqual([]);
      mapSdkMessage(streamEvent(blockStop(0)), state);
      // A write waits for its before-text, so the provisional call stays until the hook reads it.
      mapSdkMessage(
        assistantMessage(
          [toolUseBlock('Write', { file_path: 'src/foo.ts', content: 'const a = 1;' }, 'toolu_w')],
          undefined,
          'msg_7',
        ),
        state,
      );
      const real = calls(
        state.calls.capture('toolu_w', 'Write', { file_path: 'src/foo.ts' }, '/repo'),
      );
      expect(real).toMatchObject([
        { id: 'toolu_w', kind: 'edit', startedAt: started[0]?.startedAt, status: 'running' },
      ]);
    });

    it('names a subagent by what it was asked from the block’s start, never as an unknown tool', () => {
      const { state, tick } = ticking();
      mapSdkMessage(streamEvent(messageStart('msg_7')), state);
      expect(
        calls(mapSdkMessage(streamEvent(toolUseStart(0, 'toolu_a', 'Agent')), state)),
      ).toMatchObject([{ id: 'toolu_a', kind: 'subagent', description: null, promptPreview: '' }]);
      tick(150);
      expect(
        calls(
          mapSdkMessage(
            streamEvent(inputJsonDelta(0, '{"description":"Resolve 17 conflicts","prompt":"Mer')),
            state,
          ),
        ),
      ).toMatchObject([
        { kind: 'subagent', title: 'Resolve 17 conflicts', description: 'Resolve 17 conflicts' },
      ]);
    });

    it('ends a call whose tool use never came when the turn ends, and shows a subagent’s too', () => {
      const { state } = ticking();
      mapSdkMessage(streamEvent(messageStart('msg_7')), state);
      expect(
        calls(
          mapSdkMessage(streamEvent(toolUseStart(0, 'toolu_sub', 'Bash'), 'toolu_parent'), state),
        ),
      ).toMatchObject([{ id: 'toolu_sub', parentId: 'toolu_parent', status: 'running' }]);
      const end = mapSdkMessage(resultMessage({ input: 1, output: 1, costUsd: 0 }), state);
      expect(calls(end)).toMatchObject([{ id: 'toolu_sub', status: 'failed' }]);
    });
  });

  it('an assistant text whose message streamed gives activity only', () => {
    const state = mapping();
    mapSdkMessage(streamEvent(messageStart('msg_9')), state);
    expect(
      notUsage(mapSdkMessage(assistantMessage([textBlock('Hello')], undefined, 'msg_9'), state)),
    ).toEqual([{ type: 'activity', kind: 'text', summary: 'Hello' }]);
  });

  it("an assistant text whose message didn't stream gives activity and the message", () => {
    const state = mapping();
    expect(
      notUsage(mapSdkMessage(assistantMessage([textBlock('Hello')], undefined, 'msg_9'), state)),
    ).toEqual([
      { type: 'activity', kind: 'text', summary: 'Hello' },
      { type: 'message', itemId: 'msg_9:a0', text: 'Hello' },
    ]);
    expect(
      mapSdkMessage(assistantMessage([textBlock('Again')], undefined, 'msg_9'), state),
    ).toContainEqual({ type: 'message', itemId: 'msg_9:a1', text: 'Again' });
  });

  it('keeps a background subagent’s running call past the turn, for the result that comes later', () => {
    const state = mapping(['msg_1']);
    const calls = (events: ReturnType<typeof mapSdkMessage>) =>
      events.flatMap((e) => (e.type === 'tool_call' ? [e.call] : []));
    // An agent call may name no type; it is a subagent all the same, so its calls have a row to sit under.
    const launched = mapSdkMessage(
      assistantMessage([toolUseBlock('Agent', { prompt: 'look', description: 'd' }, 'agent_1')]),
      state,
    );
    expect(calls(launched)).toMatchObject([{ kind: 'subagent', agent: 'general-purpose' }]);
    const inside = toolUseBlock('Bash', { command: 'pnpm test' }, 'bash_1');
    mapSdkMessage(assistantMessage([inside], undefined, 'msg_2', 'agent_1'), state);
    // A background agent's own call returns at once; its subagent works on.
    mapSdkMessage(toolResultMessage('agent_1', 'launched'), state);
    mapSdkMessage(resultMessage({ input: 1, output: 1, costUsd: 0 }), state);

    expect(calls(mapSdkMessage(toolResultMessage('bash_1', 'ok'), state))).toMatchObject([
      { id: 'bash_1', status: 'done' },
    ]);
  });

  it('keeps a subagent’s run on its call, past its launch’s result and the turn, until it ends', () => {
    const state = mapping(['msg_1']);
    const last = (events: ReturnType<typeof mapSdkMessage>) =>
      events.flatMap((e) => (e.type === 'tool_call' ? [e] : [])).at(-1);
    const launch = (id: string, task: string, background: boolean) => {
      mapSdkMessage(
        assistantMessage([toolUseBlock('Agent', { prompt: 'look', description: 'd' }, id)]),
        state,
      );
      return last(
        mapSdkMessage(
          taskMessage('task_started', {
            task_id: task,
            tool_use_id: id,
            is_backgrounded: background,
          }),
          state,
        ),
      );
    };
    expect(launch('agent_bg', 'task_bg', true)).toMatchObject({
      later: true,
      call: { run: { taskId: 'task_bg', status: 'running', background: true } },
    });
    // Its launch returns at once, which is no report; the run goes on.
    expect(last(mapSdkMessage(toolResultMessage('agent_bg', 'launched'), state))).toMatchObject({
      call: { status: 'done', run: { status: 'running', report: null } },
    });
    // A subagent the turn waits for reports with its call's result.
    launch('agent_fg', 'task_fg', false);
    expect(last(mapSdkMessage(toolResultMessage('agent_fg', 'Found it.'), state))).toMatchObject({
      call: { run: { status: 'completed', report: 'Found it.' } },
    });
    // One moved to the background for a message returns too, before any report says it moved.
    launch('agent_moved', 'task_moved', false);
    state.calls.backgrounded('agent_moved', true);
    expect(last(mapSdkMessage(toolResultMessage('agent_moved', 'launched'), state))).toMatchObject({
      call: { run: { status: 'running', background: true, report: null } },
    });
    mapSdkMessage(
      taskMessage('task_notification', { task_id: 'task_moved', status: 'completed' }),
      state,
    );
    mapSdkMessage(resultMessage({ input: 1, output: 1, costUsd: 0 }), state);
    state.calls.run({ taskId: 'task_bg', report: 'All 17 resolved.' });
    expect(
      last(
        mapSdkMessage(
          taskMessage('task_notification', {
            task_id: 'task_bg',
            status: 'completed',
            summary: 'd finished',
            usage: { duration_ms: 65_000 },
          }),
          state,
        ),
      ),
    ).toMatchObject({
      later: true,
      call: {
        id: 'agent_bg',
        run: { status: 'completed', durationMs: 65_000, report: 'All 17 resolved.' },
      },
    });
    // The session ending takes what still runs with it, and nothing that had ended.
    launch('agent_left', 'task_left', true);
    // A stopped subagent's command sends no result: it ends with the run.
    mapSdkMessage(
      assistantMessage(
        [toolUseBlock('Bash', { command: 'sleep 600' }, 'hung')],
        undefined,
        'msg_1',
        'agent_left',
      ),
      state,
    );
    expect(state.calls.stopRuns()).toMatchObject([
      { call: { id: 'agent_left', run: { status: 'stopped' } } },
      { later: true, call: { id: 'hung', status: 'failed' } },
    ]);
  });

  it('records the runs an interrupt ends as stopped, since Claude Code reports nothing for them', () => {
    let at = Date.parse('2026-01-01T00:00:00.000Z');
    const state: ReturnType<typeof mapping> = {
      ...mapping(),
      calls: createClaudeToolCalls({ now: () => new Date(at), read: () => ({ kind: 'unread' }) }),
    };
    const runs = (events: ReturnType<typeof mapSdkMessage>) =>
      events.flatMap((e) => (e.type === 'tool_call' ? [e.call] : []));
    for (const [id, task, background] of [
      ['agent_bg', 'task_bg', true],
      ['agent_fg', 'task_fg', false],
    ] as const) {
      mapSdkMessage(
        assistantMessage([toolUseBlock('Agent', { prompt: 'look', description: 'd' }, id)]),
        state,
      );
      mapSdkMessage(
        taskMessage('task_started', {
          task_id: task,
          tool_use_id: id,
          is_backgrounded: background,
        }),
        state,
      );
    }
    mapSdkMessage(toolResultMessage('agent_bg', 'launched'), state);
    const listed = backgroundTasksChanged([
      { task_id: 'task_bg', task_type: 'local_agent', description: 'd' },
    ]);
    const none = backgroundTasksChanged([]);
    // With no interrupt, a task that leaves the list finished, and its own report says how.
    expect(runs(mapSdkMessage(none, state))).toEqual([]);

    at += 7_000;
    state.calls.interrupting();
    // Still listed, so nothing has ended yet.
    expect(runs(mapSdkMessage(listed, state))).toEqual([]);
    // A call the turn waited for gets the interrupt's error as its result.
    expect(
      runs(mapSdkMessage(toolResultMessage('agent_fg', 'interrupted', true), state)),
    ).toMatchObject([{ run: { status: 'stopped' } }]);
    expect(runs(mapSdkMessage(none, state))).toMatchObject([
      { id: 'agent_bg', run: { status: 'stopped', durationMs: 7_000 } },
    ]);
    expect(runs(mapSdkMessage(none, state))).toEqual([]);
  });

  it("a subagent's assistant text gives no message, and its tool use names its parent", () => {
    const events = mapSdkMessage(
      assistantMessage(
        [textBlock('inner'), toolUseBlock('Read', { file_path: 'a.ts' }, 'toolu_2')],
        undefined,
        'msg_3',
        'toolu_9',
      ),
      mapping(),
    );
    expect(events.filter((e) => e.type === 'message')).toEqual([]);
    expect(events.filter((e) => e.type === 'tool_call')).toMatchObject([
      { call: { id: 'toolu_2', parentId: 'toolu_9' } },
    ]);
  });

  it('TodoWrite gives a plan update', () => {
    expect(
      notUsage(
        mapSdkMessage(
          assistantMessage([
            toolUseBlock('TodoWrite', { todos: [{ content: 'Read', status: 'in_progress' }] }),
          ]),
          mapping(['msg_1']),
        ),
      ),
    ).toEqual([{ type: 'plan_update', steps: [{ text: 'Read', status: 'in_progress' }] }]);
  });

  it("a user frame's tool result finishes its call", () => {
    const state = mapping(['msg_1']);
    mapSdkMessage(assistantMessage([toolUseBlock('Bash', { command: 'ls' })]), state);
    expect(mapSdkMessage(toolResultMessage('toolu_1', 'a.ts\n'), state)).toMatchObject([
      { type: 'tool_call', call: { id: 'toolu_1', status: 'done', outputTail: 'a.ts\n' } },
    ]);
  });

  it('a commands push gives the commands, leaving out an empty hint', () => {
    expect(
      mapSdkMessage(
        commandsChanged([
          { name: 'compact', description: 'Compact', argumentHint: '' },
          { name: 'review', description: 'Review', argumentHint: '<pr>' },
        ]),
        mapping(),
      ),
    ).toEqual([
      {
        type: 'commands',
        commands: [
          { name: 'compact', description: 'Compact' },
          { name: 'review', description: 'Review', argumentHint: '<pr>' },
        ],
      },
    ]);
  });

  it.each<[string, { user_message_uuid?: string; user_message_uuids?: string[] }, string[] | null]>(
    [
      [
        'every uuid the turn took so far',
        { user_message_uuid: TOOK_SECOND, user_message_uuids: [TOOK_FIRST, TOOK_SECOND] },
        [TOOK_FIRST, TOOK_SECOND],
      ],
      ['the one uuid an older producer stamps', { user_message_uuid: TOOK_FIRST }, [TOOK_FIRST]],
      ['nothing for a frame with no stamp', {}, null],
    ],
  )('maps an assistant message to the uuids its turn consumed: %s', (_name, stamp, uuids) => {
    const events = mapSdkMessage({ ...assistantMessage([textBlock('On it.')]), ...stamp }, ctx);
    expect(notUsage(events)).toEqual([
      { type: 'activity', kind: 'text', summary: 'On it.' },
      ...(uuids === null ? [] : [{ type: 'consumed', uuids }]),
    ]);
  });

  // A message folded into a running turn between tool rounds is stamped on no later assistant
  // message: the turn's result lists it, which the live test saw on the pinned Claude Code.
  it.each<[string, { user_message_uuid?: string; user_message_uuids?: string[] }, string[] | null]>(
    [
      [
        'the prompt and each message folded in',
        { user_message_uuid: TOOK_FIRST, user_message_uuids: [TOOK_FIRST, TOOK_SECOND] },
        [TOOK_FIRST, TOOK_SECOND],
      ],
      ['the one uuid an older producer echoes', { user_message_uuid: TOOK_FIRST }, [TOOK_FIRST]],
      ['nothing for a turn with no client uuid', {}, null],
    ],
  )(
    'maps a result to the uuids its turn consumed, before the turn ends: %s',
    (_name, stamp, uuids) => {
      const events = mapSdkMessage(
        { ...resultMessage({ input: 1, output: 1, costUsd: 0 }), ...stamp },
        ctx,
      );
      expect(events.map((e) => e.type)).toEqual([
        ...(uuids === null ? [] : ['consumed']),
        'turn_complete',
      ]);
      if (uuids !== null) expect(events[0]).toEqual({ type: 'consumed', uuids });
    },
  );

  it('caps activity summaries', () => {
    const [event] = mapSdkMessage(assistantMessage([textBlock('x'.repeat(5_000))]), ctx);
    expect(event).toMatchObject({ type: 'activity' });
    expect(event?.type === 'activity' ? event.summary.length : 0).toBe(SUMMARY_CHARS);
  });

  it('turns an assistant rate_limit error into a rejected rate limit', () => {
    expect(mapSdkMessage(assistantMessage([], 'rate_limit'), ctx)).toEqual([
      {
        type: 'rate_limit',
        status: 'rejected',
        resetsAt: null,
        utilization: null,
        limitType: null,
      },
    ]);
  });

  it('maps a result to turn_complete with cache reads apart from input', () => {
    expect(
      mapSdkMessage(
        resultMessage({
          input: 100,
          output: 20,
          cacheRead: 900,
          cacheCreation: 50,
          costUsd: 0.0123,
        }),
        mapping(),
      ),
    ).toEqual([
      {
        type: 'turn_complete',
        inputTokens: 150,
        outputTokens: 20,
        cachedTokens: 900,
        cacheWriteTokens: 50,
        calls: 0,
        costUsd: 0.0123,
      },
    ]);
  });

  it('counts one call per own assistant message, keeping its largest figures and its cache writes apart', () => {
    const state = mapping();
    const frame = (
      id: string,
      u: { input: number; output: number; write: number; read: number },
      parent: string | null = null,
    ) => {
      const msg = assistantMessage([], undefined, id, parent);
      return {
        ...msg,
        message: {
          ...msg.message,
          usage: {
            ...msg.message.usage,
            input_tokens: u.input,
            output_tokens: u.output,
            cache_creation_input_tokens: u.write,
            cache_read_input_tokens: u.read,
          },
        },
      };
    };
    const usageOf = (events: ReturnType<typeof mapSdkMessage>) =>
      events.filter((e) => e.type === 'usage');
    const first = { input: 10, output: 1, write: 300, read: 2_000 };
    expect(usageOf(mapSdkMessage(frame('msg_a', first), state))).toEqual([
      {
        type: 'usage',
        calls: 1,
        uncachedInputTokens: 10,
        cacheWriteTokens: 300,
        cachedTokens: 2_000,
        outputTokens: 1,
      },
    ]);
    // Claude Code splits one message across frames: a larger figure replaces, never adds.
    expect(usageOf(mapSdkMessage(frame('msg_a', { ...first, output: 40 }), state))).toMatchObject([
      { calls: 1, outputTokens: 40, cacheWriteTokens: 300 },
    ]);
    expect(usageOf(mapSdkMessage(frame('msg_a', first), state))).toEqual([]);
    // A subagent's message is its own conversation's call.
    expect(
      usageOf(mapSdkMessage(frame('msg_s', { ...first, output: 500 }, 'toolu_9'), state)),
    ).toEqual([]);
    mapSdkMessage(streamEvent(messageStart('msg_b')), state);
    mapSdkMessage(frame('msg_b', { input: 5, output: 2, write: 0, read: 2_300 }), state);
    const delta = {
      type: 'message_delta',
      delta: {},
      usage: { output_tokens: 60 },
    } as unknown as Parameters<typeof streamEvent>[0];
    expect(mapSdkMessage(streamEvent(delta), state)).toEqual([
      {
        type: 'usage',
        calls: 2,
        uncachedInputTokens: 15,
        cacheWriteTokens: 300,
        cachedTokens: 4_300,
        outputTokens: 100,
      },
    ]);
    expect(
      mapSdkMessage(
        resultMessage({ input: 15, output: 100, cacheRead: 4_300, cacheCreation: 300, costUsd: 0 }),
        state,
      ),
    ).toEqual([
      {
        type: 'turn_complete',
        calls: 2,
        inputTokens: 315,
        cacheWriteTokens: 300,
        outputTokens: 100,
        cachedTokens: 4_300,
        costUsd: 0,
      },
    ]);
  });

  it.each([
    { subtype: 'error_max_turns', isError: true, result: 'max_turns' },
    { subtype: 'error_during_execution', isError: true, result: 'error' },
    { subtype: 'error_max_budget_usd', isError: true, result: 'error' },
    { subtype: 'success', isError: true, result: 'error' },
  ])('says how a $subtype result (is_error $isError) ended the turn: $result', (c) => {
    const message = {
      ...resultMessage({ input: 1, output: 1, costUsd: 0 }),
      subtype: c.subtype,
      is_error: c.isError,
    } as unknown as Parameters<typeof mapSdkMessage>[0];
    expect(mapSdkMessage(message, ctx)).toMatchObject([
      { type: 'turn_complete', result: c.result },
    ]);
  });

  it.each([
    { name: 'its own notice', origin: { kind: 'task-notification' }, took: [], own: true },
    { name: 'its own notice and a message', origin: { kind: 'task-notification' }, took: ['m1'] },
    { name: 'a message', origin: undefined, took: ['m1'] },
  ])('says whether a turn that ran on $name is the agent’s own', ({ origin, took, own }) => {
    const message = {
      ...resultMessage({ input: 1, output: 1, costUsd: 0 }),
      origin,
      user_message_uuids: took,
    } as unknown as Parameters<typeof mapSdkMessage>[0];
    const ended = mapSdkMessage(message, mapping()).find((e) => e.type === 'turn_complete');
    expect(ended?.own).toBe(own);
  });

  it('carries the utilization and the limit type, and drops a utilization outside 0 to 1', () => {
    expect(
      mapSdkMessage(
        rateLimitEvent({
          status: 'allowed_warning',
          resetsAt: 1_791_000_000,
          utilization: 0.96,
          rateLimitType: 'five_hour',
        }),
        ctx,
      ),
    ).toEqual([
      {
        type: 'rate_limit',
        status: 'allowed_warning',
        resetsAt: new Date(1_791_000_000_000),
        utilization: 0.96,
        limitType: 'five_hour',
      },
    ]);
    expect(
      mapSdkMessage(rateLimitEvent({ status: 'allowed_warning', utilization: 96 }), ctx),
    ).toEqual([expect.objectContaining({ utilization: null })]);
  });

  it('ignores a utilization or a limit type of the wrong type, which the SDK types do not guarantee', () => {
    // Claude Code's payload is not verified against its types: a string that would coerce is no share.
    const odd = { status: 'allowed_warning', utilization: '0.96', rateLimitType: 5 };
    expect(
      mapSdkMessage(rateLimitEvent(odd as unknown as Parameters<typeof rateLimitEvent>[0]), ctx),
    ).toEqual([expect.objectContaining({ utilization: null, limitType: null })]);
  });

  it('treats spending extra usage as a rejected limit, so lanes pause instead of billing overage', () => {
    expect(
      mapSdkMessage(
        rateLimitEvent({
          status: 'allowed',
          resetsAt: 1_791_000_000,
          isUsingOverage: true,
          overageResetsAt: 1_791_500_000,
        }),
        ctx,
      ),
    ).toEqual([
      {
        type: 'rate_limit',
        status: 'rejected',
        resetsAt: new Date(1_791_500_000_000),
        utilization: null,
        limitType: null,
      },
    ]);
  });

  it('maps a compact boundary to compacted', () => {
    expect(mapSdkMessage(compactBoundary('auto'), ctx)).toEqual([
      { type: 'compacted', trigger: 'auto' },
    ]);
  });

  it('maps an API retry and a compaction to a status, and its end to none', () => {
    const ids = { uuid: randomUUID(), session_id: PROVIDER_SESSION };
    const retry: SDKAPIRetryMessage = {
      type: 'system',
      subtype: 'api_retry',
      attempt: 2,
      max_retries: 10,
      retry_delay_ms: 8000,
      error_status: 529,
      error: 'overloaded',
      ...ids,
    };
    const status = (
      value: SDKStatusMessage['status'],
      over: Partial<SDKStatusMessage> = {},
    ): SDKStatusMessage => ({ type: 'system', subtype: 'status', status: value, ...ids, ...over });
    expect(mapSdkMessage(retry, ctx)).toEqual([
      {
        type: 'status',
        status: { kind: 'retrying', attempt: 2, retryInMs: 8000, reason: 'overloaded' },
      },
    ]);
    expect(mapSdkMessage(status('compacting'), ctx)).toEqual([
      { type: 'status', status: { kind: 'compacting' } },
    ]);
    expect(mapSdkMessage(status(null, { compact_result: 'failed' }), ctx)).toEqual([
      { type: 'status', status: null },
    ]);
    expect(mapSdkMessage(status('requesting'), ctx)).toEqual([]);
    // A retry whose numbers don't read still shows, with no count or delay.
    expect(
      mapSdkMessage(
        { ...retry, attempt: 1.5, retry_delay_ms: Number.NaN, error: 'unknown' as const },
        ctx,
      ),
    ).toEqual([
      {
        type: 'status',
        status: { kind: 'retrying', attempt: null, retryInMs: null, reason: null },
      },
    ]);
  });

  it('maps the live background tasks to the commands the lane is waiting on, leaving out ambient ones', () => {
    const msg = backgroundTasksChanged([
      { task_id: 'b1', task_type: 'local_bash', description: 'pnpm exec vitest run a.test.ts' },
      {
        task_id: 'a1',
        task_type: 'local_agent',
        subagent_type: 'general-purpose',
        description: 'Find the failing test',
      },
      { task_id: 'w1', task_type: 'watcher', description: 'a live-update watcher', ambient: true },
    ]);
    expect(mapSdkMessage(msg, ctx)).toEqual([
      {
        type: 'background_tasks',
        tasks: [
          { id: 'b1', description: 'pnpm exec vitest run a.test.ts', kind: 'local_bash' },
          {
            id: 'a1',
            description: 'Find the failing test',
            kind: 'local_agent',
            agent: 'general-purpose',
          },
        ],
      },
    ]);
  });

  it('maps a background report or a command list of a shape it does not read to nothing', () => {
    const malformed = { ...backgroundTasksChanged([]), tasks: [{ task_id: 7 }] };
    expect(mapSdkMessage(malformed as never, ctx)).toEqual([]);
    expect(mapSdkMessage({ type: 'system', subtype: 'commands_changed' } as never, ctx)).toEqual(
      [],
    );
  });

  it('maps an empty set of background tasks, which is how the lane learns they finished', () => {
    expect(mapSdkMessage(backgroundTasksChanged([]), ctx)).toEqual([
      { type: 'background_tasks', tasks: [] },
    ]);
  });
});

describe('claudeToolCall', () => {
  it('shows a replace_all edit whose result would pass the before-text cap as its one replacement', () => {
    const card = (name: string, input: unknown, text: string) => {
      const patches: string[] = [];
      const view = claudeToolCall(
        { id: 'toolu_edit', name, input, parentId: null },
        {
          startedAt: new Date('2026-11-12T10:00:00.000Z'),
          before: () => ({ kind: 'text', text }),
          patch: (p) => patches.push(p),
        },
      );
      if (view.kind !== 'edit') throw new Error(`expected an edit card, got ${view.kind}`);
      return { view, patches };
    };
    const path = '/repo/a.txt';

    const big = card(
      'Edit',
      { file_path: path, old_string: 'a', new_string: 'bb', replace_all: true },
      'a'.repeat(1_000_000),
    );
    expect(big.view.truncated).toBe(true);
    expect(big.view.hunks.map((h) => [h.before, h.after])).toEqual([['a', 'bb']]);
    expect([big.view.addedLines, big.view.removedLines]).toEqual([1, 1]);
    expect(big.patches.join('').length).toBeLessThan(100);

    const small = card(
      'Edit',
      { file_path: path, old_string: 'a', new_string: 'b', replace_all: true },
      'x\na\ny\na\n',
    );
    expect(small.view.truncated).toBe(false);
    expect([small.view.addedLines, small.view.removedLines]).toEqual([2, 2]);

    const multi = card(
      'MultiEdit',
      {
        file_path: path,
        edits: [
          { old_string: 'a', new_string: 'b', replace_all: true },
          { old_string: 'b', new_string: 'c', replace_all: true },
        ],
      },
      'a'.repeat(600_000),
    );
    expect(multi.view.truncated).toBe(true);
    expect(multi.view.hunks.map((h) => [h.before, h.after]).at(-1)).toEqual(['b', 'c']);
  });
});

describe('interruptReceipt', () => {
  it.each<[string, { still_queued: string[] } | undefined, ReturnType<typeof interruptReceipt>]>([
    ['the uuids still queued', { still_queued: [TOOK_FIRST] }, { stillQueued: [TOOK_FIRST] }],
    ['an empty queue', { still_queued: [] }, { stillQueued: [] }],
    ['no receipt from a Claude Code that does not advertise one', undefined, null],
  ])('reports %s', (_name, answer, receipt) => {
    expect(interruptReceipt(answer)).toEqual(receipt);
  });
});

describe('planUsageOf', () => {
  const answer = (
    rateLimits: NonNullable<Parameters<typeof planUsageOf>[0]>['rate_limits'],
    available = true,
  ) => ({ rate_limits_available: available, rate_limits: rateLimits });

  it('reads each known window as a share from 0 to 1, with its reset', () => {
    expect(
      planUsageOf(
        answer({
          five_hour: { utilization: 12.5, resets_at: '2026-11-30T15:00:00.000Z' },
          seven_day: { utilization: 40, resets_at: null },
          seven_day_opus: { utilization: null, resets_at: null },
        }),
      ),
    ).toEqual({
      type: 'plan_usage',
      windows: [
        { limitType: 'five_hour', utilization: 0.125, resetsAt: new Date('2026-11-30T15:00:00Z') },
        { limitType: 'seven_day', utilization: 0.4, resetsAt: null },
      ],
    });
  });

  it.each([
    ['no plan limits apply', answer(null, false)],
    ['the answer has no windows', answer(null)],
    [
      'every window is empty',
      answer({ five_hour: null, seven_day: { utilization: null, resets_at: null } }),
    ],
    ['a utilization is out of range', answer({ seven_day: { utilization: 140, resets_at: null } })],
  ])('reports nothing when %s', (_name, response) => {
    expect(planUsageOf(response)).toBeNull();
  });
});

describe('resetsAtToDate', () => {
  it.each([
    [undefined, null],
    [0, null],
    [1_791_000_000, new Date(1_791_000_000_000)],
    [1_791_000_000_000, new Date(1_791_000_000_000)],
  ])('%s → %s', (value, expected) => {
    expect(resetsAtToDate(value)).toEqual(expected);
  });
});

describe('permission and hook translation', () => {
  it('allows with the original input unless the decision rewrote it', () => {
    expect(toPermissionResult({ behavior: 'allow' }, { command: 'ls' })).toEqual({
      behavior: 'allow',
      updatedInput: { command: 'ls' },
    });
    expect(
      toPermissionResult(
        { behavior: 'allow', updatedInput: { answers: { Q: 'A' } } },
        { questions: [] },
      ),
    ).toEqual({ behavior: 'allow', updatedInput: { answers: { Q: 'A' } } });
  });

  it('passes a denial message and interrupt through', () => {
    expect(
      toPermissionResult({ behavior: 'deny', message: 'Parked', interrupt: true, by: '10db' }, {}),
    ).toEqual({
      behavior: 'deny',
      message: 'Parked',
      interrupt: true,
    });
    expect(toPermissionResult({ behavior: 'deny', message: 'No', by: '10db' }, {})).toEqual({
      behavior: 'deny',
      message: 'No',
    });
  });

  it('turns a guard denial into a PreToolUse deny with the reason', () => {
    expect(toHookOutput({ decision: 'allow' })).toEqual({});
    expect(
      toHookOutput({ decision: 'deny', reason: 'outside your claims; call request_claim' }),
    ).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: 'outside your claims; call request_claim',
      },
    });
  });

  it('turns a guard ask into a PreToolUse ask with the reason, so the call reaches canUseTool', () => {
    expect(toHookOutput({ decision: 'ask', reason: '10db judges every WebFetch.' })).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'ask',
        permissionDecisionReason: '10db judges every WebFetch.',
      },
    });
  });

  it('turns a settled allow into a PreToolUse allow, so neither the classifier nor a card follows', () => {
    expect(toHookOutput({ decision: 'allow', settled: 'Every part only reads.' })).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'allow',
        permissionDecisionReason: 'Every part only reads.',
      },
    });
  });

  it('builds a user message, with a priority when given', () => {
    expect(userMessage('hi')).toEqual({
      type: 'user',
      message: { role: 'user', content: 'hi' },
      parent_tool_use_id: null,
    });
    expect(userMessage('nudge', 'next')).toMatchObject({ priority: 'next' });
    expect(userMessage('nudge', 'next')).not.toHaveProperty('uuid');
  });

  it("carries a builder message's uuid as the client uuid a turn that takes it stamps", () => {
    expect(userMessage('Make it blue', 'next', [], TOOK_FIRST)).toMatchObject({
      uuid: TOOK_FIRST,
      priority: 'next',
    });
  });

  it('sends a dropped image as an image content block after the text', () => {
    expect(userMessage('look', 'next', [{ mediaType: 'image/png', data: 'AAAA' }]).message).toEqual(
      {
        role: 'user',
        content: [
          { type: 'text', text: 'look' },
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
        ],
      },
    );
  });
});

describe('toSdkMcpServer', () => {
  // The sandboxed launch is made under a short root in the shared `/tmp`, which no sandbox can write.
  it.skipIf(SANDBOXED)(
    'hands Claude Code a stdio server only as its sandboxed launch, with no env block',
    async () => {
      const made = await sandboxedMcpServer({
        command: 'npx',
        args: ['-y', 'x'],
        env: {},
        hosts: [],
      });
      try {
        const config = toSdkMcpServer(made.server);
        // env -i with a system PATH, then srt's host with its sealed settings, then the command inside.
        expect(config).toEqual({
          type: 'stdio',
          command: '/usr/bin/env',
          args: [
            '-i',
            'PATH=/usr/bin:/bin:/usr/sbin:/sbin',
            expect.stringMatching(/^HOME=\//),
            expect.stringMatching(
              /^CLAUDE_CODE_TMPDIR=(?:\/private)?\/tmp\/sbx-[^/]+\/t\/[A-Za-z0-9]{6}$/,
            ),
            // srt's debug log says which host its proxy refused; the preload carries that out.
            'SRT_DEBUG=1',
            FAKE_SRT.node,
            '-r',
            expect.stringMatching(/\/10db-mcp-[0-9a-f]+\.cjs$/),
            FAKE_SRT.cli,
            '--settings',
            expect.stringMatching(/\/10db-mcp-[0-9a-f]+\.json$/),
            '-c',
            // srt's proxy variables, by name only, then the sealed env file.
            expect.stringMatching(
              /^exec \/usr\/bin\/env -i (?:[A-Za-z_]+="\$[A-Za-z_]+" )+\/bin\/sh -c '\. "\$0" && exec "\$@"' '[^']+\/10db-mcp-[0-9a-f]+\.sh' 'npx' '-y' 'x'$/,
            ),
          ],
        });
        // No `env` block: Claude Code would merge it over the session environment.
        expect(config).not.toHaveProperty('env');
        // Each call hands out its own copy: changing one changes no later launch.
        if (config.type !== 'stdio') throw new Error('not a stdio config');
        config.args?.push('--inject');
        expect(toSdkMcpServer(made.server)).toEqual({ ...config, args: config.args?.slice(0, -1) });
      } finally {
        await made.cleanup();
      }
    },
  );

  // The sandboxed launch is made under a short root in the shared `/tmp`, which no sandbox can write.
  it.skipIf(SANDBOXED)(
    'takes no stdio server that skipped the sandbox, nor a copy of a sandboxed one with its own arguments',
    async () => {
      const unsandboxed = { type: 'stdio', command: 'npx', args: ['-y', 'x'], env: {} } as const;
      // @ts-expect-error a stdio server reaches a session only through the lane sandbox
      const plain: SessionMcpServer = unsandboxed;
      expect(toSdkMcpServer(plain)).not.toHaveProperty('command');
      const made = await sandboxedMcpServer({
        command: 'npx',
        args: ['-y', 'x'],
        env: {},
        hosts: [],
      });
      try {
        // oxlint-disable-next-line typescript/no-misused-spread -- the copy is the bypass under test
        const copy = { ...made.server, args: ['-c', 'npx -y x'] };
        // @ts-expect-error a copy keeps no launch: only the sandbox makes one
        const copied: SessionMcpServer = copy;
        // Nothing to run: the launch lives only in the sandbox's own object.
        const config = toSdkMcpServer(copied);
        expect(config).not.toHaveProperty('command');
        expect(config).not.toHaveProperty('args');
      } finally {
        await made.cleanup();
      }
    },
  );

  it('passes HTTP and SSE servers with their expanded headers, leaving out a block the repo did not declare', () => {
    expect(toSdkMcpServer({ type: 'http', url: 'https://d/mcp', headers: { A: 'b' } })).toEqual({
      type: 'http',
      url: 'https://d/mcp',
      headers: { A: 'b' },
    });
    expect(toSdkMcpServer({ type: 'sse', url: 'https://f', headers: null })).toEqual({
      type: 'sse',
      url: 'https://f',
    });
  });
});
