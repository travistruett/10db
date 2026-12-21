import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { request, createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { AppUrl, CopyId, mintId, type BrowserAnswer, type ProjectId } from '@10db/contracts';
import { createEventBus, createStateStore } from '../src/events';
import {
  APP_NOT_HELD_PROBLEM,
  createBrowserLaunches,
  type LaneCopySite,
  type LaneSignIn,
  type StorageState,
} from '../src/pictures';
import { ManualClock, systemClock } from '../src/clock';
import {
  createLaneBrowsers,
  type LaneBrowsers,
  type LaneBrowserSession,
  type PortReaders,
  type RuntimeApp,
} from '../src/lane-browser';
import { browserTools } from '../src/mcp/browser-tools';
import { createLedgerSweep, systemProcessTable } from '../src/sandbox';
import { silentLogger } from '../src/log';
import { createTestStore } from '@10db/db';

const STARTED = 'Thu Oct 30 12:00:00 2026';
const LANE_PID = 4000;
const OTHER_PID = 9000;

interface Counted {
  readonly server: Server;
  readonly port: number;
  readonly requests: string[];
}

async function serve(): Promise<Counted> {
  const requests: string[] = [];
  const server = createServer((req, res) => {
    requests.push(req.url ?? '');
    res.end('ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, port: (server.address() as AddressInfo).port, requests };
}

let root: string;
let a: Counted;
let b: Counted;
let browsers: LaneBrowsers;
let closeStore: () => void;
const children: ChildProcess[] = [];

beforeEach(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), '10db-lane-browser-')));
  a = await serve();
  b = await serve();
});

afterEach(async () => {
  await browsers.close();
  for (const child of children.splice(0)) child.kill('SIGKILL');
  for (const s of [a, b]) await new Promise((resolve) => s.server.close(resolve));
  closeStore();
  rmSync(root, { recursive: true, force: true });
});

const SIGNED_IN: StorageState = {
  cookies: [
    {
      name: 'wos-session',
      value: 'x',
      domain: 'localhost',
      path: '/',
      expires: -1,
      httpOnly: true,
      secure: false,
      sameSite: 'Lax',
    },
  ],
  origins: [],
};

/**
 * Lane browsers whose browser is a real child process of the daemon, with `a` served by the lane and `b`
 * by a process that is not the lane's (the runtime's copy app, when a session names it).
 */
