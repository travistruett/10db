import { createServer, request, type IncomingHttpHeaders, type Server } from 'node:http';
import { connect } from 'node:net';
import { mintId, type DeviceId, type ProjectId } from '@10db/contracts';

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ManualClock } from '../clock';
import { createSocketRegistry } from '../devices';
import { silentLogger } from '../log';
import { PREVIEW_COOKIE } from './admit';
import { startPreviewListener } from './listener';
import { loginCookieLines } from './login-cookies';
import { createPreviewSessions } from './sessions';

const HOST = 'mac.tail1234.ts.net:4320';
const ORIGIN = `https://${HOST}`;
const LOGIN = 'builder@example.com';

const closers: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

interface Answer {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

/** A project's app: it says what it was asked, never finishes `/endless`, and accepts any WebSocket upgrade. */
async function startApp(): Promise<{ readonly url: string; readonly seen: string[] }> {
  const seen: string[] = [];
  const server: Server = createServer((req, res) => {
    if (req.url === '/endless') {
      res.write('and so on');
      return;
    }
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString()));
    req.on('end', () => {
      seen.push(`${req.method ?? ''} ${req.url ?? ''}`);
      res.end(JSON.stringify({ body, cookie: req.headers.cookie ?? null }));
    });
  });
  server.on('upgrade', (req, socket) => {
    socket.on('error', () => undefined);
    if (req.url === '/silent') return;
    seen.push(`UPGRADE ${req.url ?? ''}`);
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: upgrade\r\n\r\n',
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  closers.push(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return { url: `http://127.0.0.1:${String(address.port)}`, seen };
}

async function setup() {
  const clock = new ManualClock();
  const sockets = createSocketRegistry();
  const sessions = createPreviewSessions({ clock, sockets, cookieKey: 'a key' });
  const app = await startApp();
  const keptUp: ProjectId[] = [];
  const started = await startPreviewListener({
    port: 0,
    clock,
    log: silentLogger,
    sockets,
    sessions,
    holderOf: () => Promise.resolve(null),
    allowlists: () => ({ hosts: [HOST], origins: [ORIGIN] }),
    hostLogin: () => LOGIN,
    appUrlOf: () => app.url,
    loginCookies: () => ['app_session=abc; Path=/; HttpOnly'],
    keepUp: ({ projectId }) => {
      keptUp.push(projectId);
      return null;
    },
  });
  if (!started.ok) throw new Error('the port is held');
  closers.push(() => started.listener.close());

  /** One request as Tailscale serve hands it over. `closed` settles when an upgraded socket ends. */
  const ask = (
    path: string,
    init: { method?: string; headers?: Record<string, string>; body?: string } = {},
  ) =>
    new Promise<Answer & { readonly closed: Promise<void> }>((resolve, reject) => {
      const req = request({
        host: '127.0.0.1',
        port: started.listener.port,
        path,
        method: init.method ?? 'GET',
        headers: { Host: HOST, 'Tailscale-User-Login': LOGIN, ...init.headers },
        agent: false,
      });
      req.on('response', (res) => {
        if (path === '/endless') {
          const closed = new Promise<void>((done) => res.once('close', done));
          res.on('error', () => undefined).resume();
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: '', closed });
          return;
        }
        let body = '';
        res.on('data', (chunk: Buffer) => (body += chunk.toString()));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body,
            closed: Promise.resolve(),
          });
        });
      });
      req.on('upgrade', (res, socket) => {
        closers.push(() => {
          socket.destroy();
        });
        const closed = new Promise<void>((done) =>
          socket.once('close', () => {
            done();
          }),
        );
        socket.resume();
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: '', closed });
      });
      req.on('error', reject);
      req.end(init.body);
    });
  const enter = (ticket: string, headers: Record<string, string> = {}) =>
    ask('/__10db/enter', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: ORIGIN,
        ...headers,
      },
      body: new URLSearchParams({ ticket }).toString(),
    });
  /** Opens a session and answers its cookie, as a browser would send it. */
  const signIn = async (
    input: { deviceId?: DeviceId | null; projectId?: ProjectId; route?: string } = {},
  ) => {
    const { ticket } = sessions.issue({
      projectId: input.projectId ?? mintId('Project'),
      deviceId: input.deviceId ?? null,
      route: input.route ?? '/',
    });
    return cookieOf(await enter(ticket));
  };
  return { clock, sockets, sessions, app, keptUp, ask, enter, signIn, listener: started.listener };
}

