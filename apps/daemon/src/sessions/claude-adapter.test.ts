import type {
  AccountInfo,
  McpServerConfig,
  Query,
  SDKMessage,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ManualClock } from '../clock';
import { silentLogger } from '../log';
import { ENV_NAME_DENIES, OpenReadsScope, type LaneSandboxSpec } from '../sandbox';
import { createClaudeAdapter } from './claude-adapter';
import type { ConnectorDirectory } from './claude-connectors';
import { MID_TURN_GRACE_MS } from './claude-mid-turn';
import type { QueryFn } from './claude-session';
import {
  assistantMessage,
  initMessage,
  keyedSpec,
  laneSandboxSpec,
  PROVIDER_SESSION,
  resultMessage,
  toolResultMessage,
  toolUseBlock,
} from './claude-test-support';
import type { LaneSessionSpec, SessionEvent, SessionHandle, ShapeToolRequest } from './types';

/**
 * Stands in for the SDK's query(): the test boundary for Claude Code. It sends `messages`, then
 * waits for its input to end or an abort, and reports `account` as who the session bills.
 */
function fakeQuery(
  messages: readonly SDKMessage[],
  account: AccountInfo,
  /** The server names the builder's sign-ins are filed under; any other remote server needs a sign-in. */
  signedIn: readonly string[] = [],
  /** What Claude Code answers when asked which settings it loaded. */
  loadedSettings?: unknown,
  /** What the plan's usage meter answers; by default the plan limits do not apply. */
  planUsage: unknown = { rate_limits_available: false, rate_limits: null },
): {
  query: QueryFn;
  inputs: SDKUserMessage[];
  registered: string[];
  /** The tool use of each call the session moved to the background. */
  backgrounded: (string | undefined)[];
  /** The options of each query, as Claude Code got them. */
  options: Parameters<QueryFn>[0]['options'][];
  /** How many prompts had gone in when each read of the plan's meter came. */
  planReadsAt: number[];
  /** Sends a message after `messages`, to the session opened last. */
  say(message: SDKMessage): void;
} {
  const later: SDKMessage[] = [];
  let wake: () => void = () => undefined;
  const inputs: SDKUserMessage[] = [];
  const registered: string[] = [];
  const backgrounded: (string | undefined)[] = [];
  const planReadsAt: number[] = [];
  const asked: Parameters<QueryFn>[0]['options'][] = [];
  const query: QueryFn = ({ prompt, options }) => {
    asked.push(options);
    let inputDone: () => void = () => undefined;
    const inputEnded = new Promise<void>((resolve) => {
      inputDone = resolve;
    });
    void (async () => {
      for await (const message of prompt) inputs.push(message);
      inputDone();
    })();
    const signal = options.abortController?.signal;
    const aborted = new Promise<void>((resolve) => {
      signal?.addEventListener(
        'abort',
        () => {
          resolve();
        },
        { once: true },
      );
    });
    async function* stream(): AsyncGenerator<SDKMessage, void> {
      for (const message of messages) yield message;
      const ended = Promise.race([inputEnded, aborted]).then(() => 'over' as const);
      for (;;) {
        const next = later.shift();
        if (next !== undefined) {
          yield next;
          continue;
        }
        const said = new Promise<'said'>((resolve) => {
          wake = () => {
            resolve('said');
          };
        });
        if ((await Promise.race([ended, said])) === 'over') break;
      }
      if (signal?.aborted) throw new Error('Claude Code process aborted by user');
    }
    // The adapter calls only these Query members; the rest of the interface is irrelevant here.
    return Object.assign(stream(), {
      interrupt: () => Promise.resolve(undefined),
      accountInfo: () => Promise.resolve(account),
      setMcpServers: (servers: Record<string, McpServerConfig>) => {
        registered.push(...Object.keys(servers));
        return Promise.resolve({ added: Object.keys(servers), removed: [], errors: {} });
      },
      supportedModels: () => Promise.resolve([]),
      mcpServerStatus: () =>
        Promise.resolve(
          registered.map((name) => ({
            name,
            status: name === '10db' || signedIn.includes(name) ? 'connected' : 'needs-auth',
          })),
        ),
      getContextUsage: () =>
        Promise.resolve({ totalTokens: 30_000, maxTokens: 200_000, percentage: 15 }),
      getSettings: () => Promise.resolve(loadedSettings),
      backgroundTasks: (toolUseId?: string) => {
        backgrounded.push(toolUseId);
        return Promise.resolve(true);
      },
      usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: () => {
        planReadsAt.push(inputs.length);
        return Promise.resolve(planUsage);
      },
    }) as unknown as Query;
  };
  const say = (message: SDKMessage): void => {
    later.push(message);
    wake();
  };
  return { query, inputs, registered, backgrounded, options: asked, planReadsAt, say };
}

