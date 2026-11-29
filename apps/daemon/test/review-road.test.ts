import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type Server,
} from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import {
  CreateLinkAnswer,
  ReviewRoadFailure,
  ReviewRouterState,
  ReviewTunnelState,
  ShellEnterAnswer,
  type ReviewLabel,
} from '@10db/contracts';
import { createTestStore } from '@10db/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ManualClock } from '../src/clock';
import {
  REVIEW_CONTROL_TOKEN_ACCOUNT,
  REVIEW_DOOR_KEY_ACCOUNT,
  REVIEW_TUNNEL_TOKEN_ACCOUNT,
  type Keychain,
} from '../src/environment';
import { createEventBus, createStateStore } from '../src/events';
import { silentLogger } from '../src/log';
import { createDoorHost, type DoorHost, type DoorLaunch } from '../src/review-door';
import { createRouterConnection, type RouterConnection } from '../src/review-links';
import { createTunnel, type Tunnel, type TunnelLaunch } from '../src/review-tunnel';

/**
 * The review road through the real pipeline: the router's stand-in (the built Worker under Miniflare, its
 * own process), the real door on a socket, the tunnel's supervisor with an idle process for
 * `cloudflared` (the stand-in reaches the door's socket itself), and the Mac's connection over a Keychain
 * held in memory. No Seatbelt, no real `cloudflared`, no Cloudflare.
 */

const daemonRoot = resolve(import.meta.dirname, '..');
const routerRoot = resolve(daemonRoot, '../router');
const DOMAIN = 'review.localhost';
const PATH = process.env['PATH'] ?? '/usr/bin:/bin';

/** The door's entry from source under tsx, in its own process group. */
const plainLaunch: DoorLaunch = ({ entry, dir }) =>
  Promise.resolve({
    child: spawn(process.execPath, ['--import', 'tsx', entry, dir], {
      cwd: daemonRoot,
      detached: true,
      stdio: 'pipe',
      env: { PATH },
    }),
    dispose: () => Promise.resolve(),
  });

/** In place of `cloudflared`: a process that idles until it is signalled. */
const idleLaunch: TunnelLaunch = () =>
  spawn(process.execPath, ['-e', 'setInterval(() => {}, 1 << 30)'], {
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH },
  });

function memoryKeychain(): Keychain & { accounts(): string[] } {
  const items = new Map<string, string>();
  return {
    read: (account) => items.get(account) ?? null,
    readAsync: (account) => Promise.resolve(items.get(account) ?? null),
    write: (account, secret) => {
      items.set(account, secret);
    },
    remove: (account) => {
      items.delete(account);
    },
    accounts: () => [...items.keys()].sort(),
  };
}

interface Seen {
  url: string | undefined;
  headers: IncomingHttpHeaders;
}

const listen = (server: Server): Promise<number> =>
  new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      done(typeof address === 'object' && address !== null ? address.port : 0);
    });
  });

