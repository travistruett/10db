import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { ReviewRouterState } from '@10db/contracts';
import { createTestStore } from '@10db/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { systemClock } from '../src/clock';
import { loadEnv } from '../src/env';
import { createEventBus, createStateStore } from '../src/events';
import { silentLogger } from '../src/log';
import { resolveSandboxRuntime } from '../src/paths';
import { createDoorHost, gateDoorLaunch } from '../src/review-door';
import { createRouterConnection, type RouterConnection } from '../src/review-links';
import { createTunnel, type Tunnel } from '../src/review-tunnel';
import { claimSandboxTempRoot, ensurePrivateRoot, laneTempRoot } from '../src/sandbox';
import {
  appHost,
  doorLink,
  memoryKeychain,
  newLink,
  openApp,
  roadFlow,
  roadRunning,
  type RoadAnswer,
  type RoadRequest,
  type RoadWorld,
} from './review-road-flow';

/**
 * The road test's flow against a deployed router: the pinned `cloudflared` under its own Seatbelt
 * profile, the door under the gate's sandbox, and a Keychain held in memory, so the builder's is
 * untouched. It also checks that the tunnel's public name answers "This link has ended" unsigned, and
 * that Cloudflare's cache never serves one link another's bytes. It runs only with
 * `TENDB_LIVE_REVIEW_ROUTER` (the control API's https address) and `TENDB_LIVE_REVIEW_SETUP_KEY`, on a
 * Mac, outside a sandbox: never in CI.
 */

const env = loadEnv(process.env);
const ADDRESS = env.TENDB_LIVE_REVIEW_ROUTER;
const SETUP_KEY = env.TENDB_LIVE_REVIEW_SETUP_KEY;
const live =
  ADDRESS !== undefined &&
  SETUP_KEY !== undefined &&
  process.platform === 'darwin' &&
  process.env['TENDB_SANDBOX'] !== '1';

const listen = (server: Server): Promise<number> =>
  new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      done(typeof address === 'object' && address !== null ? address.port : 0);
    });
  });

async function send(host: string, path: string, init: RoadRequest = {}): Promise<RoadAnswer> {
  const response = await fetch(`https://${host}${path}`, {
    method: init.method ?? 'GET',
    headers: init.headers ?? {},
    ...(init.body === undefined ? {} : { body: init.body }),
    redirect: 'manual',
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  });
  return {
    status: response.status,
    header: (name) => response.headers.get(name),
    cookies: response.headers.getSetCookie().map((cookie) => cookie.split(';')[0] ?? ''),
    body: await response.text(),
  };
}

describe.skipIf(!live)('the review road, live', () => {
  const counts = { a: 0, b: 0 };
  let root: string;
  let release: () => void;
  let tunnel: Tunnel;
  let connection: RouterConnection;
  let world: RoadWorld;
  let apps: Server[];
  let appPorts: number[];
  let closeStore: () => void;

  beforeAll(async () => {
    // Under home, as the app's folders are: the door's folder is a protected read there.
    root = realpathSync(mkdtempSync(join(homedir(), '.10db-road-')));
    const tmpRoot = ensurePrivateRoot(laneTempRoot());
    const claim = claimSandboxTempRoot(tmpRoot);
    release = () => {
      claim.release();
    };
    mkdirSync(join(root, 'r'), { mode: 0o700 });
    apps = (['a', 'b'] as const).map((app) =>
      createServer((request, response) => {
        if (request.url === '/cached.css') counts[app] += 1;
        response.writeHead(200, {
          'Content-Type': 'text/css',
          'Cache-Control': 'public, max-age=3600',
        });
        response.end(`/* ${app} */`);
      }),
    );
    appPorts = await Promise.all(apps.map(listen));
    const made = createTestStore();
    closeStore = made.close;
    const keychain = memoryKeychain();
    const door = createDoorHost({
      dir: join(root, '.10db', 'review-door'),
      launch: gateDoorLaunch({
        home: root,
        dataDir: join(root, 'Library', 'Application Support', '10db'),
        loginConfigDir: null,
        tmpRoot,
        filesRoot: join(root, 'r'),
        codexLaneTempRoot: join(root, 'l'),
        log: silentLogger,
        runtime: resolveSandboxRuntime(),
      }),
      ledgerDir: join(root, 'ledger'),
      pickerFile: null,
      logger: silentLogger,
    });
    tunnel = createTunnel({ dataDir: join(root, 'data'), keychain, door, logger: silentLogger });
    connection = createRouterConnection({
      state: createStateStore(made.store, createEventBus()),
      keychain,
      tunnel,
      doorSocket: door.socketPath,
      clock: systemClock,
      logger: silentLogger,
    });
    world = {
      connection,
      keychain,
      tunnel,
      door,
      address: ADDRESS ?? '',
      setupKey: SETUP_KEY ?? '',
      controlHost: new URL(ADDRESS ?? 'https://unset').hostname,
      get domain() {
        return connection.status().domain ?? '';
      },
      shellOrigin: (label) => `https://${label}.${world.domain}`,
      send,
      test: (work) => work,
    };
  }, 120_000);

  afterAll(async () => {
    // A failed run still leaves nothing in the account.
    if (connection.status().state === ReviewRouterState.Connected)
      await connection.disconnect().catch(() => undefined);
    await tunnel.stop();
    await Promise.all(apps.map((app) => new Promise((done) => app.close(done))));
    closeStore();
    release();
    // The pinned copy's folder is read-only, and a folder that can't be written keeps its files.
    const tools = join(root, 'data', 'tools');
    if (existsSync(tools))
      for (const copy of readdirSync(tools)) chmodSync(join(tools, copy), 0o700);
    rmSync(root, { recursive: true, force: true });
  }, 60_000);

  it('connects, carries each link to its own app past the cache, and disconnects', async () => {
    await roadFlow(world, async () => {
      // An unsigned request to the tunnel's public name is the Worker's, and never reaches the Mac.
      const status = connection.status();
      const tunnelName = `t-${String(status.install)}.${world.domain}`;
      expect((await send(tunnelName, '/')).body).toContain('This link has ended');

      const letGo = tunnel.hold();
      await roadRunning(tunnel);
      const a = await newLink(world, null);
      const b = await newLink(world, null);
      const links = [
        doorLink(world, a.label, appPorts[0] ?? 0),
        doorLink(world, b.label, appPorts[1] ?? 0),
      ];
      tunnel.serve(() => links);
      await tunnel.refresh();
      const previews = {
        a: (await openApp(world, a)).preview,
        b: (await openApp(world, b)).preview,
      };
      const fetchCss = (label: string, preview: string) =>
        send(appHost(world, label), '/cached.css', { headers: { cookie: preview } });
      // The connector registers a moment after it starts: the asleep page until then reaches no app.
      const deadline = Date.now() + 60_000;
      let first = await fetchCss(a.label, previews.a);
      while (first.status !== 200 && Date.now() < deadline) {
        await delay(500);
        first = await fetchCss(a.label, previews.a);
      }
      const answers = [
        first,
        await fetchCss(a.label, previews.a),
        await fetchCss(b.label, previews.b),
        await fetchCss(b.label, previews.b),
      ];
      expect(answers.map((answer) => [answer.status, answer.body])).toEqual([
        [200, '/* a */'],
        [200, '/* a */'],
        [200, '/* b */'],
        [200, '/* b */'],
      ]);
      expect(counts).toEqual({ a: 2, b: 2 });
      letGo();
    });
  }, 300_000);
});