const UPGRADE = { Connection: 'Upgrade', Upgrade: 'websocket', Origin: ORIGIN };

const cookieOf = (answer: Answer): string =>
  answer.headers['set-cookie']
    ?.find((line) => line.startsWith(`${PREVIEW_COOKIE}=`))
    ?.split(';')[0] ?? '';

describe('opening a preview', () => {
  it('spends a ticket once, within 30 seconds', async () => {
    const { clock, sessions, ask, enter } = await setup();
    const input = { projectId: mintId('Project'), deviceId: null, route: '/dashboard' };

    const first = sessions.issue(input).ticket;
    const opened = await ask(`/__10db/open?ticket=${first}`);
    expect(opened.status).toBe(200);
    // Under `no-referrer` a browser posts the form with `Origin: null`, which the Origin guard refuses.
    expect(opened.headers['referrer-policy']).toBe('same-origin');
    expect((await enter(first, { Origin: 'null' })).status).toBe(403);

    const entered = await enter(first);
    expect(entered.status).toBe(303);
    expect(entered.headers.location).toBe('/dashboard');
    expect(cookieOf(entered)).not.toBe('');
    expect(entered.headers['set-cookie']).toContain('app_session=abc; Path=/; HttpOnly');
    expect((await enter(first)).status).toBe(401);
    expect((await ask(`/__10db/open?ticket=${first}`)).status).toBe(401);

    const late = sessions.issue(input).ticket;
    clock.advance(30_000);
    expect((await enter(late)).status).toBe(401);
  });

  it.each([
    ['/a%20b?q=c%2Fd', '/a%20b?q=c%2Fd'],
    ['/日本/%E6%9C%AC', '/%E6%97%A5%E6%9C%AC/%E6%9C%AC'],
    ['/\ud800', '/'],
  ])('sends the browser to %j as %s', async (route, location) => {
    const { sessions, enter } = await setup();
    const { ticket } = sessions.issue({ projectId: mintId('Project'), deviceId: null, route });
    expect((await enter(ticket)).headers.location).toBe(location);
  });

  it('clears another project’s site data, keeps the same project’s, and lands signed in', async () => {
    const { sessions, ask, enter, signIn } = await setup();
    const projectId = mintId('Project');
    const cookie = await signIn({ projectId });

    const again = sessions.issue({ projectId, deviceId: null, route: '/' }).ticket;
    // More cookies than Node takes by default: the app's own must not lock the browser out of opening it again.
    const jar = `${cookie}; app=${'x'.repeat(100_000)}`;
    const reopened = await ask(`/__10db/open?ticket=${again}`, { headers: { Cookie: jar } });
    expect(reopened.status).toBe(200);
    expect(reopened.headers['clear-site-data']).toBeUndefined();
    // Opening ends the session the browser held.
    expect((await ask('/x', { headers: { Cookie: cookie } })).status).toBe(401);

    // The cookie still says whose data the browser holds, though its session has ended.
    const other = sessions.issue({
      projectId: mintId('Project'),
      deviceId: null,
      route: '/other',
    }).ticket;
    const opened = await ask(`/__10db/open?ticket=${other}`, { headers: { Cookie: cookie } });
    expect(opened.headers['clear-site-data']).toBe('"cookies", "storage"');
    const entered = await enter(other, { Cookie: cookie });
    expect(entered.headers.location).toBe('/other');
    expect(entered.headers['clear-site-data']).toBeUndefined();
    expect((await ask('/other', { headers: { Cookie: cookieOf(entered) } })).status).toBe(200);
  });

  it('believes no cookie a page wrote itself about whose site data the browser holds', async () => {
    const { sessions, ask } = await setup();
    const projectId = mintId('Project');
    const { ticket } = sessions.issue({ projectId, deviceId: null, route: '/' });
    const opened = await ask(`/__10db/open?ticket=${ticket}`, {
      headers: { Cookie: `${PREVIEW_COOKIE}=${projectId}.x.y` },
    });
    expect(opened.headers['clear-site-data']).toBe('"cookies", "storage"');
  });
});

