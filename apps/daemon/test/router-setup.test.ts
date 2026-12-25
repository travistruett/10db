import { createHash } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createServer, request as httpRequest, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  REVIEW_V,
  ReviewRouterState,
  RouterSetupStep,
  type RouterCheckAnswer,
} from '@10db/contracts';
import { createTestStore } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ManualClock } from '../src/clock';
import { createEventBus, createStateStore } from '../src/events';
import { silentLogger } from '../src/log';
import { createDoorHost } from '../src/review-door';
import {
  createControlClient,
  createRouterConnection,
  createRouterSetup,
  type RouterConnection,
  type RouterSetup,
} from '../src/review-links';
import { createTunnel, type Tunnel } from '../src/review-tunnel';
import {
  idleCloudflared,
  memoryKeychain,
  plainDoorLaunch,
  standinLookup,
} from './review-road-flow';

/**
 * Set Up Review Links with the network alone faked: Cloudflare behind `fetch`, and the router a small server on this
 * Mac that knows only the setup key last put on it. The sign-in's listener, the connection, its control client, the
 * door and the tunnel are the real ones. It proves nothing about Cloudflare's own answers.
 */

const ACCOUNT = 'a'.repeat(32);
const DOMAIN = 'review.localhost';
const ACCESS = 'access-token-of-this-test';
const INSTALL = 'abcdefgh';

const listen = (server: Server): Promise<number> =>
  new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      done(typeof address === 'object' && address !== null ? address.port : 0);
    });
  });

