import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import {
  ANSWERER_HEADER,
  Answerer,
  CreateLinkAnswer,
  ReviewRoadFailure,
  ReviewRouterState,
  ReviewTunnelState,
  ShellEnterAnswer,
  type ReviewLabel,
  type ReviewRoadTestDto,
} from '@10db/contracts';
import { expect } from 'vitest';
import { z } from 'zod';
import {
  KeychainLabel,
  KeychainService,
  REVIEW_CONTROL_TOKEN_ACCOUNT,
  REVIEW_DOOR_KEY_ACCOUNT,
  REVIEW_TUNNEL_TOKEN_ACCOUNT,
  type Keychain,
} from '../src/environment';
import type { DoorHost, DoorLaunch } from '../src/review-door';
import type { RouterConnection } from '../src/review-links';
import type { Tunnel, TunnelLaunch } from '../src/review-tunnel';

/**
 * The review road's one flow, shared by the road test (the router's stand-in) and the live check (a
 * deployed router): Connect with a wrong setup key, then the right one, Test, what the world checks
 * while connected, Test against a door with another key, and Disconnect.
 */

const daemonRoot = resolve(import.meta.dirname, '..');
const routerRoot = resolve(daemonRoot, '../router');
const PATH = process.env['PATH'] ?? '/usr/bin:/bin';

/** The door's entry from source under tsx, in its own process group. */
export const plainDoorLaunch: DoorLaunch = ({ entry, dir }) =>
  Promise.resolve({
    child: spawn(process.execPath, ['--import', 'tsx', entry, dir], {
      cwd: daemonRoot,
      detached: true,
      stdio: 'pipe',
      env: { PATH },
    }),
    dispose: () => Promise.resolve(),
  });

/**
 * Script for a detached stand-in: it keeps the process up until the test run that started it is gone. A run
 * ended by a signal, as `timeout` ends one, never reaches the teardown that would stop the process. Only
 * ESRCH means gone: a sandboxed process may not signal the run, which is EPERM.
 */
export const UNTIL_TEST_RUN_ENDS = `
setInterval(() => {
  try {
    process.kill(${String(process.pid)}, 0);
  } catch (error) {
    if (error.code === 'ESRCH') process.exit();
  }
}, 1000);
`;

/** In place of `cloudflared`: a process that idles until it is signalled. */
export const idleCloudflared: TunnelLaunch = () =>
  spawn(process.execPath, ['-e', UNTIL_TEST_RUN_ENDS], {
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH },
  });

const StandinLine = z.object({ url: z.string(), setupKey: z.string() });

/** The router's stand-in (the built Worker under Miniflare) in its own process, once it listens. */
export async function startStandinRouter(
  root: string,
): Promise<{ child: ChildProcess; url: string; setupKey: string; port: number }> {
  const child = spawn(process.execPath, [join(routerRoot, 'scripts', 'standin.ts')], {
    cwd: routerRoot,
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { PATH, HOME: process.env['HOME'] ?? root, TMPDIR: tmpdir() },
  });
  const line = await new Promise<string>((done, fail) => {
    createInterface({ input: child.stdout }).once('line', done);
    child.once('exit', () => {
      fail(new Error('the stand-in router exited before it listened'));
    });
  });
  const started = StandinLine.parse(JSON.parse(line));
  return { child, ...started, port: Number(new URL(started.url).port) };
}

/**
 * The control client's lookup for the stand-in's `.localhost` names: what macOS answers, IPv6 first, on
 * every OS a test runs on. The stand-in listens on 127.0.0.1 only.
 */
export const standinLookup = (): Promise<readonly string[]> =>
  Promise.resolve(['::1', '127.0.0.1']);

/** A request to the stand-in under one of the Worker's names, sent to its loopback port. */
export const sendTo =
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

export interface MemoryKeychain extends Keychain {
  accounts(): string[];
}

/** A Keychain held in memory, so the builder's own is never touched. */
export function memoryKeychain(): MemoryKeychain {
  const items = new Map<string, { secret: string; label: string }>();
  return {
    service: KeychainService.Dev,
    read: (account) => items.get(account)?.secret ?? null,
    readAsync: (account) => Promise.resolve(items.get(account)?.secret ?? null),
    write: (account, secret, label) => {
      items.set(account, { secret, label });
    },
    remove: (account) => {
      items.delete(account);
    },
    items: () => Promise.resolve([...items].map(([account, { label }]) => ({ account, label }))),
    accounts: () => [...items.keys()].sort(),
  };
}

export interface RoadAnswer {
  status: number;
  header(name: string): string | null;
  /** Each `Set-Cookie`'s name and value. */
  cookies: string[];
  body: string;
}

