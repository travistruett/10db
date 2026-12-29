import {
  ANSWERER_HEADER,
  Answerer,
  PROTOCOL_VERSION,
  PairingCodeDto,
  SCREEN_READ_HEADER,
  ScreenRenderRequest,
  SharingState,
  SharingStepStatus,
  TicketScope,
  WINDOW_READS,
  mintId,
  type DeviceId,
} from '@10db/contracts';
import { createTestStore } from '@10db/db';
import { upgradeWebSocket } from '@hono/node-server';
import { defineWebSocketHelper } from 'hono/ws';
import { createServer as createHttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket, WebSocketServer } from 'ws';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { alwaysSupplied, stubServices } from '../../test/api-stub';
import { ManualClock } from '../clock';
import {
  createDeviceService,
  createPairingCodes,
  createSocketRegistry,
  type SocketRegistry,
  createTickets,
  type DeviceService,
  type Tickets,
} from '../devices';
import { createEventBus, createStateStore } from '../events';
import { silentLogger } from '../log';
import { createScreenBroker, devUiMayRead, renderMayRead } from '../screens';
import { createSharingService, startShareListener } from '../sharing';
import { createApp } from './app';
import { Listener, type ListenerAllowlists } from '../listeners';
import { proxyUpgrade } from '../preview-proxy';

const UI = 'ui-token-for-tests';
const DEV_UI = 'dev-ui-token-for-tests';
const RENDER = 'render-token-for-tests';
const MCP_SESSION = 'mcp-session-token-for-tests';
const AGENT_SKILL = 'agent-skill-token-for-tests';
const FQDN = 'mac.tail1234.ts.net';
const SHARE_PORT = 4319;
const MAIN_PORT = 4317;
const PHONE = `https://${FQDN}:${String(SHARE_PORT)}`;
const HOST_LOGIN = 'me@example.com';

const noUpgrade = defineWebSocketHelper(() => new Response(null, { status: 426 }));
const mainHost = { Host: `127.0.0.1:${String(MAIN_PORT)}` };
const shareHost = { Host: `${FQDN}:${String(SHARE_PORT)}` };
/** A token as the builder's own clients send it. */
const bearer = (token: string) => ({
  Authorization: `Bearer ${token}`,
  [ANSWERER_HEADER]: Answerer.Builder,
});
const SHORT_HEALTH = { status: 'ok', protocolVersion: PROTOCOL_VERSION };

let close: () => void;
let lists: ListenerAllowlists | null;
let listCalls = 0;
let nameLookups: string[] = [];
let devices: DeviceService;
let tickets: Tickets;
let sockets: SocketRegistry;
let pair: () => Promise<{ deviceId: DeviceId; token: string }>;
let app: ReturnType<typeof createApp>;
let makeApp: (upgrade: typeof noUpgrade) => ReturnType<typeof createApp>;
let broker: ReturnType<typeof createScreenBroker>;
/** How many claims have reached the broker. */
let claims = 0;

const call = (listener: Listener, path: string, init?: RequestInit) =>
  app.request(path, init, listener === Listener.Share ? { listener } : undefined);