interface Answer {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

const StandinLine = z.object({ url: z.string(), setupKey: z.string() });

describe('the review road', () => {
  const keychain = memoryKeychain();
  const clock = new ManualClock(new Date());
  const seen: Record<'a' | 'b', Seen[]> = { a: [], b: [] };
  let root: string;
  let router: ChildProcess;
  let routerUrl: string;
  let routerPort: number;
  let setupKey: string;
  let door: DoorHost;
  let tunnel: Tunnel;
  let connection: RouterConnection;
  let apps: Server[];
  let appPorts: number[];
  let closeStore: () => void;

  /** A request to the stand-in under one of the Worker's names, sent to its loopback port. */
  const reviewer = (
    host: string,
    path: string,
    init: { method?: string; headers?: Record<string, string>; body?: string } = {},
  ): Promise<Answer> =>
    new Promise((done, fail) => {
      const sent = httpRequest(
        {
          host: '127.0.0.1',
          port: routerPort,
          path,
          method: init.method ?? 'GET',
          headers: { ...init.headers, host: `${host}:${String(routerPort)}` },
        },
        (response) => {
          let body = '';
          response.setEncoding('utf8');
          response.on('data', (chunk: string) => (body += chunk));
          response.on('end', () => {
            done({ status: response.statusCode ?? 0, headers: response.headers, body });
          });
        },
      );
      sent.on('error', fail);
      sent.end(init.body);
    });

  const control = (method: string, path: string, body?: unknown): Promise<Answer> =>
    reviewer('127.0.0.1', path, {
      method,
      headers: {
        authorization: `Bearer ${keychain.read(REVIEW_CONTROL_TOKEN_ACCOUNT) ?? ''}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  const shellOrigin = (label: string) => `http://${label}.${DOMAIN}:${String(routerPort)}`;

  /** Runs a Test to its end, stepping the clock one probe gap at a time once the road is running. */
  async function stepped<T>(work: Promise<T>): Promise<T> {
    const progress = { settled: false };
    const watched = work.finally(() => {
      progress.settled = true;
    });
    const deadline = Date.now() + 60_000;
    while (!progress.settled) {
      if (Date.now() > deadline) throw new Error('the Test did not finish');
      if (clock.pendingTimers() > 0 && tunnel.status().state === ReviewTunnelState.Running)
        clock.advance(1_000);
      await delay(10);
    }
    return watched;
  }

  async function roadRunning(): Promise<void> {
    const deadline = Date.now() + 30_000;
    while (tunnel.status().state !== ReviewTunnelState.Running) {
      if (Date.now() > deadline) throw new Error(`the road is ${tunnel.status().state}`);
      await delay(10);
    }
  }

  /** Resolves once nothing answers on the door's socket: the let-go has stopped the road. */
  async function doorGone(): Promise<void> {
    const deadline = Date.now() + 30_000;
    const answers = () =>
      new Promise<boolean>((done) => {
        const socket = connect(door.socketPath);
        socket.once('connect', () => {
          socket.destroy();
          done(true);
        });
        socket.once('error', () => {
          done(false);
        });
      });
    while (await answers()) {
      if (Date.now() > deadline) throw new Error('the door still answers');
      await delay(10);
    }
  }

  async function newLink(password: string | null) {
    const secret = randomBytes(24).toString('base64url');
    const salt = randomBytes(16);
    const made = await control('POST', '/links', {
      v: 1,
      secretHash: createHash('sha256').update(secret).digest('hex'),
      password:
        password === null
          ? null
          : {
              hash: pbkdf2Sync(password, salt, 100_000, 32, 'sha256').toString('hex'),
              salt: salt.toString('hex'),
            },
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      names: { builder: 'Travis', reviewer: 'Mark' },
    });
    expect(made.status).toBe(200);
    const { label } = CreateLinkAnswer.parse(JSON.parse(made.body));
    expect((await control('PUT', `/links/${label}`, { v: 1, generation: 1 })).status).toBe(204);
    return { label, secret };
  }

  const enter = (label: string, body: object) =>
    reviewer(`${label}.${DOMAIN}`, '/__10db/enter', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: shellOrigin(label) },
      body: JSON.stringify({ v: 1, ...body }),
    });

  const doorLink = (label: ReviewLabel, port: number) => ({
    label,
    epoch: 0,
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    quotaBytesLeft: 10_000_000,
    shellOrigin: shellOrigin(label),
    adapter: { framing: 'app' as const, serviceWorker: 'refuse' as const },
    generations: [
      {
        number: 1,
        state: 'live' as const,
        port,
        host: `127.0.0.1:${String(port)}`,
        route: '/',
        cookies: [],
      },
    ],
  });

  beforeAll(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), '10db-road-')));
    router = spawn(process.execPath, [join(routerRoot, 'scripts', 'standin.ts')], {
      cwd: routerRoot,
      stdio: ['ignore', 'pipe', 'inherit'],
      env: { PATH, HOME: process.env['HOME'] ?? root, TMPDIR: tmpdir() },
    });
    const stdout = router.stdout;
    if (stdout === null) throw new Error('the stand-in has no stdout');
    const line = await new Promise<string>((done, fail) => {
      createInterface({ input: stdout }).once('line', done);
      router.once('exit', () => {
        fail(new Error('the stand-in router exited before it listened'));
      });
    });
    const started = StandinLine.parse(JSON.parse(line));
    routerUrl = started.url;
    routerPort = Number(new URL(routerUrl).port);
    setupKey = started.setupKey;

    apps = (['a', 'b'] as const).map((app) =>
      createServer((request, response) => {
        seen[app].push({ url: request.url, headers: request.headers });
        response.writeHead(200, { 'Content-Type': 'text/plain' });
        response.end(app);
      }),
    );
    appPorts = await Promise.all(apps.map(listen));

