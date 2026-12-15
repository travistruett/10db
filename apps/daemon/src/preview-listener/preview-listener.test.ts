import { mintId, type DeviceId, type ProjectId } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { ManualClock } from '../clock';
import { createSocketRegistry } from '../devices';
import { createPreviewApp, PREVIEW_COOKIE } from './app';
import { loginCookieLines } from './login-cookies';
import { createPreviewSessions, type PreviewSession } from './sessions';

const HOST = 'mac.tail1234.ts.net:4320';
const ORIGIN = `https://${HOST}`;

function setup() {
  const clock = new ManualClock();
  const sockets = createSocketRegistry();
  const sessions = createPreviewSessions({ clock, sockets });
  const forwarded: { path: string; session: PreviewSession }[] = [];
  const renewed: PreviewSession[] = [];
  const app = createPreviewApp({
    sessions,
    allowlists: () => ({ hosts: [HOST], origins: [ORIGIN] }),
    loginCookies: () => Promise.resolve(['app_session=abc; Path=/; HttpOnly']),
    renewHold: (session) => {
      renewed.push(session);
    },
    forward: (request, session) => {
      forwarded.push({ path: new URL(request.url).pathname, session });
      return Promise.resolve(new Response('the app', { status: 200 }));
    },
  });
  const request = (path: string, init: RequestInit = {}) =>
    app.request(path, {
      ...init,
      headers: { Host: HOST, ...(init.headers as Record<string, string> | undefined) },
    });
  const enter = (ticket: string, cookie?: string) =>
    request('/__10db/enter', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: ORIGIN,
        ...(cookie === undefined ? {} : { Cookie: cookie }),
      },
      body: new URLSearchParams({ ticket }).toString(),
    });
  return { clock, sockets, sessions, forwarded, renewed, request, enter };
}

const cookieOf = (response: Response): string => {
  const line = response.headers.getSetCookie().find((c) => c.startsWith(`${PREVIEW_COOKIE}=`));
  return (line ?? '').split(';')[0] ?? '';
};

const owner = (deviceId: DeviceId | null, projectId: ProjectId = mintId('Project')) => ({
  projectId,
  deviceId,
  route: '/dashboard',
});

describe('preview listener tickets', () => {
  it('opens a session once within 30 seconds; a second use or a late one is 401', async () => {
    const { clock, sessions, request, enter } = setup();

    const first = sessions.issue(owner(null)).ticket;
    const opened = await request(`/__10db/open?ticket=${first}`);
    expect(opened.status).toBe(200);
    expect(opened.headers.get('clear-site-data')).toContain('cookies');
    // Under `no-referrer` a browser posts the form with `Origin: null`, which the Origin guard refuses.
    expect(opened.headers.get('referrer-policy')).toBe('same-origin');
    const nullOrigin = await request('/__10db/enter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'null' },
      body: new URLSearchParams({ ticket: first }).toString(),
    });
    expect(nullOrigin.status).toBe(403);
    expect(sessions.peek(first)).not.toBeNull();

    const entered = await enter(first);
    expect(entered.status).toBe(303);
    expect(entered.headers.get('location')).toBe('/dashboard');
    expect(cookieOf(entered)).not.toBe('');
    // The dev login's cookies come with the session's.
    expect(entered.headers.getSetCookie().some((c) => c.startsWith('app_session='))).toBe(true);
    expect((await enter(first)).status).toBe(401);
    expect((await request(`/__10db/open?ticket=${first}`)).status).toBe(401);

    const late = sessions.issue(owner(null)).ticket;
    clock.advance(30_000);
    expect((await enter(late)).status).toBe(401);
  });

  it('ends a second project in the same browser by the first, and lands the second signed in', async () => {
    const { sessions, request, enter, forwarded } = setup();
    const first = await enter(sessions.issue(owner(null)).ticket);
    const firstCookie = cookieOf(first);

    const second = sessions.issue({ ...owner(null), route: '/other' }).ticket;
    const opened = await request(`/__10db/open?ticket=${second}`, {
      headers: { Cookie: firstCookie },
    });
    expect(opened.status).toBe(200);
    // The first session ended when the second was opened.
    expect((await request('/x', { headers: { Cookie: firstCookie } })).status).toBe(401);

    const entered = await enter(second, firstCookie);
    expect(entered.status).toBe(303);
    expect(entered.headers.get('location')).toBe('/other');
    // The route answers at once with the new cookie: no step sends the browser back to `open`.
    const landed = await request('/other', { headers: { Cookie: cookieOf(entered) } });
    expect(landed.status).toBe(200);
    expect(forwarded.map((f) => f.path)).toEqual(['/other']);
  });

  it('ends the sessions of a revoked device and leaves the host window’s alone', async () => {
    const { sessions, sockets, request, enter } = setup();
    const device = mintId('Device');
    const phone = cookieOf(await enter(sessions.issue(owner(device)).ticket));
    const host = cookieOf(await enter(sessions.issue(owner(null)).ticket));

    sockets.closeDevice(device);

    expect((await request('/x', { headers: { Cookie: phone } })).status).toBe(401);
    expect((await request('/x', { headers: { Cookie: host } })).status).toBe(200);
  });

  it('ends a session after it has been idle for the session lifetime', async () => {
    const { clock, sessions, request, enter } = setup();
    const cookie = cookieOf(await enter(sessions.issue(owner(null)).ticket));
    clock.advance(11 * 60 * 60 * 1000);
    expect((await request('/x', { headers: { Cookie: cookie } })).status).toBe(200);
    clock.advance(12 * 60 * 60 * 1000);
    expect((await request('/x', { headers: { Cookie: cookie } })).status).toBe(401);
  });
});

