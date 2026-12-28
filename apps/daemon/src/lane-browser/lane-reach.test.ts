import { spawn, type ChildProcess } from 'node:child_process';
import { AppUrl, StepRole, type CopyId } from '@10db/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { ManualClock, systemClock } from '../clock';
import { systemProcessTable, type ProcessMember } from '../sandbox';
import {
  laneProxyTarget,
  laneUrlTarget,
  pinnedUrlTarget,
  portVerdict,
  SIGNED_IN_APP_LOST,
  SIGNED_IN_PIN_REFUSAL,
  signedInPin,
  type PortJudgement,
  type PortReadings,
  type PortSession,
  type SignedInPin,
} from './lane-reach';
import { builderAppFor } from './builder-app';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ledgerMemberKeys } from '../sandbox';
import { createPortOwner, systemPortReaders, type PortReaders } from './port-owner';
import type { LaneBrowserSession } from './session';
import { freePort } from '../preview';

const port = (p: number) => ({ kind: 'port', port: p });
const refused = { kind: 'refused' };

describe('laneUrlTarget', () => {
  it.each<[string, string, object]>([
    ['http', 'http://localhost:3000/', port(3000)],
    ['https default port', 'https://localhost/', port(443)],
    ['http default port', 'http://127.0.0.1/x', port(80)],
    ['ipv6 loopback', 'http://[::1]:8080/', port(8080)],
    // `URL` lowers the host, so the uppercase spelling is the same name.
    ['uppercase localhost', 'http://LOCALHOST:3000/', port(3000)],
    ['file', 'file:///etc/passwd', refused],
    ['view-source', 'view-source:http://localhost:3000/', refused],
    ['chrome', 'chrome://settings', refused],
    ['filesystem', 'filesystem:http://localhost:3000/x', refused],
    ['javascript', 'javascript:alert(1)', refused],
    ['data', 'data:text/html,hi', refused],
    ['blob', 'blob:http://localhost:3000/x', refused],
    ['0.0.0.0', 'http://0.0.0.0:3000/', refused],
    ['127.0.0.2', 'http://127.0.0.2:3000/', refused],
    ['mapped ipv4', 'http://[::ffff:127.0.0.1]:3000/', refused],
    ['a localhost subdomain', 'http://app.localhost:3000/', refused],
    ['a decimal address', 'http://2130706433:3000/', refused],
    ['a hex address', 'http://0x7f.1:3000/', refused],
    ['a name', 'http://example.com/', refused],
    ['userinfo', 'http://user:pw@localhost:3000/', refused],
    ['port 0', 'http://localhost:0/', refused],
    ['not an address', 'localhost:3000', refused],
  ])('%s', (_name, raw, expected) => {
    expect(laneUrlTarget(raw)).toMatchObject(expected);
  });
});

describe('laneProxyTarget', () => {
  it.each<[string, string, string, object]>([
    ['CONNECT with a port', 'CONNECT', 'localhost:3000', port(3000)],
    ['CONNECT port 80 as written', 'CONNECT', '127.0.0.1:80', port(80)],
    ['CONNECT ipv6', 'CONNECT', '[::1]:5173', port(5173)],
    ['CONNECT without a port', 'CONNECT', 'localhost', refused],
    ['CONNECT to a name', 'CONNECT', 'example.com:443', refused],
    ['CONNECT with userinfo', 'CONNECT', 'a@localhost:3000', refused],
    ['absolute http', 'GET', 'http://localhost:3000/a?b=1', port(3000)],
    ['absolute http with userinfo', 'GET', 'http://u@localhost:3000/', refused],
    ['origin-form', 'GET', '/a', refused],
    ['absolute https', 'GET', 'https://localhost:3000/', refused],
  ])('%s', (_name, method, target, expected) => {
    expect(laneProxyTarget({ method, target })).toMatchObject(expected);
  });
});