    const made = createTestStore();
    closeStore = made.close;
    door = createDoorHost({
      dir: join(root, 'door'),
      launch: plainLaunch,
      ledgerDir: join(root, 'ledger'),
      logger: silentLogger,
    });
    tunnel = createTunnel({
      dataDir: join(root, 'data'),
      keychain,
      door,
      logger: silentLogger,
      launch: idleLaunch,
      ensure: () => Promise.resolve(realpathSync(process.execPath)),
      lookup: (host) =>
        Promise.resolve(host.startsWith('region1') ? ['198.41.192.7'] : ['198.41.200.13']),
    });
    connection = createRouterConnection({
      state: createStateStore(made.store, createEventBus()),
      keychain,
      tunnel,
      doorSocket: door.socketPath,
      clock,
      logger: silentLogger,
    });
  }, 120_000);

  afterAll(async () => {
    await tunnel.stop();
    router.kill('SIGTERM');
    for (const app of apps) app.closeAllConnections();
    await Promise.all(apps.map((app) => new Promise((done) => app.close(done))));
    closeStore();
    rmSync(root, { recursive: true, force: true });
  });

  it('connects this Mac, carries signed requests to the door and nothing else, and disconnects', async () => {
    // A wrong setup key is refused in the router's words and stores nothing.
    await expect(
      connection.connect({ address: routerUrl, setupKey: 'not-the-setup-key' }),
    ).rejects.toMatchObject({ name: 'RouterRefusedError' });
    expect(keychain.accounts()).toEqual([]);
    expect(connection.status().state).toBe(ReviewRouterState.NotConnected);

    // Connect, then Test: ok, and the Keychain holds exactly the three secrets.
    const connected = await connection.connect({ address: routerUrl, setupKey });
    expect(connected.state).toBe(ReviewRouterState.Connected);
    expect(keychain.accounts()).toEqual(
      [REVIEW_CONTROL_TOKEN_ACCOUNT, REVIEW_DOOR_KEY_ACCOUNT, REVIEW_TUNNEL_TOKEN_ACCOUNT].sort(),
    );
    const tested = await stepped(connection.test());
    expect(tested).toMatchObject({ ok: true, failure: null });

    // Two links on the road, each to its own app, while the road is held.
    const letGo = tunnel.hold();
    await roadRunning();
    const a = await newLink(null);
    const b = await newLink('correct horse');
    await door.setTable({
      v: 1,
      version: 1_000,
      links: [doorLink(a.label, appPorts[0] ?? 0), doorLink(b.label, appPorts[1] ?? 0)],
    });
    const appA = `app-${a.label}.${DOMAIN}`;
    const appB = `app-${b.label}.${DOMAIN}`;

    // A ticket opens the app once, and only once.
    const entered = await enter(a.label, { secret: a.secret });
    expect(entered.status).toBe(200);
    const { ticket } = ShellEnterAnswer.parse(JSON.parse(entered.body));
    const opened = await reviewer(appA, `/__10db/open?t=${ticket}`);
    expect(opened.status).toBe(302);
    const preview = (opened.headers['set-cookie'] ?? [])
      .map((cookie) => cookie.split(';')[0] ?? '')
      .find((cookie) => cookie.startsWith('__Host-tendb-preview='));
    expect(preview).toBeDefined();
    expect((await reviewer(appA, `/__10db/open?t=${ticket}`)).status).not.toBe(302);

    // The app gets the request without the router's headers or its two cookies.
    seen.a.length = 0;
    const page = await reviewer(appA, '/page', {
      headers: {
        cookie: `${String(preview)}; app=1; __Host-tendb-review=x`,
        'x-10db-label': b.label,
        'x-10db-door': 'v1,1,00',
      },
    });
    expect([page.status, page.body]).toEqual([200, 'a']);
    expect(seen.a).toHaveLength(1);
    const headers = seen.a[0]?.headers ?? {};
    expect(Object.keys(headers).filter((name) => name.startsWith('x-10db-'))).toEqual([]);
    expect(headers.cookie).toBe('app=1');

    // Another label's token reaches nothing, and the door's own paths aren't served on the app's host.
    seen.b.length = 0;
    expect(
      (await reviewer(appB, '/page', { headers: { cookie: String(preview) } })).status,
    ).not.toBe(200);
    expect(seen.b).toEqual([]);
    for (const path of ['/__10db', '/__10db/hello', '/__10db/mail']) {
      const own = await reviewer(appA, path, { headers: { cookie: String(preview) } });
      expect([path, own.status]).toEqual([path, 404]);
    }

    // A wrong password's wait holds: the right one inside it is refused too.
    const wrong = await enter(b.label, { secret: b.secret, password: 'wrong' });
    expect([wrong.status, wrong.headers['retry-after']]).toEqual([401, '1']);
    expect((await enter(b.label, { secret: b.secret, password: 'correct horse' })).status).toBe(
      401,
    );
    letGo();
    await doorGone();

    // A door started with another key than the router's: its 401 is the door's refusal.
    keychain.write(REVIEW_DOOR_KEY_ACCOUNT, randomBytes(32).toString('base64'));
    expect(await stepped(connection.test())).toMatchObject({
      ok: false,
      failure: ReviewRoadFailure.DoorRefused,
    });

    // Disconnect leaves no item on the Mac and no install at the router.
    const token = keychain.read(REVIEW_CONTROL_TOKEN_ACCOUNT) ?? '';
    const left = await connection.disconnect();
    expect(left).toMatchObject({ state: ReviewRouterState.NotConnected, refusal: null });
    expect(keychain.accounts()).toEqual([]);
    const gone = await reviewer('127.0.0.1', '/check', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ v: 1, password: false }),
    });
    expect(gone.status).toBe(401);
  });
});