function startBrowsers(
  copySignIn?: (
    projectId: ProjectId,
    site: LaneCopySite,
    held: () => Promise<boolean>,
    signal: AbortSignal,
  ) => Promise<LaneSignIn>,
  launches = createBrowserLaunches(),
) {
  const ledgerRoot = join(root, 'ledgers');
  mkdirSync(ledgerRoot);
  const exe = realpathSync(process.execPath);
  const processes = { table: systemProcessTable, ownPid: process.pid };
  const readers: PortReaders = {
    listeners: (port) =>
      Promise.resolve([{ pid: port === a.port ? LANE_PID : OTHER_PID, address: '127.0.0.1' }]),
    acceptors: (_address, port) => Promise.resolve([port === a.port ? LANE_PID : OTHER_PID]),
    // The lane's own process (its claude) and a stranger's: only the first is in the session's ledger.
    table: () =>
      Promise.resolve([
        { pid: 1, ppid: 0, pgid: 1, startedAt: STARTED },
        { pid: LANE_PID, ppid: 1, pgid: LANE_PID, startedAt: STARTED },
        { pid: OTHER_PID, ppid: 1, pgid: OTHER_PID, startedAt: STARTED },
      ]),
    compose: null,
  };
  const sweep = createLedgerSweep(ledgerRoot, { ...processes, intervalMs: 3_600_000 });
  const seeded: (StorageState | undefined)[] = [];
  browsers = createLaneBrowsers({
    dataDir: root,
    ledgers: { sweep, root: ledgerRoot },
    processes,
    launches,
    build: { ready: () => Promise.resolve(exe), fetching: () => false },
    // A browser that is a real child process of the daemon, whose page loads go through the proxy it is
    // launched with, in the absolute form a browser sends, as the real one does.
    launch: (options, _clock, storageState) => {
      seeded.push(storageState);
      const child = spawn(exe, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
      children.push(child);
      const proxy = /--proxy-server=http:\/\/127\.0\.0\.1:(\d+)/.exec(options.args.join(' '))?.[1];
      const answer = (status: number | null, refused: string[]): BrowserAnswer => ({
        page: { url: 'about:blank', title: '', status },
        pages: [],
        snapshot: null,
        snapshotCut: false,
        refused,
        dialogs: [],
        notes: [],
      });
      const driver = {
        open: (url: string) =>
          new Promise<BrowserAnswer>((resolve, reject) => {
            const req = request(
              {
                host: '127.0.0.1',
                port: Number(proxy),
                method: 'GET',
                path: url,
                headers: { host: new URL(url).host },
              },
              (res) => {
                res.resume();
                resolve(answer(res.statusCode ?? null, []));
              },
            );
            req.on('error', reject);
            req.end();
          }),
        snapshot: () => Promise.resolve(answer(200, [])),
        act: () => Promise.resolve(answer(200, [])),
        upload: () => Promise.resolve(answer(200, [])),
        screenshot: () => Promise.reject(new Error('no screenshot in this test')),
        isConnected: () => !child.killed,
        close: () => {
          child.kill('SIGKILL');
          return Promise.resolve();
        },
      };
      return Promise.resolve(driver);
    },
    signIn: () => Promise.resolve({ kind: 'signed-in', state: SIGNED_IN }),
    ...(copySignIn === undefined ? {} : { copySignIn }),
    readers,
    daemonPort: () => null,
    clock: systemClock,
    logger: silentLogger,
  });

  const { store, close } = createTestStore(() => new Date());
  closeStore = close;
  const session: LaneBrowserSession = {
    sessionId: mintId('Session'),
    projectId: mintId('Project'),
    taskId: mintId('Task'),
    workstreamId: mintId('Workstream'),
    copy: root,
    tempDir: root,
    fileAccess: {
      checkout: root,
      home: root,
      protectedReads: [],
      readList: [],
      configDir: root,
      providerSessionId: null,
      sandboxTemp: { roots: [root], own: root },
    },
    registeredCheckouts: [],
    loopback: true,
    docker: false,
    builderApp: null,
    runtimeApp: null,
    copySignIn: null,
    members: () => [{ pid: LANE_PID, startedAt: STARTED, pgid: LANE_PID }],
  };
  const openFor = (lane: LaneBrowserSession) => {
    const tools = browserTools({
      state: createStateStore(store, createEventBus()),
      dataDir: root,
      laneBrowser: { browsers, sessionOf: () => lane },
      pictures: undefined,
      sessionId: lane.sessionId,
      signal: undefined,
    });
    const open = tools.find((tool) => tool.name === 'browser_open');
    if (open === undefined) throw new Error('browser_open is not offered');
    return open;
  };
  return { seeded, session, openFor };
}

/**
 * A runtime ledger outside the lanes' ledger root, naming the process that serves `b` unless `pids` says
 * otherwise; writing it again under the same `tag` changes what a session already holding it reads.
 */
function runtimeAppOn(
  port: number,
  pids: number[] = [OTHER_PID],
  tag = 'a',
  holdsPublisher?: () => Promise<boolean>,
): RuntimeApp {
  const dir = join(root, 'runtime');
  mkdirSync(dir, { recursive: true });
  const ledgerPath = join(dir, `10db-proc-${String(process.pid)}-${tag.repeat(12)}.json`);
  writeFileSync(
    ledgerPath,
    JSON.stringify({
      version: 1,
      kind: 'preview',
      daemonGroup: null,
      members: pids.map((pid) => ({ pid, startedAt: STARTED, pgid: pid })),
    }),
    { mode: 0o600 },
  );
  return { port, ledgerPath, ...(holdsPublisher === undefined ? {} : { holdsPublisher }) };
}

it('a lane browser reaches the server its lane started and is refused one that is not its own', async () => {
  const { seeded, session, openFor } = startBrowsers();
  const open = openFor(session);

  const own = await open.run({ url: `http://127.0.0.1:${String(a.port)}/` });
  expect(own).toMatchObject({ page: { status: 200 } });
  expect(a.requests).toEqual(['/']);

  const other = await open.run({ url: `http://127.0.0.1:${String(b.port)}/` });
  expect(other).toMatchObject({ page: { status: 403 } });
  expect(b.requests).toEqual([]);

  // A QA step in the builder's folder reaches their app's port whoever started the server on it.
  const builder = openFor({
    ...session,
    sessionId: mintId('Session'),
    builderApp: { appUrl: AppUrl.parse(`http://127.0.0.1:${String(b.port)}`), port: b.port },
  });
  const theirs = await builder.run({ url: `http://127.0.0.1:${String(b.port)}/` });
  expect(theirs).toMatchObject({ page: { status: 200 } });
  expect(b.requests).toEqual(['/']);
  // Only the builder-app session's browser is seeded with the sign-in.
  expect(seeded).toEqual([undefined, SIGNED_IN]);
});

it("a copy's QA browser signed in to the copy's app reaches only that app", async () => {
  const answers: LaneSignIn[] = [
    { kind: 'signed-in', state: SIGNED_IN },
    { kind: 'no-dev-login' },
    { kind: 'failed', problem: 'The dev login command failed (exit 1)' },
  ];
  const asked: { site: LaneCopySite; signal: AbortSignal }[] = [];
  // When set, the next held ask answers only once the test releases it.
  let later: Promise<LaneSignIn> | null = null;
  const { seeded, session, openFor } = startBrowsers(async (_projectId, site, held, signal) => {
    asked.push({ site, signal });
    // As pictures does: no login runs for an app the runtime's launch does not serve.
    if (!(await held())) return { kind: 'failed', problem: APP_NOT_HELD_PROBLEM };
    if (later !== null) {
      const released = later;
      later = null;
      return released;
    }
    const answer = answers.shift();
    // The last ask never answers: only the session's end stops it.
    return (
      answer ??
      new Promise<LaneSignIn>((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          reject(new Error('aborted'));
        });
      })
    );
  });
  const appUrl = AppUrl.parse(`http://127.0.0.1:${String(b.port)}`);
  const copySession = (over: Partial<LaneBrowserSession> = {}): LaneBrowserSession => ({
    ...session,
    sessionId: mintId('Session'),
    runtimeApp: runtimeAppOn(b.port),
    copySignIn: {
      taskId: session.taskId,
      appUrl,
      copy: { copyId: CopyId.parse('3f2a9c4b7e1d'), folder: root, appUrl: null },
    },
    ...over,
  });
  const url = (port: number) => `http://127.0.0.1:${String(port)}/`;
  const notHeld = "10db could not sign this browser in: 10db no longer holds the copy's app";

  // Signed in: seeded with the copy's state, and everything but the copy app's own origin is refused: the
  // lane's own server, and the app's port under another host name.
  const signedIn = openFor(copySession());
  expect(await signedIn.run({ url: url(b.port) })).toMatchObject({
    page: { status: 200 },
    notes: expect.arrayContaining([
      `10db signed this browser in to ${appUrl} as the copy's dev-login test user; while signed in it reaches only that address, written exactly so`,
    ]) as unknown,
  });
  expect(await signedIn.run({ url: url(a.port) })).toMatchObject({ page: { status: 403 } });
  expect(await signedIn.run({ url: `http://localhost:${String(b.port)}/` })).toMatchObject({
    page: { status: 403 },
  });
  expect(a.requests).toEqual([]);
  expect(b.requests).toEqual(['/']);
  expect(seeded).toEqual([SIGNED_IN]);

  // The runtime's ledger emptied while the server still answers: the signed-in browser is refused at its
  // next request, closed, and its relaunch is not signed in, since nothing proves the app is the runtime's.
  runtimeAppOn(b.port, []);
  expect(await signedIn.run({ url: url(b.port) })).toContain(APP_NOT_HELD_PROBLEM);
  expect(b.requests).toEqual(['/']);
  expect(await signedIn.run({ url: url(a.port) })).toMatchObject({
    page: { status: 200 },
    notes: expect.arrayContaining([
      "the copy's app stopped or changed, so the signed-in browser was closed and its cookies were cleared",
      notHeld,
    ]) as unknown,
  });
  expect(seeded).toEqual([SIGNED_IN, undefined]);

  // A server the lane itself runs on the leased port is not the runtime's app: an unsigned lane browser
  // reaches it, and no login runs for it.
  const lanes = openFor(
    copySession({
      runtimeApp: runtimeAppOn(a.port, [OTHER_PID], 'b'),
      copySignIn: {
        taskId: session.taskId,
        appUrl: AppUrl.parse(`http://127.0.0.1:${String(a.port)}`),
        copy: { copyId: CopyId.parse('3f2a9c4b7e1d'), folder: root, appUrl: null },
      },
    }),
  );
  expect(await lanes.run({ url: url(a.port) })).toMatchObject({
    page: { status: 200 },
    notes: expect.arrayContaining([notHeld]) as unknown,
  });
  expect(answers).toHaveLength(2);
  expect(seeded).toEqual([SIGNED_IN, undefined, undefined]);

  // A copy with no saved dev login, and one whose login failed, start signed out, say which, and reach as before.
  for (const note of [
    'this copy saves no dev login, so the browser starts signed out',
    '10db could not sign this browser in: The dev login command failed (exit 1)',
  ]) {
    const unsigned = openFor(copySession());
    expect(await unsigned.run({ url: url(a.port) })).toMatchObject({
      page: { status: 200 },
      notes: expect.arrayContaining([note]) as unknown,
    });
  }
  expect(seeded).toHaveLength(5);

  // A sign-in that outlasts a call's wait and settles after the runtime's ledger empties hands its state to
  // no browser: the next call launches unsigned and says why.
  let release: (answer: LaneSignIn) => void = () => undefined;
  later = new Promise<LaneSignIn>((resolve) => {
    release = resolve;
  });
  const late = openFor(copySession());
  await expect(late.run({ url: url(b.port) })).resolves.toMatch(/signing the browser in/);
  runtimeAppOn(b.port, []);
  release({ kind: 'signed-in', state: SIGNED_IN });
  expect(await late.run({ url: url(a.port) })).toMatchObject({
    page: { status: 200 },
    notes: expect.arrayContaining([notHeld]) as unknown,
  });
  expect(seeded).toHaveLength(6);
  expect(seeded.at(-1)).toBeUndefined();
  expect(b.requests).toEqual(['/']);

  // A session that ends while its sign-in runs stops it, and no browser launches for it.
  const pending = copySession();
  const call = openFor(pending).run({ url: url(b.port) });
  await expect(call).resolves.toMatch(/signing the browser in/);
  await browsers.end(pending.sessionId);
  expect(asked.at(-1)?.signal.aborted).toBe(true);
  expect(seeded).toHaveLength(6);
});