const session = (over: Partial<PortSession> = {}): PortSession => ({
  members: new Set(['100:t0']),
  browserPids: new Set([900]),
  copy: '/work/copy',
  tempDir: '/work/tmp',
  registeredCheckouts: ['/home/me/app'],
  loopback: true,
  builderAppPort: null,
  laneMembers: new Set(),
  runtimeApp: null,
  runtimeMembers: new Set(),
  runtimePublisher: false,
  signedIn: false,
  ...over,
});
const chain = (...pids: [number, string][]) => pids.map(([pid, startedAt]) => ({ pid, startedAt }));
const mine = chain([200, 't1'], [100, 't0'], [1, 'x']);
const others = chain([300, 't2'], [250, 't9'], [1, 'x']);
type Readings = Omit<PortReadings, 'acceptors'> & { acceptors?: PortReadings['acceptors'] };
// Unless a row says otherwise, the acceptor is the process lsof showed listening.
const judge = (given: Readings, s: PortSession = session(), p = 3000): PortJudgement => {
  const readings: PortReadings = {
    ...given,
    acceptors:
      given.acceptors ??
      (given.listeners === 'unread' ? [] : given.listeners.map((l) => ({ chain: l.chain }))),
  };
  return portVerdict({
    port: p,
    daemonPort: 7433,
    proxyPorts: new Set([4444]),
    session: s,
    readings,
  });
};
const owned = (connectTo: string) => ({ kind: 'owned', connectTo });
const dir = (workingDir: string | null, hostIp: string) => ({ workingDir, hostIp });

describe('portVerdict: fixed refusals', () => {
  it('refuses the daemon and a proxy before reading', () => {
    expect(judge({ listeners: 'unread', compose: null }, session(), 7433)).toMatchObject(refused);
    expect(judge({ listeners: 'unread', compose: null }, session(), 4444)).toMatchObject({
      kind: 'refused',
      why: "4444 is a lane browser's proxy",
    });
  });
  it('says which reading failed or that nothing listens', () => {
    expect(judge({ listeners: 'unread', compose: null })).toMatchObject({
      why: 'the listeners on 3000 could not be read',
    });
    expect(judge({ listeners: [], compose: null })).toMatchObject({
      why: 'nothing listens on 3000',
    });
  });
});

describe('portVerdict: the ledger rule', () => {
  const listener = (address: string, c = mine) => ({ address, chain: c });
  it.each<[string, Readings, Partial<PortSession>, object]>([
    [
      'a chain reaching a member',
      { listeners: [listener('127.0.0.1')], compose: null },
      {},
      owned('127.0.0.1'),
    ],
    [
      'another session only',
      { listeners: [listener('127.0.0.1', others)], compose: null },
      {},
      refused,
    ],
    [
      'a browser pid in the chain',
      { listeners: [listener('127.0.0.1', chain([900, 'b'], [100, 't0']))], compose: null },
      {},
      refused,
    ],
    [
      'loopback off',
      { listeners: [listener('127.0.0.1')], compose: null },
      { loopback: false },
      refused,
    ],
    [
      'a pid reused with another start time',
      { listeners: [listener('127.0.0.1', chain([100, 'later']))], compose: null },
      {},
      refused,
    ],
    [
      'a member listener beside a non-member one',
      { listeners: [listener('127.0.0.1'), listener('*', others)], compose: null },
      {},
      { kind: 'refused', why: "3000 is shared with a server that isn't this lane's" },
    ],
    [
      'a wildcard lane listener beside an unseen 127.0.0.1 that accepts first',
      {
        listeners: [listener('*')],
        acceptors: [{ chain: chain([5, 'r'], [1, 'x']) }],
        compose: null,
      },
      {},
      { kind: 'refused', why: 'another process answers on port 3000' },
    ],
    [
      "a cluster child that accepts for its listening parent is the lane's own server",
      {
        listeners: [listener('*')],
        acceptors: [{ chain: chain([201, 't1'], [100, 't0']) }],
        compose: null,
      },
      {},
      owned('127.0.0.1'),
    ],
    [
      "a listener and a second holder that is not the lane's",
      {
        listeners: [listener('*')],
        acceptors: [{ chain: mine }, { chain: others }],
        compose: null,
      },
      {},
      refused,
    ],
    [
      'no acceptor in time',
      { listeners: [listener('127.0.0.1')], acceptors: 'unaccepted', compose: null },
      {},
      { kind: 'refused', why: '3000 did not accept in time' },
    ],
    [
      'a failed probe',
      { listeners: [listener('127.0.0.1')], acceptors: 'unread', compose: null },
      {},
      refused,
    ],
    [
      'before the probe',
      { listeners: [listener('*')], acceptors: 'pending', compose: null },
      {},
      { kind: 'probe', connectTo: '127.0.0.1' },
    ],
    [
      'a socket bound to another address',
      { listeners: [listener('192.168.1.5')], compose: null },
      {},
      refused,
    ],
    ['only ::1', { listeners: [listener('[::1]')], compose: null }, {}, owned('::1')],
    [
      'ipv4 and ::1',
      { listeners: [listener('[::1]'), listener('127.0.0.1')], compose: null },
      {},
      owned('127.0.0.1'),
    ],
    ['a wildcard', { listeners: [listener('*')], compose: null }, {}, owned('127.0.0.1')],
  ])('%s', (_name, readings, over, expected) => {
    expect(judge(readings, session(over))).toMatchObject(expected);
  });
});

