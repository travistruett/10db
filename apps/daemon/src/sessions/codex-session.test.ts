import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AccountKind, DeniedBy, JudgeKind, mintId, Provider } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { testPolicy } from '../../test/fixtures';
import { BRANCH_RUNS_INSIDE, CHAT_TURN_ENDED, judgeChatCall, type ChatPlace } from '../chat';
import { ManualClock } from '../clock';
import { createLogger, silentLogger } from '../log';
import type { LaneSandboxSpec } from '../sandbox';
import type { ShapeAccess } from '../shape';
import { laneSandboxSpec } from './claude-test-support';
import { CODEX_HOOK_TIMEOUT_SECONDS, codexHomes } from './codex-home';
import { startCodexSession, type CodexSessionDeps } from './codex-session';
import { fakeAppServer, type FakeAppServer } from './codex-test-support';
import type { SignInState } from './sign-in-check';
import type { StdioChild } from './stdio-rpc';
import {
  SessionEndReason,
  type AgentSessionSpec,
  type LaneSessionSpec,
  type SessionEvent,
  type SessionHandle,
  type ToolDecision,
  type ToolRequest,
} from './types';
import { CODEX_VERIFIED_ON } from '../environment';

const THREAD = {
  thread: { id: 'thr-1' },
  model: 'gpt-5.6-sol',
  activePermissionProfile: { id: 'lane' },
};

const FINE = {
  initialize: { userAgent: `codex/${CODEX_VERIFIED_ON}`, codexHome: '/h/codex' },
  'account/read': {
    account: { type: 'chatgpt', email: 'me@example.com', planType: 'pro' },
    requiresOpenaiAuth: true,
  },
  'account/rateLimits/read': {
    rateLimits: { limitId: 'codex', primary: { usedPercent: 12 } },
    accountId: 'ws-1',
  },
  'config/read': {
    layers: [
      { name: { type: 'user' }, disabledReason: null },
      { name: { type: 'project' }, disabledReason: 'the project is not trusted' },
    ],
  },
  // The home's own guard hook, trusted.
  'hooks/list': () => {
    const source = join(codexHome, 'config.toml');
    return {
      data: [
        {
          cwd: '/c',
          hooks: [
            {
              key: `${source}:pre_tool_use:0:0`,
              eventName: 'preToolUse',
              enabled: true,
              currentHash: 'sha256:abc',
              trustStatus: 'trusted',
              sourcePath: source,
              source: 'user',
              timeoutSec: CODEX_HOOK_TIMEOUT_SECONDS,
            },
          ],
        },
      ],
    };
  },
  'thread/start': THREAD,
  'thread/resume': THREAD,
  'turn/start': { turn: { id: 'turn-1', status: 'inProgress' } },
};

const sandbox = laneSandboxSpec({
  checkout: '/w/lane',
  shellEnv: { PATH: '/usr/bin', TMPDIR: '/tmp/lane-1' },
  askRules: [],
});

let root: string;
let checkout: string;
let codexHome: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'codex-session-'));
  checkout = join(root, 'checkout');
  codexHome = join(await realpath(root), 'account-home');
  await mkdir(checkout);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const CHAT_PROFILE = {
  kind: 'explore',
  judge: JudgeKind.Tendb,
  systemPrompt: 'You are a chat.',
  tools: [],
  allowedTools: [],
  disallowedTools: [],
  agents: {},
} as const;

function specOf(over: Partial<LaneSessionSpec> = {}): LaneSessionSpec {
  return {
    sessionId: mintId('Session'),
    conversationId: null,
    policy: testPolicy(),
    profile: {
      kind: 'lane',
      workstreamId: mintId('Workstream'),
      sequence: 1,
      allowedTools: [],
    },
    cwd: checkout,
    prompt: 'Do the task',
    model: 'gpt-5.6-sol',
    effort: 'low',
    resumeProviderSessionId: null,
    env: { PATH: '/opt/homebrew/bin:/usr/bin', CODEX_HOME: codexHome },
    account: {
      accountId: mintId('Account'),
      label: 'ChatGPT plan',
      kind: AccountKind.CodexSignin,
      harness: Provider.Codex,
      identity: 'me@example.com · ws-1',
    },
    projectMcpServers: {},
    yourMcpServers: {},
    sandbox,
    mcp: { url: 'http://127.0.0.1:7777/mcp', token: 'tok-secret-1', toolTimeoutMs: 905_000 },
    preToolUse: () => ({ decision: 'allow' }),
    canUseTool: () => Promise.resolve({ behavior: 'allow' }),
    ...over,
  };
}