it('does not launch with cookies after losing the publisher while waiting for another browser', async () => {
  const launches = createBrowserLaunches();
  let held = true;
  const { seeded, session, openFor } = startBrowsers(
    () => Promise.resolve({ kind: 'signed-in', state: SIGNED_IN }),
    {
      ...launches,
      one(fn) {
        held = false;
        return launches.one(fn);
      },
    },
  );
  const appUrl = AppUrl.parse(`http://127.0.0.1:${String(b.port)}`);
  const browser = openFor({
    ...session,
    docker: true,
    runtimeApp: runtimeAppOn(b.port, [], 'c', () => Promise.resolve(held)),
    copySignIn: {
      taskId: session.taskId,
      appUrl,
      copy: { copyId: CopyId.parse('4f2a9c4b7e1d'), folder: root, appUrl: null },
    },
  });
  await browser.run({ url: `${appUrl}/` });
  expect(seeded).toEqual([]);
  expect(b.requests).toEqual([]);
});

it("a copy's signed-in QA browser follows only the runtime's exact Compose publisher", async () => {
  let held = true;
  let checks = 0;
  const { seeded, session, openFor } = startBrowsers(async (_projectId, _site, publisher) =>
    (await publisher())
      ? { kind: 'signed-in', state: SIGNED_IN }
      : { kind: 'failed', problem: APP_NOT_HELD_PROBLEM },
  );
  const appUrl = AppUrl.parse(`http://127.0.0.1:${String(b.port)}`);
  const copy: LaneBrowserSession = {
    ...session,
    sessionId: mintId('Session'),
    docker: true,
    runtimeApp: runtimeAppOn(b.port, [], 'c', () => {
      checks += 1;
      return Promise.resolve(held);
    }),
    copySignIn: {
      taskId: session.taskId,
      appUrl,
      copy: { copyId: CopyId.parse('4f2a9c4b7e1d'), folder: root, appUrl: null },
    },
  };
  const browser = openFor(copy);

  expect(await browser.run({ url: `${appUrl}/` })).toMatchObject({ page: { status: 200 } });
  expect(seeded).toEqual([SIGNED_IN]);
  const afterFirst = checks;
  expect(afterFirst).toBeGreaterThanOrEqual(4);

  held = false;
  // A host process in the runtime ledger now answers the port. It cannot inherit this login.
  runtimeAppOn(b.port, [OTHER_PID], 'c');
  const denied = browser.run({ url: `${appUrl}/again` });
  const queued = browsers.use(copy, new AbortController().signal, async (driver) =>
    driver.snapshot(new AbortController().signal),
  );
  expect(await denied).toContain(APP_NOT_HELD_PROBLEM);
  await queued;
  expect(seeded).toEqual([SIGNED_IN, undefined]);
  expect(checks).toBeGreaterThan(afterFirst);
  expect(b.requests).toEqual(['/']);
});