/** Drains the session until `done` or for 5 s, then stops it; returns every event it sent. */
async function drainUntil(
  session: SessionHandle,
  done: (events: readonly SessionEvent[]) => boolean,
): Promise<SessionEvent[]> {
  const events: SessionEvent[] = [];
  const drained = (async () => {
    for await (const event of session.events) events.push(event);
  })();
  const deadline = Date.now() + 5_000;
  while (!done(events) && Date.now() < deadline)
    await new Promise((resolve) => setImmediate(resolve));
  await session.stop();
  await drained;
  return events;
}

describe('the account check', () => {
  it('refuses a keyed session that bills a saved login instead of its key', async () => {
    const fake = fakeQuery([initMessage()], {
      apiProvider: 'firstParty',
      subscriptionType: 'Claude Max',
      email: 'builder@example.com',
    });
    const adapter = createClaudeAdapter({
      claudePath: '/usr/local/bin/claude',
      pluginDir: '/harness',
      logger: silentLogger,
      query: fake.query,
      allowUnsandboxed: true,
      stopGraceMs: 1_000,
      // Never the real `claude auth status`.
      signInCheck: () => Promise.resolve('signed_in'),
    });
    const events: SessionEvent[] = [];
    const spec = keyedSpec();
    const keyed = { ...spec, env: { ...spec.env, ANTHROPIC_API_KEY: 'made-up-key' } };
    for await (const event of adapter.open(keyed).events) events.push(event);
    expect(events.at(-1)).toMatchObject({
      reason: 'account_refused',
      refusal: { problem: 'wrong_credentials' },
    });
    expect(fake.inputs).toEqual([]);
    // The key reaches Claude Code over stdin, never in the process's environment.
    expect(fake.options[0]?.env).not.toHaveProperty('ANTHROPIC_API_KEY');
    expect(fake.options[0]?.settings).toMatchObject({ env: { ANTHROPIC_API_KEY: 'made-up-key' } });
  });
});

