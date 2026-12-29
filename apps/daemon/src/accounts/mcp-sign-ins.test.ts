import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import {
  AccountKind,
  EventType,
  McpSignInChangedData,
  McpSignInState,
  yourMcpServerKey,
  YourMcpSource,
  type AccountId,
  type DaemonEvent,
} from '@10db/contracts';
import { createTestStore, getAccountRow, seedAccount, seedProject, type Store } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryKeychain } from '../../test/fixtures';
import { createAccountLists } from '../catalogue';
import { ManualClock } from '../clock';
import { createLauncher } from '../environment';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { silentLogger } from '../log';
import type { YourMcpPlan } from '../session-setup';
import { createCodexAdapter, FakeAdapter } from '../sessions';
import { createListRefresh } from './list-refresh';
import { createMcpSignIns, type McpSignIns } from './mcp-sign-ins';
import { createAccountPreparer } from './preparer';
import { createStartGate } from './start-gate';

const NO_EXTRAS = {
  enabledTools: null,
  disabledTools: [],
  startupTimeoutSec: null,
  toolTimeoutSec: null,
  oauth: null,
  scopes: null,
  oauthResource: null,
  unused: [],
} as const;
const remote = (name: string, headers: Record<string, string> | null) => ({
  key: yourMcpServerKey(YourMcpSource.ClaudeJson, name),
  claudeName: null,
  type: 'http' as const,
  url: `https://${name}.example/mcp`,
  headers,
  oauth: null,
  codex: NO_EXTRAS,
});
const planOf = (remotes: YourMcpPlan['remote']): YourMcpPlan => ({
  stdio: {},
  remote: remotes,
  leftOut: [],
  connectorsOn: true,
  connectorsOff: [],
});
const LINEAR = remote('linear', null);

let store: Store;
let close: () => void;
let state: StateStore;
let clock: ManualClock;
let adapter: FakeAdapter;
let events: DaemonEvent[];
let plans: readonly YourMcpPlan[];
let codexId: AccountId;

const launcher = () =>
  createLauncher({
    base: () => ({ PATH: '/bin' }),
    clientApp: 'test',
    keychain: createMemoryKeychain(),
  });

function service(): McpSignIns {
  return createMcpSignIns({
    state,
    adapter,
    launcher: launcher(),
    clock,
    plans: () => plans,
    logger: silentLogger,
  });
}

beforeEach(() => {
  clock = new ManualClock();
  ({ store, close } = createTestStore(() => clock.now()));
  const bus = createEventBus();
  events = [];
  bus.subscribe((event) => events.push(event));
  state = createStateStore(store, bus);
  adapter = new FakeAdapter({});
  plans = [planOf({ linear: LINEAR })];
  codexId = seedAccount(store, { kind: AccountKind.CodexSignin, label: 'ChatGPT plan' }).id;
  events.length = 0;
});
afterEach(() => {
  close();
});

const changes = () =>
  events
    .filter((e) => e.type === EventType.McpSignInChanged)
    .map((e) => McpSignInChangedData.parse(e.data).state);

describe('a sign-in', () => {
  const key = LINEAR.key;

  it('never puts a url in an event', async () => {
    const signIns = service();
    await signIns.start({ accountId: codexId, key });
    adapter.completeMcpSignIn('linear', true);
    await vi.waitFor(
      () => {
        expect(changes()).toContain(McpSignInState.SignedIn);
      },
      { timeout: 20_000 },
    );
    expect(JSON.stringify(events)).not.toContain('https://');
  });

  it('reads signed in to a list whose status read was under way when it ended', async () => {
    let release: () => void = () => undefined;
    adapter.mcpAuthGate = new Promise((resolve) => {
      release = resolve;
    });
    const signIns = service();
    const listing = signIns.list();
    const started = signIns.start({ accountId: codexId, key });
    await vi.waitFor(
      () => {
        expect(adapter.mcpSignIns).toHaveLength(1);
      },
      { timeout: 20_000 },
    );
    adapter.completeMcpSignIn('linear', true);
    await vi.waitFor(
      () => {
        expect(changes()).toContain(McpSignInState.SignedIn);
      },
      { timeout: 20_000 },
    );
    release();
    expect((await listing).rows.map((row) => row.state)).toEqual([McpSignInState.SignedIn]);
    await started;
  });
});