describe('preview listener routes', () => {
  // One path for each class of the API's routes, and the credentials of every kind of caller.
  const API_PATHS: readonly [string, string][] = [
    ['GET', '/health'],
    ['POST', '/mcp'],
    ['POST', '/builder/mcp'],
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
    { Authorization: 'Bearer render-token' },
    { Authorization: 'Bearer agent-skill-token' },
    { 'Tailscale-User-Login': 'builder@example.com' },
  ];

  it('answers no API route with any credential, and passes none of them on without a session', async () => {
    const { request, forwarded, renewed } = setup();
    for (const [method, path] of API_PATHS) {
      for (const headers of CREDENTIALS) {
        const response = await request(path, { method, headers });
        expect(response.status, `${method} ${path} ${JSON.stringify(headers)}`).toBe(401);
      }
    }
    expect(forwarded).toEqual([]);
    expect(renewed).toEqual([]);
  });

  it('passes an app’s own /health and /app paths on once a session holds, renewing the hold', async () => {
    const { sessions, request, enter, forwarded, renewed } = setup();
    const cookie = cookieOf(await enter(sessions.issue(owner(null)).ticket));
    for (const [method, path] of API_PATHS) {
      const response = await request(path, { method, headers: { Cookie: cookie } });
      expect(await response.text(), `${method} ${path}`).toBe('the app');
    }
    expect(forwarded.map((f) => f.path)).toContain('/health');
    expect(forwarded.map((f) => f.path)).toContain('/app/index.html');
    expect(renewed).toHaveLength(API_PATHS.length);
  });

  it('keeps 10db’s own paths for itself and refuses another Host or Origin', async () => {
    const { sessions, request, enter } = setup();
    const cookie = cookieOf(await enter(sessions.issue(owner(null)).ticket));
    expect((await request('/__10db/other', { headers: { Cookie: cookie } })).status).toBe(404);
    expect((await request('/__10db/enter', { headers: { Cookie: cookie } })).status).toBe(404);
    const wrongHost = await request('/', { headers: { Host: 'evil.example', Cookie: cookie } });
    expect(wrongHost.status).toBe(421);
    const wrongOrigin = await request('/', {
      headers: { Cookie: cookie, Origin: 'https://evil.example' },
    });
    expect(wrongOrigin.status).toBe(403);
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