describe("a sandboxed lane with the builder's harness settings", () => {
  const sandbox = laneSandboxSpec();
  const spec: LaneSessionSpec = {
    ...keyedSpec(),
    account: { ...keyedSpec().account, kind: 'claude_subscription', label: 'Claude plan' },
    sandbox,
    harnessSettings: { includeCoAuthoredBy: 'no' },
  };
  const plan = {
    apiProvider: 'firstParty',
    subscriptionType: 'Claude Max',
    email: 'builder@example.com',
  } as const;
  const open = (query: QueryFn, opened: LaneSessionSpec = spec) =>
    createClaudeAdapter({
      claudePath: '/usr/local/bin/claude',
      pluginDir: '/harness',
      logger: silentLogger,
      query,
      stopGraceMs: 1_000,
      signInCheck: () => Promise.resolve('signed_in'),
    }).open(opened);

  /** Runs the lane until its prompt went in or it ended, then stops it. */
  async function run(
    loadedSettings: unknown,
  ): Promise<{ prompts: number; uuid: string | undefined; last: SessionEvent | undefined }> {
    const fake = fakeQuery([initMessage()], plan, [], loadedSettings);
    const session = open(fake.query);
    const events = await drainUntil(
      session,
      (seen) => fake.inputs.length > 0 || seen.at(-1)?.type === 'ended',
    );
    return { prompts: fake.inputs.length, uuid: fake.inputs[0]?.uuid, last: events.at(-1) };
  }

  it('sends the prompt only when Claude Code reports the sandbox and ask rules in force', async () => {
    const skipped = await run({
      effective: {},
      errors: [
        {
          file: 'SDK inline settings',
          path: 'includeCoAuthoredBy',
          message: 'Expected boolean, but received string',
        },
      ],
    });
    expect(skipped.prompts).toBe(0);
    expect(skipped.last).toMatchObject({ reason: 'sandbox_refused', noPrompt: true });
    expect(skipped.last).toHaveProperty(
      'message',
      expect.stringMatching(/includeCoAuthoredBy.*Settings › Harness/s),
    );

    const askRuleLost = await run({ effective: { sandbox: { enabled: true }, permissions: {} } });
    expect(askRuleLost.prompts).toBe(0);
    expect(askRuleLost.last).toMatchObject({ reason: 'sandbox_refused' });

    const unanswered = await run(undefined);
    expect(unanswered.prompts).toBe(0);
    expect(unanswered.last).toMatchObject({ reason: 'sandbox_refused' });

    const loaded = await run({
      effective: {
        includeCoAuthoredBy: false,
        sandbox: { enabled: true },
        permissions: { ask: ['Bash(sudo *)', 'Read(//secret/**)'] },
      },
    });
    expect(loaded.prompts).toBe(1);
    // A turn that takes the prompt lists this, so it is never taken for one the agent began itself.
    expect(loaded.uuid).toMatch(/^[0-9a-f-]{36}$/);
  });

  const closedSettings = sandbox.settings;
  const openChat: LaneSandboxSpec = {
    ...sandbox,
    settings: {
      ...sandbox.settings,
      filesystem: { ...sandbox.settings.filesystem, denyRead: [...ENV_NAME_DENIES] },
    },
    openReads: {
      scope: OpenReadsScope.Machine,
      projects: [],
      secretFiles: [],
      credentialStores: [],
      closedRegions: [],
      templates: [],
    },
    closedSettings,
    askRules: [],
  };

  /** Runs an open chat until its prompt went in or it ended, then stops it. */
  async function runOpenChat(loadedSettings: unknown): Promise<{
    started: unknown[];
    inputs: SDKUserMessage[];
    events: SessionEvent[];
  }> {
    const fake = fakeQuery([initMessage()], plan, [], loadedSettings);
    const started: unknown[] = [];
    const query: QueryFn = (args) => {
      started.push(args.options.sandbox);
      return fake.query(args);
    };
    const session = open(query, { ...spec, sandbox: openChat });
    const events = await drainUntil(
      session,
      (seen) => fake.inputs.length > 0 || seen.at(-1)?.type === 'ended',
    );
    return { started, inputs: fake.inputs, events };
  }

  it('starts an open chat again on the closed profile when Claude Code does not report its globs', async () => {
    // Claude Code reports the sandbox on but only one of the two globs.
    const { started, inputs, events } = await runOpenChat({
      effective: {
        sandbox: { enabled: true, filesystem: { denyRead: [ENV_NAME_DENIES[0]] } },
        permissions: { ask: [] },
      },
    });

    // Two starts: the open profile, then the closed one; one prompt, which tells the chat.
    expect(started).toEqual([openChat.settings, closedSettings]);
    expect(inputs).toHaveLength(1);
    expect(JSON.stringify(inputs[0]?.message)).toContain('read only the project');
    expect(events.filter((event) => event.type === 'ended')).toHaveLength(1);
  });

  it('names the slow answer, not harness settings, when neither start of an open chat hears which settings loaded', async () => {
    const { started, inputs, events } = await runOpenChat(undefined);

    expect(started).toEqual([openChat.settings, closedSettings]);
    expect(inputs).toHaveLength(0);
    const ended = events.filter((event) => event.type === 'ended');
    expect(ended).toHaveLength(1);
    expect(ended[0]).toMatchObject({ reason: 'sandbox_refused' });
    expect(ended[0]).toHaveProperty('message', expect.stringMatching(/did not say/));
    expect(ended[0]).not.toHaveProperty('message', expect.stringMatching(/Settings › Harness/));
  });
});