export interface RoadRequest {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface RoadWorld {
  connection: RouterConnection;
  keychain: MemoryKeychain;
  tunnel: Tunnel;
  door: DoorHost;
  address: string;
  setupKey: string;
  /** The control API's host name. */
  controlHost: string;
  /** The router's domain, under which the shell and app hosts are. */
  domain: string;
  /** `http://<label>.<domain>:<port>` or `https://<label>.<domain>`. */
  shellOrigin(label: string): string;
  /** A request to the router under one of its names. */
  send(host: string, path: string, init?: RoadRequest): Promise<RoadAnswer>;
  /** Runs a Test to its end: the stand-in steps a clock, the live check waits. */
  test(work: Promise<ReviewRoadTestDto>): Promise<ReviewRoadTestDto>;
}

const THREE_SECRETS = [
  REVIEW_CONTROL_TOKEN_ACCOUNT,
  REVIEW_DOOR_KEY_ACCOUNT,
  REVIEW_TUNNEL_TOKEN_ACCOUNT,
].sort();

export function control(
  world: RoadWorld,
  method: string,
  path: string,
  body?: unknown,
  token = world.keychain.read(REVIEW_CONTROL_TOKEN_ACCOUNT) ?? '',
): Promise<RoadAnswer> {
  return world.send(world.controlHost, path, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      [ANSWERER_HEADER]: Answerer.Builder,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

/** A link at the router, at generation 1, epoch 0; its label and secret. */
export async function newLink(world: RoadWorld, password: string | null) {
  const secret = randomBytes(24).toString('base64url');
  const salt = randomBytes(16);
  const made = await control(world, 'POST', '/links', {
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
  expect((await control(world, 'PUT', `/links/${label}`, { v: 1, generation: 1 })).status).toBe(
    204,
  );
  return { label, secret };
}

/** The door's table entry that sends a link's generation 1 to an app on a loopback port. */
export function doorLink(world: RoadWorld, label: ReviewLabel, port: number) {
  return {
    label,
    epoch: 0,
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    quotaBytesLeft: 10_000_000,
    quotaFrom: new Date().toISOString(),
    shellOrigin: world.shellOrigin(label),
    appOrigin: world.shellOrigin(`app-${label}`),
    adapter: { framing: 'app' as const, serviceWorker: 'refuse' as const, picker: 'off' as const },
    browserHosts: [],
    generations: [
      {
        number: 1,
        state: 'live' as const,
        address: '127.0.0.1' as const,
        port,
        host: `127.0.0.1:${String(port)}`,
        route: '/',
        cookies: [],
        folder: '/copy',
      },
    ],
  };
}

export const appHost = (world: RoadWorld, label: string) => `app-${label}.${world.domain}`;

export function enter(world: RoadWorld, label: string, body: object): Promise<RoadAnswer> {
  return world.send(`${label}.${world.domain}`, '/__10db/enter', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: world.shellOrigin(label) },
    body: JSON.stringify({ v: 1, ...body }),
  });
}

/** Enters a link and spends its ticket; the ticket and the preview cookie the app's host answered. */
export async function openApp(
  world: RoadWorld,
  link: { label: string; secret: string },
): Promise<{ ticket: string; preview: string }> {
  const entered = await enter(world, link.label, { secret: link.secret });
  expect(entered.status).toBe(200);
  const { ticket } = ShellEnterAnswer.parse(JSON.parse(entered.body));
  const opened = await world.send(appHost(world, link.label), `/__10db/open?t=${ticket}`);
  expect(opened.status).toBe(302);
  const preview = opened.cookies.find((cookie) => cookie.startsWith('__Host-tendb-preview='));
  if (preview === undefined) throw new Error('open set no preview cookie');
  return { ticket, preview };
}

export async function roadRunning(tunnel: Tunnel): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (tunnel.status().state !== ReviewTunnelState.Running) {
    if (Date.now() > deadline) throw new Error(`the road is ${tunnel.status().state}`);
    await delay(10);
  }
}

/** Resolves once nothing answers on the door's socket: the let-go has stopped the road. */
export async function doorGone(socketPath: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  const answers = () =>
    new Promise<boolean>((done) => {
      const socket = connect(socketPath);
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

/** The flow; `whileConnected` runs with the road let go of, and lets go of any hold it takes. */
export async function roadFlow(
  world: RoadWorld,
  whileConnected: () => Promise<void>,
): Promise<void> {
  const { connection, keychain } = world;
  // A wrong setup key is refused in the router's words and stores nothing.
  await expect(
    connection.connect({ address: world.address, setupKey: 'not-the-setup-key' }),
  ).rejects.toMatchObject({ name: 'RouterRefusedError' });
  expect(keychain.accounts()).toEqual([]);
  expect(connection.status().state).toBe(ReviewRouterState.NotConnected);
  // A key no header can carry is refused without its words: the refusal is served to paired devices.
  const unsendable = `abc\n${world.setupKey}`;
  const refused: unknown = await connection
    .connect({ address: world.address, setupKey: unsendable })
    .then(
      () => null,
      (error: unknown) => error,
    );
  expect(String(refused instanceof Error ? refused.message : refused)).not.toContain(
    world.setupKey,
  );
  expect(connection.status().refusal ?? '').not.toContain(world.setupKey);
  expect(keychain.accounts()).toEqual([]);

  // Connect, then Test: ok, and the Keychain holds exactly the three secrets.
  const connected = await connection.connect({ address: world.address, setupKey: world.setupKey });
  expect(connected.state).toBe(ReviewRouterState.Connected);
  expect(keychain.accounts()).toEqual(THREE_SECRETS);
  expect(await world.test(connection.test())).toMatchObject({
    failure: null,
    warnings: [],
  });

  await whileConnected();
  await doorGone(world.door.socketPath);

  // A door started with another key than the router's: its 401 is the door's refusal.
  keychain.write(
    REVIEW_DOOR_KEY_ACCOUNT,
    randomBytes(32).toString('base64'),
    KeychainLabel.ReviewDoorKey,
  );
  expect(await world.test(connection.test())).toMatchObject({
    failure: ReviewRoadFailure.DoorRefused,
  });

  // Disconnect leaves no item on the Mac and no install at the router.
  const token = keychain.read(REVIEW_CONTROL_TOKEN_ACCOUNT) ?? '';
  const left = await connection.disconnect();
  expect(left).toMatchObject({ state: ReviewRouterState.NotConnected, refusal: null });
  expect(keychain.accounts()).toEqual([]);
  const gone = await control(world, 'POST', '/check', { v: 1, password: false }, token);
  expect(gone.status).toBe(401);
}