beforeEach(() => {
  listCalls = 0;
  nameLookups = [];
  broker = createScreenBroker({ claimWaitMs: 500, renderTimeoutMs: 1000 });
  claims = 0;
  const clock = new ManualClock();
  const made = createTestStore();
  close = made.close;
  const state = createStateStore(made.store, createEventBus());
  const codes = createPairingCodes({ clock });
  sockets = createSocketRegistry();
  devices = createDeviceService({
    state,
    clock,
    codes,
    sockets,
    sharing: () => ({
      state: SharingState.Ready,
      enabled: true,
      port: SHARE_PORT,
      fqdn: FQDN,
      login: HOST_LOGIN,
      certificateRequested: true,
      certificateExists: true,
      url: PHONE,
      portHolder: null,
      steps: [],
      pages: { port: SHARE_PORT + 1, status: SharingStepStatus.Ok, error: null },
      stayReachable: false,
    }),
    tailnetName: (ip) => {
      nameLookups.push(ip);
      return Promise.resolve('Travis’s S26');
    },
  });
  tickets = createTickets({ clock });
  lists = { hosts: [shareHost.Host], origins: [PHONE, 'tauri://localhost'] };
  pair = async () => {
    const paired = await devices.pair(
      { code: codes.open().code, label: 'Pixel', platform: 'android' },
      null,
    );
    return { deviceId: paired.deviceId, token: paired.token };
  };
  makeApp = (upgrade) =>
    createApp({
      ...alwaysSupplied,
      startedAt: new Date('2026-10-13T12:00:00.000Z'),
      allowedOrigins: ['http://localhost:1420'],
      token: UI,
      agentSkillToken: AGENT_SKILL,
      devUi: { token: DEV_UI, mayRead: devUiMayRead },
      screens: {
        claim: (signal, ask) => {
          claims += 1;
          return broker.claim(signal, ask);
        },
        release: (id) => broker.release(id),
        deliver: () => false,
        refuse: () => false,
        tokenValid: (token) => token === RENDER || broker.tokenValid(token),
        mayRead: renderMayRead,
        image: () => null,
      },
      services: stubServices(),
      upgradeWebSocket: upgrade,
      mcp: () => Promise.resolve(new Response('mcp')),
      onUnexpectedError: () => undefined,
      listenPort: () => MAIN_PORT,
      share: {
        allowlists: () => {
          listCalls += 1;
          return lists;
        },
        hostLogin: () => HOST_LOGIN,
      },
      devices,
      tickets,
      sockets,
      remote: {
        devices,
        sharing: createSharingService({
          state,
          clock,
          log: silentLogger,
          cli: () => null,
          run: () => () => Promise.reject(new Error('no tailscale')),
          listen: () => Promise.resolve({ ok: false, holder: null }),
          listenPages: () => Promise.resolve({ ok: false, holder: null }),
          sockets,
          mainPort: () => MAIN_PORT,
        }),
      },
    });
  app = makeApp(noUpgrade);
});
afterEach(() => {
  close();
});

const REVIEW_LINK = mintId('ReviewLink');
/** Each route's method, the path it is called on, and its name in a row. */
const REVIEW_LINK_ROUTES = [
  ['POST', '/review-links', '/review-links'],
  ['GET', `/review-links?projectId=${mintId('Project')}`, '/review-links?projectId='],
  ['GET', `/review-links/${REVIEW_LINK}`, '/review-links/:id'],
  ['DELETE', `/review-links/${REVIEW_LINK}`, '/review-links/:id'],
  ['GET', `/review-share?taskId=${mintId('Task')}`, '/review-share?taskId='],
  ['GET', `/review-links/${REVIEW_LINK}/url`, '/review-links/:id/url'],
  ['POST', `/review-links/${REVIEW_LINK}/new-link`, '/review-links/:id/new-link'],
  ['POST', `/review-links/${REVIEW_LINK}/end-sessions`, '/review-links/:id/end-sessions'],
  ['POST', `/review-links/${REVIEW_LINK}/extend`, '/review-links/:id/extend'],
  ['POST', `/review-links/${REVIEW_LINK}/start-over`, '/review-links/:id/start-over'],
  ['GET', `/review-links/${REVIEW_LINK}/notes`, '/review-links/:id/notes'],
  ['POST', '/review-links/revoke-all', '/review-links/revoke-all'],
] as const;
/** A Create's body is a valid one, so a refusal is the guard's and not the body's. */
const reviewLinkInit = (
  method: string,
  host: Record<string, string>,
  token: string,
): { method: string; headers: Record<string, string>; body?: string } => ({
  method,
  headers: { ...host, ...bearer(token), 'Content-Type': 'application/json' },
  ...(method === 'POST'
    ? {
        body: JSON.stringify({
          taskId: mintId('Task'),
          route: '/',
          name: 'Mark',
          stakeholderId: null,
          expiresIn: '1d',
          password: null,
        }),
      }
    : {}),
});

