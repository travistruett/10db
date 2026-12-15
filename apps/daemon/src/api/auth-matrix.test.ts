import { describe, expect, it } from 'vitest';
import {
  AuthVerdict,
  Credential,
  RouteClass,
  authorize,
  previewRouteClassOf,
  routeClassOf,
} from './auth-matrix';
import { Listener } from '../listeners';

const P = AuthVerdict.Pass;
const U = AuthVerdict.Unauthorized;
const N = AuthVerdict.NotFound;

// Column order: none, ui, dev_ui, render, device, ticket, unknown, agent_skill, preview_session.
const CREDENTIALS = [
  Credential.None,
  Credential.Ui,
  Credential.DevUi,
  Credential.Render,
  Credential.Device,
  Credential.Ticket,
  Credential.Unknown,
  Credential.AgentSkill,
  Credential.PreviewSession,
] as const;

const NOTHING = [N, N, N, N, N, N, N, N, N] as const;
// The preview listener's own classes are absent on the API's two listeners.
const NO_PREVIEW = {
  preview_open: NOTHING,
  preview_enter: NOTHING,
  preview_reserved: NOTHING,
  preview_app: NOTHING,
} as const;

const EXPECTED: Record<Listener, Record<RouteClass, readonly AuthVerdict[]>> = {
  main: {
    health: [P, P, P, P, P, P, P, P, P],
    mcp: [P, U, U, U, U, U, P, U, U],
    builder_mcp: [U, P, U, U, U, U, U, U, U],
    screens_claim: [U, P, P, P, U, U, U, U, U],
    stream: [U, U, U, U, U, P, U, U, U],
    ticket: [U, P, P, U, U, U, U, U, U],
    pair: NOTHING,
    app_static: NOTHING,
    api: [U, P, P, P, U, U, U, P, U],
    ...NO_PREVIEW,
  },
  share: {
    health: [P, P, P, P, P, P, P, P, P],
    mcp: NOTHING,
    builder_mcp: NOTHING,
    screens_claim: [U, U, U, U, P, U, U, U, U],
    stream: [U, U, U, U, U, P, U, U, U],
    ticket: [U, U, U, U, P, U, U, U, U],
    pair: [P, U, U, U, U, U, U, U, U],
    app_static: [P, U, U, U, U, U, U, U, U],
    api: [U, U, U, U, P, U, U, U, U],
    ...NO_PREVIEW,
  },
  // Every API class is absent on the preview listener, with any credential; its own classes pass a session only,
  // but for the two that open one, which a browser reaches with none.
  preview: {
    health: NOTHING,
    mcp: NOTHING,
    builder_mcp: NOTHING,
    screens_claim: NOTHING,
    stream: NOTHING,
    ticket: NOTHING,
    pair: NOTHING,
    app_static: NOTHING,
    api: NOTHING,
    preview_open: [P, U, U, U, U, U, U, U, P],
    preview_enter: [P, U, U, U, U, U, U, U, P],
    preview_reserved: NOTHING,
    preview_app: [U, U, U, U, U, U, U, U, P],
  },
};

describe('authorize', () => {
  it('gives each credential only its cells on each listener', () => {
    const actual: Record<string, Record<string, AuthVerdict[]>> = {};
    for (const listener of Object.values(Listener)) {
      actual[listener] = {};
      for (const route of Object.values(RouteClass)) {
        actual[listener][route] = CREDENTIALS.map((c) => authorize(listener, route, c));
      }
    }
    expect(actual).toEqual(EXPECTED);
  });
});

describe('previewRouteClassOf', () => {
  it.each([
    ['GET', '/__10db/open', 'preview_open'],
    ['POST', '/__10db/open', 'preview_reserved'],
    ['POST', '/__10db/enter', 'preview_enter'],
    ['GET', '/__10db/enter', 'preview_reserved'],
    ['GET', '/__10db/anything', 'preview_reserved'],
    ['GET', '/__10db', 'preview_reserved'],
    // The app's own paths are the app's, including the ones the API would answer.
    ['GET', '/health', 'preview_app'],
    ['GET', '/app/x', 'preview_app'],
    ['POST', '/mcp', 'preview_app'],
    ['GET', '/__10dbx', 'preview_app'],
    ['GET', '/', 'preview_app'],
  ])('%s %s is %s', (method, path, expected) => {
    expect(previewRouteClassOf(method, path)).toBe(expected);
  });
});

describe('routeClassOf', () => {
  it.each([
    ['GET', '/health', 'health'],
    ['GET', '/health/', 'health'],
    ['POST', '/mcp', 'mcp'],
    ['POST', '/builder/mcp', 'builder_mcp'],
    ['POST', '/screens/claim', 'screens_claim'],
    ['GET', '/screens/claim', 'api'],
    ['GET', '/events/stream', 'stream'],
    ['POST', '/events/ticket', 'ticket'],
    ['GET', '/events/ticket', 'api'],
    ['POST', '/devices/pair', 'pair'],
    ['GET', '/devices/pair', 'api'],
    ['GET', '/app', 'app_static'],
    ['HEAD', '/app/', 'app_static'],
    ['GET', '/app/x/y.js', 'app_static'],
    ['POST', '/app/x', 'api'],
    ['GET', '/apps', 'api'],
    ['GET', '/appx/y', 'api'],
    ['GET', '/healthz', 'api'],
    ['GET', '/mcp/extra', 'api'],
    ['GET', '/tasks', 'api'],
    ['GET', '/', 'api'],
  ])('%s %s is %s', (method, path, expected) => {
    expect(routeClassOf(method, path)).toBe(expected);
  });
});