it('a session ends at once while the browser is still downloading', async () => {
  const ledgerRoot = join(root, 'ledgers');
  mkdirSync(ledgerRoot);
  const processes = { table: systemProcessTable, ownPid: process.pid };
  const clock = new ManualClock();
  browsers = createLaneBrowsers({
    dataDir: root,
    ledgers: {
      sweep: createLedgerSweep(ledgerRoot, { ...processes, intervalMs: 3_600_000 }),
      root: ledgerRoot,
    },
    processes,
    launches: createBrowserLaunches(),
    // A download that never finishes.
    build: { ready: () => new Promise<string>(() => undefined), fetching: () => false },
    launch: () => Promise.reject(new Error('no launch')),
    readers: {
      listeners: () => Promise.resolve([]),
      acceptors: () => Promise.resolve([]),
      table: () => Promise.resolve([]),
      compose: null,
    },
    daemonPort: () => null,
    clock,
    logger: silentLogger,
  });
  const session = {
    sessionId: mintId('Session'),
    copy: root,
    tempDir: root,
    registeredCheckouts: [],
    loopback: true,
    docker: false,
    members: () => [],
  } as unknown as LaneBrowserSession;
  const call = browsers.use(session, new AbortController().signal, () => Promise.resolve('ran'));
  const refused = expect(call).rejects.toThrow('fetching');
  await new Promise((resolve) => setImmediate(resolve));
  clock.advance(1_000);
  await refused;
  await browsers.end(session.sessionId);
});