/** This Mac's settings a paired device changes too; the test app has no router, so its routes answer 501. */
const DEVICE_SETTING_ROUTES = [
  ['PUT', '/sharing/stay-reachable', { enabled: true }, 200],
  [
    'POST',
    '/review-router/connect',
    { address: 'https://router.example', setupKey: 'setup-key' },
    501,
  ],
  ['POST', '/review-router/test', null, 501],
  ['DELETE', '/review-router', null, 501],
] as const;
/** What stays this Mac's own: a sign-in that comes back to its localhost, and what runs Tailscale's CLI on it. */
const THIS_MAC_ROUTES = [
  ['GET', '/review-router/setup'],
  ['POST', '/review-router/setup'],
  ['DELETE', '/review-router/setup'],
  ['POST', '/sharing/connect'],
  ['POST', '/sharing/certificate'],
] as const;

interface Row {
  readonly row: string;
  readonly status: number;
  readonly body?: unknown;
  readonly run: () => Response | Promise<Response>;
}

const rows = (): Row[] => [
  {
    row: '1 main: the UI token from a loopback Host and the webview origin',
    status: 200,
    run: () =>
      call(Listener.Main, '/projects', {
        headers: { ...mainHost, ...bearer(UI), Origin: 'http://localhost:1420' },
      }),
  },
  ...[
    ['the UI token with its last character changed', `${UI.slice(0, -1)}X`],
    ['the UI token with a multi-byte character in place of its last', `${UI.slice(0, -1)}é`],
    ['the dev-UI token with its last character changed', `${DEV_UI.slice(0, -1)}X`],
  ].map(([name, token]): Row => ({
    row: `1 main: ${String(name)}`,
    status: 401,
    run: () =>
      call(Listener.Main, '/projects', { headers: { ...mainHost, ...bearer(String(token)) } }),
  })),
  {
    row: '1 main: the dev-UI token is known, so its read limit answers',
    status: 403,
    run: () => call(Listener.Main, '/system', { headers: { ...mainHost, ...bearer(DEV_UI) } }),
  },
  {
    row: '2 main: a device token',
    status: 401,
    run: async () =>
      call(Listener.Main, '/projects', {
        headers: { ...mainHost, ...bearer((await pair()).token) },
      }),
  },
  {
    row: '3 main: another Host is refused before the credential',
    status: 421,
    run: () =>
      call(Listener.Main, '/projects', {
        headers: { Host: `evil.example:${String(MAIN_PORT)}`, ...bearer(UI) },
      }),
  },
  {
    row: '3 main: another Host with no credential is 421, not 401',
    status: 421,
    run: () =>
      call(Listener.Main, '/projects', { headers: { Host: `evil.example:${String(MAIN_PORT)}` } }),
  },
  {
    row: '4 main: a foreign Origin on a GET',
    status: 403,
    run: () =>
      call(Listener.Main, '/projects', {
        headers: { ...mainHost, ...bearer(UI), Origin: 'https://evil.example' },
      }),
  },
  {
    row: '5 main: X-Forwarded-For marks the request remote, so even the UI token is refused',
    status: 401,
    run: () =>
      call(Listener.Main, '/projects', {
        headers: { ...mainHost, ...bearer(UI), 'X-Forwarded-For': '100.64.0.9' },
      }),
  },
  {
    row: '5 main: Tailscale-Headers-Info marks it remote too',
    status: 401,
    run: () =>
      call(Listener.Main, '/projects', {
        headers: { ...mainHost, ...bearer(UI), 'Tailscale-Headers-Info': 'x' },
      }),
  },
  {
    row: '6 share: a device token from the tailnet Host and the phone origin',
    status: 200,
    run: async () =>
      call(Listener.Share, '/projects', {
        headers: { ...shareHost, ...bearer((await pair()).token), Origin: PHONE },
      }),
  },
  ...THIS_MAC_ROUTES.map(([method, path]): Row => ({
    row: `6 share: a device token may not ${method} ${path}`,
    status: 403,
    run: async () =>
      call(Listener.Share, path, {
        method,
        headers: { ...shareHost, ...bearer((await pair()).token), Origin: PHONE },
      }),
  })),
  ...DEVICE_SETTING_ROUTES.flatMap(([method, path, body, status]): Row[] => {
    const send = (
      listener: Listener,
      headers: Record<string, string>,
    ): Response | Promise<Response> =>
      call(listener, path, {
        method,
        headers: {
          ...(listener === Listener.Share ? shareHost : mainHost),
          ...headers,
          'Content-Type': 'application/json',
        },
        ...(body === null ? {} : { body: JSON.stringify(body) }),
      });
    const refusedOnMain = [
      ['the dev-UI token', bearer(DEV_UI), 403],
      ['a render token', bearer(RENDER), 403],
      ["the agents' token", bearer(AGENT_SKILL), 403],
      ["the UI token without the builder's header", { Authorization: `Bearer ${UI}` }, 403],
      ['an MCP session token', bearer(MCP_SESSION), 401],
    ] as const;
    return [
      {
        row: `1 main: the UI token passes ${method} ${path}`,
        status,
        run: () => send(Listener.Main, { ...bearer(UI), Origin: 'http://localhost:1420' }),
      },
      {
        row: `6 share: a device token passes ${method} ${path}`,
        status,
        run: async () => send(Listener.Share, { ...bearer((await pair()).token), Origin: PHONE }),
      },
      {
        row: `6 share: a device token without the builder's header gets no ${method} ${path}`,
        status: 403,
        run: async () => send(Listener.Share, { Authorization: `Bearer ${(await pair()).token}` }),
      },
      {
        row: `6 share: a device's frame drawing a screen gets no ${method} ${path}`,
        status: 403,
        run: async () =>
          send(Listener.Share, { ...bearer((await pair()).token), [SCREEN_READ_HEADER]: '1' }),
      },
      ...refusedOnMain.map(([name, headers, refused]): Row => ({
        row: `1 main: ${name} gets no ${method} ${path}`,
        status: refused,
        run: () => send(Listener.Main, headers),
      })),
    ];
  }),
  // A link sends a build of the builder's work out: no token code an agent may edit holds reaches one.
  ...REVIEW_LINK_ROUTES.flatMap(([method, path, named]) =>
    (
      [
        ['the dev-UI token', DEV_UI, 403],
        ['a render token', RENDER, 403],
        ['an MCP session token', MCP_SESSION, 401],
      ] as const
    ).map(([name, token, status]): Row => ({
      row: `1 main: ${name} gets no ${method} ${named}`,
      status,
      run: () => call(Listener.Main, path, reviewLinkInit(method, mainHost, token)),
    })),
  ),
  // The builder's clients pass the guard; the test app has no links, so the route answers 501.
  ...REVIEW_LINK_ROUTES.flatMap(([method, path, named]): Row[] => [
    {
      row: `1 main: the UI token passes ${method} ${named}`,
      status: 501,
      run: () => {
        const init = reviewLinkInit(method, mainHost, UI);
        return call(Listener.Main, path, {
          ...init,
          headers: { ...init.headers, Origin: 'http://localhost:1420' },
        });
      },
    },
    {
      row: `6 share: a device token passes ${method} ${named}`,
      status: 501,
      run: async () => {
        const init = reviewLinkInit(method, shareHost, (await pair()).token);
        return call(Listener.Share, path, { ...init, headers: { ...init.headers, Origin: PHONE } });
      },
    },
  ]),
  {
    row: '1 main: the UI token reaches Turn on Tailscale (no CLI here, so the service refuses)',
    status: 409,
    run: () =>
      call(Listener.Main, '/sharing/connect', {
        method: 'POST',
        headers: { ...mainHost, ...bearer(UI), Origin: 'http://localhost:1420' },
      }),
  },
  ...[
    ['the UI token', UI],
    ['the dev-UI token', DEV_UI],
    ['a render token', RENDER],
    ["the agents' token", AGENT_SKILL],
    ['an MCP session token', MCP_SESSION],
  ].map(([name, token]): Row => ({
    row: `7 share: ${String(name)}`,
    status: 401,
    run: () =>
      call(Listener.Share, '/projects', { headers: { ...shareHost, ...bearer(String(token)) } }),
  })),
  {
    row: '8 share: /health with no credential answers the short shape',
    status: 200,
    body: SHORT_HEALTH,
    run: () => call(Listener.Share, '/health', { headers: shareHost }),
  },
  {
    row: '11 share: /mcp is not routed',
    status: 404,
    run: async () =>
      call(Listener.Share, '/mcp', {
        method: 'POST',
        headers: { ...shareHost, ...bearer((await pair()).token) },
      }),
  },
  {
    row: "12 share: a Tailscale-User-Login that isn't the host's",
    status: 403,
    run: async () =>
      call(Listener.Share, '/projects', {
        headers: {
          ...shareHost,
          ...bearer((await pair()).token),
          'Tailscale-User-Login': 'other@example.com',
        },
      }),
  },
  {
    row: "12 share: the host's own login, in other case, passes",
    status: 200,
    run: async () =>
      call(Listener.Share, '/projects', {
        headers: {
          ...shareHost,
          ...bearer((await pair()).token),
          'Tailscale-User-Login': 'ME@example.com',
        },
      }),
  },
  {
    row: '13 share: /app/* with no credential is a 404 for now',
    status: 404,
    run: () => call(Listener.Share, '/app/anything', { headers: shareHost }),
  },
  {
    row: '14 share: a ticket the main listener issued',
    status: 401,
    run: () => {
      const { ticket } = tickets.issue({
        scope: TicketScope.Full,
        deviceId: null,
        listener: Listener.Main,
      });
      return call(Listener.Share, `/events/stream?ticket=${ticket}`, { headers: shareHost });
    },
  },
  {
    row: '14 share: a live device ticket reaches the socket',
    status: 426,
    run: async () => {
      const { ticket } = tickets.issue({
        scope: TicketScope.Full,
        deviceId: (await pair()).deviceId,
        listener: Listener.Share,
      });
      return call(Listener.Share, `/events/stream?ticket=${ticket}`, { headers: shareHost });
    },
  },
  {
    row: '19 share: no name yet, everything but /health is 503',
    status: 503,
    body: { error: 'not_shared' },
    run: async () => {
      lists = null;
      return call(Listener.Share, '/projects', {
        headers: { ...shareHost, ...bearer((await pair()).token) },
      });
    },
  },
  {
    row: '19 share: no name yet, /health still answers',
    status: 200,
    body: SHORT_HEALTH,
    run: () => {
      lists = null;
      return call(Listener.Share, '/health');
    },
  },
  {
    row: '21 main: an MCP session token reaches /mcp',
    status: 200,
    run: () => call(Listener.Main, '/mcp', { headers: { ...mainHost, ...bearer(MCP_SESSION) } }),
  },
  {
    row: '21 main: a stale bearer on /health answers the short shape',
    status: 200,
    body: SHORT_HEALTH,
    run: async () =>
      call(Listener.Main, '/health', { headers: { ...mainHost, ...bearer('stale') } }),
  },
  {
    row: '22 main: X-Forwarded-For with a device token',
    status: 401,
    run: async () =>
      call(Listener.Main, '/projects', {
        headers: { ...mainHost, ...bearer((await pair()).token), 'X-Forwarded-For': '100.64.0.9' },
      }),
  },
  {
    row: '22 main: pairing is not routed',
    status: 404,
    run: async () =>
      call(Listener.Main, '/devices/pair', {
        method: 'POST',
        headers: { ...mainHost, 'X-Forwarded-For': '100.64.0.9' },
      }),
  },
  {
    row: '23 share: a UI token on /health is never compared, so the shape is short',
    status: 200,
    body: SHORT_HEALTH,
    run: async () => call(Listener.Share, '/health', { headers: { ...shareHost, ...bearer(UI) } }),
  },
  {
    row: '24 share: a ticket whose device was revoked after it was issued',
    status: 401,
    run: async () => {
      const device = await pair();
      const { ticket } = tickets.issue({
        scope: TicketScope.Full,
        deviceId: device.deviceId,
        listener: Listener.Share,
      });
      devices.revoke(device.deviceId);
      return call(Listener.Share, `/events/stream?ticket=${ticket}`, { headers: shareHost });
    },
  },
];