describe('portVerdict: the compose rule', () => {
  const foreign = [{ address: '*', chain: others }];
  const loopbackForeign = [{ address: '127.0.0.1', chain: others }];
  it.each<[string, Readings, object]>([
    [
      'a dir in the copy',
      { listeners: foreign, compose: [dir('/work/copy/app', '127.0.0.1')] },
      owned('127.0.0.1'),
    ],
    [
      'a dir in the temp dir',
      { listeners: foreign, compose: [dir('/work/tmp/x', '127.0.0.1')] },
      owned('127.0.0.1'),
    ],
    [
      'a registered checkout',
      { listeners: foreign, compose: [dir('/home/me/app/stack', '127.0.0.1')] },
      refused,
    ],
    ['elsewhere', { listeners: foreign, compose: [dir('/srv/other', '127.0.0.1')] }, refused],
    [
      '0.0.0.0 with no loopback listener',
      { listeners: foreign, compose: [dir('/work/copy', '0.0.0.0')] },
      owned('127.0.0.1'),
    ],
    [
      '0.0.0.0 beside a 127.0.0.1 listener',
      { listeners: loopbackForeign, compose: [dir('/work/copy', '0.0.0.0')] },
      { kind: 'refused', why: "3000 is shared with a server that isn't this lane's" },
    ],
    [
      ':: beside 0.0.0.0',
      { listeners: foreign, compose: [dir('/work/copy', '0.0.0.0'), dir('/work/copy', '::')] },
      owned('127.0.0.1'),
    ],
    [':: alone', { listeners: foreign, compose: [dir('/work/copy', '::')] }, refused],
    [
      'another address',
      { listeners: foreign, compose: [dir('/work/copy', '192.168.1.5')] },
      refused,
    ],
    ['no label', { listeners: foreign, compose: [dir(null, '127.0.0.1')] }, refused],
    [
      'unanswered',
      { listeners: foreign, compose: 'unanswered' },
      { why: 'Docker did not answer in 5 s' },
    ],
    [
      'a wildcard publication whose acceptor is not a listener',
      {
        listeners: foreign,
        acceptors: [{ chain: chain([5, 'r'], [1, 'x']) }],
        compose: [dir('/work/copy', '0.0.0.0')],
      },
      { kind: 'refused', why: 'another process answers on port 3000' },
    ],
    ['docker off', { listeners: foreign, compose: null }, refused],
  ])('%s', (_name, readings, expected) => {
    expect(judge(readings)).toMatchObject(expected);
  });
});