describe("the builder's plugin servers", () => {
  it("registers a plugin's remote server under Claude Code's name, where its sign-in is filed", async () => {
    const fake = fakeQuery(
      [initMessage()],
      { apiProvider: 'firstParty', subscriptionType: 'Claude Max', email: 'builder@example.com' },
      ['plugin:figma:figma'],
    );
    const adapter = createClaudeAdapter({
      claudePath: '/usr/local/bin/claude',
      pluginDir: '/harness',
      logger: silentLogger,
      query: fake.query,
      allowUnsandboxed: true,
      stopGraceMs: 1_000,
      signInCheck: () => Promise.resolve('signed_in'),
    });
    const spec: LaneSessionSpec = {
      ...keyedSpec(),
      account: { ...keyedSpec().account, kind: 'claude_subscription', label: 'Claude plan' },
      yourMcpServers: {
        plugin_figma_figma: {
          connect: {
            type: 'http',
            url: 'https://mcp.figma.com/mcp',
            headers: { 'X-Figma-Plugin-Bundle': 'figma_prod@2_2_211' },
          },
          claudeName: 'plugin:figma:figma',
          claudeOAuth: null,
          codex: {
            enabledTools: null,
            disabledTools: [],
            startupTimeoutSec: null,
            toolTimeoutSec: null,
            oauth: null,
            scopes: null,
            oauthResource: null,
            unused: [],
          },
        },
      },
    };
    const session = adapter.open(spec);
    await drainUntil(session, () => fake.inputs.length > 0);
    expect(fake.registered).toContain('plugin:figma:figma');
    expect(fake.registered).not.toContain('plugin_figma_figma');
    expect(JSON.stringify(fake.inputs[0]?.message)).not.toContain("isn't signed in");
  });
});

