import { mintId } from '@10db/contracts';
import { defineWebSocketHelper } from 'hono/ws';
import { describe, expect, it } from 'vitest';
import { noSharing, stubServices } from '../../test/api-stub';
import { createApp } from './app';
import type { RequestMeter } from './request-meter';

const TOKEN = 'ui-token-for-tests';
const ORIGIN = 'http://localhost:1420';

/**
 * The real app, with its cors, guards and validators in front of each handler, and a meter on a fake
 * clock that records the name of each unit that ran over 100 ms. A handler spends time by moving the clock.
 */
function appWithClock(
  services: (spend: (ms: number) => void) => Parameters<typeof stubServices>[0],
) {
  let now = 0;
  const slow: string[] = [];
  const meter: RequestMeter = {
    measure: (unit, run) => {
      const startedAt = now;
      try {
        return run();
      } finally {
        if (now - startedAt > 100) slow.push(unit());
      }
    },
  };
  const app = createApp({
    ...noSharing,
    startedAt: new Date('2026-10-13T12:00:00.000Z'),
    allowedOrigins: [ORIGIN],
    token: TOKEN,
    services: stubServices(
      services((ms) => {
        now += ms;
      }),
    ),
    requestMeter: meter,
    upgradeWebSocket: defineWebSocketHelper(() => new Response(null, { status: 426 })),
    onUnexpectedError: () => undefined,
    mcp: () => Promise.resolve(new Response('mcp')),
    builderMcp: () => Promise.resolve(new Response('builder')),
  });
  return { app, slow };
}

const headers = {
  Authorization: `Bearer ${TOKEN}`,
  origin: ORIGIN,
  'content-type': 'application/json',
};

describe('requestMeter', () => {
  it('times a handler behind cors and a validator, and names it by route, query names and caller', async () => {
    const { app, slow } = appWithClock((spend) => ({
      listInbox: () => {
        spend(400);
        return [];
      },
      updateGoal: () => {
        spend(400);
        throw new Error('stop after the work');
      },
    }));
    await app.request('/inbox?state=OPEN', { headers });
    // The validator awaits the body before it calls the handler, which is timed in its own run.
    await app.request(`/goals/${mintId('Goal')}`, {
      method: 'PATCH',
      headers,
      body: '{"description":"d"}',
    });
    expect(slow).toEqual([
      `GET /inbox?state from ${ORIGIN}`,
      `PATCH /goals/:goalId from ${ORIGIN}`,
    ]);
  });

  it('does not count what a request waits for after its handler yields', async () => {
    let waited = false;
    const { app, slow } = appWithClock((spend) => ({
      createProject: async () => {
        await Promise.resolve();
        // A long poll's wait: the clock moves while the daemon does nothing.
        spend(25_000);
        waited = true;
        throw new Error('stop');
      },
    }));
    await app.request('/projects', {
      method: 'POST',
      headers,
      body: '{"name":"p","repoPath":"/p","areas":[{"name":"a","globs":["**"]}]}',
    });
    expect(waited).toBe(true);
    expect(slow).toEqual([]);
  });
});