describe('builderAppFor', () => {
  const url = (raw: string): AppUrl => AppUrl.parse(raw);
  const base = {
    role: StepRole.Qa,
    checkout: '/home/me/app',
    repoPath: '/home/me/app',
    copyId: null,
    inPass: false,
    appUrl: url('http://localhost:8800'),
  };
  it.each<[string, Partial<Parameters<typeof builderAppFor>[0]>, object | null]>([
    ['a QA step in the builder folder', {}, { appUrl: 'http://localhost:8800', port: 8800 }],
    ['an Implement step', { role: StepRole.Implement }, null],
    ['a Review step', { role: StepRole.Review }, null],
    ['a worktree checkout', { checkout: '/work/wt' }, null],
    ['no app address', { appUrl: null }, null],
    ['a localhost subdomain', { appUrl: url('http://app.localhost:8800') }, null],
    ['a copy', { copyId: 'c1' as CopyId }, null],
    ['a pass', { inPass: true }, null],
  ])('%s', (_name, over, expected) => {
    expect(builderAppFor({ ...base, ...over })).toEqual(expected);
  });
});

describe('portVerdict: the builder app rule', () => {
  const listener = (address: string, c = others) => ({ address, chain: c });
  const withPort = (builderAppPort: number | null) => session({ builderAppPort });
  it.each<[string, Readings, PortSession, number, object]>([
    [
      'a stranger on the builder port',
      { listeners: [listener('*')], compose: null },
      withPort(8800),
      8800,
      owned('127.0.0.1'),
    ],
    [
      'the same port without a builder app',
      { listeners: [listener('*')], compose: null },
      withPort(null),
      8800,
      refused,
    ],
    [
      'another stranger port',
      { listeners: [listener('*')], compose: null },
      withPort(8800),
      9000,
      refused,
    ],
    [
      'an ipv6-only listener',
      { listeners: [listener('[::1]')], compose: null },
      withPort(8800),
      8800,
      owned('::1'),
    ],
    [
      'a listener that is not loopback',
      { listeners: [listener('192.168.1.5')], compose: null },
      withPort(8800),
      8800,
      { kind: 'refused', why: '8800 is not bound to loopback' },
    ],
    [
      'an acceptor that is not a listener',
      {
        listeners: [listener('*')],
        acceptors: [{ chain: chain([777, 't7'], [1, 'x']) }],
        compose: null,
      },
      withPort(8800),
      8800,
      { kind: 'refused', why: 'another process answers on port 8800' },
    ],
    [
      "the daemon's port",
      { listeners: [listener('*')], compose: null },
      withPort(7433),
      7433,
      { kind: 'refused', why: "7433 is 10db's own port" },
    ],
    [
      'a wildcard held by one process and 127.0.0.1 by another',
      {
        listeners: [
          listener('*', chain([300, 't2'], [1, 'x'])),
          listener('127.0.0.1', chain([301, 't3'], [1, 'x'])),
        ],
        compose: null,
      },
      withPort(8800),
      8800,
      { kind: 'refused', why: "8800 is shared with a server that isn't this lane's" },
    ],
    [
      'a server and its worker as separate listeners',
      {
        listeners: [
          listener('*', chain([300, 't2'], [1, 'x'])),
          listener('127.0.0.1', chain([310, 't4'], [300, 't2'], [1, 'x'])),
        ],
        compose: null,
      },
      withPort(8800),
      8800,
      owned('127.0.0.1'),
    ],
    [
      "a listener in another lane's ledger",
      { listeners: [listener('127.0.0.1', others)], compose: null },
      session({ builderAppPort: 8800, laneMembers: new Set(['250:t9']) }),
      8800,
      { kind: 'refused', why: "8800 is shared with a server that isn't this lane's" },
    ],
    [
      "the lane's own listener",
      { listeners: [listener('127.0.0.1', mine)], compose: null },
      withPort(8800),
      8800,
      owned('127.0.0.1'),
    ],
  ])('%s', (_name, readings, s, p, expected) => {
    expect(judge(readings, s, p)).toMatchObject(expected);
  });
});

