import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type Server,
} from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { ReviewTunnelState, type ReviewRoadTestDto } from '@10db/contracts';
import { createTestStore } from '@10db/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ManualClock } from '../src/clock';
import { createEventBus, createStateStore } from '../src/events';
import { silentLogger } from '../src/log';
import { createDoorHost, type DoorLaunch } from '../src/review-door';
import { createRouterConnection } from '../src/review-links';
import { createTunnel, type Tunnel, type TunnelLaunch } from '../src/review-tunnel';
import {
  appHost,
  doorGone,
  doorLink,
  enter,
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
 * The review road through the real pipeline: the router's stand-in (the built Worker under Miniflare, its
 * own process), the real door on a socket, the tunnel's supervisor with an idle process for
 * `cloudflared` (the stand-in reaches the door's socket itself), and the Mac's connection over a Keychain
 * held in memory. While connected it holds the router's proxy guards. No Seatbelt, no real `cloudflared`,
 * no Cloudflare.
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

const listen = (server: Server): Promise<number> =>
  new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      done(typeof address === 'object' && address !== null ? address.port : 0);
    });
  });

/** A request to the stand-in under one of the Worker's names, sent to its loopback port. */
const sendTo =
  (port: number) =>
  (host: string, path: string, init: RoadRequest = {}): Promise<RoadAnswer> =>
    new Promise((done, fail) => {
      const sent = httpRequest(
        {
          host: '127.0.0.1',
          port,
          path,
          method: init.method ?? 'GET',
          headers: { ...init.headers, host: `${host}:${String(port)}` },
        },
        (response) => {
          let body = '';
          response.setEncoding('utf8');
          response.on('data', (chunk: string) => (body += chunk));
          response.on('end', () => {
            const header = (name: string) => {
              const value = response.headers[name.toLowerCase()];
              return Array.isArray(value) ? value.join(', ') : (value ?? null);
            };
            const cookies = (response.headers['set-cookie'] ?? []).map(
              (cookie) => cookie.split(';')[0] ?? '',
            );
            done({ status: response.statusCode ?? 0, header, cookies, body });
          });
        },
      );
      sent.on('error', fail);
      sent.end(init.body);
    });

const StandinLine = z.object({ url: z.string(), setupKey: z.string() });

describe('the review road', () => {
  const clock = new ManualClock(new Date());
  const seen: Record<'a' | 'b', IncomingHttpHeaders[]> = { a: [], b: [] };
  let root: string;
  let router: ChildProcess;
  let tunnel: Tunnel;
  let world: RoadWorld;
  let apps: Server[];
  let appPorts: number[];
  let closeStore: () => void;

  /** Runs a Test to its end, stepping the clock one probe gap at a time once the road is running. */
  async function stepped(work: Promise<ReviewRoadTestDto>): Promise<ReviewRoadTestDto> {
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
    const port = Number(new URL(started.url).port);

    apps = (['a', 'b'] as const).map((app) =>
      createServer((request, response) => {
        seen[app].push(request.headers);
        response.writeHead(200, { 'Content-Type': 'text/plain' });
        response.end(app);
      }),
    );
    appPorts = await Promise.all(apps.map(listen));

    const made = createTestStore();
    closeStore = made.close;
    const keychain = memoryKeychain();
    const door = createDoorHost({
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
    world = {
      connection: createRouterConnection({
        state: createStateStore(made.store, createEventBus()),
        keychain,
        tunnel,
        doorSocket: door.socketPath,
        clock,
        logger: silentLogger,
      }),
      keychain,
      tunnel,
      door,
      address: started.url,
      setupKey: started.setupKey,
      controlHost: '127.0.0.1',
      domain: DOMAIN,
      shellOrigin: (label) => `http://${label}.${DOMAIN}:${String(port)}`,
      send: sendTo(port),
      test: stepped,
    };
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
    await roadFlow(world, async () => {
      // Two links on the road, each to its own app, while the road is held.
      const letGo = tunnel.hold();
      await roadRunning(tunnel);
      const a = await newLink(world, null);
      const b = await newLink(world, 'correct horse');
      const links = [
        doorLink(world, a.label, appPorts[0] ?? 0),
        doorLink(world, b.label, appPorts[1] ?? 0),
      ];
      let unreadable = false;
      tunnel.serve(() => {
        if (unreadable) throw new Error('the link rows could not be read');
        return links;
      });
      await tunnel.refresh();

      // A ticket opens the app once, and only once.
      const { ticket, preview } = await openApp(world, a);
      expect(
        (await world.send(appHost(world, a.label), `/__10db/open?t=${ticket}`)).status,
      ).not.toBe(302);

      // The app gets the request without the router's headers or its two cookies.
      seen.a.length = 0;
      const page = await world.send(appHost(world, a.label), '/page', {
        headers: {
          cookie: `${preview}; app=1; __Host-tendb-review=x`,
          'x-10db-label': b.label,
          'x-10db-door': 'v1,1,00',
        },
      });
      expect([page.status, page.body]).toEqual([200, 'a']);
      expect(seen.a).toHaveLength(1);
      const headers = seen.a[0] ?? {};
      expect(Object.keys(headers).filter((name) => name.startsWith('x-10db-'))).toEqual([]);
      expect(headers.cookie).toBe('app=1');

      // Another label's token reaches nothing, and the door's own paths aren't served on the app's host.
      seen.b.length = 0;
      const other = await world.send(appHost(world, b.label), '/page', {
        headers: { cookie: preview },
      });
      expect(other.status).not.toBe(200);
      expect(seen.b).toEqual([]);
      for (const path of ['/__10db', '/__10db/hello', '/__10db/mail']) {
        const own = await world.send(appHost(world, a.label), path, {
          headers: { cookie: preview },
        });
        expect([path, own.status]).toEqual([path, 404]);
      }

      // A wrong password's wait holds: the right one inside it is refused too.
      const wrong = await enter(world, b.label, { secret: b.secret, password: 'wrong' });
      expect([wrong.status, wrong.header('retry-after')]).toEqual([401, '1']);
      const early = await enter(world, b.label, { secret: b.secret, password: 'correct horse' });
      expect(early.status).toBe(401);

      // The door dies under a live link: its restart writes the links again from the source.
      const ledger = readFileSync(join(root, 'ledger', 'review-door.json'), 'utf8');
      const { pgid } = z.object({ pgid: z.int() }).parse(JSON.parse(ledger));
      process.kill(-pgid, 'SIGKILL');
      await doorGone(world.door.socketPath);
      const served = () =>
        world.send(appHost(world, a.label), '/page', { headers: { cookie: preview } });
      const serves = async () => {
        const deadline = Date.now() + 30_000;
        let again = await served();
        while (again.body !== 'a') {
          if (Date.now() > deadline)
            throw new Error(`the link is not served: ${String(again.status)}`);
          await delay(50);
          again = await served();
        }
        expect(again.status).toBe(200);
      };
      await serves();

      // A source that can't be read fails closed: the door keeps no table it was not given.
      unreadable = true;
      await tunnel.refresh();
      seen.a.length = 0;
      expect((await served()).body).not.toBe('a');
      expect(seen.a).toEqual([]);
      expect(tunnel.status().refusal ?? '').not.toContain('link rows');
      // The road is still held, so the door is tried again and serves the links once they read.
      unreadable = false;
      await serves();
      letGo();
    });
  });
});