describe('a repo that turns claude.ai connectors off', () => {
  const repos: string[] = [];
  afterEach(() => {
    for (const dir of repos.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  /** A repo whose committed settings turn connectors off. */
  function repoWithConnectorsOff(): string {
    const repo = mkdtempSync(join(tmpdir(), 'connectors-off-'));
    repos.push(repo);
    mkdirSync(join(repo, '.claude'));
    writeFileSync(
      join(repo, '.claude', 'settings.json'),
      JSON.stringify({ disableClaudeAiConnectors: true }),
    );
    return repo;
  }

  const connectors: ConnectorDirectory = {
    list: () =>
      Promise.resolve([{ name: 'claude.ai Linear', url: 'https://mcp.linear.app/mcp', id: 'a' }]),
    peek: () => undefined,
    refusedPath: () => null,
    stop: () => Promise.resolve(),
  };

  /** Runs a plan lane in that repo until its prompt went in, then stops it. */
  async function firstPrompt(overrides: Partial<LaneSessionSpec>) {
    const fake = fakeQuery(
      [initMessage()],
      { apiProvider: 'firstParty', subscriptionType: 'Claude Max', email: 'builder@example.com' },
      ['claude.ai Linear'],
    );
    const session = createClaudeAdapter({
      claudePath: '/usr/local/bin/claude',
      pluginDir: '/harness',
      logger: silentLogger,
      query: fake.query,
      allowUnsandboxed: true,
      stopGraceMs: 1_000,
      signInCheck: () => Promise.resolve('signed_in'),
      connectors,
    }).open({
      ...keyedSpec(),
      account: { ...keyedSpec().account, kind: 'claude_subscription', label: 'Claude plan' },
      cwd: repoWithConnectorsOff(),
      claudeConnectors: true,
      ...overrides,
    });
    await drainUntil(session, () => fake.inputs.length > 0);
    return { prompt: JSON.stringify(fake.inputs[0]?.message), registered: fake.registered };
  }

  it('leaves them out of the session and says why, except for a session that keeps its own', async () => {
    const work = await firstPrompt({});
    expect(work.registered).not.toContain('claude.ai Linear');
    expect(work.prompt).toContain('your claude.ai connectors are off in this session');
    expect(work.prompt).toContain('.claude/settings.json sets disableClaudeAiConnectors');

    const reporter = await firstPrompt({ claudeConnectorsDespiteRepo: true });
    expect(reporter.registered).toContain('claude.ai Linear');
    expect(reporter.prompt).not.toContain('disableClaudeAiConnectors');
  });
});

describe("the plan's usage meter", () => {
  const planMeter = {
    rate_limits_available: true,
    rate_limits: { seven_day: { utilization: 25, resets_at: null } },
  };
  const planAccount = {
    apiProvider: 'firstParty',
    subscriptionType: 'Claude Max',
    email: 'builder@example.com',
  } as const;
  const turn = resultMessage({ input: 10, output: 5, costUsd: 0.01 });

  /** Runs a lane through one turn and returns what it reported and when the meter was read. */
  async function runTurn(
    spec: LaneSessionSpec,
    messages: readonly SDKMessage[],
    account: AccountInfo,
    meter: unknown,
  ) {
    const fake = fakeQuery(messages, account, [], undefined, meter);
    const session = createClaudeAdapter({
      claudePath: '/usr/local/bin/claude',
      pluginDir: '/harness',
      logger: silentLogger,
      query: fake.query,
      allowUnsandboxed: true,
      stopGraceMs: 1_000,
      signInCheck: () => Promise.resolve('signed_in'),
    }).open(spec);
    const events = await drainUntil(session, (seen) =>
      seen.some((e) => e.type === 'turn_complete' || e.type === 'ended'),
    );
    return { events: events.map((e) => e.type), fake };
  }

  it('is read before the prompt and again before the turn ends, on a plan only', async () => {
    const plan: LaneSessionSpec = {
      ...keyedSpec(),
      account: { ...keyedSpec().account, kind: 'claude_subscription', label: 'Claude plan' },
    };
    const onPlan = await runTurn(plan, [initMessage(), turn], planAccount, planMeter);
    expect(onPlan.fake.planReadsAt).toEqual([0, 1]);
    expect(onPlan.events.filter((t) => t === 'plan_usage' || t === 'turn_complete')).toEqual([
      'plan_usage',
      'plan_usage',
      'turn_complete',
    ]);

    const keyed = await runTurn(
      keyedSpec(),
      [initMessage('ANTHROPIC_API_KEY'), turn],
      { apiProvider: 'firstParty', apiKeySource: 'ANTHROPIC_API_KEY' },
      planMeter,
    );
    expect(keyed.fake.planReadsAt).toEqual([]);
    expect(keyed.events).toContain('turn_complete');
    expect(keyed.events).not.toContain('plan_usage');
  });
});

describe('a message sent while a command runs', () => {
  it('moves the command to the background once the message has waited, never one outside the sandbox', async () => {
    const clock = new ManualClock();
    const fake = fakeQuery([initMessage('ANTHROPIC_API_KEY')], {
      apiProvider: 'firstParty',
      apiKeySource: 'ANTHROPIC_API_KEY',
    });
    const session = createClaudeAdapter({
      claudePath: '/usr/local/bin/claude',
      pluginDir: '/harness',
      logger: silentLogger,
      query: fake.query,
      allowUnsandboxed: true,
      stopGraceMs: 1_000,
      signInCheck: () => Promise.resolve('signed_in'),
      clock,
    }).open(keyedSpec());
    const events: SessionEvent[] = [];
    const drained = (async () => {
      for await (const event of session.events) events.push(event);
    })();
    const deadline = Date.now() + 5_000;
    while (!events.some((e) => e.type === 'started') && Date.now() < deadline)
      await new Promise((resolve) => setImmediate(resolve));
    const runs = async (id: string, input: Record<string, unknown>): Promise<void> => {
      const call = {
        hook_event_name: 'PreToolUse',
        session_id: PROVIDER_SESSION,
        transcript_path: '/transcript.jsonl',
        cwd: '/repo',
        tool_name: 'Bash',
        tool_input: input,
        tool_use_id: id,
      } as const;
      for (const { hooks } of fake.options[0]?.hooks?.PreToolUse ?? [])
        for (const hook of hooks) await hook(call, id, { signal: new AbortController().signal });
    };
    await runs('toolu_tests', { command: 'pnpm test' });
    await runs('toolu_outside', { command: 'gh pr view', dangerouslyDisableSandbox: true });

    // 10db's own nudge carries no uuid: nobody waits for it, so the command is left as it is.
    session.send('Wrap up soon.');
    clock.advance(20_000);
    expect(fake.backgrounded).toEqual([]);

    session.send('Are you there?', [], randomUUID());
    clock.advance(MID_TURN_GRACE_MS - 1);
    expect(fake.backgrounded).toEqual([]);
    clock.advance(1);
    expect(fake.backgrounded).toEqual(['toolu_tests']);

    await session.stop();
    await drained;
  });
});

describe('a message sent into a turn that goes on without answering it', () => {
  it('holds the turn at its end until the session has replied, and keeps both last messages', async () => {
    const fake = fakeQuery([initMessage('ANTHROPIC_API_KEY')], {
      apiProvider: 'firstParty',
      apiKeySource: 'ANTHROPIC_API_KEY',
    });
    const session = createClaudeAdapter({
      claudePath: '/usr/local/bin/claude',
      pluginDir: '/harness',
      logger: silentLogger,
      query: fake.query,
      allowUnsandboxed: true,
      stopGraceMs: 1_000,
      signInCheck: () => Promise.resolve('signed_in'),
    }).open(keyedSpec());
    const events: SessionEvent[] = [];
    const drained = (async () => {
      for await (const event of session.events) events.push(event);
    })();
    const seen = async (type: SessionEvent['type']): Promise<void> => {
      await vi.waitFor(
        () => {
          expect(events.map((e) => e.type)).toContain(type);
        },
        { timeout: 20_000 },
      );
    };
    const stopping = async (lastWords: string): Promise<unknown> => {
      const input = {
        hook_event_name: 'Stop',
        session_id: PROVIDER_SESSION,
        transcript_path: '/transcript.jsonl',
        cwd: '/repo',
        stop_hook_active: false,
        last_assistant_message: lastWords,
      } as const;
      const [hook] = fake.options[0]?.hooks?.Stop?.[0]?.hooks ?? [];
      return hook?.(input, undefined, { signal: new AbortController().signal });
    };
    await seen('started');

    session.send('Does it cover the footer?', [], randomUUID());
    await vi.waitFor(
      () => {
        expect(JSON.stringify(fake.inputs.at(-1)?.message)).toContain('Reply to it');
      },
      { timeout: 20_000 },
    );
    fake.say(toolResultMessage('toolu_1', 'ok'));
    fake.say(assistantMessage([toolUseBlock('Bash', { command: 'ls' })], undefined, 'msg_2'));
    await seen('tool_call');

    const held = await stopping('Done.');
    expect(held).toMatchObject({ decision: 'block' });
    expect(JSON.stringify(held)).toContain('> Does it cover the footer?');
    fake.say(resultMessage({ input: 1, output: 1, costUsd: 0, text: 'Yes, both.' }));
    await seen('turn_complete');
    expect(events.find((e) => e.type === 'turn_complete')).toMatchObject({
      text: 'Done.\n\nYes, both.',
    });
    expect(await stopping('Yes, both.')).toEqual({});

    await session.stop();
    await drained;
  });
});

describe("a chat's guard hook", () => {
  it("names each call's id, which its answer to the same call is matched by", async () => {
    const seen: ShapeToolRequest[] = [];
    const { profile: _lane, ...spec } = keyedSpec();
    const fake = fakeQuery([initMessage('ANTHROPIC_API_KEY')], {
      apiProvider: 'firstParty',
      apiKeySource: 'ANTHROPIC_API_KEY',
    });
    const session = createClaudeAdapter({
      claudePath: '/usr/local/bin/claude',
      pluginDir: '/harness',
      logger: silentLogger,
      query: fake.query,
      stopGraceMs: 1_000,
      signInCheck: () => Promise.resolve('signed_in'),
    }).open({
      ...spec,
      profile: {
        kind: 'explore',
        systemPrompt: '',
        tools: [],
        allowedTools: [],
        disallowedTools: [],
        agents: {},
      },
      preToolUse: (req) => {
        seen.push(req);
        return { decision: 'ask', reason: 'This tool sends work to GitHub.' };
      },
    });
    await drainUntil(session, () => fake.inputs.length > 0);
    const call = {
      hook_event_name: 'PreToolUse',
      session_id: PROVIDER_SESSION,
      transcript_path: '/transcript.jsonl',
      cwd: '/repo',
      tool_name: 'mcp__10db__push_branch',
      tool_input: {},
      tool_use_id: 'toolu_push',
    } as const;
    for (const { hooks } of fake.options[0]?.hooks?.PreToolUse ?? [])
      for (const hook of hooks)
        await hook(call, call.tool_use_id, { signal: new AbortController().signal });
    expect(seen).toMatchObject([
      { toolName: 'mcp__10db__push_branch', toolUseId: 'toolu_push', agentId: undefined },
    ]);
  });
});
