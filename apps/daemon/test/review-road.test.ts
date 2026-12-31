import type { ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { ReviewTunnelState, type ReviewRoadTestDto, type RouterBuild } from '@10db/contracts';
import { createTestStore } from '@10db/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ManualClock } from '../src/clock';
import { createEventBus, createStateStore } from '../src/events';
import { silentLogger } from '../src/log';
import { createDoorHost } from '../src/review-door';
import {
  createControlClient,
  createRouterConnection,
  type RouterConnection,
} from '../src/review-links';
import { createTunnel, type Tunnel } from '../src/review-tunnel';
import { createMemoryKeychain } from './fixtures';
import {
  appHost,
  doorGone,
  doorLink,
  enter,
  idleCloudflared,
  newLink,
  openApp,
  plainDoorLaunch,
  roadFlow,
  roadRunning,
  sendTo,
  standinLookup,
  startStandinRouter,
  type RoadWorld,
} from './review-road-flow';
import { listen } from './listen';

/**
 * The review road through the real pipeline: the router's stand-in (the built Worker under Miniflare, its
 * own process), the real door on a socket, the tunnel's supervisor with an idle process for
 * `cloudflared` (the stand-in reaches the door's socket itself), and the Mac's connection over a Keychain
 * held in memory. While connected it holds the router's proxy guards. No Seatbelt, no real `cloudflared`,
 * no Cloudflare.
 */

const DOMAIN = 'review.localhost';

describe('the review road', () => {
  const clock = new ManualClock(new Date());
  const seen: Record<'a' | 'b', IncomingHttpHeaders[]> = { a: [], b: [] };
  let root: string;
  let router: ChildProcess;
  let tunnel: Tunnel;
  let world: RoadWorld;
  /** This Mac's connection as a 10db built with another router than the checkout's would hold it. */
  let builtWith: (shipped: RouterBuild) => RouterConnection;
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
    const started = await startStandinRouter(root);
    router = started.child;
    const port = started.port;

    apps = (['a', 'b'] as const).map((app) =>
      createServer((request, response) => {
        seen[app].push(request.headers);
        response.writeHead(200, { 'Content-Type': 'text/plain' });
        response.end(app);
      }),
    );
    appPorts = await Promise.all(apps.map((app) => listen(app)));

    const made = createTestStore();
    closeStore = made.close;
    const keychain = createMemoryKeychain();
    const door = createDoorHost({
      dir: join(root, 'door'),
      launch: plainDoorLaunch,
      ledgerDir: join(root, 'ledger'),
      pickerFile: null,
      logger: silentLogger,
    });
    tunnel = createTunnel({
      dataDir: join(root, 'data'),
      keychain,
      door,
      logger: silentLogger,
      launch: idleCloudflared,
      ensure: () => Promise.resolve(realpathSync(process.execPath)),
      lookup: (host) =>
        Promise.resolve(host.startsWith('region1') ? ['198.41.192.7'] : ['198.41.200.13']),
    });
    const connectionDeps = {
      state: createStateStore(made.store, createEventBus()),
      keychain,
      tunnel,
      doorSocket: door.socketPath,
      clock,
      logger: silentLogger,
      client: createControlClient({ keychain, lookup: standinLookup }),
    };
    builtWith = (shipped) =>
      createRouterConnection({ ...connectionDeps, shippedBuild: () => Promise.resolve(shipped) });
    world = {
      connection: createRouterConnection(connectionDeps),
      keychain,
      tunnel,
      door,
      address: started.url,
      setupKey: started.setupKey,
      controlHost: new URL(started.url).hostname,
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
      // The stand-in is this checkout's router, so it is not older than this 10db; it is than a later 10db with
      // another router, not than an earlier one, and a router with no `/build` always is.
      expect(await world.connection.build()).toEqual({ older: false });
      const digest = 'f'.repeat(64);
      const later = builtWith({ digest, committedAt: Math.floor(Date.now() / 1000) + 60 });
      expect(await later.build()).toEqual({ older: true });
      expect(await builtWith({ digest, committedAt: 1 }).build()).toEqual({ older: false });
      const beforeBuilds = createControlClient({
        keychain: world.keychain,
        fetch: () => Promise.resolve(Response.json({ error: 'not_found' }, { status: 404 })),
      });
      const { install } = world.connection.status();
      if (install === null) throw new Error('this Mac is not connected');
      expect(await beforeBuilds.build('https://router.example', install)).toBeNull();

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