describe("portVerdict: a chat's browser", () => {
  const listener = (address: string, c = others) => ({ address, chain: c });
  const chat = (over: Partial<PortSession> = {}) => session({ chat: true, ...over });
  const fullAccess = chat({ anyLoopback: true, members: new Set(), loopback: false });
  it.each<[string, Readings, PortSession, number, object]>([
    [
      "Full access reaches a server it didn't start",
      { listeners: [listener('127.0.0.1')], compose: null },
      fullAccess,
      3000,
      owned('127.0.0.1'),
    ],
    [
      "Full access never reaches 10db's own port",
      { listeners: [listener('127.0.0.1')], compose: null },
      fullAccess,
      7433,
      { kind: 'refused', why: "7433 is 10db's own port" },
    ],
    [
      "Full access never reaches a browser's proxy",
      { listeners: [listener('127.0.0.1')], compose: null },
      fullAccess,
      4444,
      refused,
    ],
    [
      'Full access never leaves loopback',
      { listeners: [listener('192.168.1.5')], compose: null },
      fullAccess,
      3000,
      { kind: 'refused', why: '3000 is not bound to loopback' },
    ],
    [
      'a contained chat is refused a server it did not start',
      { listeners: [listener('127.0.0.1')], compose: null },
      chat(),
      3000,
      { kind: 'refused', why: '3000 is not a server this chat started' },
    ],
    [
      'a contained chat with localhost off is told the switch',
      { listeners: [listener('127.0.0.1', mine)], compose: null },
      chat({ loopback: false }),
      3000,
      {
        kind: 'refused',
        why: "3000 is out of reach while this project's Allow localhost is off (Settings › Sandbox)",
      },
    ],
    [
      // With localhost off its server cannot bind, so nothing listens is the usual case.
      'a contained chat with localhost off and nothing listening is told the switch',
      { listeners: [], compose: null },
      chat({ loopback: false }),
      3000,
      {
        kind: 'refused',
        why: "3000 is out of reach while this project's Allow localhost is off (Settings › Sandbox)",
      },
    ],
  ])('%s', (_name, readings, s, p, expected) => {
    expect(judge(readings, s, p)).toMatchObject(expected);
  });
});