/** A Codex process that reads the start and never answers it; only SIGKILL ends it. */
function silentCodex() {
  const exits: ((code: number | null) => void)[] = [];
  const child = {
    pid: 4242,
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: (signal?: NodeJS.Signals) => {
      if (signal === 'SIGKILL') for (const exit of exits) exit(null);
      return true;
    },
    once: (_event: 'exit', listener: (code: number | null) => void) => exits.push(listener),
  };
  let asked = false;
  child.stdin.on('data', () => {
    asked = true;
  });
  return { child, asked: () => asked };
}

describe('shutting down', () => {
  it('does not wait out the start of a Codex that is slow to answer', async () => {
    const codexHome = mkdtempSync(join(tmpdir(), '10db-sign-in-'));
    const spawned: ReturnType<typeof silentCodex>[] = [];
    const codex = createCodexAdapter({
      codexPath: '/codex',
      logger: silentLogger,
      clock,
      spawn: () => {
        const slow = silentCodex();
        spawned.push(slow);
        return slow.child;
      },
    });
    adapter.startMcpSignIn = (spec) =>
      codex.startMcpSignIn({ ...spec, env: { ...spec.env, CODEX_HOME: codexHome } });
    const signIns = service();
    const lists = createListRefresh({
      state,
      clock,
      adapter: codex,
      launcher: launcher(),
      startGate: createStartGate(),
      lists: createAccountLists({ state, clock, catalogue: () => null, logger: silentLogger }),
      dataDir: codexHome,
      fetch,
      logger: silentLogger,
    });
    const flagged: unknown[] = [];
    const preparer = createAccountPreparer({
      state,
      clock,
      inbox: {
        flag: (card) => {
          flagged.push(card);
          throw new Error('no card is raised here');
        },
      },
      adapter: codex,
      lists: createAccountLists({ state, clock, catalogue: () => null, logger: silentLogger }),
      launcher: launcher(),
      startGate: createStartGate(),
      dataDir: codexHome,
      logger: silentLogger,
      onReady: () => undefined,
    });
    const reading = lists.readOne(codexId);
    const started = signIns.start({ accountId: codexId, key: LINEAR.key });
    preparer.prepare(getAccountRow(state.db, codexId), seedProject(store).id);
    await vi.waitFor(
      () => {
        expect(spawned.filter((slow) => slow.asked())).toHaveLength(3);
      },
      { timeout: 20_000 },
    );
    const began = clock.now().getTime();
    let stopped = false;
    preparer.stop();
    const stopping = Promise.all([lists.stop(), signIns.stopAll(), preparer.idle()]).then(() => {
      stopped = true;
    });
    await vi.waitFor(
      () => {
        clock.advance(500);
        expect(stopped).toBe(true);
      },
      { timeout: 20_000 },
    );
    expect(clock.now().getTime() - began).toBeLessThan(5_000);
    // A probe stopped by the quit says nothing about the account: no sign-in card.
    expect(flagged).toEqual([]);
    await stopping;
    await started;
    await reading;
    rmSync(codexHome, { recursive: true, force: true });
  });
});

describe('which servers a sign-in matters for', () => {
  it('leaves out only a server that sends its own Authorization header', async () => {
    const figma = remote('figma', { 'X-Figma-Plugin-Bundle': 'claude-code/1.0' });
    const keyed = remote('keyed', { authorization: 'Bearer secret' });
    plans = [planOf({ figma, keyed })];
    const listed = await service().list();
    expect(listed.candidates).toEqual([figma.key]);
    expect(listed.rows.map((row) => row.name)).toEqual(['figma']);
  });

  it('lists and signs in a server only a project override turns on', async () => {
    plans = [planOf({}), planOf({ linear: LINEAR })];
    const signIns = service();
    const listed = await signIns.list();
    expect(listed.rows.map((row) => row.key)).toEqual([LINEAR.key]);
    await expect(signIns.start({ accountId: codexId, key: LINEAR.key })).resolves.toBeDefined();
  });
});