describe('Set Up Review Links', () => {
  let root: string;
  let clock: ManualClock;
  let connection: RouterConnection;
  let tunnel: Tunnel;
  let setup: RouterSetup;
  let router: Server;
  let closeStore: () => void;
  /** Every call in order: Cloudflare's by name, the router's by method and path. */
  let calls: string[];
  /** The key last put on the router; it takes it from the second try. */
  let setupKey: string | null;
  let challenge: string;
  /** Names a Cloudflare call to answer with a 500, or to hold until it is aborted. */
  let fails: string | null;
  let holds: string | null;
  /** The router's own settings, over the ones that work. */
  let settings: Record<string, string>;

  const json = (body: unknown, status = 200): Response => Response.json(body, { status });

  /** Cloudflare: the token endpoints and the four API calls the setup makes. */
  function cloudflare(port: number): typeof fetch {
    return async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input);
      const name = url.pathname.split('/').at(-1) ?? '';
      calls.push(name);
      if (name === holds)
        await new Promise((_, fail) => {
          init?.signal?.addEventListener('abort', () => {
            fail(new DOMException('aborted', 'AbortError'));
          });
        });
      if (name === fails) return json({ errors: [{ code: 10_000, message: ACCESS }] }, 500);
      if (url.origin === 'https://dash.cloudflare.com') {
        const form = new URLSearchParams(init?.body instanceof URLSearchParams ? init.body : '');
        if (name === 'revoke') {
          expect(form.get('token')).toBe(ACCESS);
          return new Response('');
        }
        const verifier = form.get('code_verifier') ?? '';
        expect(createHash('sha256').update(verifier).digest('base64url')).toBe(challenge);
        return json({ access_token: ACCESS, token_type: 'bearer', expires_in: 3_600 });
      }
      expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${ACCESS}`);
      switch (name) {
        case 'accounts':
          return json({ result: [{ id: ACCOUNT, name: 'Links' }] });
        case 'zones':
          return json({ result: [{ name: DOMAIN, status: 'active' }] });
        case 'settings':
          return json({
            result: {
              bindings: [
                { name: 'INSTALL', type: 'durable_object_namespace' },
                { name: 'SETUP_KEY', type: 'secret_text' },
                ...Object.entries({
                  DOMAIN,
                  PUBLIC_SCHEME: 'http',
                  PUBLIC_PORT: String(port),
                  ...settings,
                }).map(([variable, text]) => ({ name: variable, type: 'plain_text', text })),
              ],
            },
          });
        case 'secrets': {
          const body: unknown = JSON.parse(typeof init?.body === 'string' ? init.body : '{}');
          setupKey =
            typeof body === 'object' && body !== null && 'text' in body ? String(body.text) : null;
          return json({ success: true });
        }
        default:
          return json({}, 404);
      }
    };
  }

  /** The browser coming back from Cloudflare's page. */
  const comeBack = (change: { state?: string; host?: string } = {}): Promise<number> => {
    const page = new URL(setup.status().authorizeUrl ?? '');
    challenge = page.searchParams.get('code_challenge') ?? '';
    const back = new URL(page.searchParams.get('redirect_uri') ?? '');
    back.searchParams.set('code', 'the-code');
    back.searchParams.set('state', change.state ?? page.searchParams.get('state') ?? '');
    return new Promise((done, fail) => {
      httpRequest(
        back,
        { headers: { host: change.host ?? back.host }, agent: false },
        (response) => {
          response.resume();
          done(response.statusCode ?? 0);
        },
      )
        .once('error', fail)
        .end();
    });
  };

  const reaches = (step: RouterSetupStep): Promise<void> =>
    vi.waitFor(
      () => {
        // The one wait on the clock here is for a new key to reach the router.
        clock.advance(500);
        expect(setup.status()).toMatchObject({ step });
      },
      { timeout: 20_000, interval: 20 },
    );

  beforeEach(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), '10db-setup-')));
    clock = new ManualClock();
    calls = [];
    setupKey = null;
    challenge = '';
    fails = null;
    holds = null;
    settings = {};
    let tries = 0;
    router = createServer((request, response) => {
      const name = `${request.method ?? ''} ${request.url ?? ''}`;
      calls.push(name);
      request.resume();
      const send = (status: number, body: object): void => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(JSON.stringify(body));
      };
      if (name === 'POST /installs') {
        tries += 1;
        if (tries === 1 || request.headers.authorization !== `Bearer ${setupKey ?? ''}`)
          send(401, { error: 'unauthorized' });
        else
          send(200, {
            v: REVIEW_V,
            install: INSTALL,
            controlToken: `rc1.${INSTALL}.${'t'.repeat(16)}.${'s'.repeat(32)}`,
            domain: DOMAIN,
            tunnel: {
              id: '7f1f4b7e-7c0a-4c39-9a53-0a8f0f3f4e11',
              hostname: `t-${INSTALL}.${DOMAIN}`,
              token: 'tunnel-token',
            },
          });
        return;
      }
      const seconds = Math.floor(clock.now().getTime() / 1_000);
      const check: RouterCheckAnswer = {
        v: REVIEW_V,
        ok: true,
        status: 200,
        routerTime: seconds,
        doorTime: seconds,
        // As a Worker that says `wide` of every token answers.
        token: { tunnels: true, dns: true, wide: true },
      };
      send(200, check);
    });
    const port = await listen(router);
    const made = createTestStore();
    closeStore = made.close;
    const keychain = memoryKeychain();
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
      lookup: () => Promise.resolve(['198.41.192.7']),
    });
    connection = createRouterConnection({
      state: createStateStore(made.store, createEventBus()),
      keychain,
      tunnel,
      doorSocket: door.socketPath,
      clock,
      logger: silentLogger,
      client: createControlClient({ keychain, lookup: standinLookup }),
    });
    setup = createRouterSetup({
      connection,
      tunnel,
      clock,
      logger: silentLogger,
      fetch: cloudflare(port),
      port: 0,
    });
  });

  afterEach(async () => {
    await setup.stop();
    await tunnel.stop();
    router.closeAllConnections();
    await new Promise((done) => router.close(done));
    closeStore();
    rmSync(root, { recursive: true, force: true });
  });

  it('connects with the key it put on the router, once the sign-in is given up', async () => {
    await setup.start();
    expect(await comeBack()).toBe(200);
    await reaches(RouterSetupStep.Ready);

    expect(connection.status()).toMatchObject({
      state: ReviewRouterState.Connected,
      domain: DOMAIN,
      lastTest: { failure: null, warnings: [] },
    });
    // The first key is refused, as while it spreads, and tried again; the revoke comes before the router hears anything.
    expect(calls.slice(calls.indexOf('secrets'), calls.indexOf('secrets') + 5)).toEqual([
      'secrets',
      'revoke',
      'POST /installs',
      'POST /installs',
      'PUT /door-key',
    ]);
    const said = JSON.stringify([setup.status(), connection.status()]);
    expect(said).not.toContain(ACCESS);
    expect(said).not.toContain(setupKey);
  });

  it.each(['accounts', 'zones', 'settings', 'secrets'])(
    'gives the sign-in up when Cloudflare fails at %s',
    async (call) => {
      fails = call;
      await setup.start();
      await comeBack();
      await reaches(RouterSetupStep.Stopped);

      expect(calls.at(-1)).toBe('revoke');
      expect(setup.status().message).not.toContain(ACCESS);
      expect(connection.status().state).toBe(ReviewRouterState.NotConnected);
    },
  );

  it.each([{ CONTROL_HOST: 'evil.example' }, { DOMAIN: 'evil.example' }])(
    'sends no key to an address outside the account: %o',
    async (named) => {
      // Plain http is refused to any address but this Mac's, which would hide the check under test.
      settings = { PUBLIC_SCHEME: 'https', ...named };
      await setup.start();
      await comeBack();
      await reaches(RouterSetupStep.Stopped);

      expect(calls).not.toContain('secrets');
      expect(calls.at(-1)).toBe('revoke');
    },
  );

  it('gives the sign-in up when it is cancelled while it looks', async () => {
    holds = 'settings';
    await setup.start();
    await comeBack();
    await vi.waitFor(
      () => {
        expect(calls).toContain('settings');
      },
      { timeout: 20_000 },
    );
    expect(await setup.cancel()).toMatchObject({ step: RouterSetupStep.Idle });

    expect(calls.at(-1)).toBe('revoke');
    expect(calls).not.toContain('secrets');
  });

  it('answers only the page it opened', async () => {
    await setup.start();
    expect(await comeBack({ state: 'another' })).toBe(404);
    expect(await comeBack({ host: 'rebound.example' })).toBe(404);

    expect(setup.status().step).toBe(RouterSetupStep.Waiting);
    expect(calls).toEqual([]);
  });
});