describe('ledgerMemberKeys', () => {
  it("counts a session's and a browser's ledger and not a preview's", () => {
    const root = mkdtempSync(join(tmpdir(), 'ledgers-'));
    try {
      const write = (name: string, kind: string | undefined, pid: number): void => {
        writeFileSync(
          join(root, name),
          JSON.stringify({
            version: 1,
            ...(kind === undefined ? {} : { kind }),
            members: [{ pid, startedAt: `t${String(pid)}`, pgid: pid }],
          }),
        );
      };
      write('10db-proc-5-aaaaaaaaaaaa.json', 'session', 10);
      write('10db-proc-5-bbbbbbbbbbbb.json', 'preview', 11);
      write('10db-proc-5-cccccccccccc.json', 'browser', 12);
      // A file an older daemon wrote has no kind: it was a session's.
      write('10db-proc-5-dddddddddddd.json', undefined, 13);
      expect([...ledgerMemberKeys(root)].sort()).toEqual(['10:t10', '12:t12', '13:t13']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('createPortOwner', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  const lane = (runtimeApp: LaneBrowserSession['runtimeApp']): LaneBrowserSession => {
    const members: ProcessMember[] = [{ pid: 100, startedAt: 't0', pgid: 100 }];
    return {
      owner: { kind: 'lane' },
      copy: '/work/copy',
      tempDir: '/work/tmp',
      registeredCheckouts: [],
      loopback: true,
      docker: false,
      runtimeApp,
      members: () => members,
    } as unknown as LaneBrowserSession;
  };
  /** An owner whose lane holds pid 100 (and its child 200), pinned to the app pid 300 serves when `pin` is set. */
  const setup = (pin: SignedInPin | null = null, onLost?: () => void) => {
    const clock = new ManualClock();
    const dir = mkdtempSync(join(tmpdir(), 'runtime-ledger-'));
    dirs.push(dir);
    const ledgerPath = join(dir, '10db-proc-1-aaaaaaaaaaaa.json');
    const ledger = (pids: number[]): void => {
      writeFileSync(
        ledgerPath,
        JSON.stringify({
          version: 1,
          kind: 'preview',
          daemonGroup: null,
          members: pids.map((pid) => ({ pid, startedAt: 't2', pgid: pid })),
        }),
      );
    };
    ledger([300]);
    let owner = 200;
    let reads = 0;
    let unread = 0;
    let listening = true;
    const readers: PortReaders = {
      acceptors: () => Promise.resolve([owner]),
      listeners: () => {
        reads += 1;
        if (unread > 0) {
          unread -= 1;
          return Promise.reject(new Error('lsof timed out'));
        }
        return Promise.resolve(listening ? [{ pid: owner, address: '127.0.0.1' }] : []);
      },
      table: () =>
        Promise.resolve([
          { pid: 200, ppid: 100, pgid: 100, startedAt: 't1' },
          { pid: 100, ppid: 1, pgid: 100, startedAt: 't0' },
          { pid: 300, ppid: 1, pgid: 300, startedAt: 't2' },
        ]),
      compose: null,
    };
    const portOwner = createPortOwner(
      {
        clock,
        readers,
        daemonPort: () => 7433,
        proxyPorts: () => new Set(),
        browserPids: () => new Set(),
        laneMembers: () => new Set(),
      },
      lane(pin === null ? null : { port: pin.port, ledgerPath }),
      pin,
      onLost,
    );
    return {
      clock,
      portOwner,
      give: (pid: number) => (owner = pid),
      reads: () => reads,
      silence: () => (listening = false),
      /** The next `count` listener readings fail. */
      fail: (count: number) => (unread = count),
      ledger,
    };
  };

  it("a browser holding a copy's sign-in reaches only that app's origin, and only while the runtime's ledger names its server", async () => {
    const pin = { host: '127.0.0.1', port: 3000, secure: false };
    const pinned = { kind: 'refused', why: SIGNED_IN_PIN_REFUSAL };
    expect(signedInPin('http://127.0.0.1:3000')).toEqual(pin);
    expect(pinnedUrlTarget('http://127.0.0.1:3000/a', pin)).toMatchObject(port(3000));
    for (const elsewhere of [
      'http://localhost:3000/',
      'https://127.0.0.1:3000/',
      'http://127.0.0.1:3001/',
    ]) {
      expect(pinnedUrlTarget(elsewhere, pin)).toEqual(pinned);
    }

    let lost = 0;
    const { portOwner, give, reads, ledger, fail } = setup(pin, () => (lost += 1));
    give(300);
    expect(await portOwner.check(3001)).toEqual(pinned);
    expect(await portOwner.check(3000, { host: 'localhost', tunnel: false })).toEqual(pinned);
    expect(reads()).toBe(0);
    expect((await portOwner.check(3000, { host: '127.0.0.1', tunnel: true })).kind).toBe('owned');
    // An https app takes no plain request.
    const secure = setup({ ...pin, secure: true });
    secure.give(300);
    expect(await secure.portOwner.check(3000, { host: '127.0.0.1', tunnel: false })).toEqual(
      pinned,
    );
    // The lane's own server on the app's port is not the app, though an unsigned browser may reach it.
    expect((await setup(pin).portOwner.check(3000)).kind).toBe('refused');
    expect((await setup().portOwner.check(3000)).kind).toBe('owned');
    // The pin never widens reach: the daemon's own port stays refused.
    expect((await setup({ ...pin, port: 7433 }).portOwner.check(7433)).kind).toBe('refused');

    // One reading a busy Mac did not finish says nothing of who holds the port: it is taken again. A port no
    // reading can be had of is refused.
    const busy = setup(pin);
    busy.give(300);
    busy.fail(1);
    expect((await busy.portOwner.check(3000)).kind).toBe('owned');
    const blind = setup(pin);
    blind.give(300);
    blind.fail(100);
    expect((await blind.portOwner.check(3000)).kind).toBe('refused');
    fail(0);

    // A ledger emptied inside the kept verdict's five seconds is read at the next connection, and the
    // browser stays refused even when the ledger names the server again.
    expect(lost).toBe(0);
    ledger([]);
    expect((await portOwner.check(3000)).kind).toBe('refused');
    ledger([300]);
    expect(await portOwner.check(3000)).toEqual({ kind: 'refused', why: SIGNED_IN_APP_LOST });
    expect(lost).toBe(1);
  });

  it('keeps a verdict 5 s, then reads again so a port that changed hands is refused', async () => {
    const { clock, portOwner, give, reads } = setup();
    expect((await portOwner.check(3000)).kind).toBe('owned');
    give(300);
    expect((await portOwner.check(3000)).kind).toBe('owned');
    expect(reads()).toBe(1);
    clock.advance(5_001);
    expect((await portOwner.check(3000)).kind).toBe('refused');
  });

  it('refuses the twenty-first fresh check in a minute but still answers cached ones', async () => {
    const { portOwner, silence } = setup();
    silence();
    for (let p = 4000; p < 4020; p += 1) await portOwner.check(p);
    const verdict = await portOwner.check(5000);
    expect(verdict.kind).toBe('refused');
    expect(verdict.kind === 'refused' ? verdict.why : '').toContain('20 ports in a minute');
    expect(await portOwner.check(4000)).toMatchObject({ why: 'nothing listens on 4000' });
  });
});

// The readers call macOS's /usr/sbin/lsof and `ps -o lstart`; the daemon runs only on macOS.
describe.skipIf(process.platform !== 'darwin')(
  'createPortOwner against a real server and the real readers',
  () => {
    const children: ChildProcess[] = [];
    afterEach(() => {
      for (const child of children.splice(0)) child.kill('SIGKILL');
    });

    async function serve(port: number): Promise<void> {
      const child = spawn(
        process.execPath,
        ['-e', `require('node:http').createServer().listen(${String(port)}); console.log('up')`],
        { stdio: ['ignore', 'pipe', 'ignore'] },
      );
      children.push(child);
      await new Promise((resolve) => child.stdout.once('data', resolve));
    }

    const ownerFor = (members: () => readonly ProcessMember[]) => {
      const lane = {
        owner: { kind: 'lane' },
        copy: '/work/copy',
        tempDir: '/work/tmp',
        registeredCheckouts: [],
        loopback: true,
        docker: false,
        runtimeApp: null,
        members,
      } as unknown as LaneBrowserSession;
      return createPortOwner(
        {
          clock: systemClock,
          readers: systemPortReaders(
            process.env['HOME'] ?? '',
            process.env,
            systemProcessTable,
            systemClock,
          ),
          daemonPort: () => null,
          proxyPorts: () => new Set(),
          browserPids: () => new Set(),
          laneMembers: () => new Set(),
        },
        lane,
      );
    };

    it("owns a listening server of the lane and refuses one that is not a member's descendant", async () => {
      const port = await freePort(null);
      await serve(port);
      const me = (await systemProcessTable()).find((row) => row.pid === process.pid);
      if (me === undefined) throw new Error('the test process is not in the process table');
      const mine = ownerFor(() => [{ pid: me.pid, startedAt: me.startedAt, pgid: me.pgid }]);
      expect(await mine.check(port)).toEqual({ kind: 'owned', connectTo: '127.0.0.1' });
      const stranger = ownerFor(() => [{ pid: 1, startedAt: 'launchd', pgid: 1 }]);
      expect(await stranger.check(port)).toMatchObject({ kind: 'refused' });
    });
  },
);

describe('portVerdict: the runtime app rule', () => {
  const runtime = { port: 8800, ledgerPath: '/files/10db-proc-1-aaaaaaaaaaaa.json' };
  const copyApp = chain([400, 't5'], [1, 'x']);
  const listener = (address: string, c = copyApp) => ({ address, chain: c });
  const withRuntime = (over: Partial<PortSession> = {}) =>
    session({ runtimeApp: runtime, runtimeMembers: new Set(['400:t5']), ...over });
  it.each<[string, Readings, PortSession, number, object]>([
    [
      "a listener the runtime's ledger names",
      { listeners: [listener('127.0.0.1')], compose: null },
      withRuntime(),
      8800,
      owned('127.0.0.1'),
    ],
    [
      'the same with the localhost switch off',
      { listeners: [listener('*')], compose: null },
      withRuntime({ loopback: false }),
      8800,
      owned('127.0.0.1'),
    ],
    [
      'a chain through a lane browser',
      {
        listeners: [listener('127.0.0.1', chain([910, 't8'], [400, 't5'], [1, 'x']))],
        compose: null,
      },
      withRuntime({ browserPids: new Set([910]) }),
      8800,
      refused,
    ],
    [
      'a listener outside the runtime ledger',
      { listeners: [listener('127.0.0.1', others)], compose: null },
      withRuntime(),
      8800,
      refused,
    ],
    [
      'another port',
      { listeners: [listener('127.0.0.1')], compose: null },
      withRuntime(),
      9000,
      refused,
    ],
    [
      'a ledger member with no runtime app',
      { listeners: [listener('127.0.0.1')], compose: null },
      session({ runtimeMembers: new Set(['400:t5']) }),
      8800,
      refused,
    ],
    [
      "a signed-in browser and the runtime's listener",
      { listeners: [listener('127.0.0.1')], compose: null },
      withRuntime({ signedIn: true }),
      8800,
      owned('127.0.0.1'),
    ],
    [
      "a signed-in browser and the lane's own listener on the app's port, the runtime ledger empty",
      { listeners: [listener('127.0.0.1', mine)], compose: null },
      withRuntime({ signedIn: true, runtimeMembers: new Set() }),
      8800,
      refused,
    ],
    [
      "a signed-in browser and a compose stack of the lane's copy on the app's port",
      {
        listeners: [listener('127.0.0.1', others)],
        compose: [{ workingDir: '/work/copy', hostIp: '127.0.0.1' }],
      },
      withRuntime({ signedIn: true }),
      8800,
      refused,
    ],
    [
      'a signed-in browser and the exact publisher held by the runtime',
      { listeners: [listener('127.0.0.1', others)], compose: null },
      withRuntime({ signedIn: true, runtimeMembers: new Set(), runtimePublisher: true }),
      8800,
      owned('127.0.0.1'),
    ],
    [
      'a Compose publication with this lane answering its port',
      { listeners: [listener('127.0.0.1', mine)], compose: null },
      withRuntime({ signedIn: true, runtimePublisher: true }),
      8800,
      refused,
    ],
    [
      'a Compose publication with a different lane answering its port',
      { listeners: [listener('127.0.0.1', others)], compose: null },
      withRuntime({ signedIn: true, runtimePublisher: true, laneMembers: new Set(['250:t9']) }),
      8800,
      refused,
    ],
  ])('%s', (_name, readings, s, p, expected) => {
    expect(judge(readings, s, p)).toMatchObject(expected);
  });
});