function depsOf(server: FakeAppServer): CodexSessionDeps {
  return {
    codexPath: '/opt/homebrew/bin/codex',
    logger: silentLogger,
    spawn: server.spawn,
    clock: new ManualClock(),
    socketDir: join(root, 'run'),
    signInCheck: () => Promise.resolve<SignInState>('signed_out'),
    homes: codexHomes(),
  };
}

async function firstEvent(handle: SessionHandle): Promise<SessionEvent | undefined> {
  for await (const event of handle.events) return event;
  return undefined;
}

const methods = (server: FakeAppServer): (string | undefined)[] =>
  server.sent().map((r) => r.method);

describe('a Codex session', () => {
  it('a read-only explore session denies the secret files of the checkout, nested ones too', async () => {
    await mkdir(join(checkout, 'app'));
    await writeFile(join(checkout, '.env'), 'K=1\n');
    await writeFile(join(checkout, 'app', '.env.local'), 'K=2\n');
    const server = fakeAppServer({ ...FINE });
    const handle = startCodexSession(
      {
        ...specOf({ sandbox: null }),
        profile: CHAT_PROFILE,
      },
      depsOf(server),
    );
    expect(await firstEvent(handle)).toMatchObject({ type: 'started' });
    const started = server.sent().find((r) => r.method === 'thread/start')?.params;
    // The fake's record of what the client sent: the shape is the client's own.
    const config = (started as { config: Record<string, unknown> }).config;
    const lane = (config['permissions'] as Record<string, Record<string, unknown>>)['lane'];
    const filesystem = lane?.['filesystem'] as Record<string, string>;
    const real = await realpath(checkout);
    expect(filesystem[join(real, '.env')]).toBe('deny');
    expect(filesystem[join(real, 'app', '.env.local')]).toBe('deny');
    expect(filesystem[real]).toBe('read');
    await handle.stop();
  });

  it('turns off all but one of the skills Codex lists under one name, a command first, and says why', async () => {
    const commands = join(root, 'codex-commands');
    await mkdir(commands);
    const listed = (name: string, path: string, scope = 'user') => ({
      name,
      path,
      scope,
      enabled: true,
    });
    // Codex lists real paths, and a command's can sort before the skill's.
    const command = join(await realpath(commands), 'ship/SKILL.md');
    const server = fakeAppServer({
      ...FINE,
      'skills/extraRoots/set': {},
      'skills/list': {
        data: [
          {
            skills: [
              listed('ship', command),
              listed('ship', '/home/skills/not-ship/SKILL.md'),
              listed('twin', '/home/skills/one/SKILL.md'),
              listed('twin', '/home/skills/two/SKILL.md'),
              listed('writer', '/codex/skills/.system/writer/SKILL.md', 'system'),
              listed('writer', '/home/skills/writer/SKILL.md'),
              listed('project:twin', '/setup/project/skills/twin/SKILL.md'),
            ],
          },
        ],
      },
    });
    const handle = startCodexSession(
      specOf({ setup: { plugins: [], skillRoots: [commands], skillOverrides: {} } }),
      depsOf(server),
    );
    expect(await firstEvent(handle)).toMatchObject({ type: 'started' });
    await vi.waitFor(
      () => {
        expect(methods(server)).toContain('turn/start');
      },
      { timeout: 20_000 },
    );
    const sent = (method: string) => server.sent().find((r) => r.method === method)?.params;
    const off = [command, '/home/skills/two/SKILL.md', '/codex/skills/.system/writer/SKILL.md'];
    expect(sent('thread/start')).toMatchObject({
      config: {
        skills: {
          include_instructions: true,
          config: off.map((path) => ({ path, enabled: false })),
        },
      },
    });
    const prompt = JSON.stringify(sent('turn/start'));
    expect(prompt).toContain(
      '/home/skills/two/SKILL.md: Codex lists it as `twin`, the same name as /home/skills/one/SKILL.md',
    );
    expect(prompt).toContain('Do the task');
    await handle.stop();
  });

  describe('a command its sandbox blocked', () => {
    const GRANULAR = {
      granular: {
        sandbox_approval: true,
        rules: false,
        skill_approval: false,
        request_permissions: false,
        mcp_elicitations: false,
      },
    };
    const COMMAND = 'touch /Users/builder/outside.txt';
    const chatSandbox: LaneSandboxSpec = {
      ...sandbox,
      settings: { ...sandbox.settings, allowUnsandboxedCommands: true },
    };
    const access: ShapeAccess = {
      checkout: '/repo',
      home: '/home',
      protectedReads: [],
      filesDir: '/files',
      sandboxRoots: [],
      unsandboxed: 'ask',
    };
    const place = (where: 'here' | 'branch', holds: boolean): ChatPlace => ({
      place: where,
      holds: () => holds,
      current: () => true,
      writable: true,
      heldBy: () => null,
      root: '/repo',
      checkout: '/repo',
      notes: null,
      firstChange: () => undefined,
    });
    const NOTE = 'No: write it inside the checkout.';

    interface Row {
      readonly lane: boolean;
      readonly reviewer: string;
      readonly preToolUse?: LaneSessionSpec['preToolUse'];
      readonly canUseTool?: (req: ToolRequest) => Promise<ToolDecision>;
      readonly decision: 'accept' | 'decline' | 'error' | 'refused';
      /** What a steer into the turn says, when the decline is told to the chat. */
      readonly steer: string | null;
      readonly asked: boolean;
    }

    it.each<[string, Row]>([
      [
        'the builder allows: accepted, after the card saw the flagged command',
        { lane: false, reviewer: 'user', decision: 'accept', steer: null, asked: true },
      ],
      [
        "the builder denies with a note: declined, and the chat is told the builder's note",
        {
          lane: false,
          reviewer: 'user',
          canUseTool: () =>
            Promise.resolve({ behavior: 'deny', message: NOTE, by: DeniedBy.Builder }),
          decision: 'decline',
          steer: NOTE,
          asked: true,
        },
      ],
      [
        'a chat on its own branch: declined with the reason, and no card',
        {
          lane: false,
          reviewer: 'user',
          preToolUse: (call) => judgeChatCall(call, access, place('branch', true)),
          decision: 'decline',
          steer: BRANCH_RUNS_INSIDE,
          asked: false,
        },
      ],
      [
        'a chat whose turn no longer holds the checkout: declined with the reason, and no card',
        {
          lane: false,
          reviewer: 'user',
          preToolUse: (call) => judgeChatCall(call, access, place('here', false)),
          decision: 'decline',
          steer: CHAT_TURN_ENDED,
          asked: false,
        },
      ],
      [
        'a thread that would hand escalations to a model reviewer never starts',
        { lane: false, reviewer: 'auto_review', decision: 'refused', steer: null, asked: false },
      ],
      [
        'a lane keeps approvals off and answers no escalation',
        { lane: true, reviewer: 'user', decision: 'error', steer: null, asked: false },
      ],
    ])('%s', async (_name, row) => {
      const asked: ToolRequest[] = [];
      const thread = { ...THREAD, approvalsReviewer: row.reviewer };
      const server = fakeAppServer({
        ...FINE,
        'thread/start': thread,
        'thread/resume': thread,
        'turn/steer': {},
      });
      // A lane gets the same sandbox as the chat, so only the session's kind keeps its approvals off.
      const lane = specOf({
        sandbox: chatSandbox,
        ...(row.preToolUse === undefined ? {} : { preToolUse: row.preToolUse }),
        canUseTool: (req) => {
          asked.push(req);
          return row.canUseTool?.(req) ?? Promise.resolve({ behavior: 'allow' });
        },
      });
      const handle = startCodexSession(
        row.lane ? lane : { ...lane, profile: CHAT_PROFILE },
        depsOf(server),
      );
      const first = await firstEvent(handle);
      if (row.decision === 'refused') {
        expect(first).toMatchObject({ type: 'ended', reason: SessionEndReason.SandboxRefused });
        return;
      }
      await vi.waitFor(
        () => {
          expect(methods(server)).toContain('turn/start');
        },
        { timeout: 20_000 },
      );
      const policyOf = (method: string): unknown =>
        Reflect.get(
          Object(server.sent().find((r) => r.method === method)?.params),
          'approvalPolicy',
        );
      const reviewerOf = (method: string): unknown =>
        Reflect.get(
          Object(server.sent().find((r) => r.method === method)?.params),
          'approvalsReviewer',
        );
      for (const method of ['thread/start', 'turn/start']) {
        expect(policyOf(method)).toEqual(row.lane ? 'never' : GRANULAR);
        expect(reviewerOf(method)).toBe(row.lane ? undefined : 'user');
      }
      // Codex refuses a granular policy from a client that didn't declare `experimentalApi`.
      expect(server.sent().find((r) => r.method === 'initialize')?.params).toMatchObject({
        capabilities: { experimentalApi: true },
      });
      const reply = await server.request('item/commandExecution/requestApproval', {
        threadId: 'thr-1',
        turnId: 'turn-1',
        itemId: 'call-7',
        kind: 'command',
        startedAtMs: 1,
        environmentId: null,
        command: COMMAND,
        cwd: checkout,
        reason: 'It writes the file the builder asked for.',
      });
      if (row.decision === 'error') {
        expect(reply).toMatchObject({ error: { code: -32601 } });
      } else {
        expect(reply).toMatchObject({ result: { decision: row.decision } });
      }
      expect(asked.length).toBe(row.asked ? 1 : 0);
      if (row.asked)
        expect(asked[0]).toMatchObject({
          toolName: 'Bash',
          input: { command: COMMAND, dangerouslyDisableSandbox: true },
          toolUseId: 'call-7',
          cwd: checkout,
        });
      const steers = (): string[] =>
        server
          .sent()
          .filter((r) => r.method === 'turn/steer')
          .map((r) => JSON.stringify(r.params));
      if (row.steer === null) {
        expect(steers()).toEqual([]);
      } else {
        const said = row.steer;
        await vi.waitFor(
          () => {
            expect(steers().some((s) => s.includes(said))).toBe(true);
          },
          { timeout: 20_000 },
        );
      }
      await handle.stop();
    });
  });

  it('gives a message sent into a turn that never answered it one more turn before the turn ends', async () => {
    let turns = 0;
    const server = fakeAppServer({
      ...FINE,
      'turn/start': () => ({ turn: { id: `turn-${String((turns += 1))}`, status: 'inProgress' } }),
      'turn/steer': {},
    });
    const handle = startCodexSession(specOf(), depsOf(server));
    const events: SessionEvent[] = [];
    const drained = (async () => {
      for await (const event of handle.events) events.push(event);
    })();
    const sent = (method: string): string[] =>
      server
        .sent()
        .filter((r) => r.method === method)
        .map((r) => JSON.stringify(r.params));
    const until = async (method: string, count: number): Promise<void> => {
      await vi.waitFor(
        () => {
          expect(sent(method)).toHaveLength(count);
        },
        { timeout: 20_000 },
      );
    };
    const turn = (status: 'inProgress' | 'completed', id: string): unknown => ({
      threadId: 'thr-1',
      turn: { id, status },
    });
    const item = (turnId: string, value: Record<string, unknown>): unknown => ({
      threadId: 'thr-1',
      turnId,
      item: value,
      startedAtMs: 1,
    });
    await until('turn/start', 1);
    server.notify('turn/started', turn('inProgress', 'turn-1'));

    const uuid = '01a2c496-0000-7000-8000-000000000001';
    handle.send('Does it cover the footer?', [], uuid);
    await until('turn/steer', 1);
    expect(sent('turn/steer')[0]).toContain('Reply to it');
    server.notify(
      'item/completed',
      item('turn-1', { type: 'userMessage', id: 'item-1', clientId: uuid }),
    );
    server.notify(
      'item/started',
      item('turn-1', {
        type: 'commandExecution',
        id: 'item-2',
        command: 'ls',
        status: 'inProgress',
      }),
    );
    server.notify(
      'item/completed',
      item('turn-1', { type: 'agentMessage', id: 'item-3', text: 'Done.' }),
    );
    server.notify('turn/completed', turn('completed', 'turn-1'));

    await until('turn/start', 2);
    expect(sent('turn/start')[1]).toContain('> Does it cover the footer?');
    server.notify('turn/started', turn('inProgress', 'turn-2'));
    server.notify(
      'item/completed',
      item('turn-2', { type: 'agentMessage', id: 'item-4', text: 'Yes, both.' }),
    );
    server.notify('turn/completed', turn('completed', 'turn-2'));

    const ends = (): SessionEvent[] => events.filter((e) => e.type === 'turn_complete');
    await vi.waitFor(
      () => {
        expect(ends()).not.toHaveLength(0);
      },
      { timeout: 20_000 },
    );
    expect(ends()).toMatchObject([{ text: 'Done.\n\nYes, both.' }]);
    await handle.stop();
    await drained;
  });

  describe("an OpenRouter account's key", () => {
    const KEY = 'sk-or-made-up-key';
    const openRouter = {
      ...FINE,
      'account/read': { account: null, requiresOpenaiAuth: false },
    };
    const keyedSpec = (): LaneSessionSpec =>
      specOf({
        env: {
          PATH: '/usr/bin',
          CODEX_HOME: codexHome,
          OPENROUTER_API_KEY: KEY,
          GH_TOKEN: 'made-up-login-token',
        },
        account: {
          accountId: mintId('Account'),
          label: 'OpenRouter',
          kind: AccountKind.OpenRouter,
          harness: Provider.Codex,
          identity: null,
        },
      });
    const fullAccessSpec = (): AgentSessionSpec => ({
      ...keyedSpec(),
      sandbox: null,
      profile: CHAT_PROFILE,
      fullAccess: {
        permissionMode: 'default',
        apiKeyHelper: null,
        scrub: false,
        ownSetup: true,
      },
    });

    /** Starts `spec` and reports the env Codex was spawned with and the config of its thread. */
    const startOf = async (spec: AgentSessionSpec, script: object = openRouter) => {
      const server = fakeAppServer({ ...script });
      let env: Readonly<Record<string, string>> = {};
      const handle = startCodexSession(spec, {
        ...depsOf(server),
        spawn: (path, spawned) => {
          env = spawned;
          return server.spawn(path, spawned);
        },
      });
      expect(await firstEvent(handle)).toMatchObject({ type: 'started' });
      const started = server.sent().find((r) => r.method === 'thread/start')?.params;
      await handle.stop();
      // The fake's record of what the client sent: the shape is the client's own.
      return { env, config: (started as { config: Record<string, unknown> }).config };
    };

    const headers = {
      model_providers: { openrouter: { http_headers: { Authorization: `Bearer ${KEY}` } } },
      mcp_servers: { '10db': { http_headers: { Authorization: 'Bearer tok-secret-1' } } },
    };

    it('reaches Codex with the token in the thread config, and in no environment', async () => {
      const lane = await startOf(keyedSpec());
      expect(lane.config).toMatchObject(headers);
      expect(JSON.stringify(lane.env)).not.toMatch(/sk-or-made-up-key|tok-secret-1/);
      expect(lane.env).not.toHaveProperty('GH_TOKEN');
      expect(lane.env['CODEX_HOME']).toBe(codexHome);

      // A Full access chat's shell is the builder's own, login tokens included; the account's key is not.
      const full = await startOf(fullAccessSpec());
      expect(full.config).toMatchObject(headers);
      expect(full.env['GH_TOKEN']).toBe('made-up-login-token');
      expect(JSON.stringify(full.env)).not.toMatch(/sk-or-made-up-key|tok-secret-1/);
    });

    it("leaves the builder's own OpenRouter key alone on a ChatGPT account", async () => {
      const chatGpt = { account: specOf().account };
      const lane = await startOf({ ...keyedSpec(), ...chatGpt }, FINE);
      const full = await startOf({ ...fullAccessSpec(), ...chatGpt }, FINE);
      for (const { config } of [lane, full]) expect(config).not.toHaveProperty('model_providers');
      expect(JSON.stringify([lane.env, lane.config, full.config])).not.toContain(KEY);
      // The chat's shell is the builder's own, so what they exported stays.
      expect(full.env['OPENROUTER_API_KEY']).toBe(KEY);
    });

    it('stays out of the events and the log when Codex refuses the config and quotes it', async () => {
      const server = fakeAppServer({
        ...openRouter,
        'thread/start': {
          error: {
            code: -32600,
            message: `invalid type: string "Bearer ${KEY}", or string "Bearer tok-secret-1"`,
          },
        },
      });
      const lines: string[] = [];
      const logger = createLogger({
        level: 'debug',
        destination: {
          write: (line: string) => {
            lines.push(line);
          },
        },
      });
      const events: SessionEvent[] = [];
      for await (const event of startCodexSession(keyedSpec(), { ...depsOf(server), logger })
        .events)
        events.push(event);
      const said = JSON.stringify(events) + lines.join('');
      expect(said).toContain('Bearer [hidden]');
      expect(said).not.toMatch(/sk-or-made-up-key|tok-secret-1/);
    });

    it('stays out of the message when Codex prints the config and exits', async () => {
      const server = fakeAppServer({
        ...openRouter,
        'thread/start': () => {
          child?.stderr.push(`bad header "Bearer ${KEY.slice(0, 8)}`);
          child?.stderr.push(`${KEY.slice(8)}" or "Bearer tok-secret-1"\n`);
          setImmediate(() => child?.kill('SIGKILL'));
          return new Promise(() => undefined);
        },
      });
      let child: StdioChild | undefined;
      const handle = startCodexSession(keyedSpec(), {
        ...depsOf(server),
        spawn: (path, env) => (child = server.spawn(path, env)),
      });
      const ended = JSON.stringify(await firstEvent(handle));
      expect(ended).toContain('Bearer [hidden]');
      expect(ended).not.toMatch(/sk-or-made|made-up-key|tok-secret-1/);
    });
  });

  it("a lane's thread takes the builder's feature switches under 10db's own", async () => {
    const server = fakeAppServer({ ...FINE });
    const listed = ['code_mode', 'hooks', 'network_proxy', 'apps'];
    const handle = startCodexSession(
      specOf({
        harnessSettings: {
          features: { code_mode: true, hooks: false, network_proxy: false, gone_feature: true },
        },
      }),
      { ...depsOf(server), featureNames: () => Promise.resolve(new Set(listed)) },
    );
    expect(await firstEvent(handle)).toMatchObject({ type: 'started' });
    const started = server.sent().find((r) => r.method === 'thread/start')?.params;
    // The fake's record of what the client sent: the shape is the client's own.
    const config = (started as { config: Record<string, unknown> }).config;
    // The builder's switch is on, 10db's guard hook and proxy stay on, and a name Codex doesn't list is left out.
    expect(config['features']).toEqual({
      code_mode: true,
      hooks: true,
      network_proxy: true,
      apps: false,
    });
    await handle.stop();
  });

  it('an account read whose answer fails the schema ends the start as a wait, not a failure', async () => {
    const server = fakeAppServer({ ...FINE, 'account/read': { account: 42 } });
    const handle = startCodexSession(specOf(), {
      ...depsOf(server),
      signInCheck: () => Promise.resolve<SignInState>('signed_in'),
    });
    expect(await firstEvent(handle)).toMatchObject({
      type: 'ended',
      reason: SessionEndReason.Error,
      beforeFirstTurn: true,
      noPrompt: true,
    });
  });
});
