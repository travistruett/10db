import { defineWebSocketHelper } from 'hono/ws';
import { describe, expect, it } from 'vitest';
import {
  DEV_UI_READS,
  DEV_UI_REFUSED_READS,
  devUiMayRead,
  RENDER_READS,
  RENDER_REFUSED_READS,
} from '../screens';
import { type Action, ACTIONS, agentRequestRefusal, isGlobalMiddleware, Who } from './actions';
import { createApp } from './app';
import type { ApiServices } from './services';
import { alwaysSupplied, noSharing } from '../../test/api-stub';

const app = createApp({
  ...alwaysSupplied,
  ...noSharing,
  startedAt: new Date(),
  allowedOrigins: [],
  token: 'ui',
  services: {} as ApiServices,
  upgradeWebSocket: defineWebSocketHelper(() => undefined as never) as never,
  mcp: () => Promise.resolve(new Response()),
  onUnexpectedError: () => undefined,
});
const gets = [...new Set(app.routes.filter((r) => r.method === 'GET').map((r) => r.path))].sort();

// Shape spec §5.5: a screen's token reads only what a screen shows. Every GET the daemon serves is
// named in screens/render-access.ts, allowed or refused, so a new GET (one that moves a mark, runs a
// command) can't be reached by a screen until someone has decided about it.

describe('every GET the daemon serves is classified for a screen', () => {
  it('is allowed or refused by name, so a new GET fails here until someone decides', () => {
    const classified = [...RENDER_READS.map((r) => r.route), ...Object.keys(RENDER_REFUSED_READS)];
    expect(gets.filter((path) => !classified.includes(path))).toEqual([]);
    // And nothing is classified that the daemon no longer serves.
    expect(classified.filter((path) => !gets.includes(path))).toEqual([]);
  });

  it('allows a route and refuses it at once never', () => {
    const allowed = RENDER_READS.map((r) => r.route);
    expect(allowed.filter((route) => route in RENDER_REFUSED_READS)).toEqual([]);
  });
});

// Decision 2026-11-11-10db-runs-the-preview-while-a-pass-is-open: the dev UI's token is deny by
// default too, so a new GET is refused to it until someone names it a read.
describe('every GET the daemon serves is classified for the dev UI', () => {
  it('is allowed or refused by name, never both, and nothing stale is named', () => {
    const refused = Object.keys(DEV_UI_REFUSED_READS);
    const classified = [...DEV_UI_READS, ...refused];
    expect(gets.filter((path) => !classified.includes(path))).toEqual([]);
    expect(classified.filter((path) => !gets.includes(path))).toEqual([]);
    expect(DEV_UI_READS.filter((route) => refused.includes(route))).toEqual([]);
  });

  it('refuses every route it does not name, and every method but GET', () => {
    expect(devUiMayRead('GET', '/projects')).toBe(true);
    expect(devUiMayRead('GET', '/a-route-nobody-named')).toBe(false);
    expect(devUiMayRead('POST', '/projects')).toBe(false);
  });
});

// What an agent may do is one table, so every route the daemon serves has an entry in it: a new route is
// refused to agents, and fails here, until someone decides.
describe('every route the daemon serves has an entry in the table of actions', () => {
  const served = [
    ...new Set(
      app.routes.filter((r) => !isGlobalMiddleware(r)).map((r) => `${r.method} ${r.path}`),
    ),
  ].filter((route) => !route.startsWith('ALL '));
  const entries = Object.entries(ACTIONS);

  it('and no entry names a route that is not served', () => {
    expect(served.filter((route) => !Object.hasOwn(ACTIONS, route))).toEqual([]);
    expect(entries.map(([route]) => route).filter((route) => !served.includes(route))).toEqual([]);
  });

  it("with a name of its own, and why and what is the builder's only where the group says", () => {
    const names = entries.map(([, action]) => action.name);
    expect(names.filter((name, at) => names.indexOf(name) !== at)).toEqual([]);
    expect(names.filter((name) => !/^[a-z-]+\.[a-z-]+$/.test(name) || name.length > 40)).toEqual(
      [],
    );
    const wrong = entries.filter(
      ([, { who, because, yours, says }]) =>
        (because !== undefined) !== (who === Who.Builder) ||
        (who === Who.Partly && yours === undefined) ||
        (yours !== undefined && who !== Who.Partly && who !== Who.AskFirst) ||
        !/^[A-Z0-9].*[^.]$/.test(says),
    );
    expect(wrong).toEqual([]);
    // Activity tells each change an agent may make, but for one that is told already or leaves nothing to tell.
    const mayChange: readonly Who[] = [Who.Agent, Who.Partly, Who.AskFirst];
    const untold = entries.filter(([route, action]: [string, Action]) => {
      const told = !route.startsWith('GET ') && mayChange.includes(action.who) && !action.quiet;
      return told ? !/^[a-z].*[^.]$/.test(action.did ?? '') : action.did !== undefined;
    });
    expect(untold.map(([, action]) => action.name)).toEqual([]);
  });

  it('refuses an agent a route with no entry, and a request only the middleware matched', () => {
    const middleware = { method: 'ALL', path: '/*' };
    const open = { method: 'GET', path: '/projects' };
    expect(agentRequestRefusal([middleware, open])).toBeNull();
    expect(
      agentRequestRefusal([middleware, open, { method: 'GET', path: '/a-route-nobody-named' }]),
    ).not.toBeNull();
    expect(agentRequestRefusal([middleware])).not.toBeNull();
  });
});