describe('a preview session', () => {
  it('ends with its device, with all it has open, and leaves the host window’s alone', async () => {
    const { sockets, sessions, ask, enter, signIn } = await setup();
    const device = mintId('Device');
    const phone = await signIn({ deviceId: device });
    const host = await signIn();
    const hmr = await ask('/hmr', { headers: { ...UPGRADE, Cookie: phone } });
    expect(hmr.status).toBe(101);
    const stream = await ask('/endless', { headers: { Cookie: phone } });
    const unused = sessions.issue({ projectId: mintId('Project'), deviceId: device, route: '/' });

    sockets.closeDevice(device);

    await Promise.all([hmr.closed, stream.closed]);
    expect((await enter(unused.ticket)).status).toBe(401);
    expect((await ask('/x', { headers: { Cookie: phone } })).status).toBe(401);
    expect((await ask('/x', { headers: { Cookie: host } })).status).toBe(200);
  });

  it('ends 12 hours after its last use, and an open socket or stream counts as use', async () => {
    const { clock, ask, signIn } = await setup();
    const idle = await signIn();
    const watched = await signIn();
    const streaming = await signIn();
    await ask('/hmr', { headers: { ...UPGRADE, Cookie: watched } });
    await ask('/endless', { headers: { Cookie: streaming } });
    for (let minutes = 0; minutes < 12 * 60; minutes += 1) clock.advance(60_000);
    expect((await ask('/x', { headers: { Cookie: idle } })).status).toBe(401);
    expect((await ask('/x', { headers: { Cookie: watched } })).status).toBe(200);
    expect((await ask('/x', { headers: { Cookie: streaming } })).status).toBe(200);
  });

  it('is not kept in use by a client that left before the app answered its socket', async () => {
    const { sessions, signIn, listener } = await setup();
    const Cookie = await signIn();
    const client = connect({ port: listener.port, host: '127.0.0.1' });
    client.write(
      `GET /silent HTTP/1.1\r\nHost: ${HOST}\r\nOrigin: ${ORIGIN}\r\nCookie: ${Cookie}\r\n` +
        'Connection: Upgrade\r\nUpgrade: websocket\r\n\r\n',
    );
    await vi.waitFor(
      () => {
        expect(sessions.inUse()).toHaveLength(1);
      },
      { timeout: 20_000 },
    );
    client.end();
    await vi.waitFor(
      () => {
        expect(sessions.inUse()).toHaveLength(0);
      },
      { timeout: 20_000 },
    );
  });

  // `closeAllConnections` leaves out a socket an upgrade took over, so one refused client would hang Stop Sharing.
  it('does not outlive a stop, whatever a client holds open', async () => {
    const { ask, signIn, listener } = await setup();
    const Cookie = await signIn();
    const hmr = await ask('/hmr', { headers: { ...UPGRADE, Cookie } });
    const refused = connect({ port: listener.port, host: '127.0.0.1', allowHalfOpen: true });
    closers.push(() => {
      refused.destroy();
    });
    const answer = await new Promise<string>((resolve) => {
      refused.once('data', (chunk: Buffer) => {
        resolve(chunk.toString());
      });
      refused.write(
        `GET /x HTTP/1.1\r\nHost: ${HOST}\r\nConnection: Upgrade\r\nUpgrade: x\r\n\r\n`,
      );
    });
    expect(answer).toContain('401');
    await listener.close();
    await hmr.closed;
  });
});