describe('the request path through both listeners', () => {
  it.each(rows().map((r) => [r.row, r] as const))('%s', async (_name, row) => {
    const res = await row.run();
    expect(res.status).toBe(row.status);
    if (row.body !== undefined) expect(await res.json()).toEqual(row.body);
  });

  it('lets a paired device draw screens, its frame held to a screen’s reads, and nothing else', async () => {
    const device = await pair();
    const as = (token: string, method: string, path: string, more: Record<string, string> = {}) =>
      call(Listener.Share, path, { method, headers: { ...shareHost, ...bearer(token), ...more } });
    const screenRead = { [SCREEN_READ_HEADER]: '1' };
    const spec = {
      shapeId: mintId('Shape'),
      projectId: mintId('Project'),
      screen: 'board',
      width: 1200,
      height: 900,
    } as const;
    const asking = as(device.token, 'POST', '/screens/claim');
    await expect.poll(() => claims, { timeout: 20_000 }).toBe(1);
    void broker.request(spec);
    const claimed = await asking;
    expect(claimed.status).toBe(200);
    // The render token stays in the daemon: the frame reads over the window's own connection.
    const handed = ScreenRenderRequest.parse(await claimed.json());
    expect(handed.token).toBe(WINDOW_READS);
    // Answered, as a window does before it asks again: an ask that holds an unanswered request is handed it back.
    broker.refuse(handed.id, 'drawn');

    const routes = [
      ['GET', '/projects'],
      ['POST', '/screens/claim'],
      ['POST', '/screens/req-1/refuse'],
      ['POST', '/events/ticket'],
      ['GET', '/events/stream'],
      ['GET', '/app/x'],
    ] as const;
    for (const [method, path] of routes) {
      expect((await as(RENDER, method, path)).status, `${method} ${path}`).toBe(401);
      expect((await as(RENDER, method, path, screenRead)).status, `${method} ${path}`).toBe(401);
    }

    expect((await as(device.token, 'POST', '/screens/claim', screenRead)).status).toBe(403);
    expect((await as(device.token, 'GET', '/projects', screenRead)).status).toBe(200);
    expect((await as(device.token, 'POST', '/projects', screenRead)).status).toBe(403);
    expect((await as(device.token, 'GET', '/sharing', screenRead)).status).toBe(403);
    expect((await as(device.token, 'POST', '/events/ticket', screenRead)).status).toBe(403);
    expect((await as(device.token, 'GET', '/sharing')).status).toBe(200);

    // Sharing's sockets closing (its name changed) ends a waiting claim as empty: only a revoke is a 401.
    const beforeClose = claims;
    const closedClaim = as(device.token, 'POST', '/screens/claim');
    await expect.poll(() => claims, { timeout: 20_000 }).toBe(beforeClose + 1);
    sockets.closeListener(Listener.Share);
    expect((await closedClaim).status).toBe(204);

    // A claim already waiting when its device is revoked is never handed the next request.
    const before = claims;
    const waitingClaim = as(device.token, 'POST', '/screens/claim');
    await expect.poll(() => claims, { timeout: 20_000 }).toBe(before + 1);
    devices.revoke(device.deviceId);
    void broker.request(spec);
    expect((await waitingClaim).status).toBe(401);
    expect((await as(device.token, 'POST', '/screens/claim')).status).toBe(401);
    expect((await as(device.token, 'POST', '/screens/req-1/refuse')).status).toBe(401);
  });

  it('works out the share allowlists once per request, and again for the next', async () => {
    const send = async () =>
      call(Listener.Share, '/projects', {
        headers: { ...shareHost, ...bearer((await pair()).token), Origin: PHONE },
      });
    expect((await send()).status).toBe(200);
    expect(listCalls).toBe(1);
    lists = { hosts: ['other.ts.net:4319'], origins: [] };
    expect((await send()).status).toBe(421);
    expect(listCalls).toBe(2);
  });

  it('names a device by its tailnet name from the share listener, and only after the code is accepted', async () => {
    const opening = await call(Listener.Main, '/devices/pairing-code', {
      method: 'POST',
      headers: { ...mainHost, ...bearer(UI) },
    });
    const opened = PairingCodeDto.parse(await opening.json());
    const post = (code: string) =>
      call(Listener.Share, '/devices/pair', {
        method: 'POST',
        headers: {
          ...shareHost,
          'Content-Type': 'application/json',
          'X-Forwarded-For': '100.64.0.9',
        },
        body: JSON.stringify({ code, label: 'Android phone', platform: 'android' }),
      });
    expect((await post('000000')).status).toBe(401);
    expect(nameLookups).toEqual([]);
    expect((await post(opened.code)).status).toBe(200);
    expect(nameLookups).toEqual(['100.64.0.9']);
    expect(devices.list().map((d) => d.label)).toEqual(['Travis’s S26']);
  });

  it('answers the same 401 for an unknown device, a revoked one and a wrong secret', async () => {
    const live = await pair();
    const revoked = await pair();
    devices.revoke(revoked.deviceId);
    const last = live.token.slice(-1);
    const wrongSecret = `${live.token.slice(0, -1)}${last === 'A' ? 'B' : 'A'}`;
    const unknownDevice = live.token.replace(live.deviceId, mintId('Device'));
    const tokens = [unknownDevice, revoked.token, wrongSecret];
    const answers = await Promise.all(
      tokens.map(async (token) => {
        const res = await call(Listener.Share, '/projects', {
          headers: { ...shareHost, ...bearer(token) },
        });
        return { status: res.status, body: await res.text() };
      }),
    );
    expect(answers).toEqual(
      Array.from({ length: 3 }, () => ({ status: 401, body: '{"error":"unauthorized"}' })),
    );
  });

  it('closes a real share-listener socket with 4401 when its device is revoked', async () => {
    const realApp = makeApp(upgradeWebSocket);
    const started = await startShareListener({
      fetch: (req, env) => realApp.fetch(req, env),
      port: 0,
      sockets,
      keepAlive: () => undefined,
      holderOf: () => Promise.resolve(null),
    });
    if (!started.ok) throw new Error('the share listener did not start');
    try {
      const host = `127.0.0.1:${String(started.listener.port)}`;
      lists = { hosts: [host], origins: [] };
      const device = await pair();
      const { ticket } = tickets.issue({
        scope: TicketScope.Full,
        deviceId: device.deviceId,
        listener: Listener.Share,
      });
      const socket = new WebSocket(`ws://${host}/events/stream?ticket=${ticket}`);
      await new Promise<void>((resolve, reject) => {
        socket.once('open', () => {
          resolve();
        });
        socket.once('error', reject);
      });
      const closed = new Promise<number>((resolve) => {
        socket.once('close', (code) => {
          resolve(code);
        });
      });
      const revoked = await app.request(`/devices/${device.deviceId}`, {
        method: 'DELETE',
        headers: { ...mainHost, ...bearer(UI) },
      });
      expect(revoked.status).toBe(204);
      expect(await closed).toBe(4401);
    } finally {
      await started.listener.close();
    }
  }, 10_000);

  it('closes a proxied preview socket with 4401 when its device is revoked, and the app sees it end', async () => {
    const dev = createHttpServer();
    const devSockets = new WebSocketServer({ server: dev });
    const appSocketClosed = new Promise<void>((resolve) => {
      devSockets.on('connection', (peer) => {
        peer.on('message', (data, isBinary) => {
          peer.send(data, { binary: isBinary });
        });
        peer.on('close', () => {
          resolve();
        });
      });
    });
    await new Promise<void>((resolve) => dev.listen(0, '127.0.0.1', resolve));
    const proxy = createHttpServer();
    const device = await pair();
    proxy.on('upgrade', (req, socket, head) => {
      proxyUpgrade(req, socket, head, {
        appUrl: `http://127.0.0.1:${String((dev.address() as AddressInfo).port)}`,
        owner: { scope: TicketScope.Full, deviceId: device.deviceId, listener: Listener.Share },
        sockets,
      });
    });
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    try {
      const socket = new WebSocket(
        `ws://127.0.0.1:${String((proxy.address() as AddressInfo).port)}/@vite/hmr`,
      );
      const echoed = new Promise<unknown>((resolve, reject) => {
        socket.once('message', (data) => {
          resolve(data);
        });
        socket.once('error', reject);
      });
      socket.once('open', () => {
        socket.send('ping');
      });
      expect(await echoed).toEqual(Buffer.from('ping'));
      const closed = new Promise<number>((resolve) => {
        socket.once('close', (code) => {
          resolve(code);
        });
      });
      sockets.closeDevice(device.deviceId);
      expect(await closed).toBe(4401);
      await appSocketClosed;
    } finally {
      devSockets.close();
      proxy.closeAllConnections();
      dev.closeAllConnections();
      await Promise.all([
        new Promise((resolve) => proxy.close(resolve)),
        new Promise((resolve) => dev.close(resolve)),
      ]);
    }
  }, 10_000);
});