describe('what the preview listener answers', () => {
  // One path for each class of the API's routes, and the credentials of every kind of caller.
  const API_PATHS: readonly [string, string][] = [
    ['GET', '/health'],
    ['POST', '/mcp'],
    ['POST', '/screens/claim'],
    ['GET', '/events/stream?ticket=x'],
    ['POST', '/events/ticket'],
    ['POST', '/devices/pair'],
    ['GET', '/app/index.html'],
    ['GET', '/projects'],
    ['POST', '/projects/prj_x/preview/session'],
    ['PUT', '/sharing'],
  ];
  const CREDENTIALS: readonly Record<string, string>[] = [
    {},
    { Authorization: 'Bearer ui-token' },
    { Authorization: 'Bearer tdb_a_device_token' },
    { Authorization: 'Bearer agent-skill-token' },
    { Cookie: `${PREVIEW_COOKIE}=${mintId('Project')}.guessed` },
  ];

  it('answers no API route and passes nothing on without a session', async () => {
    const { ask, app, keptUp } = await setup();
    for (const [method, path] of API_PATHS) {
      for (const headers of CREDENTIALS) {
        const { status } = await ask(path, { method, headers });
        expect(status, `${method} ${path} ${JSON.stringify(headers)}`).toBe(401);
      }
    }
    for (const headers of CREDENTIALS) {
      expect((await ask('/hmr', { headers: { ...UPGRADE, ...headers } })).status).toBe(401);
    }
    expect(app.seen).toEqual([]);
    expect(keptUp).toEqual([]);
  });

  it('passes the app its own paths once a session holds, bodies too, without the session', async () => {
    const { ask, app, keptUp, signIn } = await setup();
    const projectId = mintId('Project');
    const Cookie = `${await signIn({ projectId })}; theirs=1`;
    for (const [method, path] of API_PATHS) await ask(path, { method, headers: { Cookie } });
    expect(app.seen).toEqual(API_PATHS.map(([method, path]) => `${method} ${path}`));
    expect(new Set(keptUp)).toEqual(new Set([projectId]));

    const body = 'x'.repeat(200_000);
    // What a form of an app that sends no referrer is posted with.
    const own = { Origin: 'null', 'Sec-Fetch-Site': 'same-origin' };
    const posted = await ask('/save', { method: 'POST', headers: { Cookie, ...own }, body });
    expect(JSON.parse(posted.body)).toEqual({ body, cookie: 'theirs=1' });
    // Node frames a body of unknown length by itself on a POST only: bare, the app reads it as another request.
    const headers = { Cookie, 'Transfer-Encoding': 'chunked' };
    const streamed = await ask('/save', { method: 'DELETE', headers, body: 'part' });
    expect(JSON.parse(streamed.body)).toEqual({ body: 'part', cookie: 'theirs=1' });
  });

  it.each([
    ['another Host', { Host: 'evil.example' }, 421],
    ['another Origin', { Origin: 'https://evil.example' }, 403],
    ['a hidden Origin', { Origin: 'null', 'Sec-Fetch-Site': 'cross-site' }, 403],
    [
      'a script tag on another port',
      { 'Sec-Fetch-Site': 'same-site', 'Sec-Fetch-Mode': 'no-cors' },
      403,
    ],
    // One that installs answers the next project's `open` itself: no link works again, or it takes the ticket.
    ['a service worker', { 'Service-Worker': 'script' }, 404],
    ['another person’s Tailscale login', { 'Tailscale-User-Login': 'someone@else.com' }, 403],
  ])('refuses %s, to a page and to a socket, with a good session', async (_what, wrong, status) => {
    const { ask, app, signIn } = await setup();
    const Cookie = await signIn();
    expect((await ask('/', { headers: { Cookie, ...wrong } })).status).toBe(status);
    expect((await ask('/hmr', { headers: { ...UPGRADE, Cookie, ...wrong } })).status).toBe(status);
    expect(app.seen).toEqual([]);
  });

  it('keeps 10db’s own paths from the app, however they are spelled', async () => {
    const { ask, app, signIn } = await setup();
    const Cookie = await signIn();
    for (const path of ['/__10db/other', '/__10db/enter', '/%5F%5F10db/other', '/__10db/open']) {
      const page = await ask(path, { headers: { Cookie } });
      expect(page.status, path).toBe(path === '/__10db/open' ? 401 : 404);
      const socket = await ask(path, { headers: { ...UPGRADE, Cookie } });
      expect(socket.status, path).toBe(404);
    }
    expect(app.seen).toEqual([]);
  });
});

describe('dev login cookies', () => {
  it('turns a kept sign-in into Secure cookies without a Domain, leaving out expired, malformed and reserved ones', () => {
    const cookie = (over: Record<string, unknown>) => ({
      name: 'sid',
      value: 'abc',
      domain: 'localhost',
      path: '/',
      expires: -1,
      httpOnly: true,
      secure: false,
      sameSite: 'Lax' as const,
      ...over,
    });
    const state = {
      cookies: [
        cookie({}),
        cookie({ name: 'later', expires: 2_000 + 3600 }),
        cookie({ name: 'gone', expires: 1_000 }),
        cookie({ name: 'bad', value: 'a; Domain=evil' }),
        cookie({ name: 'wide', value: '日本' }),
        cookie({ name: '', value: 'nameless' }),
        cookie({ name: PREVIEW_COOKIE }),
      ],
      origins: [],
    };
    expect(loginCookieLines(state, 2_000_000, PREVIEW_COOKIE)).toEqual([
      'sid=abc; Path=/; Secure; HttpOnly; SameSite=Lax',
      'later=abc; Path=/; Max-Age=3600; Secure; HttpOnly; SameSite=Lax',
    ]);
    expect(loginCookieLines(null, 0, PREVIEW_COOKIE)).toEqual([]);
  });
});
